import { test, expect } from '@playwright/test';
import { paintedBox } from './canvas-pixels.mjs';

const BOX = [165, 216, 255];
const DATABASE = [153, 233, 242];

// A box, and a database drawn as its pieces: a filled body and lid with a see-through rectangle on top that holds the label.
async function draw(request) {
  const response = await request.post('/api/elements/batch', { data: { elements: [
    { id: 'api', type: 'rectangle', x: 350, y: 400, width: 160, height: 80, backgroundColor: '#a5d8ff', fillStyle: 'solid', label: { text: 'API' } },
    { id: 'db:body', type: 'rectangle', x: 700, y: 400, width: 160, height: 100, backgroundColor: '#99e9f2', fillStyle: 'solid', groupIds: ['db:shape'] },
    { id: 'db:lid', type: 'ellipse', x: 700, y: 385, width: 160, height: 30, backgroundColor: '#99e9f2', fillStyle: 'solid', groupIds: ['db:shape'] },
    { id: 'db', type: 'rectangle', x: 700, y: 400, width: 160, height: 100, backgroundColor: 'transparent', strokeColor: 'transparent', groupIds: ['db:shape'], label: { text: 'Orders DB' } },
  ] } });
  expect(response.ok()).toBeTruthy();
}

const editorText = (page) => page.evaluate(() => document.querySelector('textarea.excalidraw-wysiwyg')?.value ?? null);

async function open(page, request) {
  await request.delete('/api/elements/clear');
  await draw(request);
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'Connected' })).toBeVisible();
}

const painted = async (page, color) => {
  await expect.poll(() => paintedBox(page, color)).not.toBeNull();
  return paintedBox(page, color);
};

test.describe('double-clicking a drawn shape', () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  test('opens the label of a box at once', async ({ page, request }) => {
    await open(page, request);
    const box = await painted(page, BOX);
    await page.mouse.dblclick((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    await expect.poll(() => editorText(page)).toBe('API');
  });

  test('opens the label of a database at once, and a second double-click opens the same label, not a new text', async ({ page, request }) => {
    await open(page, request);
    const box = await painted(page, DATABASE);
    const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
    await page.mouse.dblclick(x, y);
    await expect.poll(() => editorText(page)).toBe('Orders DB');
    await page.keyboard.press('Escape');
    await expect.poll(() => editorText(page)).toBeNull();
    await page.mouse.dblclick(x, y);
    await expect.poll(() => editorText(page)).toBe('Orders DB');
    expect(await page.locator('textarea.excalidraw-wysiwyg').count()).toBe(1);
  });
});

test.describe('double-clicking inside a see-through shape', () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  test('writes the shape\'s own text, and leaves no loose text behind', async ({ page, request }) => {
    await request.delete('/api/elements/clear');
    expect((await request.post('/api/elements/batch', { data: { elements: [
      { id: 'plain', type: 'rectangle', x: 350, y: 300, width: 300, height: 200, backgroundColor: 'transparent', strokeColor: '#1971c2' },
      { id: 'oval', type: 'ellipse', x: 750, y: 300, width: 240, height: 160, backgroundColor: 'transparent', strokeColor: '#2f9e44' }
    ] } })).ok()).toBeTruthy();
    await page.goto('/');
    await expect(page.getByRole('img', { name: 'Connected' })).toBeVisible();
    const scene = async () => (await (await request.get('/api/elements')).json()).elements.filter(e => !e.isDeleted);
    for (const [id, stroke, typed] of [['plain', [25, 113, 194], 'Inside'], ['oval', [47, 158, 68], 'Round']]) {
      const box = await painted(page, stroke);
      await page.mouse.dblclick((box.left + box.right) / 2, (box.top + box.bottom) / 2);
      await expect.poll(() => editorText(page)).toBe('');
      await page.keyboard.type(typed);
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await scene()).some(e => e.type === 'text' && e.text === typed)).toBe(true);
      const text = (await scene()).find(e => e.type === 'text' && e.text === typed);
      expect(text.containerId).toBe(id);
      expect((await scene()).find(e => e.id === id).boundElements?.some(b => b.id === text.id)).toBe(true);
    }
    expect((await scene()).filter(e => e.type === 'text').length).toBe(2);
  });

  test('leaves a text lying over the shape alone: that text is what opens', async ({ page, request }) => {
    await request.delete('/api/elements/clear');
    expect((await request.post('/api/elements/batch', { data: { elements: [
      { id: 'plain', type: 'rectangle', x: 350, y: 300, width: 400, height: 240, backgroundColor: 'transparent', strokeColor: '#1971c2' },
      { id: 'loose', type: 'text', x: 420, y: 400, text: 'A loose note', fontSize: 20 }
    ] } })).ok()).toBeTruthy();
    await page.goto('/');
    await expect(page.getByRole('img', { name: 'Connected' })).toBeVisible();
    const box = await painted(page, [25, 113, 194]);
    await expect.poll(async () => (await (await request.get('/api/elements')).json()).elements.some(e => e.id === 'loose')).toBe(true);
    await page.mouse.dblclick(box.left + 70 + 40, box.top + 100 + 12);
    await expect.poll(() => editorText(page)).toBe('A loose note');
  });

  test('an arrow that crosses the shape does not stop it opening, away from the stroke', async ({ page, request }) => {
    await request.delete('/api/elements/clear');
    expect((await request.post('/api/elements/batch', { data: { elements: [
      { id: 'plain', type: 'rectangle', x: 400, y: 300, width: 400, height: 300, backgroundColor: 'transparent', strokeColor: '#1971c2' },
      { id: 'cross', type: 'arrow', x: 300, y: 250, width: 600, height: 400, points: [[0, 0], [600, 400]], strokeColor: '#e03131' }
    ] } })).ok()).toBeTruthy();
    await page.goto('/');
    await expect(page.getByRole('img', { name: 'Connected' })).toBeVisible();
    const box = await painted(page, [25, 113, 194]);
    // Top right of the rectangle: well off the diagonal, though inside the arrow's box.
    await page.mouse.dblclick(box.right - 60, box.top + 50);
    await expect.poll(() => editorText(page)).toBe('');
    await page.keyboard.type('Away');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await (await request.get('/api/elements')).json()).elements.find(e => e.type === 'text' && e.text === 'Away')?.containerId).toBe('plain');
  });
});

for (const elbowed of [false, true]) {
  test(`a diamond a long label would make a sliver of is widened, ${elbowed ? 'elbowed' : 'straight'} arrows stay on its tips, and one undo takes it all back`, async ({ page, request }) => {
    await request.delete('/api/elements/clear');
    await request.post('/api/elements/batch', { data: { elements: [
      { id: 'd', type: 'diamond', x: 400, y: 360, width: 120, height: 100 },
      { id: 'top', type: 'rectangle', x: 410, y: 160, width: 100, height: 60 },
      { id: 'bot', type: 'rectangle', x: 410, y: 720, width: 100, height: 60 },
      { id: 'right', type: 'rectangle', x: 800, y: 380, width: 100, height: 60 },
      { id: 't', type: 'arrow', x: 0, y: 0, start: { id: 'top' }, end: { id: 'd' }, elbowed },
      { id: 'b', type: 'arrow', x: 0, y: 0, start: { id: 'd' }, end: { id: 'bot' }, elbowed },
      { id: 'r', type: 'arrow', x: 0, y: 0, start: { id: 'd' }, end: { id: 'right' }, elbowed },
      // Down and to the right: an elbow arrow to it has bends of its own, which moving one end alone would leave behind.
      { id: 'low', type: 'rectangle', x: 800, y: 600, width: 100, height: 60 },
      { id: 'c', type: 'arrow', x: 0, y: 0, start: { id: 'd' }, end: { id: 'low' }, elbowed },
    ] } });
    const scene = async () => (await (await request.get('/api/elements')).json()).elements;
    const byId = async () => Object.fromEntries((await scene()).map(e => [e.id, e]));
    const end = (arrow, i) => [arrow.x + arrow.points.at(i)[0], arrow.y + arrow.points.at(i)[1]];
    const near = ([x, y], [wantX, wantY]) => Math.abs(x - wantX) <= 2 && Math.abs(y - wantY) <= 2;
    // Each arrow leaves the tip that faces where it goes, 8 px clear of it.
    const onTips = async () => {
      const { d, t, b, r } = await byId();
      const middle = d.x + d.width / 2;
      return near(end(t, -1), [middle, d.y - 8]) && near(end(b, 0), [middle, d.y + d.height + 8]) && near(end(r, 0), [d.x + d.width + 8, d.y + d.height / 2]);
    };
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
    // Nothing of the drawing is under the toolbar, so the view stays where it opens: the scene starts at the canvas's corner.
    const canvas = await page.locator('canvas.interactive').boundingBox();
    await page.mouse.dblclick(canvas.x + 460, canvas.y + 410);
    await expect.poll(() => editorText(page)).toBe('');
    const text = 'Is the customer eligible for a refund under the current thirty day returns policy, and did they pay by card?';
    await page.keyboard.type(text);
    await page.keyboard.press('Escape');
    await expect.poll(async () => { const { d } = await byId(); return d.width / d.height; }).toBeGreaterThan(1.5);
    await expect.poll(onTips).toBe(true);
    const all = await scene();
    // Every part of every path stays outside the diamond: nothing folds back into it.
    const wide = all.find(e => e.id === 'd');
    const inside = ([x, y]) => Math.abs(x - wide.x - wide.width / 2) / (wide.width / 2) + Math.abs(y - wide.y - wide.height / 2) / (wide.height / 2) < 1;
    for (const arrow of all.filter(e => e.type === 'arrow')) {
      const path = arrow.points.map(([x, y]) => [arrow.x + x, arrow.y + y]);
      const along = path.slice(1).flatMap((to, i) => Array.from({ length: 101 }, (_, n) => [path[i][0] + (to[0] - path[i][0]) * n / 100, path[i][1] + (to[1] - path[i][1]) * n / 100]));
      expect(along.filter(inside), `${arrow.id} ${JSON.stringify(path)}`).toEqual([]);
      // Out, across and back: a bend for each keystroke would leave many more.
      expect(path.length).toBeLessThanOrEqual(4);
    }
    const diamond = all.find(e => e.id === 'd');
    const label = all.find(e => e.containerId === 'd');
    expect(label.originalText).toBe(text);
    expect(label.x).toBeGreaterThan(diamond.x);
    expect(label.x + label.width).toBeLessThan(diamond.x + diamond.width);
    expect(diamond.x + diamond.width / 2).toBeCloseTo(460, -1);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => { const { d } = await byId(); return [d.x, d.width, d.height]; }).toEqual([400, 120, 100]);
    await expect.poll(onTips).toBe(true);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => { const { d } = await byId(); return d.width; }).toBe(diamond.width);
    // The editor works the arrows out again from their bindings here, a little further off than it first left them.
    await expect.poll(async () => { const { d, b } = await byId(); return Math.abs(end(b, 0)[0] - (d.x + d.width / 2)) <= 2 && end(b, 0)[1] > d.y + d.height; }).toBe(true);
  });
}

test('a long label deleted again before closing leaves the diamond at its own width and its arrows as they were', async ({ page, request }) => {
  await request.delete('/api/elements/clear');
  await request.post('/api/elements/batch', { data: { elements: [
    { id: 'd', type: 'diamond', x: 400, y: 360, width: 120, height: 100 },
    { id: 'right', type: 'rectangle', x: 800, y: 380, width: 100, height: 60 },
    { id: 'r', type: 'arrow', x: 0, y: 0, start: { id: 'd' }, end: { id: 'right' }, elbowed: true },
  ] } });
  const byId = async () => Object.fromEntries((await (await request.get('/api/elements')).json()).elements.map(e => [e.id, e]));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Save now', exact: true })).toBeEnabled();
  const before = (await byId()).r;
  const canvas = await page.locator('canvas.interactive').boundingBox();
  await page.mouse.dblclick(canvas.x + 460, canvas.y + 410);
  await expect.poll(() => editorText(page)).toBe('');
  const text = 'Is the customer eligible for a refund under the current thirty day returns policy, and did they pay by card?';
  await page.keyboard.type(text);
  for (let i = 3; i < text.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect.poll(async () => Object.values(await byId()).some(e => e.containerId === 'd')).toBe(true);
  const { d, r } = await byId();
  expect([d.x, d.width]).toEqual([400, 120]);
  expect([r.x, r.y, r.points]).toEqual([before.x, before.y, before.points]);
});
