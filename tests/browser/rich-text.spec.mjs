import { test, expect } from '@playwright/test';

const SOURCE = '# Checkout\n- takes payments\n* sends receipts\n> owned by team A';
const box = { id: 'a', type: 'rectangle', x: 300, y: 220, width: 220, height: 120, boundElements: [{ type: 'text', id: 'a-label' }] };
const label = { id: 'a-label', type: 'text', x: 320, y: 250, width: 180, height: 25, text: SOURCE, originalText: SOURCE, fontSize: 20, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', containerId: 'a' };
const other = { id: 'b', type: 'rectangle', x: 330, y: 560, width: 160, height: 60 };
const arrow = { id: 'ar', type: 'arrow', x: 410, y: 344, points: [[0, 0], [0, 212]], start: { id: 'a' }, end: { id: 'b' } };

const live = async request => (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted);
const byId = async (request, id) => (await live(request)).find(e => e.id === id);
const sync = async page => { await page.getByRole('button', { name: 'Save now', exact: true }).click(); await page.waitForTimeout(700); };
const rich = page => page.getByRole('group', { name: 'Element actions' }).getByRole('checkbox', { name: 'Rich text' });
const select = page => page.mouse.click(300, 290);
// What the editor itself holds, read through its export of the canvas.
const drawn = async request => {
  const res = await request.post('/api/export/image', { data: { format: 'svg', renderer: 'browser' } });
  return (await res.json()).data;
};

test.beforeEach(async ({ context, page, request }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await request.post('/api/elements/sync', { data: { elements: [] } });
  await request.post('/api/elements/batch', { data: { elements: [box, label, other, arrow] } });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  await page.waitForTimeout(1500);
  await sync(page);
});

test('the switch draws the label as blocks, grows the box and keeps the arrow joined; off again restores all of it', async ({ page, request }) => {
  const before = await byId(request, 'a');
  const arrowBefore = await byId(request, 'ar');
  expect(await drawn(request)).toContain('# Checkout');

  await select(page);
  await expect(rich(page)).not.toBeChecked();
  await rich(page).check();
  await sync(page);
  const on = await byId(request, 'a');
  expect(on.customData.richText).toBe(true);
  expect(on.height).toBeGreaterThan(before.height);
  const stored = await live(request);
  expect(stored.map(e => e.id).sort(), 'nothing drawn is stored').toEqual(['a', 'a-label', 'ar', 'b']);
  const text = stored.find(e => e.id === 'a-label');
  expect(text.originalText).toBe(SOURCE);
  expect(text.opacity ?? 100).toBe(100);
  const joined = await byId(request, 'ar');
  expect(Math.abs(joined.y - (on.y + on.height) - (arrowBefore.y - (before.y + before.height))), 'the arrow left its end of the box').toBeLessThan(3);

  const svg = await drawn(request);
  expect(svg).toContain('>Checkout<');
  expect(svg).toContain('>•<');
  expect(svg).not.toContain('# Checkout');

  await rich(page).uncheck();
  await sync(page);
  const off = await byId(request, 'a');
  expect(off.height).toBe(before.height);
  expect(off.customData?.richText).toBeUndefined();
  expect(off.customData?.richFit).toBeUndefined();
  expect(await drawn(request)).toContain('# Checkout');
});

test('one undo takes the switch back, and one redo brings it again', async ({ page, request }) => {
  const before = await byId(request, 'a');
  await select(page);
  await rich(page).check();
  await sync(page);
  const on = await byId(request, 'a');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  await sync(page);
  expect((await byId(request, 'a')).height).toBe(before.height);
  expect(await drawn(request)).toContain('# Checkout');
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(300);
  await sync(page);
  expect((await byId(request, 'a')).height).toBe(on.height);
  expect(await drawn(request)).toContain('>Checkout<');
});

test('typing shows the markers, the styles come when it ends, and one undo takes the edit back with the height', async ({ page, request }) => {
  await select(page);
  await rich(page).check();
  await sync(page);
  const on = await byId(request, 'a');
  await page.mouse.click(1000, 800);
  await page.mouse.dblclick(410, 50 + on.y + on.height / 2);
  const editor = page.locator('textarea.excalidraw-wysiwyg');
  await expect(editor).toHaveValue(SOURCE);
  await expect(editor).toHaveCSS('opacity', '1');
  await editor.press('Control+End');
  await editor.pressSequentially('\n- one more\n- and another');
  await editor.press('Escape');
  await page.waitForTimeout(500);
  await sync(page);
  const typed = await byId(request, 'a');
  expect((await byId(request, 'a-label')).originalText).toBe(`${SOURCE}\n- one more\n- and another`);
  expect(typed.height).toBeGreaterThan(on.height);
  expect(await drawn(request)).toContain('>and another<');

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  await sync(page);
  expect((await byId(request, 'a-label')).originalText).toBe(SOURCE);
  expect((await byId(request, 'a')).height).toBe(on.height);
});

test('moved, duplicated and copied shapes keep their styles, and nothing drawn reaches the canvas or the clipboard', async ({ page, request }) => {
  await select(page);
  await rich(page).check();
  await sync(page);
  await page.mouse.move(300, 290); await page.mouse.down(); await page.mouse.move(600, 290, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(500);
  await sync(page);
  let all = await live(request);
  expect(all.filter(e => e.type === 'rectangle' && e.customData?.richText).length).toBe(2);
  expect(all.filter(e => e.type === 'text').length, 'only the two labels').toBe(2);
  expect(all.filter(e => e.type === 'text').every(e => e.originalText === SOURCE && e.text.trim())).toBe(true);
  expect((await drawn(request)).match(/>Checkout</g).length).toBe(2);

  await page.keyboard.press('Control+c');
  await page.waitForTimeout(200);
  const clip = JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).elements;
  const copied = clip.find(e => e.type === 'text');
  expect(copied.opacity).toBe(100);
  expect(copied.customData?.richHidden).toBeUndefined();
  expect(clip.some(e => e.customData?.richPieceOf)).toBe(false);

  await page.keyboard.press('Delete');
  await page.waitForTimeout(500);
  await sync(page);
  expect((await drawn(request)).match(/>Checkout</g).length, 'the deleted copy takes its pieces').toBe(1);
});

test('a text written through the API reaches an open page with its styles', async ({ page, request }) => {
  await request.put('/api/elements/a', { data: { richText: true } });
  await page.waitForTimeout(1200);
  expect(await drawn(request)).toContain('>Checkout<');
  await request.put('/api/elements/a', { data: { text: '# Billing\n> notes' } });
  await page.waitForTimeout(1200);
  const svg = await drawn(request);
  expect(svg).toContain('>Billing<');
  expect(svg).not.toContain('>Checkout<');
});

test('a box resized smaller than its text grows back, and a reload shows the styles', async ({ page, request }) => {
  await select(page);
  await rich(page).check();
  await sync(page);
  const on = await byId(request, 'a');
  await page.mouse.move(526, 50 + on.y + on.height + 6); await page.mouse.down(); await page.mouse.move(530, 310, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(800);
  await sync(page);
  const resized = await byId(request, 'a');
  expect(resized.height).toBeGreaterThanOrEqual(on.height - 2);
  expect(resized.customData.richFit.base).toBeLessThan(on.height);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  await expect.poll(async () => drawn(request)).toContain('>Checkout<');
});

const mode = (page, name) => page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
// The drawn pieces lie over the middle of the box, so this click is on one of them.
const copyFromMiddle = async (page, box) => {
  await page.mouse.click(410, 50 + box.y + box.height / 2);
  await page.getByRole('button', { name: 'Copy text' }).click();
  return page.evaluate(() => navigator.clipboard.readText());
};

test('View shows the styles without the switch, and Copy text gives the label as typed, on a read-only link too', async ({ page, request, browser }) => {
  await request.put('/api/elements/a', { data: { richText: true } });
  await page.waitForTimeout(1200);
  const box = await byId(request, 'a');
  await select(page);
  await expect(rich(page)).toBeChecked();
  await mode(page, 'View').click();
  await expect(rich(page)).toHaveCount(0);
  expect(await copyFromMiddle(page, box)).toBe(SOURCE);
  await expect(rich(page)).toHaveCount(0);
  expect(await drawn(request)).toContain('>Checkout<');

  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-read-only': '1' }, permissions: ['clipboard-read', 'clipboard-write'] });
  const view = await context.newPage();
  await view.goto('/');
  await expect(view.getByText('Read-only')).toBeVisible();
  await view.waitForTimeout(1500);
  expect(await copyFromMiddle(view, box)).toBe(SOURCE);
  await expect(rich(view)).toHaveCount(0);
  await context.close();
});

test('going to View while typing a rich label keeps the text and grows the box for it', async ({ page, request }) => {
  await select(page);
  await rich(page).check();
  await sync(page);
  const on = await byId(request, 'a');
  await page.mouse.click(1000, 800);
  await page.mouse.dblclick(410, 50 + on.y + on.height / 2);
  const editor = page.locator('textarea.excalidraw-wysiwyg');
  await editor.press('Control+End');
  await editor.pressSequentially('\n- one more\n- and another');
  await mode(page, 'View').click();
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await byId(request, 'a-label')).originalText).toBe(`${SOURCE}\n- one more\n- and another`);
  await expect.poll(async () => (await byId(request, 'a')).height).toBeGreaterThan(on.height);
  expect(await drawn(request)).toContain('>and another<');
  expect((await live(request)).map(e => e.id).sort()).toEqual(['a', 'a-label', 'ar', 'b']);
});

const inEditor = (page, ids) => page.evaluate(([ids]) => {
  const el = document.querySelector('.excalidraw');
  let f = el[Object.keys(el).find(k => k.startsWith('__reactFiber'))];
  while (f && !(f.stateNode && f.stateNode.scene && f.stateNode.history)) f = f.return;
  return { snapping: f.stateNode.state.objectsSnapModeEnabled, selected: Object.keys(f.stateNode.state.selectedElementIds), elements: f.stateNode.scene.getNonDeletedElements().filter(e => ids.includes(e.id)) };
}, [ids]);
const stored = async request => (await live(request)).filter(e => e.type === 'text' && e.containerId === 'a')[0];

test('the opacity slider, undo and a switch from elsewhere never leave the label blank or see-through', async ({ page, request }) => {
  await select(page);
  await rich(page).check();
  await sync(page);
  const slider = page.locator('input[type=range]').first();
  await slider.fill('50');
  await sync(page);
  expect((await stored(request)).opacity).toBe(50);
  await request.put('/api/elements/a', { data: { richText: false } });
  await page.waitForTimeout(1200);
  await page.mouse.click(1000, 800);
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    await sync(page);
    const label = await stored(request);
    expect(label.opacity).toBeGreaterThan(0);
    expect(label.text.replace(/\s/g, '')).toBe(SOURCE.replace(/\s/g, ''));
  }
});

test('a box at opacity 0 takes its drawn text with it', async ({ page }) => {
  await select(page);
  await rich(page).check();
  await page.locator('input[type=range]').first().fill('0');
  await page.waitForTimeout(400);
  const { elements } = await inEditor(page, ['a-label~0', 'a-label~1']);
  expect(elements.map(e => e.opacity)).toEqual([0, 0]);
});

test('a right-click on the drawn text or the note line is a right-click on the box', async ({ page }) => {
  await select(page);
  await rich(page).check();
  await page.waitForTimeout(500);
  const { elements } = await inEditor(page, Array.from({ length: 12 }, (_, i) => `a-label~${i}`));
  for (const piece of elements) {
    await page.mouse.click(1000, 800);
    await page.mouse.click(piece.x + Math.max(piece.width / 2, 0), 50 + piece.y + piece.height / 2, { button: 'right' });
    await expect(page.locator('.context-menu [data-testid="duplicateSelection"]')).toBeVisible();
    expect((await inEditor(page, [])).selected, piece.text ?? 'note line').toEqual(['a']);
    await page.keyboard.press('Escape');
  }
  await expect.poll(async () => (await inEditor(page, ['a-label~0'])).elements.length).toBe(1);
  expect(elements.some(e => e.type === 'line')).toBe(true);
});

test('with snapping to objects on, a rich box is not held by its own drawn text', async ({ page, request }) => {
  // Alone on the canvas: whatever could hold it is its own.
  await request.post('/api/elements/sync', { data: { elements: [] } });
  await request.post('/api/elements/batch', { data: { elements: [box, label] } });
  await page.waitForTimeout(1200);
  await select(page);
  await rich(page).check();
  await sync(page);
  await page.mouse.click(1000, 800);
  await page.keyboard.press('Alt+s');
  expect((await inEditor(page, [])).snapping).toBe(true);
  for (const step of [3, 7, 12]) {
    const before = await byId(request, 'a');
    await page.mouse.move(before.x, before.y + 70);
    await page.mouse.down();
    await page.mouse.move(before.x + step, before.y + 130, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await sync(page);
    const after = await byId(request, 'a');
    expect([Math.round(after.x - before.x), Math.round(after.y - before.y)]).toEqual([step, 60]);
    await page.mouse.click(1000, 800);
  }
});
