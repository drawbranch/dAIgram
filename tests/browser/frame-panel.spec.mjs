import { test, expect } from '@playwright/test';
import { base } from './fixtures.mjs';

const frame = (id, name, x, index) => ({ ...base, id, type: 'frame', name, x, y: 200, width: 400, height: 300, index });
const scene = () => [
  frame('fr', 'Models', 200, 'a0'),
  frame('fo', 'Other', 700, 'a1'),
  { ...base, id: 'box', type: 'rectangle', x: 240, y: 240, width: 100, height: 60, frameId: 'fr', index: 'a2' },
];
const ready = page => expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
const panel = page => page.getByRole('region', { name: 'Frame panel' });
const nameOf = (page, id) => page.locator(`[id$="-frame-name-${id}"]`);
const stored = async (request, id) => (await (await request.get(`/api/elements/${id}`)).json()).element;

test.beforeEach(async ({ request }) => {
  await request.post('/api/elements/sync', { data: { elements: [] } });
  await request.post('/api/elements/sync', { data: { elements: scene() } });
});
test.afterEach(async ({ request }) => { await request.post('/api/elements/sync', { data: { elements: [] } }); });

// A spot inside the frame, clear of its shape and its border.
async function inside(page, id) {
  const box = await nameOf(page, id).boundingBox();
  return { x: box.x + 150, y: box.y + box.height + 150 };
}

test('a frame is selected by its name, its button and the list, not by its empty inside, and the panel follows', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fr').click();
  await expect(panel(page)).toContainText('Models');
  await expect(panel(page).getByRole('button')).toHaveText(['×', 'Export', 'Fit to content']);
  await expect(panel(page).getByRole('button', { name: 'Fit to content' })).toBeEnabled();

  const empty = await inside(page, 'fr');
  await page.mouse.click(empty.x, empty.y);
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Open the panel of Other' }).click();
  await expect(panel(page)).toContainText('Other');
  await expect(panel(page).getByRole('button', { name: 'Fit to content' })).toBeDisabled();
  await panel(page).getByRole('button', { name: 'Close frame panel' }).click();
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Canvases', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Models' }).click();
  await expect(panel(page)).toContainText('Models');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('renaming by double-click, box selection and drawing in a frame still work', async ({ page, request }) => {
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fr').dblclick();
  const input = nameOf(page, 'fr').locator('input');
  await input.fill('Renamed');
  await input.press('Enter');
  await expect.poll(async () => (await stored(request, 'fr')).name).toBe('Renamed');

  const from = await nameOf(page, 'fr').boundingBox();
  const to = await nameOf(page, 'fo').boundingBox();
  await page.keyboard.press('Escape');
  await page.mouse.move(from.x - 60, from.y - 40);
  await page.mouse.down();
  await page.mouse.move(to.x + 440, to.y + 380, { steps: 5 });
  await page.mouse.up();
  // Two frames are selected, so there is no one frame to show.
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('Escape');

  const empty = await inside(page, 'fr');
  await page.keyboard.press('r');
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down();
  await page.mouse.move(empty.x + 60, empty.y + 40, { steps: 3 });
  await page.mouse.up();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(async () => (await (await request.get('/api/elements')).json()).elements.filter(e => e.type === 'rectangle' && e.frameId === 'fr').length).toBe(2);
});

test('the panel moves out of the way of the Library and hides under the context menu', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fr').click();
  await expect(panel(page)).toBeVisible();
  await page.locator('.default-sidebar-trigger').click();
  await expect.poll(async () => {
    const [own, library] = [await panel(page).boundingBox(), await page.locator('.excalidraw .sidebar').boundingBox()];
    return own.x + own.width <= library.x;
  }).toBe(true);
  await page.getByTestId('sidebar-close').click();
  await page.mouse.click(800, 750, { button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('Export opens the dialog with the frame chosen, and Fit to content fits it', async ({ page, request }) => {
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fo').click();
  await panel(page).getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export and share' });
  await expect(dialog.getByRole('radio', { name: 'A frame' })).toBeChecked();
  await expect(dialog.getByRole('combobox', { name: 'Frame' })).toHaveValue('fo');
  await dialog.getByRole('button', { name: 'Close' }).click();
  // The File menu's own entry still chooses for itself.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export & share…' }).click();
  await expect(dialog.getByRole('radio', { name: /What is selected/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Close' }).click();

  await nameOf(page, 'fr').click();
  await panel(page).getByRole('button', { name: 'Fit to content' }).click();
  await expect.poll(async () => (await stored(request, 'fr')).width).toBe(196);
});

test('a host\'s note, details and actions for a frame are in its panel, and an action opens its page', async ({ page }) => {
  let note = 'Source changed';
  let asked = 0;
  await page.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board', stylesheet: '/acme.css' } }));
  await page.route('**/acme.css', route => route.fulfill({ contentType: 'text/css', body: '.app { --ui-button: rgb(1, 2, 3); --ui-button-ink: rgb(250, 250, 250); --ui-surface: rgb(4, 5, 6); }' }));
  await page.route('**/api/nav?canvas=main', route => { asked++; return route.fulfill({ json: { success: true, links: [], frames: [
    { frame: 'fr', note, details: [{ label: 'Tracks', value: 'docs/models.md' }, { label: 'Bad' }, ...[2, 3, 4, 5, 6, 7].map(i => ({ label: `L${i}`, value: `v${i}` }))],
      actions: [{ label: 'Elsewhere', href: 'https://evil.example' }, { label: 'Protocol', href: '//evil.example' }, { label: 'Update', href: '/host-update', primary: true },
        { label: 'History', href: '/host-history' }, { label: 'Three', href: '/3' }, { label: 'Four', href: '/4' }, { label: 'Five', href: '/5' }] },
    { frame: 'fo', label: 'Old form', href: '/old' },
  ] } }); });
  await page.route('**/host-update**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>host</title><p id="host">updating</p>' }));
  let socket;
  await page.routeWebSocket(/.*/, ws => { ws.connectToServer(); socket = ws; });
  await page.goto('/');
  await ready(page);
  const open = page.getByRole('button', { name: 'Open the panel of Models' });
  await expect(open).toHaveAttribute('title', 'Source changed');
  await expect(open).toHaveAttribute('data-noted', 'true');
  await expect(page.getByRole('button', { name: 'Open the panel of Other' })).not.toHaveAttribute('data-noted');
  await open.click();
  await expect(panel(page)).toContainText('Source changed');
  await expect(panel(page).locator('dt')).toHaveText(['Tracks', 'L2', 'L3', 'L4', 'L5', 'L6']);
  await expect(panel(page).getByRole('button')).toHaveText(['×', 'Update', 'History', 'Three', 'Four', 'Export', 'Fit to content']);
  await expect(panel(page)).toHaveCSS('background-color', 'rgb(4, 5, 6)');
  await expect(panel(page).getByRole('button', { name: 'History' })).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  await expect(panel(page).getByRole('button', { name: 'Update' })).toHaveClass('btn-primary');

  await panel(page).getByRole('button', { name: 'Update' }).click();
  const dialog = page.getByRole('dialog', { name: 'Update' });
  await expect(page.frameLocator('iframe[title="Update"]').locator('#host')).toHaveText('updating');
  expect(await page.locator('iframe[title="Update"]').getAttribute('src')).toBe('/host-update?canvas=main&frame=fr&embed=1');
  // A lost connection reloads the scene, which must not take the open page with it.
  const first = socket;
  await first.close();
  await expect.poll(() => socket !== first).toBe(true);
  await expect(page.frameLocator('iframe[title="Update"]').locator('#host')).toHaveText('updating');
  note = '';
  const before = asked;
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => asked).toBeGreaterThan(before);
  await expect(open).not.toHaveAttribute('data-noted');

  // A frame the host says nothing usable about has only the built-in buttons.
  await page.getByRole('button', { name: 'Open the panel of Other' }).click();
  await expect(panel(page).getByRole('button')).toHaveText(['×', 'Export', 'Fit to content']);
});

test('a viewer selects a frame by its name, and is offered nothing that writes', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-read-only': '1' } });
  const view = await context.newPage();
  let asked = 0;
  await view.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board' } }));
  await view.route('**/api/nav?canvas=main', route => { asked++; return route.fulfill({ json: { success: true, frames: [] } }); });
  await view.goto('/');
  await expect(view.getByText('View only')).toBeVisible();
  await expect(nameOf(view, 'fr')).toBeVisible();
  const empty = await inside(view, 'fr');
  await view.mouse.click(empty.x, empty.y);
  await expect(panel(view)).toHaveCount(0);
  const name = await nameOf(view, 'fr').boundingBox();
  await view.mouse.click(name.x + 5, name.y + name.height / 2);
  await expect(panel(view).getByRole('button')).toHaveText(['×', 'Export']);
  await view.mouse.click(empty.x, empty.y);
  await expect(panel(view)).toHaveCount(0);
  await view.getByRole('button', { name: 'Open the panel of Other' }).click();
  await expect(panel(view)).toContainText('Other');
  await view.keyboard.press('Escape');
  await expect(panel(view)).toHaveCount(0);
  expect(asked).toBe(0);
  await context.close();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('the panel is a sheet along the bottom, without what writes while locked', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.compact-bar .status-connected')).toBeVisible();
    await page.getByRole('button', { name: 'Open the panel of Models' }).tap();
    await expect(panel(page).getByRole('button')).toHaveText(['×', 'Export']);
    const box = await panel(page).boundingBox();
    expect(box.x).toBe(8);
    expect(box.width).toBe(374);
    expect(box.y).toBeGreaterThan(844 * 0.5);
    await panel(page).getByRole('button', { name: 'Close frame panel' }).tap();
    const name = await nameOf(page, 'fr').boundingBox();
    await page.touchscreen.tap(name.x + 5, name.y + name.height / 2);
    await expect(panel(page)).toContainText('Models');
    await page.getByRole('button', { name: 'Edit', exact: true }).tap();
    await expect(page.locator('.App-bottom-bar > .Island')).toBeVisible();
    await page.getByRole('button', { name: 'Open the panel of Models' }).tap();
    await expect(panel(page).getByRole('button', { name: 'Fit to content' })).toBeVisible();
    const sheet = await panel(page).boundingBox();
    const bar = await page.locator('.App-bottom-bar > .Island').boundingBox();
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y);
  });
});

test('a frame of another canvas picked in the list is selected once that canvas opens', async ({ page, request }) => {
  const { canvas } = await (await request.post('/api/canvases', { data: { name: `Panel ${Date.now().toString(36)}` } })).json();
  try {
    await request.post(`/c/${canvas.id}/api/elements/sync`, { data: { elements: [frame('oa', 'North', 200, 'a0')] } });
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Canvases', exact: true }).click();
    await page.getByRole('button', { name: `Show the frames of ${canvas.name}` }).click();
    await page.getByRole('treeitem', { name: 'North' }).click();
    await expect(panel(page)).toContainText('North');
  } finally { await request.delete(`/api/canvases/${canvas.id}`); }
});

test('a page opened at a frame shows its name and button below the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/#frame=Models');
  await ready(page);
  const toolbar = await page.locator('.excalidraw .App-toolbar').first().boundingBox();
  await expect.poll(async () => (await nameOf(page, 'fr').boundingBox()).y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
});

test('a frame the host did not list shows what it offers for other frames', async ({ page }) => {
  await page.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board' } }));
  await page.route('**/api/nav?canvas=main', route => route.fulfill({ json: { success: true,
    frames: [{ frame: 'fr', actions: [] }], otherFrames: { actions: [{ label: 'Start here', href: '/host-start' }] } } }));
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fo').click();
  await expect(panel(page).getByRole('button', { name: 'Start here' })).toBeVisible();
  await nameOf(page, 'fr').click();
  await expect(panel(page).getByText('Models')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Start here' })).toHaveCount(0);
});
