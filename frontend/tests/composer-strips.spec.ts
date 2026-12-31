import { test, expect, type Page } from './fixtures';
import { sampleAgents } from './sample-agents';

const agent = sampleAgents[0]!;
const at = Date.now() - 125_000;
const watch = { id: 'w', kind: 'command', text: 'bun run build', computer: 'Workbench', startedAt: at, dueAt: null };
const timer = {
  id: 't',
  kind: 'timer',
  text: 'Check the deployment',
  computer: null,
  startedAt: at + 1000,
  dueAt: Date.now() + 30 * 60_000,
};

/** The chat with these things in the background; change what is answered through the list it returns. */
async function open(page: Page, items: object[]) {
  await page.route('**/api/agents/*/background', route => route.fulfill({ json: { items } }));
  await page.goto(`/chat/agents/${agent.id}`);
  return page.getByRole('region', { name: 'In the background', exact: true });
}
const changed = (page: Page) =>
  page.evaluate(id => window.dispatchEvent(new CustomEvent('swarm-timers-updated', { detail: id })), agent.id);

test('what runs in the background shows on the message box, one thing by itself and several counted', async ({
  page,
}) => {
  const items: object[] = [watch];
  const strip = await open(page, items);
  const toggle = strip.getByRole('button');
  await expect(toggle).toHaveAccessibleName('In the background: Watching bun run build');
  await expect(toggle).toContainText('2m');
  items.push(timer);
  await changed(page);
  await expect(toggle).toHaveAccessibleName('In the background: 2 things');
  await toggle.click();
  const rows = strip.getByRole('list', { name: 'Running in the background' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('on Workbench');
  await expect(rows.last()).toContainText('Timer Check the deployment');
  await expect(rows.last()).toContainText(/in (29|30)m/);
  await toggle.click();
  // Over: it folds away.
  items.length = 0;
  await changed(page);
  await expect(strip).toHaveCount(0);
});

test('a strip that comes or goes keeps the end of the chat in view', async ({ page }) => {
  await page.route(`**/api/channels/${agent.channelId}/messages*`, route =>
    route.fulfill({
      json: {
        messages: Array.from({ length: 40 }, (_, i) => ({
          id: `m${i}`,
          sequence: i + 1,
          channelId: agent.channelId,
          role: i % 2 ? 'assistant' : 'user',
          text: `Message ${i + 1}`,
          timestamp: 1000 + i,
        })),
        nextCursor: null,
      },
    }),
  );
  const items: object[] = [];
  const strip = await open(page, items);
  const last = page.getByRole('list', { name: 'Messages' }).getByText('Message 40', { exact: true });
  await expect(last).toBeInViewport({ ratio: 0.9 });
  const above = async () => {
    const [message, top] = [(await last.boundingBox())!, (await strip.boundingBox())!];
    return top.y - (message.y + message.height);
  };
  items.push(watch);
  await changed(page);
  await expect(strip).toBeVisible();
  await expect.poll(above).toBeGreaterThan(0);
  await expect(last).toBeInViewport({ ratio: 0.9 });
  // Unfolded, too.
  await strip.getByRole('button').click();
  await expect(strip.getByRole('listitem')).toBeVisible();
  await expect.poll(above).toBeGreaterThan(0);
  await expect(last).toBeInViewport({ ratio: 0.9 });
});

test('on a phone both strips are big enough to tap and fit the screen', async ({ page }) => {
  const agents = structuredClone(sampleAgents);
  agents[0]!.todos = [
    { content: 'Check every link in the changelog, also the ones in the archived releases', status: 'in_progress' },
    { content: 'Tag the release', status: 'pending' },
  ];
  await page.route(/\/api\/agents(?:\?.*)?$/, route => route.fulfill({ json: { agents, nextCursor: null } }));
  await page.setViewportSize({ width: 360, height: 740 });
  const strip = await open(page, [watch, timer]);
  for (const toggle of [strip.getByRole('button'), page.getByRole('button', { name: /^Todos:/ })]) {
    await expect(toggle).toBeVisible();
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('with reduced motion a strip appears and leaves without unfolding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const items: object[] = [];
  const strip = await open(page, items);
  items.push(watch);
  await changed(page);
  await expect(strip).toBeVisible();
  expect(await page.locator('.composer-strip').evaluate(node => node.getAnimations().length)).toBe(0);
  items.length = 0;
  await changed(page);
  await expect(strip).toHaveCount(0);
});
