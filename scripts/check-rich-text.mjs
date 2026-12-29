#!/usr/bin/env node
// Block-style rich text through the API, CLI, MCP, files and pictures — loopback only.
// Run after `npm run build:server`: node scripts/check-rich-text.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { freePort } from './lib/free-port.mjs';

const failures = [];
async function check(name, fn) {
  try { await fn(); process.stdout.write(`ok   ${name}\n`); }
  catch (error) { failures.push(name); process.stdout.write(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 16).join('\n     ') ?? error.message}\n`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['dist/server.js'], { env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'error', EXPRESS_SERVER_URL: base }, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await sleep(200); }

const call = async (path, method = 'GET', body, type = 'application/json') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': type }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${out?.error}`);
  return out;
};
const run = (args, input) => new Promise(resolve => {
  const child = spawn(process.execPath, args, { env: { PATH: process.env.PATH, EXPRESS_SERVER_URL: base, DAIGRAM_NO_AUTOSTART: '1', LOG_LEVEL: 'error' } });
  let stdout = '';
  child.stdout.on('data', d => { stdout += d; if (input && stdout.includes('"id":1')) child.kill('SIGKILL'); });
  child.on('close', code => resolve({ code, stdout }));
  if (input) child.stdin.write(input);
});
const mcp = async (name, args) => {
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'rich-check', version: '0.0.0' } };
  const { stdout } = await run(['dist/index.js'], JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta } }) + '\n');
  const { result } = JSON.parse(stdout.split('\n').find(l => l.includes('"id":1')));
  assert.ok(!result.isError, result.content?.[0]?.text);
};

const SOURCE = '# Checkout\n- takes payments\n* sends receipts and keeps a copy for the accounts team\n> owned by team A\nplain **as typed**';
const live = async () => (await call('/api/elements')).elements.filter(e => !e.isDeleted);
const one = async id => (await live()).find(e => e.id === id);
const reset = (elements = []) => call('/api/elements/sync', 'POST', { elements });
const box = (extra = {}) => ({ id: 'a', type: 'rectangle', x: 0, y: 0, width: 200, height: 60, text: SOURCE, ...extra });
const svg = async () => (await call('/api/export/image', 'POST', { format: 'svg', renderer: 'node' })).data;
const words = picture => [...picture.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);

await check('a shape made with richText grows to hold the blocks, and its arrow meets the grown box', async () => {
  await reset();
  await call('/api/elements/batch', 'POST', { elements: [box({ richText: true }), { id: 'b', type: 'rectangle', x: 0, y: 600, width: 200, height: 60 }, { id: 'ar', type: 'arrow', x: 0, y: 0, start: { id: 'a' }, end: { id: 'b' } }] });
  const [a, arrow] = [await one('a'), await one('ar')];
  assert.equal(a.customData.richText, true);
  assert.equal(a.richText, undefined);
  assert.ok(a.height > 150, `grew to ${a.height}`);
  assert.equal(a.customData.richFit.base, 60);
  assert.ok(Math.abs(arrow.y - a.height) < 20, `the arrow starts at ${arrow.y}, the box ends at ${a.height}`);
});

await check('a shape drawn from several pieces has its outline stretched with the box, and given back', async () => {
  await reset();
  const piece = { id: 'db:body', type: 'line', x: 0, y: 10, width: 200, height: 60, points: [[0, 0], [0, 60], [200, 60], [200, 0]], groupIds: ['db:shape'] };
  await call('/api/elements/batch', 'POST', { elements: [piece, box({ id: 'db', height: 80, groupIds: ['db:shape'], customData: { intent: { kind: 'database' } } })] });
  await call('/api/elements/db', 'PUT', { richText: true });
  const grown = (await one('db')).height;
  assert.ok(grown > 150);
  assert.ok(Math.abs((await one('db:body')).height - (60 + grown - 80)) < 1, 'only the sides got longer');
  await call('/api/elements/db', 'PUT', { richText: false });
  assert.ok(Math.abs((await one('db:body')).height - 60) < 1);
});

await check('a picture shows the styles without the markers; the file keeps the source and nothing drawn', async () => {
  await reset();
  await call('/api/elements/batch', 'POST', { elements: [box({ richText: true }), { id: 'b', type: 'rectangle', x: 0, y: 600, width: 200, height: 60 }, { id: 'ar', type: 'arrow', x: 0, y: 0, start: { id: 'a' }, end: { id: 'b' } }] });
  const picture = await svg();
  const drawn = words(picture);
  for (const word of ['Checkout', '•', 'takes payments', 'owned by team A', 'plain **as typed**']) assert.ok(drawn.includes(word), `${word} in ${drawn}`);
  assert.ok(!drawn.some(w => w.startsWith('# ') || w.startsWith('- ') || w.startsWith('&gt; ')), `${drawn}`);
  assert.match(picture, /font-size="28px"/);
  assert.match(picture, /#868e96/);
  const file = await call('/api/export/scene');
  const label = file.elements.find(e => e.containerId === 'a');
  assert.equal(label.originalText, SOURCE);
  assert.equal(label.opacity, 100);
  assert.deepEqual(file.elements.map(e => e.id).sort(), ['a', 'a-label', 'ar', 'b']);
});

await check('the CLI switches it off and on; off gives the height back and draws the text as typed', async () => {
  const off = await run(['dist/bin.js', 'update', 'a', '--set', '{"richText": false}']);
  assert.equal(off.code, 0, off.stdout);
  const a = await one('a');
  assert.equal(a.height, 60);
  assert.equal(a.customData.richText, undefined);
  assert.equal(a.customData.richFit, undefined);
  assert.ok(words(await svg()).some(w => w.startsWith('# ')));
  await run(['dist/bin.js', 'update', 'a', '--set', '{"richText": true}']);
  assert.ok((await one('a')).height > 150);
});

await check('MCP sets it, and a later customData or a shorter text keeps it and refits', async () => {
  await reset();
  await mcp('create_element', { id: 'a', type: 'rectangle', x: 0, y: 0, width: 200, height: 60, text: SOURCE, richText: true });
  const tall = (await one('a')).height;
  assert.ok(tall > 150);
  await mcp('update_element', { id: 'a', customData: { description: 'x' } });
  assert.equal((await one('a')).customData.richText, true);
  await mcp('update_element', { id: 'a', text: '# Short' });
  const short = await one('a');
  assert.equal(short.height, 60);
  assert.equal(short.customData.richFit, undefined);
});

await check('a bound label changed by its own id refits the shape', async () => {
  await reset([
    { id: 'a', type: 'rectangle', x: 0, y: 0, width: 200, height: 60, customData: { richText: true }, boundElements: [{ type: 'text', id: 't' }] },
    { id: 't', type: 'text', x: 10, y: 10, width: 100, height: 25, text: 'one', originalText: 'one', fontSize: 20, containerId: 'a' }
  ]);
  await call('/api/elements/t', 'PUT', { text: SOURCE, originalText: SOURCE });
  assert.ok((await one('a')).height > 150);
});

await check('the layout check weighs the drawn size', async () => {
  await reset([box({ text: undefined, label: { text: SOURCE }, height: 130, width: 400, customData: { richText: true } })]);
  const short = await run(['dist/bin.js', 'check']);
  assert.match(short.stdout, /text-overflow/);
  await reset();
  await call('/api/elements', 'POST', box({ richText: true, width: 400 }));
  assert.doesNotMatch((await run(['dist/bin.js', 'check'])).stdout, /text-overflow/);
});

await check('a scene saved with the drawn pieces comes back as the source', async () => {
  const elements = [
    { id: 'a', type: 'rectangle', x: 0, y: 0, width: 200, height: 200, customData: { richText: true }, boundElements: [{ type: 'text', id: 't' }] },
    { id: 't', type: 'text', x: 10, y: 10, width: 100, height: 25, text: ' ', originalText: SOURCE, fontSize: 20, containerId: 'a', opacity: 80, customData: { richHidden: SOURCE } },
    { id: 't~0', type: 'text', x: 10, y: 10, width: 100, height: 25, text: 'Checkout', fontSize: 28, locked: true, customData: { richPieceOf: 't', key: 1 } }
  ];
  await reset();
  await call('/api/import?mode=replace', 'POST', JSON.stringify({ type: 'excalidraw', elements }), 'text/plain');
  const all = await live();
  assert.deepEqual(all.map(e => e.id).sort(), ['a', 't']);
  assert.equal(all.find(e => e.id === 't').opacity, 80);
  assert.equal(all.find(e => e.id === 't').text, SOURCE);
  assert.equal(all.find(e => e.id === 't').customData?.richHidden, undefined);
});

server.kill();
process.stdout.write(failures.length ? `\n${failures.length} rich text check(s) failed\n` : '\nAll rich text checks passed\n');
process.exit(failures.length ? 1 : 0);
