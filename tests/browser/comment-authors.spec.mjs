import { test, expect } from '@playwright/test';

const named = async (browser, name) => {
  const context = await browser.newContext({ extraHTTPHeaders: name ? { 'x-daigram-display-name': name } : {} });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  return { context, page };
};
const thread = page => page.locator('.comment-thread .comment-author');

test('each person sees their own comment messages as You and the others by name', async ({ browser, request }) => {
  for (const c of (await (await request.get('/api/comments')).json()).comments) await request.delete(`/api/comments/${c.id}`);
  await request.post('/api/comments', { data: { text: 'from before names', x: 300, y: 300 } });
  const alice = await named(browser, 'alice');
  const bob = await named(browser, 'bob');
  await alice.context.request.post('/api/comments', { data: { text: 'Can this be wider?', x: 600, y: 400 } });
  const id = (await (await request.get('/api/comments')).json()).comments.find(c => c.messages[0].text === 'Can this be wider?').id;
  await bob.context.request.post(`/api/comments/${id}/messages`, { data: { text: 'Yes' } });
  await bob.context.request.post(`/api/comments/${id}/messages`, { data: { text: 'Done', from: 'agent' } });

  await expect(alice.page.getByRole('button', { name: 'Comment 2', exact: true })).toHaveAttribute('title', 'You');
  await expect(bob.page.getByRole('button', { name: 'Comment 2', exact: true })).toHaveAttribute('title', 'alice');
  await alice.page.getByRole('button', { name: 'Comment 2', exact: true }).click();
  await expect(thread(alice.page)).toHaveText(['You', 'bob', 'bob’s agent']);
  await bob.page.getByRole('button', { name: 'Comment 2', exact: true }).click();
  await expect(thread(bob.page)).toHaveText(['alice', 'You', 'Your agent']);
  await bob.page.getByRole('button', { name: /^Comments/ }).click();
  await expect(bob.page.locator('.comment-item-author')).toHaveText(['Someone', 'alice']);

  const alone = await named(browser);
  await alone.page.getByRole('button', { name: /^Comments/ }).click();
  await expect(alone.page.locator('.comment-item-author')).toHaveText(['alice']);
  await alone.page.getByRole('button', { name: 'Comment 1', exact: true }).click();
  await expect(thread(alone.page)).toHaveText(['You']);
  for (const who of [alice, bob, alone]) await who.context.close();
  for (const c of (await (await request.get('/api/comments')).json()).comments) await request.delete(`/api/comments/${c.id}`);
});
