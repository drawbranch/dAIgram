import { test, expect } from '@playwright/test';
import { paintedBox } from './canvas-pixels.mjs';

const GREEN = [47, 158, 68]; // #2f9e44, the stroke of the orders table

const all = async request => (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted);

test('an arrow between tables stays on their title rows when one is dragged in the editor', async ({ page, request }) => {
  await request.delete('/api/elements/clear');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  const rows = ['id', 'a', 'b'].map(name => ({ name, value: 'uuid' }));
  const res = await request.post('/mcp', { headers: { accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'layout_diagram', arguments: {
    nodes: [{ id: 'users', kind: 'table', rows }, { id: 'orders', kind: 'table', rows, color: 'green' }], edges: [{ from: 'users', to: 'orders', cardinality: { from: 'one', to: 'zero-or-many' } }], direction: 'right'
  } } } });
  expect(res.ok()).toBeTruthy();
  await expect.poll(() => paintedBox(page, GREEN)).not.toBeNull();
  const table = await paintedBox(page, GREEN);
  const at = { x: (table.left + table.right) / 2, y: table.top + 12 };
  const top = async () => (await all(request)).find(e => e.id === 'orders-header').y;
  const before = await top();

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 80, { steps: 6 });
  await page.mouse.move(at.x + 80, at.y + 180, { steps: 6 });
  await page.mouse.up();
  await expect.poll(top).toBeGreaterThan(before + 100);

  await expect.poll(async () => {
    const elements = await all(request);
    const arrow = elements.find(e => e.type === 'arrow');
    const tips = [[arrow.startBinding, [0, 0]], [arrow.endBinding, arrow.points.at(-1)]];
    return tips.map(([binding, [dx, dy]]) => {
      const title = elements.find(e => e.id === binding.elementId);
      const [x, y] = [arrow.x + dx, arrow.y + dy];
      return `${title.id} ${x >= title.x - 12 && x <= title.x + title.width + 12 && y >= title.y - 12 && y <= title.y + title.height + 1}`;
    });
  }).toEqual(['users-header true', 'orders-header true']);
});
