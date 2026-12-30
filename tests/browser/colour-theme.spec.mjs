import { test, expect } from '@playwright/test';

const shape = { id: 'box', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, backgroundColor: '#a5d8ff' };

const sea = {
  id: 'sea', name: 'Sea',
  light: { surface: '#eef6fa', card: '#ffffff', ink: '#102a38', accent: '#0b6e99', accentInk: '#ffffff' },
  dark: { surface: '#132029', card: '#1b2c37', ink: '#e2eef4', accent: '#63c5ee', accentInk: '#06202c' },
};

const offer = (page, themes) => page.route('**/api/nav*', route => route.fulfill({ json: { success: true, links: [], themes } }));

const pick = async (page, name) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitemradio', { name }).click();
};

test.beforeEach(async ({ page, request }) => {
  await request.delete('/api/elements/clear');
  await request.post('/api/elements/sync', { data: { elements: [shape] } });
  await offer(page, [sea]);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
});

test('a colour theme restyles the menus, is remembered, and leaves the canvas and its pictures alone', async ({ page, context, request }) => {
  const header = page.locator('.header');
  const picture = async () => (await (await request.post('/api/export/image', { data: { format: 'svg' } })).json()).data;
  const plain = await header.evaluate(el => getComputedStyle(el).backgroundColor);
  const canvas = () => page.locator('.excalidraw canvas.static').evaluate(el => [...el.getContext('2d').getImageData(el.width - 5, el.height / 2, 1, 1).data]);
  const before = { canvas: await canvas(), picture: await picture() };

  await pick(page, 'Sea');
  await expect(header).toHaveCSS('background-color', 'rgb(238, 246, 250)');
  await expect(page.locator('.excalidraw')).toHaveCSS('--island-bg-color', '#ffffff');
  await expect(page.locator('.excalidraw')).toHaveCSS('--color-primary', '#0b6e99');
  await expect(page.locator('.excalidraw')).toHaveCSS('--color-selection', '#6965db');
  expect(await canvas()).toEqual(before.canvas);
  expect(await picture()).toBe(before.picture);
  expect((await context.cookies()).find(c => c.name === 'daigram-ui-theme')?.value).toBe('sea.light');

  await page.reload();
  await expect(header).toHaveCSS('background-color', 'rgb(238, 246, 250)');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Dark mode' }).click();
  await expect(header).toHaveCSS('background-color', 'rgb(19, 32, 41)');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Light mode' }).click();
  await pick(page, 'Default');
  await expect(header).toHaveCSS('background-color', plain);
  await expect(page.locator('html')).not.toHaveAttribute('data-ui-theme');
  expect((await context.cookies()).some(c => c.name === 'daigram-ui-theme')).toBe(false);
});

test('a host offers several themes, colours only', async ({ page }) => {
  await offer(page, [
    { id: 'sea', name: 'Sea', light: { surface: '#010203', '--paper': '#040506', '--ui-radius': '40px' }, dark: { surface: '#010203' } },
    { id: 'ember', name: 'Ember', light: { surface: 'url(/x)', muted: 'red/*', line: 'rgb(0,0,0', card: '#fff' }, dark: { card: '#000' } },
  ]);
  await page.reload();
  await pick(page, 'Sea');
  await expect(page.locator('.header')).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  await expect(page.locator('.app')).toHaveCSS('--paper', '#040506');
  await expect(page.locator('.app')).not.toHaveCSS('--ui-radius', '40px');
  await pick(page, 'Ember');
  await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'ember');
  await expect(page.locator('.header')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await page.evaluate(() => [...document.querySelectorAll('style')].some((style) => style.textContent.includes('red/*')))).toBe(false);
});

test('a tab opened before another chose a theme does not undo the choice', async ({ page, context }) => {
  const other = await context.newPage();
  await offer(other, [sea]);
  await other.goto('/');
  await pick(other, 'Sea');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Dark mode' }).or(page.getByRole('menuitem', { name: 'Dark mode' })).first().click();
  await expect.poll(async () => (await context.cookies()).find(c => c.name === 'daigram-ui-theme')?.value).toBe('sea.dark');
});

test('without themes from a host there is no choice of one', async ({ page }) => {
  await page.unroute('**/api/nav*');
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /mode$/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio')).toHaveCount(0);
  await expect(page.getByText('Colour theme')).toHaveCount(0);
});

test('an accent or button offered without its ink gets white text', async ({ page }) => {
  const bare = { accent: '#0b6e99', button: '#334455' };
  await offer(page, [{ id: 'bare', name: 'Bare', light: bare, dark: bare }]);
  await page.context().addCookies([{ name: 'daigram-ui-theme', value: 'bare.light', url: test.info().project.use.baseURL }]);
  await page.goto('/');
  const file = page.getByRole('button', { name: 'File', exact: true });
  await expect(file).toHaveCSS('color', 'rgb(255, 255, 255)');
  await file.click();
  await expect(file).toHaveCSS('color', 'rgb(255, 255, 255)');
});

test('a theme can leave the host stylesheet out, showing the app\'s own look', async ({ page }) => {
  await page.route('**/api/nav*', route => route.fulfill({ json: { success: true, name: 'Acme board', stylesheet: '/acme.css',
    links: [{ label: 'Home', href: '/home' }], themes: [sea, { id: 'bare', name: 'Bare', stylesheet: false }, { id: 'empty', name: 'Empty' }] } }));
  await page.route('**/acme.css', route => route.fulfill({ contentType: 'text/css', body: '.app { --ui-surface: rgb(1, 2, 3); }' }));
  await page.reload();
  const header = page.locator('.header');
  const styled = page.locator('link[href="/acme.css"]');
  await expect(header).toHaveCSS('background-color', 'rgb(1, 2, 3)');

  await pick(page, 'Bare');
  await expect(styled).toHaveCount(0);
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('heading', { name: 'Acme board' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Home' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Acme board' })).toBeVisible();
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(styled).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Empty' })).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'Sea' }).click();
  await expect(styled).toHaveCount(1);
  await expect(header).toHaveCSS('background-color', 'rgb(238, 246, 250)');
});
