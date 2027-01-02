#!/usr/bin/env node
// What the people on a canvas say to each other, passed between its tabs and kept in memory only. Loopback only.
// Run after `npm run build:server`: node scripts/check-chat.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { ChatHistory } from '../dist/core/chat.js';
import { freePort } from './lib/free-port.mjs';

const failures = [];
async function check(name, fn) {
  try { await fn(); process.stdout.write(`ok   ${name}\n`); }
  catch (error) { failures.push(name); process.stdout.write(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 6).join('\n     ') ?? error.message}\n`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), 'daigram-chat-'));
const child = spawn(process.execPath, ['dist/server.js'], {
  env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'error', EXPRESS_SERVER_URL: base, DAIGRAM_TUTORIAL: 'off', DAIGRAM_DATA_DIR: data }, stdio: 'ignore',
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
const tab = async (path = '/', headers = {}) => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers });
  const got = [];
  ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.type === 'chat') got.push(m); });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  await sleep(80);
  const send = async (message) => { ws.send(JSON.stringify(message)); await sleep(100); };
  const it = { ws, got, send, say: (text, ref) => send({ type: 'chat', text, ref }), take: () => got.splice(0) };
  open.push(it);
  return it;
};
const name = (value) => ({ 'x-daigram-display-name': value });
const closeAll = async () => { open.splice(0).forEach(t => t.ws.terminate()); await sleep(100); };
const canvas = async (label) => (await json('/api/canvases', 'POST', { name: label })).canvas.id;
const texts = list => list.map(m => m.text);

await check('a message reaches every tab of its canvas, with the name of who said it, and no other canvas', async () => {
  const room = `/c/${await canvas('One')}`;
  const ann = await tab(room, name('Ann'));
  const guest = await tab(room);
  const elsewhere = await tab();
  await guest.send({ type: 'presence', away: true });
  await ann.say('hello <b>there</b>\r\nsecond\u0007 line', 7);
  const [own] = ann.take();
  assert.equal(own.ref, 7);
  assert.equal(own.message.mine, true);
  const [theirs] = guest.take();
  assert.deepEqual([theirs.message.name, theirs.message.text, theirs.message.mine, theirs.ref], ['Ann', 'hello <b>there</b>\nsecond line', undefined, undefined]);
  assert.equal(theirs.message.id, own.message.id);
  await guest.say('hi');
  assert.equal(ann.take()[0].message.name, 'Guest');
  assert.deepEqual(elsewhere.got, []);
  await closeAll();
});

await check('a joiner is given the last few, and only of its own canvas', async () => {
  const room = `/c/${await canvas('Two')}`;
  const tabs = await Promise.all([...Array(8).keys()].map(() => tab(room)));
  assert.deepEqual(tabs[0].got, [], 'nothing said, nothing sent');
  for (let i = 0; i < 35; i++) { await tabs[i % 8].say(`m${i}`); await sleep(160); }
  const late = await tab(room);
  assert.equal(late.got.length, 1);
  assert.deepEqual(texts(late.got[0].history), [...Array(30).keys()].map(i => `m${i + 5}`));
  assert.ok(late.got[0].history.every(m => m.mine === undefined));
  assert.deepEqual((await tab(`/c/${await canvas('Three')}`)).got, []);
  await closeAll();
});

await check('what is too long, empty or not text is not passed on', async () => {
  const room = `/c/${await canvas('Long')}`;
  const a = await tab(room);
  const b = await tab(room);
  await a.say('x'.repeat(1001), 1);
  await a.say('y'.repeat(3_000_000), 2);
  await a.say('   \n ', 3);
  await a.say({ html: 1 }, 4);
  assert.deepEqual(a.take(), [{ type: 'chat', refused: 1, reason: 'long' }, { type: 'chat', refused: 2, reason: 'long' }]);
  assert.deepEqual(b.got, []);
  await a.say('😀'.repeat(1000));
  assert.equal([...b.take()[0].message.text].length, 1000);
  await closeAll();
});

await check('one tab, and one canvas, can say only so much at once', async () => {
  const room = `/c/${await canvas('Flood')}`;
  const a = await tab(room);
  const b = await tab(room);
  for (let i = 0; i < 100; i++) a.ws.send(JSON.stringify({ type: 'chat', text: `f${i}`, ref: i }));
  await sleep(500);
  assert.equal(b.take().length, 5);
  assert.equal(a.take().filter(m => m.refused !== undefined && m.reason === 'rate').length, 95);
  const crowd = await Promise.all([...Array(10).keys()].map(() => tab(room)));
  b.take();
  for (const t of crowd) for (let i = 0; i < 5; i++) t.ws.send(JSON.stringify({ type: 'chat', text: 'again' }));
  await sleep(500);
  const through = b.take().length;
  assert.ok(through >= 10 && through <= 22, `${through} messages`);
  await closeAll();
});

await check('a read-only tab is sent nothing of the chat and can say nothing', async () => {
  const room = `/c/${await canvas('View')}`;
  const a = await tab(room);
  await a.say('before');
  const viewer = await tab(room, { 'x-daigram-read-only': '1' });
  a.take();
  await a.say('after');
  await viewer.say('from a viewer', 1);
  assert.deepEqual(viewer.got, []);
  assert.deepEqual(texts(a.take().map(m => m.message)), ['after']);
  await closeAll();
});

await check('nothing said is in the scene, the comments or on disk', async () => {
  const a = await tab();
  await a.say('a secret between us');
  await request('/api/elements', 'POST', { id: 'box', type: 'rectangle', x: 0, y: 0, width: 100, height: 60 });
  await sleep(500);
  assert.equal(JSON.stringify([await json('/api/elements'), await json('/api/comments')]).includes('secret between'), false);
  const files = readdirSync(data, { recursive: true }).map(f => join(data, f)).filter(f => statSync(f).isFile());
  assert.ok(files.length > 0);
  assert.ok(files.every(f => !readFileSync(f, 'utf8').includes('secret between')));
  await closeAll();
});

await check('a tab that stops reading is cut off rather than held in memory', async () => {
  // On the main canvas, whose tabs /health counts.
  const stuck = await tab();
  const crowd = await Promise.all([...Array(3).keys()].map(() => tab()));
  const here = async () => (await json('/health')).websocket_clients;
  const before = await here();
  stuck.ws.pause();
  // Refusals are the cheapest thing to pile up: a tab that floods and reads none of the answers.
  for (let i = 0; i < 200 && await here() === before; i++) {
    for (let j = 0; j < 5000; j++) stuck.ws.send(JSON.stringify({ type: 'chat', text: 'x', ref: j }));
    await sleep(100);
  }
  assert.equal(await here(), before - 1);
  assert.ok(crowd.every(t => t.ws.readyState === WebSocket.OPEN));
  await closeAll();
});

await check('a removed canvas takes what was said on it with it', async () => {
  const id = await canvas('Reused');
  const a = await tab(`/c/${id}`);
  await a.say('old');
  await request(`/api/canvases/${id}?purge=1`, 'DELETE');
  await sleep(200);
  assert.equal(await canvas('Reused'), id);
  assert.deepEqual((await tab(`/c/${id}`)).got, []);
  await closeAll();
});

await check('an empty canvas is forgotten after a while, and only so many are remembered', async () => {
  const chats = new ChatHistory(50);
  chats.add('a', 'n', 'one');
  chats.emptied('a');
  chats.occupied('a');
  await sleep(100);
  assert.equal(chats.of('a').length, 1);
  chats.emptied('a');
  await sleep(100);
  assert.deepEqual(chats.of('a'), []);
  for (let i = 0; i < 300; i++) chats.add(`c${i}`, 'n', 'x');
  assert.equal([...Array(300).keys()].filter(i => chats.of(`c${i}`).length > 0).length, 200);
  assert.deepEqual(chats.of('c0'), []);
});

child.kill('SIGTERM');
await exited;
rmSync(data, { recursive: true, force: true });
if (failures.length) {
  process.stdout.write(`\n${failures.length} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nall chat checks passed\n');
