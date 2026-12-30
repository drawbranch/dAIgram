#!/usr/bin/env node
// Runs fixed prompts against the configured model, to compare builds or models by hand. Not a check: it spends money.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { extractDiagram } from '../dist/core/diagram-extract.js';
import { checkLayout } from '../dist/core/layout-check.js';
import { freePort } from './lib/free-port.mjs';

const box = (id, x, y, width, height, text, extra = {}) => ({ id, type: 'rectangle', x, y, width, height, ...(text ? { text } : {}), ...extra });
const arrow = (id, from, to, text) => ({ id, type: 'arrow', x: 0, y: 0, start: { id: from }, end: { id: to }, text });
const free = (id, x, y, text, fontSize = 20) => ({ id, type: 'text', x, y, text, fontSize });

// Deliberately messy: overlaps, a zone that misses its members, lines through boxes, stray text over shapes.
const messy = [
  box('zone', 300, 150, 330, 330, undefined, { backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
  free('zonet', 320, 165, 'Backend services'), free('title', 190, 95, 'Shop architecture (draft)', 28),
  box('web', 40, 120, 160, 60, 'Web App'), box('mobile', 95, 160, 130, 50, 'Mobile App'), box('gw', 320, 190, 210, 90, 'API Gateway'),
  box('auth', 480, 240, 120, 50, 'Auth Service'), box('orders', 310, 400, 170, 60, 'Orders'), box('pay', 560, 390, 120, 100, 'Payments and Billing Service'),
  box('inv', 120, 420, 150, 55, 'Inventory'), box('db', 330, 610, 190, 70, 'Postgres DB'), box('mail', 800, 230, 110, 45, 'Email'),
  box('stripe', 780, 415, 170, 60, 'Stripe (external)'),
  arrow('a1', 'web', 'gw', 'HTTPS'), arrow('a2', 'mobile', 'gw', 'HTTPS'), arrow('a3', 'gw', 'auth', 'verify'), arrow('a4', 'gw', 'orders', 'create order'),
  arrow('a5', 'orders', 'pay', 'charge'), arrow('a6', 'orders', 'inv', 'reserve'), arrow('a7', 'orders', 'db', 'write'), arrow('a8', 'pay', 'stripe', 'card'),
  arrow('a9', 'inv', 'db', 'stock'), arrow('a10', 'orders', 'mail', 'receipt'), arrow('a11', 'auth', 'db', 'users'),
  free('note', 335, 540, 'TODO: add a queue for emails later')
];
const frames = [
  { id: 'fp', type: 'frame', x: 0, y: 0, width: 1100, height: 520, name: 'Pipeline' },
  { id: 'fn', type: 'frame', x: 1160, y: 0, width: 420, height: 520, name: 'Notes' },
  box('n1', 1200, 80, 340, 70, 'Deploys happen on Tuesdays', { frameId: 'fn' }),
  box('n2', 1200, 190, 340, 70, 'Rollback within 10 minutes', { frameId: 'fn' })
];

const SCENARIOS = {
  sync: { prompt: "Draw the architecture of how edits stay in sync in a collaborative whiteboard app. A built-in AI chat and an external MCP client change the canvas through the canvas server's REST API. The server checks element versions and merges, saves the scene to disk, and broadcasts changes over WebSocket to every open browser tab. Each tab sends its own edits back to the server after a short debounce. The server can also render a picture of the canvas, which the AI chat uses to look at what it drew. Show who calls what, with labelled arrows." },
  arch: { prompt: 'Draw the architecture of a food delivery app with about 8 services: who calls what, with labelled arrows.' },
  flow: { prompt: 'Draw a flowchart of a password reset: request, check the account exists, email a link, link expiry check, set new password, with the failure branches and a way to ask for a new link.' },
  tidy: { prompt: 'Tidy this up.', seed: messy },
  frame: { prompt: 'Draw our CI/CD pipeline in this frame: commit, build, unit tests, integration tests, security scan, deploy to staging, manual approval, deploy to production, with a failure path that notifies the author and a rollback from production.', seed: frames, frame: 'Pipeline' }
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { runs: { type: 'string', default: '1' }, out: { type: 'string', default: 'eval-diagrams-out' } } });
const names = positionals.length ? positionals : Object.keys(SCENARIOS);
const runs = Number(values.runs);
const unknown = names.filter(n => !SCENARIOS[n]);
if (unknown.length || !Number.isInteger(runs) || runs < 1) {
  console.error(`Usage: node scripts/eval-diagrams.mjs [--runs N] [--out DIR] [${Object.keys(SCENARIOS).join(' ')}]`);
  process.exit(2);
}
if (!process.env.AI_PROVIDER || !process.env.AI_MODEL) {
  console.error('Set AI_PROVIDER, AI_MODEL and AI_API_KEY (and AI_BASE_URL for openai-compatible): see docs/ai.md');
  process.exit(2);
}

async function run(name, out) {
  const { prompt, seed, frame } = SCENARIOS[name];
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [join(root, 'dist/server.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', EXPRESS_SERVER_URL: base, DAIGRAM_DATA_DIR: join(out, 'data'), DAIGRAM_TUTORIAL: '0', LOG_FILE_PATH: join(out, 'server.log') },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  const api = async (path, body) => {
    const response = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${(await response.text()).slice(0, 300)}`);
    return response.json();
  };
  const picture = async file => writeFileSync(join(out, file), Buffer.from((await api('/api/export/image', { format: 'png', renderer: 'node', watermark: '' })).data, 'base64'));
  try {
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 100) throw new Error('The server did not start');
      try { await fetch(`${base}/health`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    if ((await api('/api/elements')).elements.length) throw new Error('The new canvas is not empty: another server holds this port');
    if (seed) { await api('/api/elements/batch', { elements: seed }); await picture('before.png'); }
    const started = Date.now();
    const { runId } = await api('/api/ai/runs', { message: prompt, ...(frame ? { frame } : {}) });
    const events = [];
    const stream = await fetch(`${base}/api/ai/runs/${runId}/events`);
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of stream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
        const data = buffer.slice(0, end).split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('');
        if (data) events.push(JSON.parse(data));
      }
      if (['done', 'error'].includes(events.at(-1)?.type)) break;
    }
    const seconds = Math.round((Date.now() - started) / 1000);
    await picture('after.png');
    const all = (await api('/api/elements')).elements;
    writeFileSync(join(out, 'after.json'), JSON.stringify(all));
    const within = frame ? all.filter(e => e.frameId === all.find(f => f.type === 'frame' && f.name === frame)?.id) : all;
    const diagram = extractDiagram(within);
    const last = events.at(-1);
    // The run's events carry no token counts; the server's log has the output tokens of each step.
    const spent = [...readFileSync(join(out, 'server.log'), 'utf8').matchAll(/step \d+: stop=\S+, (\d+) output tokens/g)];
    const result = {
      scenario: name,
      seconds,
      end: last?.type === 'done' ? (last.stopped ? 'stopped' : 'done') : last?.message ?? 'no end',
      steps: last?.steps,
      outputTokens: spent.length ? spent.reduce((sum, match) => sum + Number(match[1]), 0) : undefined,
      nodes: diagram.nodes.length,
      edges: diagram.edges.length,
      groups: diagram.groups.length,
      issues: checkLayout(all).issues.map(i => i.kind),
      tools: events.filter(e => e.type === 'tool').map(e => e.name + (e.isError ? '!' : '')),
      reply: events.filter(e => e.type === 'text').map(e => e.text).join('')
    };
    writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 1));
    return result;
  } finally {
    server.kill();
  }
}

const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const rows = [
  `Model: ${process.env.AI_MODEL} (${process.env.AI_PROVIDER})`, '',
  '| run | end | s | steps | output tokens | tool calls | nodes | edges | groups | check_layout |',
  '|---|---|---|---|---|---|---|---|---|---|'
];
// One at a time: providers rate-limit.
for (const name of names) {
  for (let n = 1; n <= runs; n++) {
    const id = `${name}-${n}`;
    try {
      const r = await run(name, join(out, id));
      rows.push(`| ${id} | ${r.end.replaceAll('|', '/').slice(0, 80)} | ${r.seconds} | ${r.steps ?? ''} | ${r.outputTokens ?? ''} | ${r.tools.join(', ')} | ${r.nodes} | ${r.edges} | ${r.groups} | ${r.issues.join(', ') || 'none'} |`);
    } catch (error) {
      rows.push(`| ${id} | failed: ${error.message.replaceAll('|', '/').slice(0, 120)} |||||||||`);
      process.exitCode = 1;
    }
    console.log(rows.at(-1));
    writeFileSync(join(out, 'table.md'), `${rows.join('\n')}\n`);
  }
}
console.log(`\nPictures and table.md are in ${out}`);
