#!/usr/bin/env node
// An arrow that means a whole table joins its title row, however it was drawn; and deleting an arrow leaves no shape listing it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/free-port.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 6).join('\n     ')}`);
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const child = spawn('node', [join(root, 'dist', 'server.js')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', EXPRESS_SERVER_URL: base, ENABLE_CANVAS_SYNC: 'true' }, stdio: 'ignore' });
const tool = async (name, args) => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const result = JSON.parse((await res.text()).split('\n').find(l => l.startsWith('data: ')).slice(6)).result;
  if (result.isError) throw new Error(result.content[0].text);
  const text = result.content[0].text;
  return text.includes('{') ? JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) : text;
};
const scene = async () => (await (await fetch(`${base}/api/elements`)).json()).elements.filter(e => !e.isDeleted);
const clear = () => fetch(`${base}/api/elements/clear`, { method: 'DELETE' });
const send = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  assert.ok(res.ok, `${method} ${path}: ${res.status}`);
  return res.json();
};

const rows = (...names) => names.map(name => ({ name, value: 'uuid' }));
const table = (id, ...names) => ({ id, kind: 'table', label: id, rows: rows('id', ...names) });
const schema = {
  nodes: [table('users', 'email'), table('orders', 'user_id', 'total'), table('items', 'order_id'), table('logs', 'user_id')],
  edges: [{ from: 'users', to: 'orders', cardinality: { from: 'one', to: 'zero-or-many' } }, { from: 'orders', to: 'items' }, { from: 'users', to: 'logs' }]
};

const header = (all, id) => all.find(e => e.customData?.intent?.part === 'header' && e.customData.intent.id === id);
const ends = a => [a.startBinding?.elementId ?? a.start?.id, a.endBinding?.elementId ?? a.end?.id];
// Both ends of every arrow are on the title row of a table (or on a row, for a column), at its outline.
function onTitles(all, arrows = all.filter(e => e.type === 'arrow')) {
  const byId = new Map(all.map(e => [e.id, e]));
  assert.ok(arrows.length);
  for (const arrow of arrows) {
    const tips = [[arrow.x, arrow.y], [arrow.x + arrow.points.at(-1)[0], arrow.y + arrow.points.at(-1)[1]]];
    ends(arrow).forEach((id, i) => {
      const shape = byId.get(id);
      assert.ok(['header', 'row'].includes(shape?.customData?.intent?.part), `${arrow.id} joins ${id}`);
      const [x, y] = tips[i];
      assert.ok(x >= shape.x - 12 && x <= shape.x + shape.width + 12 && y >= shape.y - 12 && y <= shape.y + shape.height + 0.5, `${arrow.id} ends at ${x},${y}, off ${id} (${shape.x},${shape.y} ${shape.width}x${shape.height})`);
    });
  }
}

try {
  const deadline = Date.now() + 20000;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline || child.exitCode !== null) throw new Error('the server did not start');
    await new Promise(r => setTimeout(r, 100));
  }

  await check('layout_diagram joins whole-table edges to the title rows, and they are read back table to table', async () => {
    await clear();
    const result = await tool('layout_diagram', schema);
    assert.deepEqual(result.issues ?? [], []);
    onTitles(await scene());
    const extracted = await tool('extract_diagram', {});
    assert.deepEqual(extracted.edges.map(e => [e.from, e.to, e.fromColumn, e.toColumn]).sort(), [['orders', 'items', undefined, undefined], ['users', 'logs', undefined, undefined], ['users', 'orders', undefined, undefined]]);
    assert.deepEqual(extracted.warnings, []);
  });

  await check('a column edge stays on its rows, its other end on the title row when it names no column', async () => {
    await clear();
    await tool('layout_diagram', { nodes: schema.nodes, edges: [{ from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id' }, { from: 'items', to: 'orders', fromColumn: 'order_id' }] });
    const all = await scene();
    onTitles(all);
    const parts = all.filter(e => e.type === 'arrow').map(a => ends(a).map(id => all.find(e => e.id === id).customData.intent.part));
    assert.deepEqual(parts, [['row', 'row'], ['row', 'header']]);
  });

  await check('a Mermaid ER diagram is drawn with its relationships on the title rows', async () => {
    await clear();
    await tool('create_from_mermaid', { mermaidDiagram: 'erDiagram\n  CUSTOMER {\n    int id PK\n  }\n  ORDER {\n    int id PK\n    int customer_id FK\n  }\n  CUSTOMER ||--o{ ORDER : places' });
    onTitles(await scene());
    assert.equal((await tool('extract_diagram', {})).type, 'er');
  });

  await check('update_diagram joins a new arrow to the title rows, of old tables and new ones', async () => {
    await clear();
    await tool('layout_diagram', schema);
    await tool('update_diagram', { add: { nodes: [table('audit', 'order_id')], edges: [{ from: 'orders', to: 'audit' }, { from: 'items', to: 'logs' }] } });
    const all = await scene();
    onTitles(all);
    assert.equal((await tool('extract_diagram', {})).edges.length, 5);
  });

  await check('an arrow bound by hand to a table id goes to its title row, turned at right angles if straight would cross the rows', async () => {
    await clear();
    await tool('layout_diagram', { nodes: [table('a', 'x', 'y'), table('b', 'x', 'y')], edges: [], direction: 'down' });
    const placed = await scene();
    const [top, low] = ['a', 'b'].map(id => placed.find(e => e.id === id));
    await tool('move_elements', { ids: ['b'], dx: top.x - low.x, dy: top.y + top.height + 120 - low.y });
    const created = await tool('batch_create_elements', { elements: [{ id: 'hand', type: 'arrow', x: 0, y: 0, startElementId: 'a', endElementId: 'b' }] });
    assert.ok(created);
    const all = await scene();
    const arrow = all.find(e => e.id === 'hand');
    assert.deepEqual(ends(arrow), [header(all, 'a').id, header(all, 'b').id]);
    assert.equal(arrow.elbowed, true);
    onTitles(all, [arrow]);
    // One that says it is straight is left as asked.
    await tool('batch_create_elements', { elements: [{ id: 'straight', type: 'arrow', x: 0, y: 0, startElementId: 'a', endElementId: 'b', elbowed: false }] });
    const kept = (await scene()).find(e => e.id === 'straight');
    assert.equal(ends(kept).includes('a') || ends(kept).includes('b'), true);
  });

  await check('route_arrows moves an arrow drawn on a table\'s card to its title row, in both lists', async () => {
    await clear();
    await tool('layout_diagram', { nodes: [table('a', 'x'), table('b', 'x')], edges: [], direction: 'down' });
    const all = await scene();
    const [a, b] = ['a', 'b'].map(id => all.find(e => e.id === id));
    await send('POST', '/api/elements/sync', { elements: [
      ...all.map(e => (e.id === 'a' || e.id === 'b' ? { ...e, boundElements: [{ type: 'arrow', id: 'old' }] } : e)),
      { id: 'old', type: 'arrow', x: a.x + 20, y: a.y + a.height, width: 0, height: b.y - a.y - a.height, points: [[0, 0], [0, b.y - a.y - a.height]], elbowed: true, startBinding: { elementId: 'a', focus: 0, gap: 0 }, endBinding: { elementId: 'b', focus: 0, gap: 0 } }
    ] });
    assert.deepEqual((await tool('route_arrows', {})).skipped, []);
    const after = await scene();
    const arrow = after.find(e => e.id === 'old');
    assert.deepEqual(ends(arrow), [header(after, 'a').id, header(after, 'b').id]);
    onTitles(after, [arrow]);
    for (const id of ['a', 'b']) {
      assert.deepEqual(after.find(e => e.id === id).boundElements, []);
      assert.deepEqual(header(after, id).boundElements, [{ type: 'arrow', id: 'old' }]);
    }
    assert.deepEqual((await tool('check_layout', {})).issues.filter(i => i.kind === 'broken-binding'), []);
  });

  await check('deleting arrows takes them off the lists of the card, title and rows, and check_layout finds nothing broken', async () => {
    await clear();
    await tool('layout_diagram', schema);
    const all = await scene();
    const arrows = all.filter(e => e.type === 'arrow');
    // As the editor saves them: each shape lists its arrows, and here the cards do too.
    await send('POST', '/api/elements/sync', { elements: all.map(e => {
      const listed = arrows.filter(a => ends(a).includes(e.id) || ends(a).some(id => all.find(s => s.id === id).customData.intent.id === e.id));
      return listed.length ? { ...e, boundElements: listed.map(a => ({ type: 'arrow', id: a.id })) } : e;
    }) });
    await tool('delete_elements', { ids: arrows.map(a => a.id) });
    const after = await scene();
    assert.deepEqual(after.filter(e => e.boundElements?.some(b => b.type === 'arrow')).map(e => e.id), []);
    assert.deepEqual((await tool('check_layout', {})).issues.filter(i => i.kind === 'broken-binding'), []);
  });

  const box = (id, x, more = {}) => ({ id, type: 'rectangle', x, y: 0, width: 100, height: 60, ...more });
  const link = { id: 'link', type: 'arrow', x: 100, y: 30, width: 100, height: 0, points: [[0, 0], [100, 0]], startBinding: { elementId: 'l', focus: 0, gap: 0 }, endBinding: { elementId: 'r', focus: 0, gap: 0 } };
  const listedOn = async id => (await scene()).find(e => e.id === id).boundElements;
  const joined = async () => {
    await clear();
    const boundElements = [{ type: 'arrow', id: 'link' }];
    await send('POST', '/api/elements/sync', { elements: [box('l', 0, { boundElements }), box('r', 200, { boundElements }), link] });
  };
  const apply = patch => spawnSync('node', [join(root, 'dist', 'bin.js'), 'apply', '-'], { env: { ...process.env, EXPRESS_SERVER_URL: base, DAIGRAM_NO_AUTOSTART: '1' }, input: JSON.stringify(patch), encoding: 'utf8' });
  const whole = async () => {
    for (const id of ['l', 'r']) assert.deepEqual(await listedOn(id), [{ type: 'arrow', id: 'link' }], id);
    assert.deepEqual((await tool('check_layout', {})).issues.filter(i => i.kind === 'broken-binding'), []);
  };

  await check('a patch that deletes an arrow and creates it again leaves both shapes listing it', async () => {
    await joined();
    const run = apply({ delete: ['link'], create: [link] });
    assert.equal(run.status, 0, run.stderr);
    await whole();
  });

  await check('a patch that fails puts the deleted arrow back, listed', async () => {
    await joined();
    assert.notEqual(apply({ delete: ['link'], create: [{ id: 'link', type: 'arrow', x: 0, y: 0, endElementId: 'typo' }] }).status, 0);
    await whole();
  });

  await check('a label or a shape created again under its id is joined up again', async () => {
    await joined();
    await send('POST', '/api/elements/batch', { elements: [{ id: 'name', type: 'text', x: 10, y: 10, text: 'L', containerId: 'l' }] });
    assert.deepEqual(await listedOn('l'), [{ type: 'arrow', id: 'link' }, { id: 'name', type: 'text' }]);
    await send('DELETE', '/api/elements/l');
    await send('POST', '/api/elements/batch', { elements: [box('l', 0)] });
    assert.deepEqual((await listedOn('l')).map(b => b.id).sort(), ['link', 'name']);
  });

  await check('an arrow or label deleted and created again one at a time is listed again', async () => {
    await joined();
    await send('DELETE', '/api/elements/link');
    await send('POST', '/api/elements', link);
    await whole();
    await send('POST', '/api/elements', { id: 'name', type: 'text', x: 10, y: 10, text: 'L', containerId: 'l' });
    await send('DELETE', '/api/elements/name');
    await send('POST', '/api/elements', { id: 'name', type: 'text', x: 10, y: 10, text: 'L', containerId: 'l' });
    assert.deepEqual(await listedOn('l'), [{ type: 'arrow', id: 'link' }, { id: 'name', type: 'text' }]);
  });

  await check('a table joined to itself by hand loops over its title row', async () => {
    await clear();
    await tool('layout_diagram', { nodes: [table('a', 'x')], edges: [] });
    await tool('create_element', { id: 'self', type: 'arrow', x: 0, y: 0, startElementId: 'a', endElementId: 'a' });
    const all = await scene();
    const [arrow, title] = [all.find(e => e.id === 'self'), header(all, 'a')];
    assert.deepEqual(ends(arrow), [title.id, title.id]);
    assert.ok(arrow.width > 20 && arrow.height > 20, `${arrow.width}x${arrow.height}`);
    assert.ok(arrow.points.every(([, y]) => arrow.y + y <= title.y + title.height), 'clear of the rows');
  });

  await check('a list naming an arrow already gone is cleared by an update of the shape', async () => {
    await clear();
    await send('POST', '/api/elements/sync', { elements: [{ id: 's', type: 'rectangle', x: 0, y: 0, width: 100, height: 60, boundElements: [{ type: 'arrow', id: 'gone' }] }] });
    assert.match((await tool('check_layout', {})).issues[0].message, /update_element on s clears it/);
    await tool('update_element', { id: 's', x: 0 });
    assert.deepEqual((await scene())[0].boundElements, []);
  });
} finally {
  child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
