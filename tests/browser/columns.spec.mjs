import { test, expect } from '@playwright/test';
import { paintedBox } from './canvas-pixels.mjs';
import { layoutDiagram } from '../../dist/core/diagram-layout.js';
import { prepareElement } from '../../dist/core/normalize.js';
import { extractDiagram } from '../../dist/core/diagram-extract.js';

const BLUE = [25, 113, 194]; // #1971c2, the stroke of a table card

const spec = {
  nodes: [
    { id: 'users', kind: 'table', label: 'users', rows: [{ name: 'id', value: 'uuid', marker: 'PK' }, { name: 'email', value: 'text' }] },
    { id: 'orders', kind: 'table', label: 'orders', rows: [{ name: 'id', value: 'uuid', marker: 'PK' }, { name: 'user_id', value: 'uuid', marker: 'FK' }] }
  ],
  edges: [{ from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id' }]
};

test('an arrow stays on its columns when a table is dragged', async ({ page, request }) => {
  await request.delete('/api/elements/clear');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  const { elements } = await layoutDiagram(spec);
  expect((await request.post('/api/elements/batch', { data: { elements: elements.map(prepareElement) } })).ok()).toBeTruthy();
  await expect.poll(() => paintedBox(page, BLUE)).not.toBeNull();

  const scene = async () => (await (await request.get('/api/elements')).json()).elements;
  const headers = async () => (await scene()).filter(e => e.id.endsWith('-header')).map(e => `${e.x},${e.y}`).join(' ');
  const before = await headers();
  // The card at the top left of the screen: the box of its blue outline starts at its top left corner.
  const card = await paintedBox(page, BLUE);
  const at = { x: card.left + 60, y: card.top + 15 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 20, { steps: 6 });
  await page.mouse.move(at.x + 120, at.y + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(headers).not.toBe(before);

  await expect.poll(async () => {
    const all = await scene();
    const byId = new Map(all.map(e => [e.id, e]));
    const arrow = all.find(e => e.type === 'arrow');
    const ends = [[arrow.startBinding, [arrow.x, arrow.y]], [arrow.endBinding, [arrow.x + arrow.points.at(-1)[0], arrow.y + arrow.points.at(-1)[1]]]];
    return ends.every(([binding, [x, y]]) => {
      const row = byId.get(binding?.elementId);
      return row?.customData?.intent?.part === 'row' && y >= row.y - 2 && y <= row.y + row.height + 2 && (Math.abs(x - row.x) < 16 || Math.abs(x - (row.x + row.width)) < 16);
    });
  }).toBe(true);
});

test('update_diagram sets the columns of a table that is open, each row\'s text going with its row', async ({ page, request }) => {
  const mcp = (name, args) => request.post('/mcp', { headers: { accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  await request.post('/api/elements/sync', { data: { elements: [] } });
  await mcp('layout_diagram', { nodes: [{ id: 't', kind: 'table', rows: [{ name: 'a' }, { name: 'b' }] }], edges: [] });
  await page.goto('/');
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Save now', exact: true }).click();
  await page.waitForTimeout(700);
  await mcp('update_diagram', { change: { nodes: [{ node: 't', rows: [{ name: 'new' }, { name: 'a' }, { name: 'b', value: 'text' }] }] } });
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Save now', exact: true }).click();
  await page.waitForTimeout(700);
  const all = (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted);
  const rows = all.filter(e => e.customData?.intent?.part === 'row').sort((a, b) => a.y - b.y);
  const texts = rows.map(row => all.find(e => e.type === 'text' && e.containerId === row.id));
  expect(texts.map(t => t.text.replace(/\s+/g, ' ').trim())).toEqual(['new', 'a', 'b text']);
  rows.forEach((row, i) => expect(Math.abs(texts[i].y + texts[i].height / 2 - row.y - row.height / 2)).toBeLessThan(2));
});

test('a row added with + is read under the name typed into it', async ({ page, request }) => {
  await request.delete('/api/elements/clear');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  const { elements } = await layoutDiagram({ nodes: [spec.nodes[1]] });
  expect((await request.post('/api/elements/batch', { data: { elements: elements.map(prepareElement) } })).ok()).toBeTruthy();
  await expect.poll(() => paintedBox(page, BLUE)).not.toBeNull();
  const live = async () => (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted);
  const rows = async () => (await live()).filter(e => e.customData?.intent?.part === 'row').sort((a, b) => a.y - b.y);

  // Panned clear of the style panel, which opens on the left and would cover the + button.
  const first = await paintedBox(page, BLUE);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(first.left - 500, first.top - 250);
  await expect.poll(async () => (await paintedBox(page, BLUE)).top).toBeGreaterThan(200);
  const card = await paintedBox(page, BLUE);
  await page.mouse.click(card.left + 60, card.top + 15);
  await page.getByRole('button', { name: 'Add a row' }).click();
  await expect.poll(async () => (await rows()).length).toBe(3);
  // Clear of the table, then the new row itself, by where the title bar is on the screen.
  await page.keyboard.press('Escape');
  await page.mouse.click(1100, 700);
  const [header, added] = [(await live()).find(e => e.id === 'orders-header'), (await rows()).at(-1)];
  const at = { x: card.left + added.width / 2, y: card.top + (added.y - header.y) + added.height / 2 };
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.press('Enter');
  const editor = page.locator('textarea.excalidraw-wysiwyg');
  await expect(editor).toHaveValue('column 3');
  await editor.fill('discount decimal');
  await editor.press('ControlOrMeta+Enter');
  await page.screenshot({ path: process.env.ROW_SHOT || test.info().outputPath('row.png') });

  const read = async () => (await request.post('/mcp', { headers: { accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'extract_diagram', arguments: {} } } })).text();
  await expect.poll(read).toContain('discount decimal');
  expect((await rows()).at(-1).customData.intent.column, 'the record is not what is read').toBe('column 3');
  const diagram = extractDiagram(await live());
  expect(Object.keys(diagram.nodes[0].columns)).toEqual(['id', 'user_id', 'discount']);
});
