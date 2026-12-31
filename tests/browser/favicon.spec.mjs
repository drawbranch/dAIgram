import { test, expect } from '@playwright/test';

test('the page names an icon for its tab, and the server has it', async ({ page, request }) => {
  await page.goto('/');
  for (const [href, type] of [['/favicon.svg', 'image/svg+xml'], ['/favicon.ico', 'image/']]) {
    await expect(page.locator(`link[rel="icon"][href="${href}"]`)).toHaveCount(1);
    const answer = await request.get(href);
    expect(answer.status()).toBe(200);
    expect(answer.headers()['content-type']).toContain(type);
  }
});
