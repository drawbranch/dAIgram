#!/usr/bin/env node
// What a busy or long-lived server must survive: a lock left by a killed container, many exports at once, many automatic snapshots.
// Run after `npm run build:server`: node scripts/check-load.mjs

import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/free-port.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'daigram-load-'));
const started = new Set();
const { spawn } = childProcess;

// Takes the lock as process 1, as an engine in a container does, then waits to be killed.
function engine(directory) {
  const code = `Object.defineProperty(process, 'pid', { value: 1 });
    const { acquireDurableStateLock } = await import('./dist/core/canvas-persistence.js');
    try { acquireDurableStateLock(); } catch (error) { console.log(error.message); process.exit(1); }
    console.log('locked'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root, env: { ...process.env, DAIGRAM_DATA_DIR: directory }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  started.add(child);
  return { child, said: once(child.stdout, 'data').then(([text]) => String(text).trim()) };
}

async function kill(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, 'exit');
  child.kill('SIGKILL');
  await gone;
}

try {
  const directory = join(temp, 'locked');
  const first = engine(directory);
  assert.equal(await first.said, 'locked');
  assert.match(await engine(directory).said, /already owned by process 1/, 'a second live engine with the same pid is refused');
  await kill(first.child);
  const restarted = engine(directory);
  assert.equal(await restarted.said, 'locked', 'the engine starts again after being killed');
  await kill(restarted.child);
  console.log('ok   data-directory lock: a killed process 1 is replaced, a live one is not');

  let alive = 0;
  let most = 0;
  childProcess.spawn = (...args) => {
    const child = spawn(...args);
    most = Math.max(most, ++alive);
    child.on('exit', () => { alive -= 1; });
    return child;
  };
  syncBuiltinESMExports();
  const { svgToPngIsolated, PngBusyError, MAX_PNG_WORKERS, MAX_PNG_WAITING } = await import('../dist/core/render/png.js');
  const draw = () => svgToPngIsolated('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
    { scale: 1, fontFiles: [], loadSystemFonts: false, defaultFontFamily: 'Excalifont' });
  const results = await Promise.allSettled(Array.from({ length: MAX_PNG_WORKERS + MAX_PNG_WAITING + 5 }, draw));
  assert.equal(most, MAX_PNG_WORKERS, 'workers at once');
  assert.equal(results.filter(r => r.status === 'fulfilled').length, MAX_PNG_WORKERS + MAX_PNG_WAITING);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason instanceof PngBusyError));
  assert.equal((await draw()).width, 8, 'the queue is free again');
  childProcess.spawn = spawn;
  syncBuiltinESMExports();

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['dist/server.js'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'error', DAIGRAM_TUTORIAL: 'off', DAIGRAM_DATA_DIR: join(temp, 'served') },
  });
  started.add(server);
  const post = (path, body) => fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  for (let i = 0; ; i += 1) {
    if (await fetch(`${url}/health`).then(r => r.ok, () => false)) break;
    assert.ok(i < 300, 'the server did not start');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok((await post('/api/elements', { type: 'rectangle', x: 0, y: 0, width: 100, height: 60 })).ok);

  const exports = await Promise.all(Array.from({ length: 50 }, async () => {
    const response = await post('/api/export/image', { format: 'png' });
    await response.arrayBuffer();
    return response.status;
  }));
  assert.ok(exports.every(status => status === 200 || status === 503), `statuses: ${[...new Set(exports)]}`);
  assert.ok(exports.includes(200) && exports.includes(503));
  assert.equal((await post('/api/export/image', { format: 'png' })).status, 200);
  console.log('ok   PNG export: a few workers, a bounded queue, 503 beyond it');

  // Names a person or a caller gave, some of which only look like the engine's own.
  const named = ['before-update-schema', 'before-update-2', 'before-pull-7', 'release'];
  const automatic = Array.from({ length: 8 }, (_, i) => `before-update-${1_700_000_000_000 + i}`);
  for (const name of [...named, ...automatic]) assert.ok((await post('/api/snapshots', { name })).ok);
  const { snapshots } = await (await fetch(`${url}/api/snapshots`)).json();
  assert.deepEqual(snapshots.map(s => s.name).sort(), [...named, ...automatic.slice(-5)].sort());
  console.log('ok   snapshots: only the last automatic update copies are kept, named ones all');
} finally {
  await Promise.all([...started].map(kill));
  rmSync(temp, { recursive: true, force: true });
}
