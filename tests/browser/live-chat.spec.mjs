import { test, expect } from '@playwright/test';
import { base } from './fixtures.mjs';

const box = { ...base, id: 'box', type: 'rectangle', x: 300, y: 150, width: 200, height: 100, backgroundColor: '#a5d8ff', index: 'a0' };

test.afterEach(async ({ request }) => {
  await request.post('/api/elements/sync', { data: { elements: [] } });
  // What was said stays with a canvas, so each test uses its own and removes it.
  for (const canvas of (await (await request.get('/api/canvases')).json()).canvases) {
    if (canvas.id !== 'main') await request.delete(`/api/canvases/${canvas.id}?purge=1`);
  }
});

const canvas = async (request, name) => (await (await request.post('/api/canvases', { data: { name } })).json()).canvas.id;

async function person(browser, path, name, options = {}) {
  const context = await browser.newContext({ extraHTTPHeaders: name ? { 'x-daigram-display-name': name } : {}, ...options });
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
  return { context, page };
}

const chatButton = (page) => page.getByRole('button', { name: /^Chat/ });
const people = (page) => page.getByRole('tab', { name: /^Lobby/ });
const composer = (page) => page.getByLabel('Message to the others');
const said = (page) => page.locator('.chat-message');

test('alone and without a name the chat is as it was', async ({ browser, request }) => {
  const id = await canvas(request, 'Solo');
  const solo = await person(browser, `/c/${id}`);
  await chatButton(solo.page).click();
  await expect(solo.page.locator('.ai-head strong')).toHaveText('Agent');
  await expect(solo.page.getByRole('tab')).toHaveCount(0);
  await solo.context.close();
});

test('people on a canvas talk to each other, with unread counted and a late joiner caught up', async ({ browser, request }) => {
  const id = await canvas(request, 'Talk');
  const other = await canvas(request, 'Elsewhere');
  const ann = await person(browser, `/c/${id}`, 'Ann');
  const ben = await person(browser, `/c/${id}`, 'Ben');

  await chatButton(ann.page).click();
  await people(ann.page).click();
  await expect(ann.page.locator('.chat-here')).toHaveText('Here now: Ben');
  // Plain words under a host's drawn buttons too: no box and no shadow, the open one underlined.
  await expect(ann.page.getByRole('tab')).toHaveText(['Agent', 'Lobby']);
  await ann.page.addStyleTag({ content: '.app { --ui-line-width: 2px; --ui-line: red; --ui-button-shadow: 2px 3px 0 red }' });
  for (const plain of [people(ann.page), ann.page.getByRole('button', { name: 'Close chat' })]) await expect(plain).toHaveCSS('box-shadow', 'none');
  await expect(ann.page.getByRole('tab', { name: 'Agent' })).toHaveCSS('border-top-width', '0px');
  await expect(people(ann.page)).toHaveCSS('border-bottom-width', '2px');
  await ann.page.getByRole('tab', { name: 'Agent' }).click();
  for (const name of ['Connect', 'New chat']) {
    await expect(ann.page.getByRole('button', { name, exact: true })).toHaveCSS('box-shadow', 'none');
    await expect(ann.page.getByRole('button', { name, exact: true })).toHaveCSS('border-top-width', '0px');
  }
  await people(ann.page).click();
  await composer(ann.page).fill('<img src=x onerror="window.pwned=1"> https://example.com');
  await composer(ann.page).press('Shift+Enter');
  await composer(ann.page).pressSequentially('second line');
  await composer(ann.page).press('Enter');
  await expect(composer(ann.page)).toHaveValue('');
  await expect(said(ann.page)).toHaveText(['You<img src=x onerror="window.pwned=1"> https://example.com\nsecond line']);

  // Closed, Ben's drawer only counts; opened, it is on what was said.
  await expect(chatButton(ben.page).locator('.chat-unread')).toHaveText('1');
  await chatButton(ben.page).click();
  await expect(people(ben.page)).toHaveAttribute('aria-selected', 'true');
  await expect(said(ben.page).locator('.chat-author')).toHaveText(['Ann']);
  await expect(said(ben.page).locator('img, a')).toHaveCount(0);
  await expect(chatButton(ben.page).locator('.chat-unread')).toHaveCount(0);
  expect(await ben.page.evaluate(() => window.pwned)).toBeUndefined();

  await ben.page.getByRole('tab', { name: 'Agent' }).click();
  await composer(ann.page).fill('still there?');
  await ann.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(people(ben.page).locator('.chat-unread')).toHaveText('1');
  await people(ben.page).click();
  await expect(ben.page.locator('.chat-unread')).toHaveCount(0);

  const cat = await person(browser, `/c/${id}`, 'Cat');
  await chatButton(cat.page).click();
  await expect(said(cat.page).locator('.chat-author')).toHaveText(['Ann', 'Ann']);

  // A reload keeps what was yours, and another canvas has its own chat.
  await ann.page.reload();
  await chatButton(ann.page).click();
  await people(ann.page).click();
  await expect(said(ann.page).locator('.chat-author')).toHaveText(['You', 'You']);
  await ann.page.goto(`/c/${other}`);
  await chatButton(ann.page).click();
  await people(ann.page).click();
  await expect(ann.page.locator('.chat-here')).toHaveText('Nobody else is here now.');
  await expect(said(ann.page)).toHaveCount(0);
  for (const who of [ann, ben, cat]) await who.context.close();
});

test('switching canvases in the page swaps the chat', async ({ browser, request }) => {
  const id = await canvas(request, 'First');
  await canvas(request, 'Second');
  const ann = await person(browser, `/c/${id}`, 'Ann');
  await chatButton(ann.page).click();
  await people(ann.page).click();
  await composer(ann.page).fill('only on First');
  await composer(ann.page).press('Enter');
  await expect(said(ann.page)).toHaveCount(1);
  await ann.page.getByRole('button', { name: 'Canvases' }).click();
  await ann.page.locator('.canvas-panel').getByRole('button', { name: 'Second', exact: true }).click();
  await expect(ann.page).toHaveURL(/\/c\/second$/);
  await chatButton(ann.page).click();
  await people(ann.page).click();
  await expect(said(ann.page)).toHaveCount(0);
  await ann.context.close();
});

test('a refused message comes back to the box', async ({ browser, request }) => {
  const id = await canvas(request, 'Fast');
  const ann = await person(browser, `/c/${id}`, 'Ann');
  await chatButton(ann.page).click();
  await people(ann.page).click();
  for (let i = 1; i <= 6; i++) {
    await composer(ann.page).fill(`quick ${i}`);
    await composer(ann.page).press('Enter');
  }
  await expect(ann.page.getByText('Not sent: too many messages. Wait a moment.')).toBeVisible();
  await expect(composer(ann.page)).toHaveValue('quick 6');
  await expect(said(ann.page)).toHaveCount(5);
  await ann.context.close();
});

test('switching to Lobby leaves the AI chat as it was', async ({ browser, request }) => {
  const id = await canvas(request, 'Kept');
  const ann = await person(browser, `/c/${id}`, 'Ann');
  const items = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, kind: 'note', text: `note ${i + 1}` }));
  await ann.page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [`daigram-ai-chat:${id}`, JSON.stringify({ savedAt: Date.now(), items })]);
  await ann.page.reload();
  await chatButton(ann.page).click();
  await ann.page.getByRole('textbox', { name: 'Model' }).fill('half typed');
  const log = ann.page.locator('.ai-body .ai-log');
  await log.evaluate((el) => { el.scrollTop = 100; });
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(100);
  await people(ann.page).click();
  await expect(log).toBeHidden();
  await ann.page.getByRole('tab', { name: 'Agent' }).click();
  await expect(ann.page.getByRole('textbox', { name: 'Model' })).toHaveValue('half typed');
  expect(await log.evaluate((el) => el.scrollTop)).toBe(100);
  await ann.context.close();
});

test('a message lost with its connection comes back, and what was read stays read after a reload', async ({ browser, request }) => {
  const id = await canvas(request, 'Dead');
  const ben = await person(browser, `/c/${id}`);
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-daigram-display-name': 'Ann' } });
  const page = await context.newPage();
  // Takes the message and answers nothing, as a socket that only looks open does.
  let drop;
  await page.routeWebSocket(/\/c\/dead$/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      if (JSON.parse(data).type === 'chat') drop = () => socket.close({ code: 4000 });
      else server.send(data);
    });
  });
  await page.goto(`/c/${id}`);
  await chatButton(ben.page).click();
  await people(ben.page).click();
  await composer(ben.page).fill('from Ben');
  await composer(ben.page).press('Enter');
  await expect(chatButton(page).locator('.chat-unread')).toHaveText('1');
  await chatButton(page).click();
  await composer(page).fill('into the void');
  await composer(page).press('Enter');
  await expect(composer(page)).toHaveValue('');
  await expect.poll(() => !!drop).toBe(true);
  await drop();
  await expect(composer(page)).toHaveValue('into the void');
  await expect(page.getByText('May not have been sent: the connection was lost.')).toBeVisible();

  await page.reload();
  await chatButton(page).click();
  await people(page).click();
  await expect(said(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.reload();
  await expect(page.getByRole('img', { name: 'Connected' })).toBeVisible();
  await chatButton(page).click();
  await expect(page.getByRole('tab', { name: 'Agent' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.chat-unread')).toHaveCount(0);
  await context.close();
  await ben.context.close();
});

test('on a phone, in the dark theme, the chat fits and sends', async ({ browser, request }) => {
  const id = await canvas(request, 'Phone');
  await request.post(`/c/${id}/api/elements/sync`, { data: { elements: [box] } });
  const desk = await person(browser, `/c/${id}`, 'alice', { colorScheme: 'dark' });
  const phone = await person(browser, `/c/${id}`, 'a-rather-long-name-for-a-phone-screen', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await chatButton(desk.page).click();
  await people(desk.page).click();
  await composer(desk.page).fill('Can you check the API box? ' + 'x'.repeat(80));
  await composer(desk.page).press('Enter');
  await expect(chatButton(phone.page).locator('.chat-unread')).toHaveText('1');
  await chatButton(phone.page).click();
  await composer(phone.page).fill('Looking now');
  await phone.page.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(said(desk.page)).toHaveCount(2);
  await expect(said(phone.page)).toHaveCount(2);
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await phone.page.locator('.ai-drawer').evaluate((drawer) => drawer.scrollWidth <= drawer.clientWidth)).toBe(true);
  if (process.env.SHOTS) {
    await phone.page.screenshot({ path: `${process.env.SHOTS}/phone-dark.png` });
    await desk.page.screenshot({ path: `${process.env.SHOTS}/desktop-dark.png` });
  }
  for (const who of [desk, phone]) await who.context.close();
});
