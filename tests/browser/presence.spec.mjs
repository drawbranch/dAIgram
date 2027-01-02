import { test, expect } from '@playwright/test';
import { base } from './fixtures.mjs';

const box = { ...base, id: 'box', type: 'rectangle', x: 300, y: 150, width: 200, height: 100, backgroundColor: '#a5d8ff', index: 'a0' };

test.afterEach(async ({ request }) => { await request.post('/api/elements/sync', { data: { elements: [] } }); });

// What each page receives about the others.
async function person(browser, name, options = {}) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-display-name': name }, ...options });
  const page = await context.newPage();
  const peers = new Map();
  const sent = [];
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload);
      if (message.type !== 'presence') return;
      for (const peer of message.peers) {
        if (peer.left) peers.delete(peer.id);
        else peers.set(peer.id, { ...peers.get(peer.id), ...peer });
      }
    });
    socket.on('framesent', ({ payload }) => { const message = JSON.parse(payload); if (message.type === 'presence') sent.push(message); });
  });
  await page.goto('/');
  await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
  return { context, page, sent, one: () => [...peers.values()][0], count: () => peers.size };
}

const avatars = (page) => page.locator('.UserList__wrapper .Avatar, .UserList__more');
const setVisibility = (page, state) => page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

test('two people on a canvas see each other, by pointer, selection and name, until one leaves', async ({ browser, request }) => {
  await request.post('/api/elements/sync', { data: { elements: [box] } });
  const ann = await person(browser, 'Ann');
  await ann.page.mouse.move(700, 500, { steps: 5 });
  // Alone, she says she is here and nothing more.
  await expect(avatars(ann.page)).toHaveCount(0);
  expect(ann.sent).toEqual([{ type: 'presence' }]);

  const ben = await person(browser, 'Ben');
  await expect(avatars(ann.page)).toHaveCount(1);
  await expect(avatars(ben.page)).toHaveCount(1);
  expect(ben.one().name).toBe('Ann');

  // The view is not moved, so the scene's coordinates are the canvas's.
  const at = await ann.page.locator('.excalidraw canvas.interactive').boundingBox();
  await ann.page.mouse.move(600, 450, { steps: 5 });
  await expect.poll(() => ben.one().pointer).toMatchObject({ x: 600 - at.x, y: 450 - at.y });

  await ann.page.mouse.click(400, 250);
  await expect.poll(() => ben.one().selected).toEqual(['box']);

  await setVisibility(ann.page, 'hidden');
  await expect(avatars(ben.page)).toHaveCount(0);
  await setVisibility(ann.page, 'visible');
  await expect(avatars(ben.page)).toHaveCount(1);
  await expect(avatars(ann.page)).toHaveCount(1);

  await ann.context.close();
  await expect(avatars(ben.page)).toHaveCount(0);
  expect(ben.count()).toBe(0);
  await ben.context.close();
});

test('the other person’s moving pointer does not hold back saving', async ({ browser, request }) => {
  await request.post('/api/elements/sync', { data: { elements: [box] } });
  const ann = await person(browser, 'Ann');
  const ben = await person(browser, 'Ben');
  await expect(avatars(ann.page)).toHaveCount(1);
  await ann.page.mouse.click(400, 220);
  await ann.page.keyboard.press('ArrowRight');
  let moving = true;
  const wander = (async () => {
    for (let i = 0; moving && i < 400; i++) { await ben.page.mouse.move(600 + (i % 20) * 5, 450); await ben.page.waitForTimeout(40); }
  })();
  await expect.poll(async () => (await (await request.get('/api/elements')).json()).elements[0].x, { timeout: 8000 }).toBe(301);
  moving = false;
  await wander;
  await ann.context.close();
  await ben.context.close();
});

test('view mode still points, a lifted finger points nowhere, and another canvas is another room', async ({ browser, request }) => {
  await request.post('/api/canvases', { data: { name: 'Elsewhere' } });
  const ann = await person(browser, 'Ann', { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
  const ben = await person(browser, 'Ben');
  await expect(avatars(ben.page)).toHaveCount(1);

  // A phone opens in view mode.
  const touch = await ann.context.newCDPSession(ann.page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 400 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 140, y: 420 }] });
  await expect.poll(() => ben.one().pointer).toBeTruthy();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => ben.one().pointer).toBeNull();

  await ben.page.goto('/c/elsewhere');
  await expect(ben.page.locator('.excalidraw canvas.interactive')).toBeVisible();
  await expect(avatars(ann.page)).toHaveCount(0);
  await expect(avatars(ben.page)).toHaveCount(0);

  await ann.context.close();
  await ben.context.close();
  await request.delete('/api/canvases/elsewhere?purge=1');
});
