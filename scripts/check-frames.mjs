#!/usr/bin/env node
// Frame, comment and frame/comment MCP-tool checks — loopback only, no external network.
// Run after `npm run build:server`: node scripts/check-frames.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort } from './lib/free-port.mjs';

const failures = [];
async function check(name, fn) {
  try { await fn(); process.stdout.write(`ok   ${name}\n`); }
  catch (error) { failures.push(name); process.stdout.write(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 16).join('\n     ') ?? error.message}\n`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await freePort();
const server = spawn(process.execPath, ['dist/server.js'], { env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'error' }, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* starting */ } await sleep(200); }

const base = `http://127.0.0.1:${port}`;
const call = async (path, method = 'GET', body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const cli = (args) => new Promise(resolve => {
  const child = spawn(process.execPath, ['dist/bin.js', ...args], { env: { PATH: process.env.PATH, EXPRESS_SERVER_URL: base, DAIGRAM_NO_AUTOSTART: '1' } });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => { stderr += d; });
  child.on('close', code => resolve({ code, stdout, stderr }));
});
const patchFile = (patch) => { const path = join(tmpdir(), `frame-patch-${process.pid}-${Math.random().toString(36).slice(2)}.json`); writeFileSync(path, JSON.stringify(patch)); return path; };
const MCP_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'frame-check', version: '0.0.0' } };
const mcp = (name, args = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['dist/index.js'], { env: { PATH: process.env.PATH, EXPRESS_SERVER_URL: base, DAIGRAM_NO_AUTOSTART: '1', LOG_LEVEL: 'error' }, stdio: ['pipe', 'pipe', 'ignore'] });
  const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`mcp ${name} timed out`)); }, 20000);
  let out = '';
  child.stdout.on('data', d => {
    out += d;
    const line = out.split('\n').find(l => l.includes('"id":1'));
    if (!line) return;
    clearTimeout(timer); child.kill('SIGKILL');
    const { result, error } = JSON.parse(line);
    if (error) return reject(new Error(`mcp ${name}: ${error.message}`));
    const text = result.content?.[0]?.text ?? '';
    resolve({ isError: !!result.isError, text, json: () => JSON.parse(text) });
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: MCP_META } }) + '\n');
});
const frame = (id, name, x, y) => ({ id, type: 'frame', name, x, y, width: 800, height: 500 });
const reset = async (elements = []) => {
  await call('/api/elements/sync', 'POST', { elements });
  for (const c of (await call('/api/comments')).body.comments) await call(`/api/comments/${c.id}`, 'DELETE');
};
const live = async () => (await call('/api/elements')).body.elements.filter(e => !e.isDeleted);
const boxOn = (id, x, extra = {}) => ({ id, type: 'rectangle', x, y: 100, width: 100, height: 60, ...extra });
const byId = async () => new Map((await live()).map(e => [e.id, e]));

await check('the API keeps a frame\'s name and the frame an element belongs to', async () => {
  await reset();
  const made = (await call('/api/elements', 'POST', { type: 'frame', name: 'Intro', x: 0, y: 0, width: 800, height: 500 })).body.element;
  assert.equal(made.name, 'Intro');
  const inside = (await call('/api/elements', 'POST', { type: 'rectangle', x: 10, y: 10, width: 50, height: 50, frameId: made.id })).body.element;
  assert.equal(inside.frameId, made.id);
  assert.equal((await call(`/api/elements/${made.id}`, 'PUT', { name: 'Renamed' })).body.element.name, 'Renamed');
});

const order = (n) => ({ customData: { frameOrder: n } });
const names = async () => JSON.parse((await cli(['frame', 'list'])).stdout).map(p => p.name);

await check('frame order does not depend on where frames sit', async () => {
  await reset([frame('c', 'C', 0, 700), frame('b', 'B', 1000, 0), frame('a', 'A', 0, 60)]);
  assert.deepEqual(await names(), ['C', 'B', 'A'], 'with no stored order, frames keep the order they were created in');
  await reset([{ ...frame('c', 'C', 0, 700), ...order(2) }, { ...frame('b', 'B', 1000, 0), ...order(1) }, { ...frame('a', 'A', 0, 60), ...order(0) }]);
  assert.deepEqual(await names(), ['A', 'B', 'C']);
  await call('/api/elements/a', 'PUT', { x: 9000, y: 9000 });
  await call('/api/elements/c', 'PUT', { x: -500, y: -500 });
  assert.deepEqual(await names(), ['A', 'B', 'C'], 'moving frames leaves the order alone');
  const first = JSON.parse((await cli(['frame', 'list'])).stdout)[0];
  assert.deepEqual(Object.keys(first).sort(), ['canvasX', 'canvasY', 'elements', 'height', 'id', 'name', 'openComments', 'position', 'width']);
});

await check('frame reorder changes the frame order only and moves no frame', async () => {
  await reset([{ ...frame('a', 'A', 0, 0), ...order(0) }, { ...frame('b', 'B', 1000, 0), ...order(1) }, { ...frame('c', 'C', 2000, 0), ...order(2) }]);
  const moved = JSON.parse((await cli(['frame', 'reorder', 'c', '1'])).stdout);
  assert.deepEqual(moved.order, ['C', 'A', 'B']);
  assert.deepEqual(await names(), ['C', 'A', 'B']);
  assert.deepEqual((await live()).map(f => [f.id, f.x]).sort(), [['a', 0], ['b', 1000], ['c', 2000]], 'no frame moved');
  assert.equal((await cli(['frame', 'reorder', 'A', '9'])).code, 1);
  const pos = JSON.parse((await cli(['frame', 'reorder', 'b', '1'])).stdout);
  assert.deepEqual(pos.order, ['B', 'C', 'A']);
  const listed = JSON.parse((await cli(['frame', 'list'])).stdout);
  assert.deepEqual(listed.map(f => [f.name, f.position, f.canvasX]), [['B', 1, 1000], ['C', 2, 2000], ['A', 3, 0]], 'list shows position and canvas coordinates');
  assert.ok(listed.every(f => !('x' in f) && !('y' in f)), 'no bare x/y that could be mistaken for frame-relative');
});

await check('frames with no stored order are numbered when a frame is added, keeping their order', async () => {
  await reset([frame('z', 'Z', 5000, 0), frame('y', 'Y', 0, 0)]);
  const added = JSON.parse((await cli(['frame', 'add', 'New'])).stdout).frame;
  assert.equal(added.position, 3);
  assert.deepEqual(await names(), ['Z', 'Y', 'New']);
  const stored = Object.fromEntries((await live()).map(f => [f.id, f.customData?.frameOrder]));
  assert.deepEqual([stored.z, stored.y], [0, 1]);
});

await check('frame add puts a new frame one gap after the last, and refuses a duplicate name', async () => {
  await reset([frame('a', 'Alpha', 0, 0)]);
  const added = JSON.parse((await cli(['frame', 'add', 'Beta'])).stdout).frame;
  assert.equal(added.name, 'Beta');
  assert.ok(added.canvasX === 800 + 180, `a new frame starts a gap past the last one, got ${added.canvasX}`);
  assert.deepEqual([added.canvasY, added.width, added.height], [0, 1600, 1000], 'default size, not the last frame\'s');
  const sized = JSON.parse((await cli(['frame', 'add', 'Wide', '--width', '1200'])).stdout).frame;
  assert.equal(sized.width, 1200);
  assert.ok(sized.canvasX === added.canvasX + added.width + 180);
  const again = await cli(['frame', 'add', 'beta']);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /already exists/);
});

await check('a new frame lands on whole numbers even when the last frame has decimals', async () => {
  await reset([frame('a', 'Alpha', 10.37, -84.09)]);
  const added = JSON.parse((await cli(['frame', 'add', 'Beta'])).stdout).frame;
  assert.ok(Number.isInteger(added.canvasX) && Number.isInteger(added.canvasY), `got ${added.canvasX}, ${added.canvasY}`);
});

await check('the first frame goes after existing content, and skips anything in the way', async () => {
  await reset([{ id: 'loose', type: 'rectangle', x: 0, y: 0, width: 300, height: 200 }]);
  const first = JSON.parse((await cli(['frame', 'add', 'First'])).stdout).frame;
  assert.equal(first.canvasX, 300 + 180);
  await reset([frame('a', 'A', 0, 0), { id: 'blocker', type: 'rectangle', x: 2500, y: 100, width: 100, height: 100 }]);
  const next = JSON.parse((await cli(['frame', 'add', 'B'])).stdout).frame;
  assert.ok(next.canvasX >= 2600, `must clear the blocker, got ${next.canvasX}`);
});

await check('add --frame grows the frame right and down to hold what was added, and keeps its top-left corner', async () => {
  await reset([frame('a', 'Alpha', 1000, 1000)]);
  const fits = JSON.parse((await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":50,"y":50,"width":100,"height":100}'])).stdout);
  assert.equal(fits.frameGrew, undefined);
  assert.equal((await live()).find(e => e.id === 'a').width, 800);

  const big = JSON.parse((await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":700,"y":400,"width":400,"height":300}'])).stdout);
  assert.equal(big.frameGrew.frame, 'Alpha');
  assert.deepEqual(big.frameGrew.from, { canvasX: 1000, canvasY: 1000, width: 800, height: 500 });
  const grown = (await live()).find(e => e.id === 'a');
  assert.ok(grown.width >= 1100 + 48 && grown.height >= 700 + 48, `grown to ${grown.width}x${grown.height}`);
  assert.deepEqual([grown.x, grown.y], [1000, 1000], 'the origin of frame coordinates never moves');
});

await check('moving or resizing a shape past the frame edge with update or apply grows the frame', async () => {
  await reset([frame('a', 'Alpha', 1000, 1000), { id: 'r', type: 'rectangle', x: 1100, y: 1100, width: 50, height: 50, frameId: 'a' }]);
  const moved = JSON.parse((await cli(['update', 'r', '--frame', 'Alpha', '--set', '{"x":900}'])).stdout);
  assert.deepEqual(moved.frameGrew.to, { canvasX: 1000, canvasY: 1000, width: 900 + 50 + 48, height: 500 });
  const viaApply = JSON.parse((await cli(['apply', '--frame', 'Alpha', patchFile({ update: [{ id: 'r', height: 800 }] })])).stdout);
  assert.equal(viaApply.frameGrew.frame, 'Alpha');
  const grown = (await live()).find(e => e.id === 'a');
  assert.ok(grown.height >= 100 + 800 + 48, `grown to ${grown.height}`);
  assert.equal(JSON.parse((await cli(['update', 'r', '--frame', 'Alpha', '--set', '{"x":10}'])).stdout).frameGrew, undefined, 'no growth when it still fits');
});

await check('apply --frame writes nothing when one of its updates is invalid', async () => {
  await reset([frame('a', 'Alpha', 0, 0), { id: 'r', type: 'rectangle', x: 10, y: 10, width: 50, height: 50, frameId: 'a' }]);
  const bad = await cli(['apply', '--frame', 'Alpha', patchFile({ create: [{ id: 'new', type: 'rectangle', x: 5, y: 5, width: 20, height: 20 }], update: [{ id: 'r', y: -5 }] })]);
  assert.equal(bad.code, 1);
  assert.deepEqual((await live()).map(e => e.id).sort(), ['a', 'r'], 'the create was not written');
});

await check('growth only changes the axis that overflowed', async () => {
  await reset([frame('a', 'Alpha', 0, 0)]);
  const out = JSON.parse((await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":700,"y":380,"width":200,"height":100}'])).stdout);
  assert.deepEqual([out.frameGrew.to.width, out.frameGrew.to.height], [900 + 48, 500], 'the height still fits, so it stays');
});

await check('apply --frame cannot delete what is not on that frame', async () => {
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 1200, 0), { id: 'rb', type: 'rectangle', x: 1210, y: 10, width: 50, height: 50, frameId: 'b' }]);
  const refused = await cli(['apply', '--frame', 'Alpha', patchFile({ delete: ['rb'] })]);
  assert.equal(refused.code, 1);
  assert.deepEqual((await live()).map(e => e.id).sort(), ['a', 'b', 'rb']);
});

await check('comment list --frame reports positions relative to the frame', async () => {
  await reset([frame('b', 'Beta', 2000, 500)]);
  await call('/api/comments', 'POST', { text: 'in beta', x: 2100, y: 600 });
  const [only] = JSON.parse((await cli(['comment', 'list', '--frame', 'Beta'])).stdout);
  assert.deepEqual(only.at, { x: 100, y: 100 });
});

await check('query --frame filters on frame-relative coordinates', async () => {
  await reset([frame('b', 'Beta', 2000, 500), { id: 'box', type: 'rectangle', x: 2300, y: 550, width: 100, height: 60, frameId: 'b' }]);
  const hit = JSON.parse((await cli(['query', '--frame', 'Beta', '--filter', 'x=300'])).stdout);
  assert.deepEqual(hit.map(e => e.id), ['box']);
  assert.deepEqual(JSON.parse((await cli(['query', '--frame', 'Beta', '--filter', 'x=2300'])).stdout), []);
});

await check('frame coordinates cannot be negative, so the origin stays at the top-left', async () => {
  await reset([frame('a', 'Alpha', 1000, 1000), { id: 'r', type: 'rectangle', x: 1100, y: 1100, width: 50, height: 50, frameId: 'a' }]);
  for (const args of [['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":-10,"y":5,"width":20,"height":20}'],
    ['update', 'r', '--frame', 'Alpha', '--set', '{"y":-1}']]) {
    const result = await cli(args);
    assert.equal(result.code, 1, args.join(' '));
    assert.match(result.stderr, /relative to the top-left corner of frame "Alpha", which is \(0, 0\)/);
  }
  assert.deepEqual((await live()).map(e => e.id).sort(), ['a', 'r'], 'nothing was created');
  assert.equal((await live()).find(e => e.id === 'a').x, 1000);
});

await check('update, get and query with --frame read and write frame-relative positions', async () => {
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 2000, 500),
    { id: 'in-b', type: 'rectangle', x: 2100, y: 600, width: 100, height: 60, frameId: 'b' },
    { id: 'far-b', type: 'rectangle', x: 2600, y: 900, width: 100, height: 60, frameId: 'b' },
    { id: 'in-a', type: 'rectangle', x: 10, y: 10, width: 50, height: 50, frameId: 'a' }]);
  const got = JSON.parse((await cli(['get', 'in-b', '--frame', 'Beta'])).stdout);
  assert.deepEqual([got.x, got.y], [100, 100]);

  const moved = JSON.parse((await cli(['update', 'in-b', '--frame', 'Beta', '--set', '{"x":300,"y":50}'])).stdout).element;
  assert.deepEqual([moved.x, moved.y], [300, 50], 'the answer is in frame space too');
  const stored = (await live()).find(e => e.id === 'in-b');
  assert.deepEqual([stored.x, stored.y], [2300, 550], 'stored as canvas coordinates');

  const near = JSON.parse((await cli(['query', '--frame', 'Beta', '--bbox', '0,0,400,200'])).stdout);
  assert.deepEqual(near.map(e => [e.id, e.x, e.y]), [['in-b', 300, 50]], 'a frame-relative box, frame-relative results');
  const all = JSON.parse((await cli(['query', '--frame', 'Beta', '--type', 'rectangle'])).stdout);
  assert.deepEqual(all.map(e => e.id).sort(), ['far-b', 'in-b']);

  assert.equal((await cli(['update', 'in-a', '--frame', 'Beta', '--set', '{"x":1}'])).code, 1, 'an element of another frame');

  const plain = JSON.parse((await cli(['get', 'in-b'])).stdout);
  assert.deepEqual([plain.x, plain.y], [2300, 550], 'without --frame nothing is translated');
});

await check('what describe --frame prints can be fed straight back to update --frame', async () => {
  await reset([frame('b', 'Beta', 2000, 500), { id: 'box', type: 'rectangle', x: 2123, y: 677, width: 100, height: 60, frameId: 'b' }]);
  assert.match((await cli(['describe', '--frame', 'Beta'])).stdout, /at \(123, 177\)/);
  const { x, y } = JSON.parse((await cli(['get', 'box', '--frame', 'Beta'])).stdout);
  await cli(['update', 'box', '--frame', 'Beta', '--set', JSON.stringify({ x, y })]);
  const after = (await live()).find(e => e.id === 'box');
  assert.deepEqual([after.x, after.y], [2123, 677]);
});

await check('apply --frame creates and updates in frame space, and grows the frame', async () => {
  await reset([frame('b', 'Beta', 2000, 500), { id: 'old', type: 'rectangle', x: 2010, y: 510, width: 40, height: 40, frameId: 'b' }]);
  const patchPath = join(tmpdir(), `frame-patch-${process.pid}.json`);
  writeFileSync(patchPath, JSON.stringify({
    create: [{ type: 'rectangle', x: 900, y: 450, width: 200, height: 100 }],
    update: [{ id: 'old', x: 5, y: 6 }]
  }));
  const out = JSON.parse((await cli(['apply', '--frame', 'Beta', patchPath])).stdout);
  rmSync(patchPath, { force: true });
  assert.equal(out.created, 1);
  assert.equal(out.updated, 1);
  assert.ok(out.frameGrew, 'a shape reaching past the frame grows it');
  const all = await live();
  assert.deepEqual([all.find(e => e.id === 'old').x, all.find(e => e.id === 'old').y], [2005, 506]);
  const made = all.find(e => e.id === out.elements[0].id);
  assert.deepEqual([made.x, made.y, made.frameId], [2900, 950, 'b']);
});

await check('frames fill a row of three, then the next row', async () => {
  await reset();
  for (const name of ['1', '2', '3', '4', '5']) await cli(['frame', 'add', name]);
  const placed = JSON.parse((await cli(['frame', 'list'])).stdout).map(p => [p.canvasX, p.canvasY]);
  assert.deepEqual(placed, [[0, 0], [1780, 0], [3560, 0], [0, 1180], [1780, 1180]]);
});

await check('a frame that grows moves the frames beside and below it, with everything on them', async () => {
  const joined = { id: 'across', type: 'arrow', x: 100, y: 50, points: [[0, 0], [900, 0]], startBinding: { elementId: 'a1' }, endBinding: { elementId: 'b1' } };
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 980, 0), frame('c', 'Below', 0, 680),
    boxOn('a1', 0, { frameId: 'a', y: 20 }), boxOn('b1', 1000, { frameId: 'b', y: 20 }), boxOn('c1', 40, { frameId: 'c', y: 700 }), joined]);
  const pin = async (body) => (await call('/api/comments', 'POST', { text: 'hm', ...body })).body.comment.id;
  const onShape = await pin({ anchorElementId: 'b1' });
  const inside = await pin({ x: 1100, y: 300 });

  const wide = JSON.parse((await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":700,"y":50,"width":600,"height":100}'])).stdout).frameGrew;
  assert.deepEqual(wide.shifted, [{ frame: 'Beta', dx: 548, dy: 0 }]);
  assert.equal(wide.overlaps, undefined);
  assert.match(wide.note, /"Beta" right by 548/);
  let now = await byId();
  assert.deepEqual([now.get('b').x, now.get('b1').x, now.get('c').x, now.get('c1').x, now.get('a1').x], [1528, 1548, 0, 40, 0]);
  const [arrow] = [now.get('across')];
  assert.ok(Math.abs(arrow.x + arrow.points.at(-1)[0] - 1548) < 20, `the arrow across still reaches its shape: ${arrow.x + arrow.points.at(-1)[0]}`);
  assert.equal(arrow.x, 100);
  const pins = new Map((await call('/api/comments')).body.comments.map(c => [c.id, c]));
  assert.equal(pins.get(inside).x, 1648);
  assert.equal(pins.get(onShape).x, 1648);

  const tall = JSON.parse((await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":0,"y":400,"width":100,"height":400}'])).stdout).frameGrew;
  assert.deepEqual(tall.shifted, [{ frame: 'Below', dx: 0, dy: 348 }]);
  now = await byId();
  assert.deepEqual([now.get('c').y, now.get('c1').y, now.get('b').y], [1028, 1048, 0]);
  assert.equal(JSON.parse((await cli(['frame', 'list'])).stdout).some(p => p.overlaps), false);
});

await check('a free end of an arrow goes with the frame the arrow is on, and with no other', async () => {
  const arrow = (id, frameId, x, y, extra) => ({ id, type: 'arrow', x, y, points: [[0, 0], [100, 0]], frameId, ...extra });
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 980, 0), boxOn('a1', 0, { frameId: 'a' }), boxOn('b1', 1000, { frameId: 'b' }),
    // On the frame that moves: one end on the shape of the one that stays, one free.
    arrow('tail', 'b', 1200, 400, { startBinding: { elementId: 'a1' } }),
    arrow('loose', null, 100, 300, { endBinding: { elementId: 'b1' } }),
    arrow('plain', 'b', 1100, 450, {})]);
  assert.equal((await call('/api/frames/move', 'POST', { moves: [{ id: 'b', dx: 500, dy: 0 }] })).status, 200);
  const now = await byId();
  const ends = id => { const e = now.get(id); return [e.x, e.x + e.points.at(-1)[0]]; };
  assert.equal(ends('tail')[1], 1800, 'the free end went with its frame');
  assert.equal(ends('tail')[0], 1200, 'the end on a shape that stayed did not');
  assert.equal(ends('loose')[0], 100, 'a free end on no frame stays');
  assert.equal(ends('loose')[1], 700, 'and its other end follows its shape');
  assert.deepEqual(ends('plain'), [1600, 1700]);
});

await check('a frame that already overlapped stays where it is, and the overlap is still reported', async () => {
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 700, 100)]);
  const hit = await cli(['add', '--frame', 'Alpha', '--one', '{"type":"rectangle","x":700,"y":50,"width":600,"height":100}']);
  const grew = JSON.parse(hit.stdout).frameGrew;
  assert.equal(grew.shifted, undefined);
  assert.deepEqual(grew.overlaps, ['Beta']);
  assert.match(grew.warning, /grew over "Beta" and now covers part of it/);
  assert.match(hit.stderr, /warning: frame "Alpha" now overlaps "Beta"/);
  const flagged = JSON.parse((await cli(['frame', 'list'])).stdout).map(p => [p.name, p.overlaps]);
  assert.deepEqual(flagged, [['Alpha', ['Beta']], ['Beta', ['Alpha']]]);
});

await check('add --frame makes coordinates frame-relative and attaches the elements to the frame', async () => {
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 1200, 100)]);
  const out = JSON.parse((await cli(['add', '--frame', 'beta', '--one', '{"type":"rectangle","x":50,"y":60,"width":100,"height":40}'])).stdout);
  const el = out.elements[0];
  assert.deepEqual([el.x, el.y, el.frameId], [1250, 160, 'b']);
  assert.equal((await cli(['add', '--frame', 'nope', '--one', '{"type":"rectangle","x":0,"y":0}'])).code, 1);
});

await check('describe --frame lists only that frame, and plain describe says what is on no frame', async () => {
  await reset([frame('a', 'Alpha', 0, 0), { id: 'ta', type: 'text', x: 20, y: 20, text: 'only in alpha', frameId: 'a', width: 100, height: 20 },
    frame('b', 'Beta', 1200, 0), { id: 'tb', type: 'text', x: 1220, y: 20, text: 'only in beta', frameId: 'b', width: 100, height: 20 },
    { id: 'tl', type: 'text', x: 5000, y: 5000, text: 'loose text', width: 80, height: 20 }]);
  const scoped = (await cli(['describe', '--frame', 'Alpha'])).stdout;
  assert.match(scoped, /^Frame "Alpha", 800x500\. Positions are relative to the frame's top-left corner, which is \(0, 0\)/);
  assert.match((await cli(['describe', '--frame', 'Beta'])).stdout, /at \(20, 20\)/, 'Beta starts at 1200, so a text at 1220 is at 20');
  assert.ok(scoped.includes('only in alpha') && !scoped.includes('only in beta') && !scoped.includes('loose text'));
  const whole = (await cli(['describe'])).stdout;
  assert.match(whole, /2 frame\(s\): "Alpha", "Beta"\. 1 element\(s\) are on no frame/);
});

await check('screenshot --frame renders that frame to a PNG', async () => {
  await reset([frame('a', 'Alpha', 0, 0), { id: 'ra', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, frameId: 'a', backgroundColor: '#a5d8ff', fillStyle: 'solid' }]);
  const out = join(tmpdir(), `frame-shot-${process.pid}.png`);
  const result = await cli(['screenshot', '--frame', 'Alpha', '--out', out]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual([...readFileSync(out).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  rmSync(out, { force: true });
  const byId = await cli(['screenshot', '--frame', 'a', '--out', out]);
  assert.equal(byId.code, 0, 'an id works as well as a name');
  rmSync(out, { force: true });
  const unknown = await cli(['screenshot', '--frame', 'Nope']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /No frame "Nope"/);
});

await check('comment list --frame keeps only the comments inside that frame', async () => {
  await reset([frame('a', 'Alpha', 0, 0), frame('b', 'Beta', 1200, 0)]);
  await call('/api/comments', 'POST', { text: 'in alpha', x: 100, y: 100 });
  await call('/api/comments', 'POST', { text: 'in beta', x: 1300, y: 100 });
  const alpha = JSON.parse((await cli(['comment', 'list', '--frame', 'Alpha'])).stdout);
  assert.deepEqual(alpha.map(c => c.messages[0].text), ['in alpha']);
  const frames = JSON.parse((await cli(['frame', 'list'])).stdout);
  assert.deepEqual(frames.map(p => [p.name, p.openComments]), [['Alpha', 1], ['Beta', 1]]);
});

await check('frame delete removes the frame and its shapes, and leaves other frames alone', async () => {
  await reset([frame('a', 'Alpha', 0, 0), { id: 'ra', type: 'rectangle', x: 10, y: 10, width: 50, height: 50, frameId: 'a' },
    frame('b', 'Beta', 1200, 0), { id: 'rb', type: 'rectangle', x: 1210, y: 10, width: 50, height: 50, frameId: 'b' }]);
  const out = JSON.parse((await cli(['frame', 'delete', 'alpha'])).stdout);
  assert.deepEqual([out.deleted, out.elements], ['Alpha', 1]);
  assert.deepEqual((await live()).map(e => e.id).sort(), ['b', 'rb']);
});

await check('MCP: a frame name longer than 24 characters is refused with a message, and 24 is fine', async () => {
  await reset([frame('a', 'Alpha', 0, 0)]);
  const refused = await mcp('add_frame', { name: 'x'.repeat(25) });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /at most 24 characters/);
  assert.equal((await mcp('add_frame', { name: 'y'.repeat(24) })).isError, false);
});

await check('MCP: list, add and reorder frames', async () => {
  await reset([frame('a', 'Alpha', 0, 0), { id: 'ra', type: 'rectangle', x: 10, y: 10, width: 50, height: 50, frameId: 'a' }]);
  const added = (await mcp('add_frame', { name: 'Beta' })).json().frame;
  assert.deepEqual([added.name, added.position], ['Beta', 2]);
  assert.deepEqual((await mcp('reorder_frame', { frame: 'Beta', position: 1 })).json().order, ['Beta', 'Alpha']);
  const listed = (await mcp('list_frames')).json();
  assert.deepEqual(listed.map(f => [f.name, f.position, f.elements]), [['Beta', 1, 0], ['Alpha', 2, 1]]);
  assert.equal((await mcp('reorder_frame', { frame: 'Alpha', position: 9 })).isError, true);
  await assert.rejects(mcp('delete_frame', { frame: 'Alpha' }), /not found/, 'deleting a frame is not an MCP tool');
});

await check('MCP: batch_create_elements and describe_scene with a frame are frame-relative', async () => {
  await reset([frame('b', 'Beta', 2000, 500)]);
  const batch = await mcp('batch_create_elements', { frame: 'Beta', elements: [{ id: 'm', type: 'rectangle', x: 100, y: 100, width: 900, height: 80 }] });
  const made = JSON.parse(batch.text.slice(batch.text.indexOf('{'), batch.text.lastIndexOf('}') + 1));
  assert.deepEqual([made.syncedToCanvas, made.count, made.frameGrew.frame], [true, 1, 'Beta'], 'same result shape as without a frame');
  assert.deepEqual([(await live()).find(e => e.id === 'm').x, (await live()).find(e => e.id === 'm').frameId], [2100, 'b']);
  assert.match((await mcp('describe_scene', { frame: 'Beta' })).text, /\[m\] rectangle \| at \(100, 100\)/);
  assert.equal((await mcp('batch_create_elements', { frame: 'Beta', elements: [{ type: 'rectangle', x: -4, y: 0 }] })).isError, true);
  assert.equal((await mcp('describe_scene', { frame: 'Nope' })).isError, true);
});

await check('MCP: update_element, get_element and query_elements take a frame', async () => {
  await reset([frame('b', 'Beta', 2000, 500), { id: 'box', type: 'rectangle', x: 2100, y: 600, width: 100, height: 60, frameId: 'b' }]);
  const got = (await mcp('get_element', { id: 'box', frame: 'Beta' })).json();
  assert.deepEqual([got.x, got.y], [100, 100]);
  const hit = (await mcp('query_elements', { frame: 'Beta', filter: { x: 100 } })).json();
  assert.deepEqual(hit.map(e => e.id), ['box'], 'filters see frame-relative positions');
  const moved = await mcp('update_element', { id: 'box', frame: 'Beta', x: 900 });
  assert.match(moved.text, /frameGrew/);
  assert.equal((await live()).find(e => e.id === 'box').x, 2900);
  assert.equal((await mcp('update_element', { id: 'box', frame: 'Beta', x: -5 })).isError, true, 'negative frame positions are refused');
});

await check('a position that takes a shape off its frame is warned about, by the tools and the CLI', async () => {
  await reset([frame('far', 'Far', 6000, -80), { id: 'repo', type: 'rectangle', x: 6100, y: 0, width: 200, height: 80, frameId: 'far' }]);
  const warned = /repo is now outside the frame .{0,2}Far.*canvas coordinates unless/;
  assert.match((await mcp('update_element', { id: 'repo', x: 100 })).text, warned);
  assert.doesNotMatch((await mcp('update_element', { id: 'repo', x: 100, frame: 'Far' })).text, /warning/);
  assert.match((await mcp('move_elements', { ids: ['repo'], dx: -5000 })).text, warned);
  assert.doesNotMatch((await mcp('move_elements', { ids: ['repo'], dx: 5000 })).text, /warning/);
  assert.match((await cli(['arrange', 'move', '--ids', 'repo', '--dy', '9000'])).stdout, warned);
  assert.match((await cli(['update', 'repo', '--set', '{"y":0}'])).stdout, /"success": true/);
  assert.match((await cli(['update', 'repo', '--set', '{"x":0}'])).stdout, warned);
  await reset([frame('far', 'Far', 6000, -80), frame('near', 'Near', 0, 0), { id: 'repo', type: 'rectangle', x: 6100, y: 0, width: 200, height: 80, frameId: 'far' }]);
  assert.doesNotMatch((await cli(['update', 'repo', '--set', '{"x":100,"frameId":"near"}'])).stdout, /warning/);
});

await check('the frame element is read and resized when its own frame is passed too', async () => {
  await reset([frame('wide', 'Wide', 100, 50), frame('next', 'Next', 1200, 50)]);
  const read = (await mcp('get_element', { id: 'wide', frame: 'Wide' })).json();
  assert.deepEqual([read.x, read.y], [100, 50]);
  assert.match(read.note, /is the frame .{0,2}Wide.{0,2} itself.*canvas coordinates/);
  assert.match((await mcp('update_element', { id: 'wide', frame: 'Wide', width: 1500 })).text, /canvas coordinates. It now overlaps .{0,2}Next/);
  assert.doesNotMatch((await mcp('update_element', { id: 'wide', frame: 'Wide', width: 600 })).text, /overlaps/);
  assert.equal((await live()).find(e => e.id === 'wide').width, 600);
  for (const change of [{ x: 0 }, { y: 0, width: 900 }]) assert.match((await mcp('update_element', { id: 'wide', frame: 'Wide', ...change })).text, /only its width and height.*Leave out/);
  assert.equal((await cli(['update', 'wide', '--frame', 'Wide', '--set', '{"x":0}'])).code, 1);
  const kept = (await live()).find(e => e.id === 'wide');
  assert.deepEqual([kept.x, kept.y, kept.width], [100, 50, 600], 'a refused change changes nothing');
  assert.match((await cli(['update', 'wide', '--frame', 'Wide', '--set', '{"width":1500}'])).stdout, /It now overlaps .{0,2}Next/);
  await cli(['update', 'wide', '--set', '{"width":600}']);
  assert.match((await cli(['update', 'wide', '--frame', 'Wide', '--set', '{"height":300}'])).stdout, /is the frame/);
  assert.match((await cli(['get', 'wide', '--frame', 'Wide'])).stdout, /"height": 300[\s\S]*is the frame/);
});

await check('MCP: comments can be listed, added, replied to, resolved and reopened', async () => {
  await reset([frame('b', 'Beta', 2000, 500), { id: 'box', type: 'rectangle', x: 2100, y: 600, width: 100, height: 60, frameId: 'b' }]);
  assert.equal((await mcp('add_comment', { text: 'half a point', x: 5 })).isError, true, 'x without y is refused');
  const added = (await mcp('add_comment', { text: 'is this right?', elementId: 'box' })).json();
  assert.ok(added.id, 'the tool returns the comment');
  const open = (await mcp('list_comments', { status: 'open', frame: 'Beta' })).json();
  const canvas = (await mcp('list_comments', { status: 'open' })).json();
  assert.deepEqual([open.length, open[0].element.id], [1, 'box']);
  assert.deepEqual(open[0].at, { x: canvas[0].at.x - 2000, y: canvas[0].at.y - 500 }, 'relative to the frame, not the canvas');
  await mcp('reply_to_comment', { id: added.id, text: 'checking' });
  assert.equal((await mcp('resolve_comments', { ids: [added.id], note: 'fixed' })).json().resolved[0], added.id);
  assert.equal((await mcp('list_comments', { status: 'open' })).json().length, 0);
  assert.equal((await mcp('list_comments', { status: 'resolved' })).json().length, 1);
  await mcp('reopen_comment', { id: added.id });
  assert.equal((await mcp('list_comments', { status: 'open' })).json().length, 1);
});

await check('frame errors: unknown and ambiguous names, and usage', async () => {
  await reset([frame('a', 'Same', 0, 0), frame('b', 'Same', 1200, 0)]);
  const unknown = await cli(['frame', 'delete', 'Missing']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /No frame "Missing"\. Frames: "Same", "Same"/);
  const ambiguous = await cli(['describe', '--frame', 'same']);
  assert.equal(ambiguous.code, 1);
  assert.match(ambiguous.stderr, /Several frames are named/);
  assert.equal((await cli(['describe', '--frame', 'b'])).code, 0, 'an id still works');
  for (const args of [['frame'], ['frame', 'bogus'], ['frame', 'add'], ['frame', 'delete'], ['frame', 'add', 'X', '--width', '0'], ['frame', 'move'], ['frame', 'move', 'Same'], ['frame', 'move', 'Same', '0']]) {
    assert.equal((await cli(args)).code, 2, args.join(' '));
  }
});

await check('values no drawing can use are refused, and a stored one does not block other edits', async () => {
  await reset([{ id: 'old', type: 'rectangle', x: 1e9, y: 0, width: 10, height: 10, opacity: 500 }]);
  const box = { type: 'rectangle', x: 0, y: 0 };
  for (const bad of [{ x: 1e9 }, { width: 1e9 }, { opacity: 500 }, { strokeWidth: -3 }, { strokeStyle: 'wavy' }, { fontSize: -1 }]) {
    const made = await call('/api/elements', 'POST', { ...box, ...bad });
    assert.equal(made.status, 400, JSON.stringify(bad));
    assert.match(made.body.error, new RegExp(Object.keys(bad)[0]));
  }
  assert.equal((await call('/api/elements/old', 'PUT', { x: 1e9, opacity: 500, strokeColor: 'red' })).status, 200);
  assert.equal((await call('/api/elements/old', 'PUT', { y: -1e9 })).status, 400);
  const added = (await mcp('add_frame', { name: 'Near' })).json().frame;
  assert.ok(Math.abs(added.canvasX) < 1e6, 'a far element does not drag a new frame out to it');
});

await check('evidence that cannot be read is refused with the shape expected', async () => {
  await reset([{ id: 'old', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, customData: { evidence: 'stored before' } }]);
  for (const evidence of ['just a string', [{ path: 'a.ts', line: 3 }]]) {
    const made = await call('/api/elements', 'POST', { type: 'rectangle', x: 0, y: 0, customData: { evidence } });
    assert.equal(made.status, 400);
    assert.match(made.body.error, /Expected \{grade/);
  }
  assert.equal((await call('/api/elements/old', 'PUT', { customData: { evidence: { grade: 'cited' } } })).status, 400);
  assert.equal((await call('/api/elements/old', 'PUT', { customData: { evidence: 'stored before', note: 'x' } })).status, 200);
});

await check('a blank frame name is refused and the given one is trimmed', async () => {
  await reset();
  const blank = await mcp('add_frame', { name: '   ' });
  assert.equal(blank.isError, true);
  assert.match(blank.text, /blank/);
  assert.equal((await mcp('add_frame', { name: '  Intro ' })).json().frame.name, 'Intro');
  assert.equal((await live())[0].name, 'Intro');
});

const twoBoxes = () => reset([frame('f', 'Flow', 0, 0), boxOn('a', 40, { frameId: 'f' }), boxOn('b', 300, { frameId: 'f' }), frame('g', 'Other', 2000, 0), boxOn('c', 2040, { frameId: 'g' })]);
const arrowBetween = (id, from, to, extra = {}) => ({ id, type: 'arrow', x: 0, y: 0, start: { id: from }, end: { id: to }, ...extra });

await check('an arrow between two shapes of one frame is on that frame, however it was made', async () => {
  await twoBoxes();
  assert.equal((await call('/api/elements', 'POST', arrowBetween('ab', 'a', 'b'))).body.element.frameId, 'f');
  await call('/api/elements/batch', 'POST', { elements: [arrowBetween('de', 'd', 'e'), boxOn('d', 500, { frameId: 'f' }), boxOn('e', 650, { frameId: 'f' })] });
  await call('/api/elements', 'POST', arrowBetween('across', 'a', 'c'));
  let now = await byId();
  assert.equal(now.get('de').frameId, 'f');
  assert.ok(!now.get('across').frameId);
  await call('/api/elements/across', 'PUT', { end: { id: 'b' } });
  assert.equal((await byId()).get('across').frameId, 'f', 'joined to another shape of the frame');

  await call('/api/elements/b', 'PUT', { frameId: 'g', x: 2300 });
  now = await byId();
  assert.ok(!now.get('ab').frameId, 'it leaves a frame its shape has left');
  await call('/api/elements/a', 'PUT', { frameId: 'g', x: 2100 });
  assert.equal((await byId()).get('ab').frameId, 'g', 'and follows both shapes onto the next');
});

await check('an arrow joined elsewhere leaves a frame it no longer belongs to; one only put there stays', async () => {
  const joined = (id, from, to) => ({ id, type: 'arrow', x: 0, y: 0, points: [[0, 0], [10, 0]], frameId: 'f', startBinding: from && { elementId: from }, endBinding: to && { elementId: to } });
  const seed = () => reset([frame('f', 'Flow', 0, 0), boxOn('a', 40, { frameId: 'f' }), boxOn('b', 300, { frameId: 'f' }), boxOn('out', 1200), boxOn('far', 1500),
    joined('ab', 'a', 'b'), joined('pointing', 'a', null)]);
  await seed();
  await call('/api/elements/ab', 'PUT', { strokeColor: '#e03131' });
  await call('/api/elements/pointing', 'PUT', { strokeColor: '#e03131' });
  let now = await byId();
  assert.deepEqual([now.get('ab').frameId, now.get('pointing').frameId], ['f', 'f'], 'restyled, not rebound');
  await call('/api/elements/ab', 'PUT', { start: { id: 'out' }, end: { id: 'far' } });
  assert.ok(!(await byId()).get('ab').frameId, 'rebound through the API');
  await seed();
  await call('/api/elements/ab', 'PUT', { startBinding: { elementId: 'out' } });
  assert.ok(!(await byId()).get('ab').frameId, 'rebound by its binding alone');

  await seed();
  const saved = async (id, change) => {
    const element = { ...(await byId()).get(id), ...change };
    await call('/api/elements/sync', 'POST', { changes: { upserts: [{ element: { ...element, version: (element.version ?? 1) + 1 } }], deletes: [] } });
  };
  await saved('pointing', { strokeColor: '#1971c2' });
  await saved('ab', { startBinding: { elementId: 'out' }, endBinding: { elementId: 'far' } });
  now = await byId();
  assert.deepEqual([now.get('ab').frameId ?? null, now.get('pointing').frameId], [null, 'f']);
  await cli(['frame', 'delete', 'Flow']);
  assert.ok((await byId()).has('ab'));
});

await check('frame delete takes the arrows that only joined its shapes and resolves their comments', async () => {
  // A replaced scene is stored as it is, as an older canvas was: the arrows say no frame.
  const joined = (id, from, to) => ({ id, type: 'arrow', x: 0, y: 0, points: [[0, 0], [10, 0]], startBinding: { elementId: from }, endBinding: { elementId: to } });
  await reset([frame('f', 'Flow', 0, 0), boxOn('a', 40, { frameId: 'f' }), boxOn('b', 300, { frameId: 'f' }), boxOn('out', 1200),
    joined('ab', 'a', 'b'), joined('aout', 'a', 'out')]);
  const pin = async (body) => (await call('/api/comments', 'POST', { text: 'hm', ...body })).body.comment.id;
  const onShape = await pin({ anchorElementId: 'a' });
  const onArrow = await pin({ anchorElementId: 'ab' });
  const inside = await pin({ x: 200, y: 400 });
  const outside = await pin({ anchorElementId: 'out' });
  assert.ok(!(await byId()).get('ab').frameId);

  const deleted = JSON.parse((await cli(['frame', 'delete', 'Flow'])).stdout);
  assert.deepEqual([deleted.elements, deleted.resolvedComments], [3, 3]);
  assert.deepEqual([...(await byId()).keys()].sort(), ['aout', 'out']);
  const status = new Map((await call('/api/comments')).body.comments.map(c => [c.id, c.status]));
  assert.deepEqual([onShape, onArrow, inside, outside].map(id => status.get(id)), ['resolved', 'resolved', 'resolved', 'open']);
});

server.kill('SIGTERM');
if (failures.length) { process.stdout.write(`\n${failures.length} failed\n`); process.exit(1); }
process.stdout.write('\nall frame checks passed\n');
