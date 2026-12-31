import { expect, test, type Page } from './fixtures';

const chart = {
  type: 'bar',
  title: 'Nightly build time',
  unit: 'min',
  labels: ['Mon', 'Tue', 'Wed', 'Thu'],
  series: [
    { name: 'main', values: [3.8, 3.7, 9.2, 3.9] },
    { name: 'release', values: [4.1, 4, 4.2, 4.123456] },
  ],
};
const block = (value: object = chart) => `\`\`\`chart\n${JSON.stringify(value)}\n\`\`\``;

async function send(page: Page, text: string) {
  await page.getByLabel('Message Avery').fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  return page.getByRole('list', { name: 'Messages' }).locator(':scope > li').last();
}

test('a chart block is drawn: exact values on hover and by keyboard, and a table', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/chat/agents/avery');
  const message = await send(page, `Wednesday was slow.\n\n${block()}\n\nThe rest was fine.`);
  const figure = message.getByRole('figure', { name: 'Nightly build time' });
  const plot = figure.getByRole('application', { name: /^Nightly build time: bar chart, 4 points\./ });
  await expect(plot).toBeVisible();
  await expect(figure.locator('.recharts-bar-rectangle')).toHaveCount(8);
  await expect(message.locator('pre')).toHaveCount(0);
  await expect(figure).toContainText('release');

  const value = figure.locator('[data-slot="chart-value"]');
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2);
  await expect(value).toContainText('Thu');
  await expect(value).toContainText('4.123456\u00a0min');
  // A click leaves the value where the pointer is.
  await page.mouse.down();
  await page.mouse.up();
  await expect(value).toContainText('Thu');
  await page.mouse.move(0, 0);
  await expect(value).toHaveCount(0);

  await page.getByLabel('Message Avery').focus();
  await plot.focus();
  await expect(value).toContainText('Mon');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(value).toContainText('9.2\u00a0min');
  await page.getByLabel('Message Avery').focus();
  await expect(value).toHaveCount(0);

  // The table takes the chart's place without moving the conversation.
  const height = (await figure.boundingBox())!.height;
  await figure.getByRole('button', { name: 'Show as a table' }).click();
  await expect(figure.getByRole('row', { name: 'Wed 9.2 min 4.2 min' })).toBeVisible();
  expect((await figure.boundingBox())!.height).toBe(height);
  await figure.getByRole('button', { name: 'Show as a chart' }).click();
  await expect(plot).toBeVisible();

  await figure.getByRole('button', { name: 'Copy chart source' }).click();
  await expect(figure.getByRole('button', { name: 'Copied chart source' })).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(block());
  // The chat list has one line.
  await expect(page.getByRole('button', { name: 'Open conversation with Avery' })).toContainText(
    'Nightly build time: chart',
  );
});

test('a block that is not a valid chart stays code', async ({ page }) => {
  await page.goto('/chat/agents/avery');
  let message = await send(page, block({ ...chart, color: 'red' }));
  await expect(message.locator('pre')).toContainText('"color":"red"');
  // Cut short.
  message = await send(page, block().slice(0, -20));
  await expect(message.locator('pre')).toContainText('"release"');
  await expect(page.getByRole('figure')).toHaveCount(0);
});

test('the room for a chart is there before it loads, and its table when it cannot load', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let fail = false;
  await page.route(/message-chart-plot/, async route => {
    await held;
    return fail ? route.abort() : route.continue();
  });
  await page.goto('/chat/agents/avery');
  const message = await send(page, block());
  const figure = message.getByRole('figure');
  await expect(figure).toBeVisible();
  await expect(figure.getByRole('application')).toHaveCount(0);
  const before = (await figure.boundingBox())!;
  fail = true;
  release();
  await expect(figure.getByRole('table')).toBeVisible();
  expect((await figure.boundingBox())!.height).toBe(before.height);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('a chart fits, shows a value on tap, and a crowded one scrolls inside itself', async ({ page }) => {
    await page.goto('/chat/agents/avery');
    let message = await send(page, block({ ...chart, type: 'line' }));
    let plot = message.getByRole('application');
    await expect(plot).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = (await plot.boundingBox())!;
    expect(box.width).toBeGreaterThan(240);
    await page.touchscreen.tap(box.x + box.width * 0.95, box.y + box.height / 2);
    await expect(message.locator('[data-slot="chart-value"]')).toContainText('4.123456');
    await page.touchscreen.tap(200, 90);
    await expect(message.locator('[data-slot="chart-value"]')).toHaveCount(0);

    // Four bars have room for their labels, cut where they are long.
    message = await send(page, block({ ...chart, labels: ['January and February', 'March', 'April', 'May'] }));
    await expect(message.locator('.recharts-xAxis .recharts-cartesian-axis-tick')).toHaveText([
      /^Janu.*…$/,
      'March',
      'April',
      'May',
    ]);

    const labels = Array.from({ length: 60 }, (_, i) => `Day ${i + 1}`);
    const series = ['a', 'b', 'c', 'd'].map(name => ({ name, values: labels.map((_, i) => i) }));
    message = await send(page, block({ ...chart, labels, series }));
    plot = message.getByRole('application');
    await expect(plot).toBeVisible();
    expect(await plot.evaluate(element => element.scrollWidth)).toBeGreaterThan(1000);
    // Only every few labels have room, each under its own bars.
    const ticks = message.locator('.recharts-xAxis .recharts-cartesian-axis-tick');
    const [first, last] = [ticks.first(), ticks.last()];
    await expect(first).toHaveText('Day 1');
    const day = Number((await last.textContent())!.slice(4));
    expect(day).toBeGreaterThan(50);
    expect(await ticks.count()).toBeLessThan(60);
    await plot.focus();
    await page.keyboard.press('End');
    await expect(message.locator('[data-slot="chart-value"]')).toContainText('Day 60');
    await expect.poll(() => plot.evaluate(element => element.scrollLeft)).toBeGreaterThan(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
