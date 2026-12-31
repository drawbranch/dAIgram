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
const BUILT_IN = ['Zoom to frame', 'Resize to contents', 'Export', 'Copy link to this'];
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
  await expect(page.locator('.selected-shape-actions').getByRole('region', { name: 'Frame panel' })).toBeVisible();
  await expect(panel(page).getByRole('button')).toHaveText(BUILT_IN);
  await expect(panel(page).getByRole('button', { name: 'Resize to contents' })).toBeEnabled();
  await expect(page.locator('.frame-panel')).toHaveCount(0);

  const empty = await inside(page, 'fr');
  await page.mouse.click(empty.x, empty.y);
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Open the panel of Other' }).click();
  await expect(panel(page).getByRole('button', { name: 'Resize to contents' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Canvases', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Models' }).click();
  await expect(panel(page)).toBeVisible();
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

test('Export opens the dialog with the frame chosen, and Resize to contents fits it', async ({ page, request }) => {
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
  await panel(page).getByRole('button', { name: 'Resize to contents' }).click();
  await expect.poll(async () => (await stored(request, 'fr')).width).toBe(196);
  await expect(panel(page).getByRole('button', { name: 'Resize to contents' })).toBeDisabled();
});

test('Zoom to frame brings the frame into view without changing it', async ({ page, request }) => {
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fr').click();
  const before = await nameOf(page, 'fo').boundingBox();
  await panel(page).getByRole('button', { name: 'Zoom to frame' }).click();
  await expect.poll(async () => (await nameOf(page, 'fr').boundingBox()).x).not.toBe(200);
  // The other frame's name is gone once it is out of view, and boundingBox would wait for it.
  await expect.poll(async () => (await nameOf(page, 'fo').count() ? (await nameOf(page, 'fo').boundingBox())?.x : -1)).not.toBe(before.x);
  await expect(page).toHaveURL(/#frame=Models$/);
  expect((await stored(request, 'fr')).width).toBe(400);
});

test('a link copied from a frame opens at that frame', async ({ page, context, request }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await request.post('/api/elements/sync', { data: { elements: [frame('fr', 'Models', 200, 'a0'), frame('far', 'Far', 6000, 'a1')] } });
  await page.goto('/#frame=Far');
  await ready(page);
  await nameOf(page, 'far').click();
  await panel(page).getByRole('button', { name: 'Copy link to this' }).click();
  await expect(panel(page).getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(`${new URL(page.url()).origin}/?element=far`);
  const other = await context.newPage();
  await other.goto(link);
  await ready(other);
  // Fitted to the view: its name is near the top left, and the whole width is on screen.
  await expect.poll(async () => (await nameOf(other, 'far').boundingBox())?.x ?? 9999).toBeLessThan(500);
  await expect(nameOf(other, 'fr')).toHaveCount(0);
});

test('a host\'s note, details and actions for a frame are in its panel, and an action opens its page', async ({ page }) => {
  let note = 'Source changed';
  let asked = 0;
  let asks = '';
  await page.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board', stylesheet: '/acme.css' } }));
  await page.route('**/acme.css', route => route.fulfill({ contentType: 'text/css', body: '.app { --ui-button: rgb(1, 2, 3); --ui-button-ink: rgb(250, 250, 250); --ui-surface: rgb(4, 5, 6); }' }));
  await page.route('**/api/nav?canvas=main&*', route => { asked++; asks = route.request().url(); return route.fulfill({ json: { success: true, links: [], frames: [
    { frame: 'fr', note, details: [{ label: 'Tracks', value: 'docs/models.md' }, { label: 'Bad' }, ...[2, 3, 4, 5, 6, 7].map(i => ({ label: `L${i}`, value: `v${i}` }))],
      actions: [{ label: 'Elsewhere', href: 'https://evil.example' }, { label: 'Protocol', href: '//evil.example' }, { label: 'Update', href: '/host-update', primary: true },
        { label: 'History', href: '/host-history', group: 'frame', icon: 'history', note: 'a note far too long to fit here', title: 'Past of Models' }, { label: 'Three', href: '/3', group: 'Sync', icon: 'swap' },
        { label: 'Four', href: '/4', primary: true, icon: 'nope' }, { label: 'Five', href: '/5', group: 'sync' }, { label: 'Six', href: '/6' }, ...[7, 8, 9, 10, 11, 12].map(i => ({ label: `More ${i}`, href: `/${i}` })), { label: 'Thirteen', href: '/13' }] },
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
  await page.getByRole('button', { name: /^Canvases/ }).click();
  const rows = page.getByRole('tree', { name: 'Frames' });
  await expect(rows.getByRole('treeitem', { name: /Models/ }).getByRole('img', { name: 'Source changed' })).toBeVisible();
  await expect(rows.getByRole('treeitem', { name: /Other/ }).getByRole('img')).toHaveCount(0);
  await page.getByRole('button', { name: /^Canvases/ }).click();
  await open.click();
  await expect(panel(page)).toContainText('Source changed');
  await expect(panel(page).locator('dt')).toHaveText(['Tracks', 'L2', 'L3', 'L4', 'L5', 'L6']);
  // One filled button, the rows without a group, the host's groups, then the built-in section.
  // Twelve of the host's are shown, the two refused addresses aside; the thirteenth is not.
  await expect(panel(page).getByRole('button')).toHaveText(['Update', 'Four', 'Six', 'More 7', 'More 8', 'More 9', 'More 10', 'More 11', 'More 12', 'Three', 'Five', /^History/, ...BUILT_IN]);
  expect(asks).toContain('actions=12');
  await expect(panel(page).locator('.panel-note')).toHaveText(['a note far too long']);
  await expect(panel(page).locator('.btn-primary')).toHaveText(['Update']);
  await expect(panel(page).getByRole('group', { name: 'Sync' }).getByRole('button')).toHaveText(['Three', 'Five']);
  await expect(panel(page).getByRole('group', { name: 'Frame', exact: true }).getByRole('button')).toHaveText([/^History/, ...BUILT_IN]);
  await expect(panel(page).getByRole('button', { name: 'Four' }).locator('path')).toHaveCount(0);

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

  await open.click();
  await panel(page).getByRole('button', { name: /^History/ }).click();
  await expect(page.getByRole('dialog', { name: 'Past of Models' })).toContainText('Past of Models');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // A frame the host says nothing usable about has only the built-in buttons.
  await page.getByRole('button', { name: 'Open the panel of Other' }).click();
  await expect(panel(page).getByRole('button')).toHaveText(BUILT_IN);
});

test('a host\'s buttons for an element are in the panel while it is selected, and open its page for that element', async ({ page }) => {
  await page.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board' } }));
  await page.route('**/api/nav?canvas=main&*', route => route.fulfill({ json: { success: true,
    elements: [{ element: 'box', note: 'Watched', details: [{ label: 'Since', value: 'May' }], actions: [{ label: 'Stop watching', href: '/host-stop' }] }],
    otherElements: { actions: [{ label: 'Watch this', href: '/host-watch?from=panel' }] } } }));
  await page.route('**/host-watch**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>host</title>' }));
  await page.request.post('/api/elements/batch', { data: { elements: [{ ...base, id: 'line', type: 'arrow', x: 700, y: 600, width: 200, height: 0, points: [[0, 0], [200, 0]] }] } });
  await page.goto('/');
  await ready(page);
  const actions = page.getByRole('group', { name: 'Element actions' });
  await page.mouse.click(240, 322); // the page is 52px below the top of the window
  await expect(actions).toContainText('Watched');
  await expect(actions).toContainText('May');
  await expect(actions.getByRole('button', { name: 'Stop watching' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Watch this' })).toHaveCount(0);
  await page.mouse.click(800, 652);
  await actions.getByRole('button', { name: 'Watch this' }).click();
  await expect(page.getByRole('dialog', { name: 'Watch this' })).toBeVisible();
  expect(await page.locator('iframe[title="Watch this"]').getAttribute('src')).toBe('/host-watch?from=panel&canvas=main&element=line&embed=1');
});

test('a viewer selects a frame by its name, and is offered nothing that writes', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-read-only': '1' } });
  const view = await context.newPage();
  let asked = 0;
  await view.route('**/api/nav', route => route.fulfill({ json: { success: true, links: [], name: 'Acme board' } }));
  await view.route('**/api/nav?canvas=main&*', route => { asked++; return route.fulfill({ json: { success: true, frames: [] } }); });
  await view.goto('/');
  await expect(view.getByText('Read-only')).toBeVisible();
  await expect(nameOf(view, 'fr')).toBeVisible();
  const empty = await inside(view, 'fr');
  await view.mouse.click(empty.x, empty.y);
  await expect(panel(view)).toHaveCount(0);
  const name = await nameOf(view, 'fr').boundingBox();
  await view.mouse.click(name.x + 5, name.y + name.height / 2);
  await expect(panel(view).getByRole('button')).toHaveText(['×', 'Zoom to frame', 'Export', 'Copy link to this']);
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
    await expect(panel(page).getByRole('button')).toHaveText(['×', 'Zoom to frame', 'Export', 'Copy link to this']);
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
    await expect(panel(page).getByRole('button', { name: 'Resize to contents' })).toBeVisible();
    const sheet = await panel(page).boundingBox();
    const bar = await page.locator('.App-bottom-bar > .Island').boundingBox();
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y);
  });
});

test('a frame picked in the list is not put under the format panel', async ({ page, request }) => {
  await request.post('/api/elements/sync', { data: { elements: [{ ...frame('wide', 'Wide', 200, 'a0'), width: 2000 }] } });
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Canvases', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Wide' }).click();
  await expect(panel(page)).toBeVisible();
  const clear = async () => (await nameOf(page, 'wide').boundingBox()).x - (await page.locator('.selected-shape-actions .panelColumn').boundingBox()).x - (await page.locator('.selected-shape-actions .panelColumn').boundingBox()).width;
  await expect.poll(clear).toBeGreaterThanOrEqual(0);
});

test('a frame of another canvas picked in the list is selected once that canvas opens', async ({ page, request }) => {
  const { canvas } = await (await request.post('/api/canvases', { data: { name: `Panel ${Date.now().toString(36)}` } })).json();
  try {
    await request.post(`/c/${canvas.id}/api/elements/sync`, { data: { elements: [{ ...frame('oa', 'North', 200, 'a0'), width: 2000 }] } });
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Canvases', exact: true }).click();
    await page.getByRole('button', { name: `Show the frames of ${canvas.name}` }).click();
    await page.getByRole('treeitem', { name: 'North' }).click();
    await expect(panel(page)).toBeVisible();
    const column = page.locator('.selected-shape-actions .panelColumn');
    await expect.poll(async () => { const at = await column.boundingBox(); return (await nameOf(page, 'oa').boundingBox()).x - at.x - at.width; }).toBeGreaterThanOrEqual(0);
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
  await page.route('**/api/nav?canvas=main&*', route => route.fulfill({ json: { success: true,
    frames: [{ frame: 'fr', actions: [] }], otherFrames: { actions: [{ label: 'Start here', href: '/host-start' }] } } }));
  await page.goto('/');
  await ready(page);
  await nameOf(page, 'fo').click();
  await expect(panel(page).getByRole('button', { name: 'Start here' })).toBeVisible();
  await nameOf(page, 'fr').click();
  await expect(panel(page).getByRole('button', { name: 'Zoom to frame' })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Start here' })).toHaveCount(0);
});
