#!/usr/bin/env node
// Who else is on a canvas: pointers and selections passed between its tabs. Loopback only.
// Run after `npm run build:server`: node scripts/check-presence.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { freePort } from './lib/free-port.mjs';

const failures = [];
async function check(name, fn) {
  try { await fn(); process.stdout.write(`ok   ${name}\n`); }
  catch (error) { failures.push(name); process.stdout.write(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 6).join('\n     ') ?? error.message}\n`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['dist/server.js'], {
  env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'error', EXPRESS_SERVER_URL: base, DAIGRAM_TUTORIAL: 'off' }, stdio: 'ignore',
});
const exited = new Promise(resolve => child.on('exit', resolve));
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ }
  await sleep(250);
}
const request = (path, method = 'GET', body) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (...args) => (await request(...args)).json();

const open = [];
const tab = async (path = '/', headers = {}, hello = true) => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers });
  const got = [];
  ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.type === 'presence') got.push(...m.peers); });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const send = async (message) => { ws.send(JSON.stringify(message)); await sleep(120); };
  if (hello) await send({ type: 'presence' });
  const it = { ws, got, send, take: () => got.splice(0) };
  open.push(it);
  return it;
};
const name = (value) => ({ 'x-daigram-display-name': value });
const closeAll = async () => { open.splice(0).forEach(t => t.ws.terminate()); await sleep(100); };

await request('/api/elements', 'POST', { id: 'box', type: 'rectangle', x: 0, y: 0, width: 100, height: 60 });
await request('/api/canvases', 'POST', { name: 'Other' });

await check('a tab alone on a canvas is sent nothing', async () => {
  const alone = await tab();
  const elsewhere = await tab('/c/other');
  await alone.send({ type: 'presence', pointer: { x: 1, y: 2, tool: 'pointer' } });
  await alone.send({ type: 'selection_updated', selectedElementIds: ['box'] });
  assert.deepEqual(alone.got, []);
  assert.deepEqual(elsewhere.got, []);
  await closeAll();
});

await check('names, pointer and selection reach the others of the same canvas only, and leaving removes them', async () => {
  const ann = await tab('/', name('Ann%20%C3%89'));
  await ann.send({ type: 'selection_updated', selectedElementIds: ['box'] });
  await ann.send({ type: 'presence', pointer: { x: 5, y: 6, tool: 'pointer' }, button: 'up' });
  const guest = await tab();
  const elsewhere = await tab('/c/other');
  const [first] = guest.take();
  assert.equal(first.name, 'Ann É');
  assert.deepEqual([first.pointer, first.selected], [{ x: 5, y: 6, tool: 'pointer' }, ['box']]);
  const [joined] = ann.take();
  assert.equal(joined.name, 'Guest');
  assert.notEqual(joined.id, first.id);
  await guest.send({ type: 'presence', pointer: { x: 7, y: 8, tool: 'laser' }, button: 'down' });
  assert.deepEqual(ann.take(), [{ id: joined.id, name: 'Guest', pointer: { x: 7, y: 8, tool: 'laser' }, button: 'down' }]);
  guest.ws.close();
  await sleep(150);
  assert.deepEqual(ann.take(), [{ id: joined.id, left: true }]);
  assert.deepEqual(elsewhere.got, []);
  await closeAll();
});

await check('a tab that is away is neither shown nor told, until it is back', async () => {
  const a = await tab();
  const b = await tab();
  const [{ id }] = a.take();
  b.take();
  await b.send({ type: 'presence', away: true });
  assert.deepEqual(a.take(), [{ id, left: true }]);
  await a.send({ type: 'presence', pointer: { x: 1, y: 1 } });
  assert.deepEqual(b.got, []);
  await b.send({ type: 'presence' });
  assert.equal(a.take()[0].id, id);
  assert.deepEqual(b.take()[0].pointer, { x: 1, y: 1, tool: 'pointer' });
  await closeAll();
});

await check('a flood is thinned to the latest, and only what it should carry is passed on', async () => {
  const a = await tab();
  const hostile = await tab('/', name('x'.repeat(500) + '%0A'));
  a.take();
  for (let x = 0; x < 2000; x++) hostile.ws.send(JSON.stringify({ type: 'presence', pointer: { x, y: 0 }, extra: 'y'.repeat(100) }));
  hostile.ws.send(JSON.stringify({ type: 'selection_updated', selectedElementIds: [...Array(1000).keys()].map(String).concat('z'.repeat(1000), 5) }));
  await sleep(1000);
  const got = a.take();
  assert.ok(got.length < 30, `${got.length} messages`);
  assert.equal(got.filter(p => p.pointer).at(-1).pointer.x, 1999);
  assert.ok(got.every(p => p.name.length === 40 && p.extra === undefined));
  assert.equal(got.filter(p => p.selected).at(-1).selected.length, 200);
  await hostile.send({ type: 'presence', pointer: { x: 'no', y: 0 } });
  assert.equal(a.take().at(-1).pointer, null);
  for (let i = 0; i < 500; i++) hostile.ws.send(JSON.stringify({ type: 'presence', away: i % 2 === 0 }));
  await sleep(500);
  assert.ok(a.got.length < 20, `${a.got.length} messages`);
  await closeAll();
});

await check('a tab that stops reading is cut off rather than held in memory', async () => {
  const ids = [...Array(200).keys()].map(i => String(i).padStart(100, 'x'));
  const crowd = [];
  for (let i = 0; i < 40; i++) {
    const other = await tab('/', {}, false);
    other.ws.send(JSON.stringify({ type: 'selection_updated', selectedElementIds: ids }));
    other.ws.send(JSON.stringify({ type: 'presence' }));
    crowd.push(other);
  }
  const stuck = await tab();
  const here = async () => (await json('/health')).websocket_clients;
  assert.equal(await here(), 41);
  stuck.ws.pause();
  // Each time back it is owed everyone again: some 800 KB.
  for (let i = 0; i < 100 && await here() === 41; i++) {
    stuck.ws.send(JSON.stringify({ type: 'presence', away: true }));
    stuck.ws.send(JSON.stringify({ type: 'presence' }));
    await sleep(60);
  }
  assert.equal(await here(), 40);
  assert.ok(crowd.every(t => t.ws.readyState === WebSocket.OPEN));
  await closeAll();
});

await check('a tab back before the others heard it left has lost its pointer and is told of them again', async () => {
  const a = await tab();
  const b = await tab();
  await b.send({ type: 'presence', pointer: { x: 3, y: 3 } });
  a.take();
  b.take();
  b.ws.send(JSON.stringify({ type: 'presence', away: true }));
  b.ws.send(JSON.stringify({ type: 'presence' }));
  await sleep(200);
  assert.equal(a.got.filter(p => 'pointer' in p).at(-1).pointer, null);
  assert.ok(b.got.length > 0);
  await closeAll();
});

await check('a read-only tab is neither shown nor told, and nothing of presence is kept', async () => {
  const before = await json('/api/elements');
  const a = await tab();
  const viewer = await tab('/', { 'x-daigram-read-only': '1', ...name('Viewer') });
  const b = await tab('/', name('Bea'));
  await viewer.send({ type: 'presence', pointer: { x: 1, y: 1 } });
  await viewer.send({ type: 'selection_updated', selectedElementIds: ['box'] });
  await b.send({ type: 'presence', pointer: { x: 2, y: 2 } });
  assert.deepEqual(viewer.got, []);
  assert.ok(a.got.every(p => p.name === 'Bea') && a.got.length > 0);
  assert.deepEqual((await json('/api/elements')).elements, before.elements);
  await closeAll();
});

await check('removing a canvas closes its tabs and leaves nobody behind', async () => {
  await request('/api/canvases', 'POST', { name: 'Gone' });
  const a = await tab('/c/gone');
  await tab('/c/gone');
  await request('/api/canvases/gone', 'DELETE');
  await sleep(200);
  assert.equal(a.ws.readyState, WebSocket.CLOSED);
  await closeAll();
});

child.kill('SIGTERM');
await exited;
if (failures.length) {
  process.stdout.write(`\n${failures.length} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nall presence checks passed\n');
