import { test, expect } from '@playwright/test';
import { base } from './fixtures.mjs';
import { paintedBox, settled } from './canvas-pixels.mjs';

const BLUE = [165, 216, 255]; // #a5d8ff
const label = (id, containerId, text, extra = {}) => ({
  ...base, id, type: 'text', x: 260, y: 230, width: 180, height: 25, text, originalText: text, fontSize: 20, fontFamily: 5,
  textAlign: 'center', verticalAlign: 'middle', containerId, autoResize: true, lineHeight: 1.25, ...extra,
});
const scene = () => [
  { ...base, id: 'box', type: 'rectangle', x: 200, y: 180, width: 300, height: 200, backgroundColor: '#a5d8ff', index: 'a0', boundElements: [{ id: 'name', type: 'text' }], customData: { subtext: 'sub' } },
  label('name', 'box', 'Orders service', { index: 'a1', strokeColor: '#1b1b1f' }),
  label('sub', null, 'Go, port 8080', { index: 'a2', y: 270, fontSize: 14, height: 18, strokeColor: '#868e96', customData: { subtextOf: 'box', at: [350, 280], off: [0, -1] } }),
  label('loose', null, 'A loose note', { index: 'a3', x: 600, y: 200, textAlign: 'left', verticalAlign: 'top', strokeColor: '#1b1b1f' }),
  { ...base, id: 'fr', type: 'frame', name: 'Billing', x: 150, y: 480, width: 300, height: 150, index: 'a4' },
];

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
test.beforeEach(async ({ request }) => { await request.post('/api/elements/sync', { data: { elements: scene() } }); });
test.afterEach(async ({ request }) => { await request.post('/api/elements/sync', { data: { elements: [] } }); });

const open = async page => {
  await page.goto('/');
  await expect(page.locator('.status-connected')).toBeVisible();
  return settled(page, BLUE);
};
const mode = (page, name) => page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
const rectangle = page => page.getByRole('radio', { name: 'Rectangle', exact: true });
const copy = page => page.getByRole('button', { name: 'Copy text' });
const copied = page => page.evaluate(() => navigator.clipboard.readText());
const element = async (request, id) => (await (await request.get('/api/elements')).json()).elements.find(e => e.id === id);
// A point of the filled box clear of its texts.
const corner = box => ({ x: box.left + 20, y: box.top + 20 });

test('the desktop opens in Edit and switches to View and back, by button and by Alt+R', async ({ page, request }) => {
  const box = await open(page);
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');
  await expect(rectangle(page)).toBeVisible();
  const at = corner(box);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('group', { name: 'Element actions' })).toBeVisible();

  await mode(page, 'View').click();
  await expect(mode(page, 'View')).toHaveAttribute('aria-pressed', 'true');
  await expect(rectangle(page)).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Element actions' })).toHaveCount(0);
  // Nothing moves: a drag pans the canvas, and Delete and undo do nothing.
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('Delete');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 100, at.y + 50, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => paintedBox(page, BLUE).then(b => Math.round(b.left - box.left))).toBeGreaterThan(80);
  expect((await element(request, 'box')).x).toBe(200);

  await page.keyboard.press('Alt+r');
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');
  await expect(rectangle(page)).toBeVisible();
  await page.keyboard.press('Alt+r');
  await expect(rectangle(page)).toHaveCount(0);
});

test('what was being typed or drawn is saved when the canvas goes to View', async ({ page, request }) => {
  await open(page);
  await page.mouse.dblclick(900, 600);
  await page.keyboard.type('typed just now');
  // Alt+R while typing is the text's, not the page's.
  await page.keyboard.press('Alt+r');
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');
  await mode(page, 'View').click();
  await expect.poll(async () => (await (await request.get('/api/elements')).json()).elements.some(e => e.text?.startsWith('typed just now'))).toBe(true);

  // A line still being drawn, ended neither by Enter nor by a double-click: by the button, then by the key.
  const lines = async () => (await (await request.get('/api/elements')).json()).elements.filter(e => e.type === 'line').length;
  for (const [count, toView] of [[1, () => mode(page, 'View').click()], [2, () => page.keyboard.press('Alt+r')]]) {
    await mode(page, 'Edit').click();
    await page.getByRole('radio', { name: 'Line', exact: true }).click({ force: true });
    const y = 600 + count * 60;
    await page.mouse.click(700, y);
    await page.mouse.click(850, y + 30);
    await page.mouse.move(950, y);
    await toView();
    await expect.poll(lines).toBe(count);
  }
});

test('the frames cannot be changed from their list in View', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Canvases' }).click();
  await expect(page.getByRole('button', { name: 'Add frame' })).toBeVisible();
  await mode(page, 'View').click();
  await expect(page.getByRole('treeitem', { name: 'Billing' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add frame' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Actions for Billing' })).toHaveCount(0);
});

test('in View a click on a shape, a text or a frame name offers to copy its text', async ({ page }) => {
  const box = await open(page);
  const at = corner(box);
  await page.mouse.click(at.x, at.y);
  await expect(copy(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await mode(page, 'View').click();

  await page.mouse.click(at.x, at.y);
  await copy(page).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await copied(page)).toBe('Orders service\nGo, port 8080');
  await expect(page.getByRole('button', { name: 'Copied' })).toHaveCount(0);

  // The loose text, from its place beside the box.
  const scale = (box.right - box.left) / 300;
  await page.mouse.click(box.left + 420 * scale, box.top + 30 * scale);
  await copy(page).click();
  expect(await copied(page)).toBe('A loose note');

  const name = await page.locator('.excalidraw [id$="-frame-name-fr"]').boundingBox();
  await page.mouse.click(name.x + 5, name.y + name.height / 2);
  await copy(page).click();
  expect(await copied(page)).toBe('Billing');

  // A click on nothing, Escape and a pan put it away.
  await page.mouse.click(at.x, at.y);
  await expect(copy(page)).toBeVisible();
  await page.mouse.click(1100, 800);
  await expect(copy(page)).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect(copy(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(copy(page)).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect(copy(page)).toBeVisible();
  await page.mouse.wheel(0, 120);
  await expect(copy(page)).toHaveCount(0);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y, { steps: 4 });
  await page.mouse.up();
  await expect(copy(page)).toHaveCount(0);
});

test('a link and the badges keep their own click', async ({ page, request }) => {
  const [first, ...rest] = scene();
  await request.post('/api/elements/sync', { data: { elements: [{ ...first, link: '?element=fr', customData: { ...first.customData, description: 'Takes orders' } }, ...rest] } });
  const box = await open(page);
  await mode(page, 'View').click();
  await page.getByRole('button', { name: 'Description' }).click();
  await expect(page.getByRole('dialog', { name: 'Description' })).toBeVisible();
  await expect(copy(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  const at = corner(box);
  await page.mouse.click(at.x + 40, at.y + 20);
  await expect(page.getByRole('button', { name: '← Back' })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(copy(page)).toHaveCount(0);
});

test('without the clipboard API the text is still copied', async ({ page }) => {
  const box = await open(page);
  await page.evaluate(() => { window.realClipboard = navigator.clipboard; Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
  await mode(page, 'View').click();
  await page.mouse.click(corner(box).x, corner(box).y);
  await copy(page).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => window.realClipboard.readText())).toBe('Orders service\nGo, port 8080');
});

test('a view-only link copies text and has no mode to switch', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-read-only': '1' }, permissions: ['clipboard-read', 'clipboard-write'] });
  const view = await context.newPage();
  await view.goto('/');
  const box = await settled(view, BLUE);
  await expect(view.getByText('View only')).toBeVisible();
  await expect(view.getByRole('group', { name: 'Mode' })).toHaveCount(0);
  await view.keyboard.press('Alt+r');
  await expect(rectangle(view)).toHaveCount(0);
  await view.mouse.click(corner(box).x, corner(box).y);
  await copy(view).click();
  expect(await copied(view)).toBe('Orders service\nGo, port 8080');
  await context.close();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('a tap offers to copy, and editing takes the offer away', async ({ page }) => {
    await page.goto('/');
    const box = await settled(page, BLUE);
    await page.touchscreen.tap(box.left + 10, box.top + 10);
    await copy(page).tap();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await copied(page)).toBe('Orders service\nGo, port 8080');
    await page.touchscreen.tap(box.left + 10, box.top + 10);
    await expect(copy(page)).toBeVisible();
    await page.getByRole('button', { name: 'Edit', exact: true }).tap();
    await expect(copy(page)).toHaveCount(0);
  });
});
