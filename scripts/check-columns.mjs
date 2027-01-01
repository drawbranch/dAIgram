#!/usr/bin/env node
// Column-level references: an edge joins a row of a table, which is then drawn with a shape for each column.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/free-port.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.stack?.split('\n').slice(0, 4).join('\n     ')}`);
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
  return text.includes('{') ? JSON.parse(text.slice(text.indexOf('{'))) : text;
};
const scene = async () => (await (await fetch(`${base}/api/elements`)).json()).elements.filter(e => !e.isDeleted);
const clear = () => fetch(`${base}/api/elements/clear`, { method: 'DELETE' });

const rows = (...list) => list.map(([name, value, marker]) => ({ name, value, ...(marker ? { marker } : {}) }));
const schema = {
  nodes: [
    { id: 'users', kind: 'table', label: 'users', rows: rows(['id', 'uuid', 'PK'], ['email', 'text'], ['manager_id', 'uuid', 'FK']) },
    { id: 'orders', kind: 'table', label: 'orders', rows: rows(['id', 'uuid', 'PK'], ['user_id', 'uuid', 'FK'], ['total', 'numeric']) }
  ],
  edges: [
    { from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id', cardinality: { from: 'zero-or-many', to: 'one' } },
    { from: 'users', to: 'users', fromColumn: 'manager_id', toColumn: 'id', label: 'reports to' },
    { from: 'orders', to: 'users', fromColumn: 'nope', toColumn: 'id', label: 'typo' }
  ]
};

try {
  const deadline = Date.now() + 20000;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline || child.exitCode !== null) throw new Error('the server did not start');
    await new Promise(r => setTimeout(r, 100));
  }

  await check('with a column edge every table is drawn with a shape per column, grouped with its card, and the arrows join the rows', async () => {
    await clear();
    const result = await tool('layout_diagram', schema);
    // The self-reference's loop crosses the other arrow into users.id, which is a note and not an issue; its label is slid off it.
    assert.deepEqual((result.issues ?? []).map(i => i.kind), []);
    assert.match(result.note, /1 arrow crossing\(s\) the layout could not avoid.*do not redraw arrows by hand/);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /"nope" is not a row of the table "orders"/);
    const all = await scene();
    const rowsOf = id => all.filter(e => e.customData?.intent?.part === 'row' && e.customData.intent.id === id);
    assert.deepEqual(rowsOf('users').map(r => r.customData.intent.column), ['id', 'email', 'manager_id']);
    const card = all.find(e => e.id === 'users');
    assert.ok([...rowsOf('users'), all.find(e => e.id === 'users-header')].every(e => e.groupIds[0] === card.groupIds[0]));
    const arrows = all.filter(e => e.type === 'arrow');
    assert.equal(arrows.length, 3);
    const byColumn = (from, to) => arrows.find(a => all.find(e => e.id === a.start.id).customData.intent.column === from && all.find(e => e.id === a.end.id).customData.intent.column === to);
    assert.ok(byColumn('user_id', 'id') && byColumn('manager_id', 'id'));
    const typo = arrows.find(a => a.start.id === 'orders-header' || a.end.id === 'orders-header');
    assert.ok(typo, 'the edge with the unknown column joins the table');
  });

  await check('labels are drawn at the size and in the font their shape asks for', async () => {
    await clear();
    await tool('layout_diagram', schema);
    const { data } = await (await fetch(`${base}/api/export/image`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'svg' }) })).json();
    const texts = (data.startsWith('<') ? data : Buffer.from(data, 'base64').toString('utf8')).split('<text').slice(1);
    const attribute = (text, name) => text.match(new RegExp(`${name}="([^"]*)"`))?.[1];
    assert.deepEqual([...new Set(texts.map(t => attribute(t, 'font-size')))].sort(), ['14px', '16px']);
    assert.ok(texts.some(t => attribute(t, 'font-family').startsWith('Cascadia Code')), 'the rows are monospace');
  });

  await check('tables that all point at one table are laid out with it in the middle and the others on both sides', async () => {
    const hub = { id: 'account', kind: 'table', label: 'account', rows: rows(['id', 'uuid', 'PK'], ['login', 'text']) };
    const spokes = ['session', 'token', 'canvas', 'invite'].map(id => ({ id, kind: 'table', label: id, rows: rows(['id', 'uuid', 'PK'], ['account_id', 'uuid', 'FK']) }));
    const star = { nodes: [hub, ...spokes], edges: spokes.map(({ id }) => ({ from: id, to: 'account', fromColumn: 'account_id', toColumn: 'id' })) };
    const boxes = async () => Object.fromEntries((await scene()).filter(e => e.type === 'rectangle' && e.customData?.intent?.kind === 'table').map(e => [e.id, e]));
    await clear();
    const result = await tool('layout_diagram', star);
    assert.equal(result.issues, undefined);
    const at = await boxes();
    const left = spokes.filter(({ id }) => at[id].x + at[id].width <= at.account.x);
    const right = spokes.filter(({ id }) => at[id].x >= at.account.x + at.account.width);
    assert.equal(left.length + right.length, 4, 'every other table is on one side of it');
    assert.ok(left.length >= 1 && right.length >= 1, 'on both sides');
    assert.ok((await scene()).filter(e => e.type === 'arrow').every(a => a.points.every((p, i, all) => i === 0 || p[0] === all[i - 1][0] || p[1] === all[i - 1][1])), 'every arrow is right-angled');
    await clear();
    await tool('layout_diagram', { ...star, direction: 'down' });
    const down = await boxes();
    assert.ok(spokes.every(({ id }) => down[id].y + down[id].height <= down.account.y || down[id].y >= down.account.y + down.account.height), 'a direction asked for keeps the layers');
    await clear();
    await tool('layout_diagram', { nodes: [...star.nodes, { id: 'extra', kind: 'table', label: 'extra', rows: rows(['id', 'uuid', 'PK']) }], edges: [...star.edges, { from: 'extra', to: 'session' }] });
    const mixed = await boxes();
    assert.ok(spokes.every(({ id }) => mixed[id].y + mixed[id].height <= mixed.account.y), 'tables that do not all point at one table keep the layers');
  });

  await check('a group of tables that all point at one table has it in the middle, with an arrow to another group still drawn', async () => {
    const table = id => ({ id, kind: 'table', label: id, rows: rows(['id', 'uuid', 'PK'], ['account_id', 'uuid', 'FK']) });
    const spokes = ['session', 'token', 'canvas', 'invite'];
    await clear();
    const result = await tool('layout_diagram', {
      nodes: [...['account', ...spokes].map(table), { id: 'meta', kind: 'table', label: 'meta', rows: rows(['name']) }],
      edges: [...spokes.slice(0, 3).map(from => ({ from, to: 'account', fromColumn: 'account_id', toColumn: 'id' })), { from: 'account', to: 'invite', fromColumn: 'id', toColumn: 'account_id' }, { from: 'canvas', to: 'files' }],
      groups: [{ label: 'Postgres', nodes: ['account', ...spokes] }, { id: 'files', label: 'Files', nodes: ['meta'] }]
    });
    assert.equal(result.issues, undefined);
    const at = Object.fromEntries((await scene()).filter(e => e.type === 'rectangle' && e.customData?.intent?.kind === 'table').map(e => [e.id, e]));
    const left = spokes.filter(id => at[id].x + at[id].width <= at.account.x);
    const right = spokes.filter(id => at[id].x >= at.account.x + at.account.width);
    assert.equal(left.length + right.length, 4, 'every other table is on one side of it');
    assert.ok(left.length >= 1 && right.length >= 1, 'on both sides');
    assert.equal((await scene()).filter(e => e.type === 'arrow').length, 5);
  });

  await check('a table is one group of outline, title bar, rows and rules, whether or not an edge joins a column', async () => {
    await clear();
    await tool('layout_diagram', { nodes: schema.nodes, edges: [{ from: 'orders', to: 'users' }] });
    const all = await scene();
    const users = all.filter(e => e.customData?.intent?.id === 'users');
    assert.equal(users.filter(e => e.customData.intent.part === 'row').length, 3, 'a row for each column');
    assert.equal(users.filter(e => e.type === 'line').length, 0, 'no rule lines: each row has its own border');
    assert.equal(new Set(users.map(e => e.groupIds?.[0])).size, 1, 'one group');
    assert.ok(users.filter(e => e.customData.intent.part === 'row').every(e => e.strokeColor !== 'transparent'), 'each row is a bordered rectangle');
    assert.equal((await tool('extract_diagram', {})).nodes.find(n => n.id === 'users').body.length, 3);
  });

  await check('extract_diagram reads the columns: rows as the body, the row of each column, and the column at each end of an edge', async () => {
    await clear();
    await tool('layout_diagram', schema);
    const diagram = await tool('extract_diagram', {});
    const users = diagram.nodes.find(n => n.id === 'users');
    assert.deepEqual(users.body, ['PK id uuid', 'email text', 'FK manager_id uuid']);
    assert.deepEqual(Object.keys(users.columns), ['id', 'email', 'manager_id']);
    assert.deepEqual(diagram.edges.filter(e => e.fromColumn).map(e => [e.from, e.fromColumn, e.to, e.toColumn]).sort(), [['orders', 'user_id', 'users', 'id'], ['users', 'manager_id', 'users', 'id']]);
    assert.deepEqual(diagram.warnings, []);
  });

  await check('diff_diagram compares the columns', async () => {
    const same = await tool('diff_diagram', { nodes: [{ id: 'users' }, { id: 'orders' }], edges: [{ from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id' }, { from: 'users', to: 'users', fromColumn: 'manager_id', toColumn: 'id', label: 'reports to' }, { from: 'orders', to: 'users', label: 'typo' }] });
    assert.deepEqual(same.changedEdges, []);
    const changed = await tool('diff_diagram', { nodes: [{ id: 'users' }, { id: 'orders' }], edges: [{ from: 'orders', to: 'users', fromColumn: 'total', toColumn: 'id' }] });
    assert.deepEqual(changed.changedEdges.map(e => [e.what, e.defined, e.canvas]), [['column', 'from: total', 'from: user_id']]);
  });

  await check('update_diagram joins two columns of tables already drawn with columns, refuses an unknown column, and removing a table removes its rows', async () => {
    await clear();
    await tool('layout_diagram', schema);
    await assert.rejects(() => tool('update_diagram', { add: { edges: [{ from: 'orders', to: 'users', fromColumn: 'zzz', toColumn: 'email' }] } }), /no column "zzz" drawn as a row: its columns are id, user_id, total/);
    const result = await tool('update_diagram', { add: { edges: [{ from: 'orders', to: 'users', fromColumn: 'total', toColumn: 'email', label: 'priced for' }] } });
    assert.equal(result.success, true);
    const diagram = await tool('extract_diagram', {});
    assert.ok(diagram.edges.some(e => e.label === 'priced for' && e.fromColumn === 'total' && e.toColumn === 'email'));
    await tool('update_diagram', { remove: { nodes: ['orders'] } });
    const left = await scene();
    assert.equal(left.filter(e => e.customData?.intent?.id === 'orders').length, 0);
    assert.equal(left.filter(e => e.customData?.intent?.id === 'users' && e.customData.intent.part === 'row').length, 3);
  });

  await check('removing a table removes the arrows joined to its rows, and a repeated row name keeps every row in the body', async () => {
    await clear();
    await tool('layout_diagram', schema);
    const result = await tool('update_diagram', { remove: { nodes: ['users'] } });
    assert.match(result.summary[0], /Removed "users" and its 3 arrows/);
    assert.equal((await scene()).filter(e => e.type === 'arrow').length, 0);
    await clear();
    const twice = await tool('layout_diagram', { nodes: [{ id: 't', kind: 'table', rows: [{ name: 'id' }, { name: 'id' }, { name: 'x' }] }, { id: 'u', kind: 'table', rows: [{ name: 'id' }] }], edges: [{ from: 't', to: 'u', fromColumn: 'id', toColumn: 'id' }, { from: 't', to: 'u', fromColumn: 'x', toColumn: 'id', label: 'x' }, { from: 'u', to: 'u', fromColumn: 'id' }] });
    assert.ok(twice.warnings.some(w => /has 2 rows named "id"/.test(w)));
    assert.equal((await tool('extract_diagram', {})).nodes.find(n => n.id === 't').body.length, 3);
  });

  await check('a column on a node that is not a table is dropped with a warning, not left unattached', async () => {
    await clear();
    const result = await tool('layout_diagram', { nodes: [{ id: 's', kind: 'step', label: 'Step', rows: [{ name: 'Reads', value: 'a' }] }, { id: 'b', label: 'B' }], edges: [{ from: 's', to: 'b', fromColumn: 'Reads' }] });
    assert.ok(result.warnings.some(w => /not a row of the table "s"/.test(w)));
    assert.ok((await scene()).filter(e => e.type === 'arrow').every(a => a.start?.id === 's' && a.end?.id === 'b'));
  });

  await check('a table added to a diagram with columns is drawn with columns too, and an edge can join its columns in the same call', async () => {
    await clear();
    await tool('layout_diagram', schema);
    await tool('update_diagram', {
      add: {
        nodes: [{ id: 'payments', kind: 'table', label: 'payments', rows: rows(['id', 'uuid', 'PK'], ['order_id', 'uuid', 'FK']) }],
        edges: [{ from: 'payments', to: 'orders', fromColumn: 'order_id', toColumn: 'id' }]
      }
    });
    const diagram = await tool('extract_diagram', {});
    assert.deepEqual(Object.keys(diagram.nodes.find(n => n.id === 'payments').columns), ['id', 'order_id']);
    assert.ok(diagram.edges.some(e => e.from === 'payments' && e.fromColumn === 'order_id' && e.to === 'orders' && e.toColumn === 'id'));
    await assert.rejects(() => tool('update_diagram', { add: { nodes: [{ id: 'x', kind: 'table', rows: rows(['a'])  }], edges: [{ from: 'x', to: 'orders', fromColumn: 'zzz', toColumn: 'id' }] } }), /its columns are a/);
  });
  const table = (id, label, ...list) => ({ id, kind: 'table', label, rows: rows(...list) });
  const pk = ['id', 'uuid', 'PK'];
  const fk = name => [name, 'uuid', 'FK'];
  const one = { from: 'zero-or-many', to: 'one' };
  const columnsOf = async () => (await tool('extract_diagram', {})).edges.map(e => [e.from, e.fromColumn ?? '', e.to, e.toColumn ?? '', e.cardinality?.from ?? '']);
  const draw = async (nodes, edges) => { await clear(); return tool('layout_diagram', { nodes, edges }); };

  await check('an edge that names no column is joined to the foreign key that plainly names the other table, whichever end holds it', async () => {
    const nodes = [table('installation', 'installation', pk), table('repository', 'Repositories', pk, fk('installationId')), table('account', 'GitHub account', pk), table('t4', 'token', pk, ['account_id', 'uuid', 'PK, FK'])];
    const result = await draw(nodes, [{ from: 'repository', to: 'installation', cardinality: one }, { from: 'account', to: 't4', cardinality: { from: 'one', to: 'zero-or-many' } }]);
    assert.deepEqual(result.joinedByName, ['Repositories.installationId → installation.id', 'token.account_id → GitHub account.id']);
    assert.equal(result.warnings, undefined);
    assert.deepEqual(await columnsOf(), [['repository', 'installationId', 'installation', 'id', 'zero-or-many'], ['account', 'id', 't4', 'account_id', 'one']]);
  });

  await check('a foreign key that two tables could be, or an edge that two keys could be, is not guessed', async () => {
    const accounts = [table('gh', 'GitHub account', pk), table('jd', 'jdraw account', pk), table('installation', 'installation', pk, fk('account_id'))];
    let result = await draw(accounts, [{ from: 'installation', to: 'gh' }]);
    assert.equal(result.joinedByName, undefined);
    assert.match(result.warnings[0], /from "installation" to "GitHub account".*\(foreign key columns: installation\.account_id\).*fromColumn and toColumn/);
    assert.deepEqual(await columnsOf(), [['installation', '', 'gh', '', '']]);

    const users = table('users', 'users', pk);
    const cases = {
      'two keys that fit': [[users, table('orders', 'orders', pk, fk('user_id'), fk('userId'))], [{ from: 'orders', to: 'users' }]],
      'keys named for their role': [[users, table('orders', 'orders', pk, fk('buyer_id'))], [{ from: 'orders', to: 'users' }]],
      'a role beside the key that fits': [[users, table('orders', 'orders', pk, fk('user_id'), fk('approver_id'))], [{ from: 'orders', to: 'users', label: 'approved by' }]],
      'a role spelt out': [[users, table('orders', 'orders', pk, fk('user_id'), fk('approved_by_user_id'))], [{ from: 'users', to: 'orders', label: 'approves' }]],
      'a role on the other side': [[table('users', 'users', pk, fk('team_id')), table('team', 'team', pk, fk('lead_id'))], [{ from: 'users', to: 'team', label: 'led by' }]],
      'two edges and one key': [[users, table('orders', 'orders', pk, fk('user_id'))], [{ from: 'orders', to: 'users', label: 'placed by' }, { from: 'orders', to: 'users', label: 'paid by' }]],
      'a key on both sides': [[table('users', 'users', pk, fk('team_id')), table('team', 'team', pk, fk('user_id'))], [{ from: 'users', to: 'team' }]],
      'a composite primary key': [[table('users', 'users', pk, ['org', 'uuid', 'PK']), table('orders', 'orders', pk, fk('user_id'))], [{ from: 'orders', to: 'users' }]],
      'many at the referenced end': [[users, table('orders', 'orders', pk, fk('user_id'))], [{ from: 'orders', to: 'users', cardinality: { from: 'one', to: 'zero-or-many' } }]],
      'part of a longer identifier': [[table('order_item', 'order_item', pk), table('note', 'note', pk, fk('item_id'))], [{ from: 'note', to: 'order_item' }]]
    };
    for (const [name, [nodes, edges]] of Object.entries(cases)) {
      result = await draw(nodes, edges);
      assert.equal(result.joinedByName, undefined, name);
      assert.equal(result.warnings?.length, edges.length, name);
      assert.ok((await columnsOf()).every(([, from, , to]) => !from && !to), name);
    }
  });

  await check('no warning for many-to-many, for tables without foreign keys, or for keys that mean a third table', async () => {
    const quiet = [
      [[table('users', 'users', pk, fk('role_id')), table('role', 'role', pk)], [{ from: 'users', to: 'role', cardinality: { from: 'zero-or-many', to: 'one-or-many' } }]],
      [[table('users', 'users', pk), table('role', 'role', pk)], [{ from: 'users', to: 'role' }]],
      [[table('users', 'users', pk, fk('tenant_id')), table('role', 'role', pk), table('tenant', 'tenant', pk)], [{ from: 'users', to: 'role' }]]
    ];
    for (const [nodes, edges] of quiet) {
      const result = await draw(nodes, edges);
      assert.deepEqual([result.joinedByName, result.warnings], [undefined, undefined]);
    }
  });

  await check('an edge that asks for columns keeps them, and its key is not used again', async () => {
    const nodes = [table('users', 'users', pk, ['email', 'text']), table('orders', 'orders', pk, fk('user_id'))];
    let result = await draw(nodes, [{ from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'email' }, { from: 'orders', to: 'users', label: 'again' }]);
    assert.equal(result.joinedByName, undefined);
    assert.equal(result.warnings.length, 1);
    result = await draw([nodes[0], table('orders', 'orders', pk, fk('user_id'), fk('approver_id'))], [{ from: 'orders', to: 'users', fromColumn: 'approver_id', toColumn: 'id' }, { from: 'orders', to: 'users', label: 'placed by' }]);
    assert.deepEqual(result.joinedByName, ['orders.user_id → users.id']);
    result = await draw(nodes, [{ from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id' }, { from: 'orders', to: 'users' }]);
    assert.match(result.warnings.join(), /listed twice/);
    assert.equal((await columnsOf()).length, 1);
    result = await draw(nodes, [{ from: 'orders', to: 'users', fromColumn: 'nope' }]);
    assert.equal(result.joinedByName, undefined);
  });

  await check('a Mermaid ER diagram with a role key beside the one that fits is not guessed', async () => {
    await clear();
    const result = await tool('create_from_mermaid', { mermaidDiagram: 'erDiagram\n  USER {\n    uuid id PK\n  }\n  ORDER {\n    uuid user_id FK\n    uuid approver_id FK\n  }\n  USER ||--o{ ORDER : approves' });
    assert.equal(result.joinedByName, undefined);
    assert.match(result.warnings.join(), /ORDER\.user_id, ORDER\.approver_id/);
  });

  await check('a Mermaid ER diagram is joined by its keys too', async () => {
    await clear();
    const result = await tool('create_from_mermaid', { mermaidDiagram: 'erDiagram\n  CUSTOMER {\n    uuid id PK\n  }\n  ORDER {\n    uuid id PK\n    uuid customer_id FK\n  }\n  CUSTOMER ||--o{ ORDER : places' });
    assert.deepEqual(result.joinedByName, ['ORDER.customer_id → CUSTOMER.id']);
    assert.deepEqual(await columnsOf(), [['CUSTOMER', 'id', 'ORDER', 'customer_id', 'one']]);
  });

  await check('update_diagram joins by name from the columns on the canvas, and says which', async () => {
    await draw([table('users', 'users', pk), table('orders', 'orders', pk, fk('user_id'), fk('owner_id'), ['total', 'numeric']), table('teams', 'teams', pk), table('carts', 'carts', pk, fk('user_id'))], []);
    const result = await tool('update_diagram', { add: {
      nodes: [table('reviews', 'reviews', pk, fk('order_id'))],
      edges: [{ from: 'orders', to: 'users', cardinality: one }, { from: 'carts', to: 'users', cardinality: one }, { from: 'reviews', to: 'orders', cardinality: one }, { from: 'orders', to: 'teams' }]
    } });
    assert.deepEqual(result.summary.filter(s => s.startsWith('Connected')), [
      'Connected "orders" → "users"',
      'Connected "carts" → "users", joining carts.user_id → users.id (matched by name)',
      'Connected "reviews" → "orders", joining reviews.order_id → orders.id (matched by name)',
      'Connected "orders" → "teams"'
    ]);
    assert.match(result.warnings.join(), /from "orders" to "teams".*\(foreign key columns: orders\.owner_id\)/);
    const edges = await columnsOf();
    assert.deepEqual(edges.find(e => e[0] === 'orders' && e[2] === 'users'), ['orders', '', 'users', '', 'zero-or-many']);
    assert.deepEqual(edges.find(e => e[0] === 'carts'), ['carts', 'user_id', 'users', 'id', 'zero-or-many']);
    const again = await tool('update_diagram', { add: { edges: [{ from: 'orders', to: 'users' }, { from: 'orders', to: 'teams' }] } });
    assert.equal(again.warnings.filter(w => /already there/.test(w)).length, 2);
    assert.equal(again.warnings.length, 2);
    assert.equal((await columnsOf()).length, edges.length);
  });

  await check('update_diagram sees the tables on the other frame an arrow goes to', async () => {
    await clear();
    const here = await tool('add_frame', { name: 'here', x: 0, y: 0, width: 900, height: 600 });
    const there = await tool('add_frame', { name: 'there', x: 1400, y: 0, width: 900, height: 600 });
    await tool('layout_diagram', { frame: here.id ?? 'here', nodes: [table('installation', 'installation', pk, fk('account_id'))] });
    await tool('layout_diagram', { frame: there.id ?? 'there', nodes: [table('gh', 'GitHub account', pk), table('jd', 'jdraw account', pk)] });
    const result = await tool('update_diagram', { frame: 'here', add: { edges: [{ from: 'installation', to: 'GitHub account' }] } });
    assert.deepEqual(result.summary.filter(s => s.startsWith('Connected')), ['Connected "installation" → "GitHub account"']);
    assert.match(result.warnings.join(), /which columns it means is not clear.*installation\.account_id/);
  });
} finally {
  child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
