import { test, expect } from '@playwright/test';
import { base, answer } from './fixtures.mjs';
import { paintedBox, settled } from './canvas-pixels.mjs';

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('daigram-canvas-panel', 'open')));
test.afterEach(async ({ request }) => { await clear(request); });

const BLUE = [165, 216, 255]; // #a5d8ff
const RED = [255, 201, 201]; // #ffc9c9

const frame = (id, name, x, y = 0) => ({ ...base, id, type: 'frame', name, x, y, width: 800, height: 500 });
const box = (id, frameId, x, y, color) => ({ ...base, id, type: 'rectangle', x, y, width: 150, height: 100, backgroundColor: color, frameId });
// No frameId, as on a canvas from before arrows were put on the frame of their ends.
const arrow = (id, from, to) => ({ ...base, id, type: 'arrow', x: 360, y: 200, width: 80, height: 0, points: [[0, 0], [80, 0]],
  startBinding: { elementId: from, focus: 0, gap: 1 }, endBinding: { elementId: to, focus: 0, gap: 1 }, endArrowhead: 'arrow' });
const scene = () => [
  frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff'), box('b', 'fa', 450, 150, '#a5d8ff'), arrow('ab', 'a', 'b'),
  frame('fb', 'Beta', 2400), box('c', 'fb', 2600, 150, '#ffc9c9'),
];

async function clear(request) {
  await request.post('/api/elements/sync', { data: { elements: [] } });
  for (const c of (await (await request.get('/api/comments')).json()).comments) await request.delete(`/api/comments/${c.id}`);
}
async function open(page, request, elements = scene(), path = '/') {
  await clear(request);
  await request.post('/api/elements/sync', { data: { elements } });
  await page.goto(path);
  await expect.poll(async () => (await paintedBox(page, BLUE)) ?? (await paintedBox(page, RED))).not.toBeNull();
}
const comment = async (request, data) => (await (await request.post('/api/comments', { data: { text: 'why?', ...data } })).json()).comment.id;
const statuses = async (request, ids) => {
  const all = (await (await request.get('/api/comments')).json()).comments;
  return ids.map(id => all.find(c => c.id === id)?.status);
};
const ids = async request => (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted).map(e => e.id).sort();
const row = (page, name) => page.getByRole('treeitem', { name: new RegExp(`^${name}`) });
// The open canvas's name in the panel shows every frame.
const allFrames = page => page.locator('.canvas-row.current .canvas-name');
const both = async (page) => {
  await expect.poll(() => paintedBox(page, BLUE)).not.toBeNull();
  await expect.poll(() => paintedBox(page, RED)).not.toBeNull();
};

test('Delete frame takes the arrows between its shapes and resolves their comments, and undo brings both back', async ({ page, request }) => {
  await open(page, request);
  const pins = [await comment(request, { anchorElementId: 'a' }), await comment(request, { anchorElementId: 'ab' }), await comment(request, { anchorElementId: 'c' })];
  await expect(row(page, 'Alpha').locator('.frame-comments')).toHaveText('2');
  await row(page, 'Alpha').click();
  await row(page, 'Alpha').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete frame' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete "Alpha" and its 3 shapes and resolve 2 comments?');
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/delete-confirm.png` : test.info().outputPath('delete-confirm.png') });
  await answer(page, 'Delete');
  await expect.poll(() => ids(request)).toEqual(['c', 'fb']);
  await expect.poll(() => statuses(request, pins)).toEqual(['resolved', 'resolved', 'open']);
  await expect(page.locator('.comment-pin')).toHaveCount(1);

  await page.keyboard.press('Control+z');
  await expect.poll(() => ids(request)).toEqual(['a', 'ab', 'b', 'c', 'fa', 'fb']);
  await expect.poll(() => statuses(request, pins)).toEqual(['open', 'open', 'open']);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => ids(request)).toEqual(['c', 'fb']);
  await expect.poll(() => statuses(request, pins)).toEqual(['resolved', 'resolved', 'open']);
});

test('deleting again does not let an undo reopen a comment resolved by hand in between', async ({ page, request }) => {
  await open(page, request);
  const pin = await comment(request, { anchorElementId: 'a' });
  const remove = async () => {
    await row(page, 'Alpha').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete frame' }).click();
    await answer(page, 'Delete');
    await expect.poll(() => ids(request)).toEqual(['c', 'fb']);
  };
  await remove();
  await expect.poll(() => statuses(request, [pin])).toEqual(['resolved']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => statuses(request, [pin])).toEqual(['open']);
  await request.post(`/api/comments/${pin}/resolve`, { data: {} });
  await expect(page.locator('.comment-pin')).toHaveCount(0);
  await remove();
  await page.keyboard.press('Control+z');
  await expect.poll(() => ids(request)).toEqual(['a', 'ab', 'b', 'c', 'fa', 'fb']);
  await page.waitForTimeout(500);
  expect(await statuses(request, [pin])).toEqual(['resolved']);
});

for (const [way, press] of [
  ['the Delete key', page => page.keyboard.press('Delete')],
  ['the panel trash button', page => page.locator('.selected-shape-actions').getByRole('button', { name: 'Delete', exact: true }).click()],
  ['the right-click menu', async page => {
    await page.locator('[id*="-frame-name-"]').filter({ hasText: 'Alpha' }).click({ button: 'right' });
    await page.getByTestId('deleteSelectedElements').click();
  }],
]) {
  test(`${way} deletes a selected frame with the arrows between its shapes`, async ({ page, request }) => {
    await open(page, request);
    await row(page, 'Alpha').click();
    await expect(page.getByRole('button', { name: 'Resize to contents' })).toBeVisible();
    await press(page);
    await expect(page.getByRole('alertdialog')).toContainText('Delete "Alpha" and its 3 shapes?');
    await answer(page, 'Delete');
    await expect.poll(() => ids(request)).toEqual(['c', 'fb']);
  });
}

test('a frame with only a comment pinned inside it asks before resolving it', async ({ page, request }) => {
  await open(page, request, [frame('fa', 'Alpha', 0), frame('fb', 'Beta', 2400), box('c', 'fb', 2600, 150, '#ffc9c9')]);
  const pin = await comment(request, { x: 100, y: 100 });
  await expect(row(page, 'Alpha').locator('.frame-comments')).toHaveText('1');
  await row(page, 'Alpha').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete frame' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete "Alpha" and resolve 1 comment?');
  await answer(page, 'Delete');
  await expect.poll(() => statuses(request, [pin])).toEqual(['resolved']);
});

test('a canvas with several frames opens on all of them, and the canvas name and Shift+1 come back there', async ({ page, request }) => {
  await open(page, request);
  await both(page);
  await row(page, 'Alpha').click();
  await expect(page).toHaveURL(/#frame=Alpha$/);
  await expect.poll(() => paintedBox(page, RED)).toBeNull();

  await allFrames(page).click();
  await both(page);
  await expect(page).not.toHaveURL(/#frame=/);
  await expect(page.locator('.frame-dim')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resize to contents' })).toHaveCount(0);
  if (process.env.SHOTS) { await settled(page, RED); await page.screenshot({ path: `${process.env.SHOTS}/all-frames.png` }); }

  await row(page, 'Beta').click();
  await expect.poll(() => paintedBox(page, BLUE)).toBeNull();
  await page.keyboard.press('Shift+1');
  await both(page);
});

test('a frame in the address is where the canvas opens', async ({ page, request }) => {
  await open(page, request, scene(), '/#frame=Beta');
  await settled(page, RED);
  await expect.poll(() => paintedBox(page, BLUE)).toBeNull();
});

test('frames one above another all fit, the top name below the toolbar', async ({ page, request }) => {
  await open(page, request, [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff'), frame('fb', 'Beta', 0, 1200), box('c', 'fb', 200, 1350, '#ffc9c9')]);
  await both(page);
  await settled(page, RED);
  const name = await page.locator('[id*="-frame-name-"]').filter({ hasText: 'Alpha' }).boundingBox();
  const toolbar = await page.locator('.App-toolbar').boundingBox();
  expect(name.y).toBeGreaterThan(toolbar.y + toolbar.height);
});

test('a canvas too wide to read as a whole opens at its first frame, and the canvas name still shows every one', async ({ page, request }) => {
  await open(page, request, [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff'), frame('fb', 'Beta', 9000), box('c', 'fb', 9200, 150, '#ffc9c9')]);
  await settled(page, BLUE);
  await expect(row(page, 'Alpha')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => paintedBox(page, RED)).toBeNull();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wide-canvas-opens.png` });
  await allFrames(page).click();
  await both(page);
});

test('a viewer gets every frame back from the Frames heading', async ({ browser, request }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-read-only': '1' } });
  await context.addInitScript(() => localStorage.setItem('daigram-canvas-panel', 'open'));
  const page = await context.newPage();
  await open(page, request);
  await both(page);
  await row(page, 'Alpha').click();
  await expect.poll(() => paintedBox(page, RED)).toBeNull();
  await page.getByRole('button', { name: 'Frames', exact: true }).click();
  await both(page);
  await context.close();
});

const strip = () => {
  const names = ['Login', 'Roles', 'Grants', 'Tokens', 'Audit', 'Errors'];
  const colours = ['#a5d8ff', '#ffc9c9', '#b2f2bb', '#ffec99', '#d0bfff', '#99e9f2'];
  return [...names.flatMap((name, i) => [
    { ...frame(`f${i}`, name, i * 3200), width: 1600, height: 1000 },
    { ...box(`s${i}`, `f${i}`, i * 3200 + 200, 300, colours[i]), width: 500, height: 300 },
    { ...box(`t${i}`, `f${i}`, i * 3200 + 900, 300, colours[i]), width: 500, height: 300 },
    { ...arrow(`a${i}`, `s${i}`, `t${i}`), x: i * 3200 + 701, y: 450, width: 198, points: [[0, 0], [198, 0]] },
  ]), { ...arrow('across', 't0', 's4'), x: 1401, y: 450, width: 11598, points: [[0, 0], [11598, 0]] }];
};
const framesAt = async request => (await (await request.get('/api/elements')).json()).elements
  .filter(e => e.type === 'frame' && !e.isDeleted).map(e => [e.id, e.x, e.y]).sort();

test('Arrange frames puts them in a grid with everything on them, and one undo takes it back', async ({ page, request }) => {
  await open(page, request, strip());
  const pin = await comment(request, { x: 10300, y: 700 });
  const onShape = await comment(request, { anchorElementId: 's5' });
  const before = await framesAt(request);
  const at = async id => (await (await request.get(`/api/elements/${id}`)).json()).element;
  const pinAt = async id => {
    const c = (await (await request.get('/api/comments')).json()).comments.find(c => c.id === id);
    const anchor = await at(c.anchorElementId);
    return [anchor.x + c.dx, anchor.y + c.dy];
  };
  const shot = async name => { if (process.env.SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
  await allFrames(page).click();
  await shot('six-before');

  await canvasMenu(page);
  await arrangeItem(page).click();
  await answer(page, 'Move');
  await expect.poll(() => framesAt(request)).toEqual([['f0', 0, 0], ['f1', 1780, 0], ['f2', 3560, 0], ['f3', 0, 1180], ['f4', 1780, 1180], ['f5', 3560, 1180]]);
  await expect.poll(async () => [(await at('s3')).x, (await at('s3')).y, (await at('a3')).x, (await at('a3')).y]).toEqual([200, 1480, 701, 1630]);
  // Pinned where nothing is, in the fourth frame; and on a shape of the sixth.
  expect(await pinAt(pin)).toEqual([700, 1880]);
  expect(await pinAt(onShape)).toEqual([4260, 1480]);
  const across = await at('across');
  const end = across.points.at(-1);
  expect(Math.abs(across.x - 1400)).toBeLessThan(20);
  // Its far end is still on the shape, now in the middle frame of the second row.
  expect(across.x + end[0]).toBeGreaterThan(1900);
  expect(across.x + end[0]).toBeLessThan(2500);
  expect(across.y + end[1]).toBeGreaterThan(1460);
  await shot('six-after');

  await page.keyboard.press('Control+z');
  await expect.poll(() => framesAt(request)).toEqual(before);
  await expect.poll(async () => [(await at('s3')).x, (await at('across')).points.at(-1)[0]]).toEqual([9800, 11598]);
  expect(await pinAt(pin)).toEqual([10300, 700]);
});

const inRow = () => [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff'), frame('fb', 'Beta', 3000), box('c', 'fb', 3200, 150, '#ffc9c9'),
  { ...arrow('tail', 'c', 'gone'), frameId: 'fb', x: 3400, y: 400, width: 100, points: [[0, 0], [100, 0]], endBinding: null }];
const xs = async request => Object.fromEntries((await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted).map(e => [e.id, e.x]));
const arrangeItem = page => page.getByRole('button', { name: 'Arrange frames' });
const canvasMenu = page => page.getByRole('button', { name: 'Actions for Main' }).click();

test('a double click on Arrange frames moves them once, and a free arrow end goes with its frame', async ({ page, request }) => {
  await open(page, request, inRow());
  await comment(request, { x: 3700, y: 450 });
  await expect(row(page, 'Beta').locator('.frame-comments')).toHaveText('1');
  await canvasMenu(page);
  await arrangeItem(page).dblclick();
  await expect(page.getByRole('alertdialog')).toHaveCount(1);
  await answer(page, 'Move');
  await expect.poll(async () => (await xs(request)).fb).toBe(980);
  await page.waitForTimeout(2000);
  expect(await xs(request)).toMatchObject({ fa: 0, fb: 980, c: 1180 });
  const tail = (await (await request.get('/api/elements/tail')).json()).element;
  expect(tail.x + tail.points.at(-1)[0]).toBe(1480);
});

test('Arrange frames moves nothing when a pin cannot go with its frame', async ({ page, request }) => {
  await open(page, request, inRow());
  await comment(request, { x: 3700, y: 450 });
  await expect(row(page, 'Beta').locator('.frame-comments')).toHaveText('1');
  await page.route('**/anchor', route => route.fulfill({ status: 403, json: { success: false, error: 'Read-only' } }));
  await canvasMenu(page);
  await arrangeItem(page).click();
  await answer(page, 'Move');
  await expect(page.getByText('Comment failed: Read-only')).toBeVisible();
  await page.waitForTimeout(2000);
  expect(await xs(request)).toMatchObject({ fa: 0, fb: 3000, c: 3200 });
});

test('Arrange frames is in the menu only with two frames or more, and not while viewing', async ({ page, request }) => {
  await open(page, request, [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff')]);
  await canvasMenu(page);
  await expect(page.getByRole('button', { name: 'Rename' })).toBeVisible();
  await expect(arrangeItem(page)).toHaveCount(0);
  await open(page, request);
  await page.keyboard.press('Alt+r');
  await canvasMenu(page);
  await expect(page.getByRole('button', { name: 'Rename' })).toBeVisible();
  await expect(arrangeItem(page)).toHaveCount(0);
});

test('Arrange frames asks first, keeps the order the frames are read in, and then has nothing to do', async ({ page, request }) => {
  // Listed last to first; "Beta" a little lower than "Alpha" in the same row, "Gamma" below them.
  await open(page, request, [frame('fc', 'Gamma', 0, 1400), frame('fb', 'Beta', 2400, 150), frame('fa', 'Alpha', 0, 0),
    box('a', 'fa', 200, 150, '#a5d8ff'), box('b', 'fb', 2600, 300, '#ffc9c9'), box('c', 'fc', 200, 1550, '#b2f2bb')]);
  const before = await framesAt(request);
  await canvasMenu(page);
  await arrangeItem(page).click();
  await expect(page.getByRole('alertdialog')).toContainText('Move all 3 frames into a grid? You can undo.');
  await answer(page, 'Cancel');
  await page.waitForTimeout(2000);
  expect(await framesAt(request)).toEqual(before);

  await canvasMenu(page);
  await arrangeItem(page).click();
  await answer(page, 'Move');
  const grid = [['fa', 0, 0], ['fb', 980, 0], ['fc', 1960, 0]];
  await expect.poll(() => framesAt(request)).toEqual(grid);

  await canvasMenu(page);
  await arrangeItem(page).click();
  await expect(page.getByText('The frames are already in a grid')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await framesAt(request)).toEqual(grid);
});

// Where a pin on a frame stands on the canvas.
const pinAt = async (request, id) => {
  const c = (await (await request.get('/api/comments')).json()).comments.find(c => c.id === id);
  const anchor = (await (await request.get(`/api/elements/${c.anchorElementId}`)).json()).element;
  return [anchor.x + c.dx, anchor.y + c.dy];
};

test('a comment added while Arrange frames asks goes with its frame', async ({ page, request }) => {
  await open(page, request, inRow());
  await canvasMenu(page);
  await arrangeItem(page).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  const pin = await comment(request, { x: 3700, y: 450 });
  await expect(row(page, 'Beta').locator('.frame-comments')).toHaveText('1');
  await answer(page, 'Move');
  await expect.poll(async () => (await xs(request)).fb).toBe(980);
  expect(await pinAt(request, pin)).toEqual([1680, 450]);
});

test('Arrange frames right after a frame was nudged or added keeps the pins in place', async ({ page, request }) => {
  await open(page, request, inRow());
  const pin = await comment(request, { x: 3700, y: 450 });
  await expect(row(page, 'Beta').locator('.frame-comments')).toHaveText('1');
  await row(page, 'Beta').click();
  await expect(page.getByRole('button', { name: 'Resize to contents' })).toBeVisible();
  await page.keyboard.press('Shift+ArrowRight');
  await page.getByRole('button', { name: 'Add frame' }).click();
  await page.keyboard.press('Enter');
  // On the new frame, which the server does not have yet.
  const fresh = await comment(request, { x: 4900, y: 100 });
  await expect(row(page, 'Frame 1').locator('.frame-comments')).toHaveText('1');
  await canvasMenu(page);
  await arrangeItem(page).click();
  await answer(page, 'Move');
  await expect.poll(async () => (await xs(request)).fb).toBe(980);
  expect((await xs(request)).c).toBe(1180);
  const [x] = await pinAt(request, pin);
  expect(x).toBe(980 + 700 - 5);
  expect((await pinAt(request, fresh))[0]).toBeLessThan(4000);
});

test('the label of a loose arrow does not push the grid down', async ({ page, request }) => {
  await open(page, request, [...inRow(), { ...arrow('note', 'gone', 'gone'), x: 1200, y: 100, startBinding: null, endBinding: null, boundElements: [{ id: 'says', type: 'text' }] },
    { ...base, id: 'says', type: 'text', x: 1220, y: 90, width: 40, height: 20, text: 'then', originalText: 'then', fontSize: 16, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', containerId: 'note', autoResize: true, lineHeight: 1.25 }]);
  await canvasMenu(page);
  await arrangeItem(page).click();
  await answer(page, 'Move');
  await expect.poll(() => framesAt(request)).toEqual([['fa', 0, 0], ['fb', 980, 0]]);
});

test('frames are added in rows of three', async ({ page, request }) => {
  await open(page, request, [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff')]);
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Add frame' }).click();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await framesAt(request)).length).toBe(i + 2);
  }
  expect((await framesAt(request)).map(([, x, y]) => [x, y]).sort((a, b) => a[1] - b[1] || a[0] - b[0])).toEqual([[0, 0], [980, 0], [2760, 0], [0, 1180]]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test('the canvas opens on all frames, and the canvas name comes back there and closes the panel', async ({ page, request }) => {
    await open(page, request, [frame('fa', 'Alpha', 0), box('a', 'fa', 200, 150, '#a5d8ff'), frame('fb', 'Beta', 0, 1200), box('c', 'fb', 200, 1350, '#ffc9c9')]);
    await both(page);
    await settled(page, RED);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-all-frames.png` });
    await page.getByRole('button', { name: /^Canvases/ }).tap();
    await row(page, 'Alpha').tap();
    await expect.poll(() => paintedBox(page, RED)).toBeNull();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-panel.png` });
    await allFrames(page).tap();
    await expect(allFrames(page)).toHaveCount(0);
    await both(page);
  });

  test('Arrange frames is in the canvas menu', async ({ page, request }) => {
    await open(page, request, inRow());
    await page.getByRole('button', { name: 'Edit', exact: true }).tap();
    await page.getByRole('button', { name: /^Canvases/ }).tap();
    await page.getByRole('button', { name: 'Actions for Main' }).tap();
    await arrangeItem(page).tap();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Move' }).tap();
    await expect.poll(async () => (await xs(request)).fb).toBe(980);
  });
});
