import { expect, test } from './fixtures';
import { sampleAgents } from './sample-agents';

const agent = {
  id: 'saved-agent',
  channelId: 'saved-channel',
  name: 'Saved agent',
  endpointId: 'endpoint',
  model: 'test-model',
  thinkingLevel: 'off',
  createdAt: 1000,
};
const messages = Array.from({ length: 120 }, (_, i) => ({
  id: `saved-${i + 1}`,
  sequence: i + 1,
  channelId: agent.channelId,
  role: i % 2 ? 'assistant' : 'user',
  text: `Saved message ${i + 1}\nA second line for scroll anchoring.`,
  timestamp: 1000 + i,
}));

test('restores paginated history and preserves the reading position when older messages load', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(/\/api\/agents(?:\?.*)?$/, route =>
    route.fulfill({
      json: { agents: [...sampleAgents, { ...agent, lastMessage: messages.at(-1) }], nextCursor: null },
    }),
  );
  const cursors: number[] = [];
  await page.route('**/api/channels/saved-channel/messages*', route => {
    const before = Number(new URL(route.request().url()).searchParams.get('before') || 121);
    cursors.push(before);
    const rows = messages.filter(row => row.sequence < before).slice(-50);
    return route.fulfill({ json: { messages: rows, nextCursor: rows[0].sequence > 1 ? rows[0].sequence : null } });
  });
  await page.goto('/chat/agents/avery');
  const row = page.getByRole('button', { name: 'Open conversation with Saved agent' });
  await expect(row).toContainText('Saved message 120');
  await row.click();
  const history = page.getByRole('list', { name: 'Messages' });
  await expect(history.locator(':scope > li')).toHaveCount(50);
  const viewport = page.getByRole('region', { name: 'Chat history', exact: true });
  // Scrolling up is enough: each time the reader nears the top the next page loads, and what they were
  // reading stays exactly where it was on screen.
  const toTop = async (anchorId: string, count: number) => {
    await viewport.evaluate(element => {
      element.scrollTop = 0;
    });
    const anchor = history.locator(`[data-message-id="${anchorId}"]`);
    const before = (await anchor.boundingBox())!.y;
    await expect(history.locator(':scope > li')).toHaveCount(count);
    await expect.poll(async () => Math.round((await anchor.boundingBox())!.y)).toBe(Math.round(before));
  };
  await toTop('saved-71', 100);
  await toTop('saved-21', 120);
  await expect(page.getByRole('button', { name: 'Load earlier messages' })).toHaveCount(0);
  expect(cursors).toEqual([121, 71, 21]);
  await expect(row).toContainText('Saved message 120');
  await page.getByRole('button', { name: 'Open conversation with Avery' }).click();
  await row.click();
  await expect(history.locator('[data-message-id="saved-120"]')).toHaveCSS('animation-delay', '0.24s');
});

test('a reader who scrolls up the moment a chat appears stays there', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(/\/api\/agents(?:\?.*)?$/, route =>
    route.fulfill({
      json: { agents: [...sampleAgents, { ...agent, lastMessage: messages.at(-1) }], nextCursor: null },
    }),
  );
  await page.route('**/api/channels/saved-channel/messages*', async route => {
    await new Promise(resolve => setTimeout(resolve, 500)); // The chat shows its placeholder first.
    await route.fulfill({ json: { messages: messages.slice(-50), nextCursor: null } });
  });
  // Scrolls to the top in the very frame the messages arrive, before the browser reports any scroll.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      const last = document.querySelector('[data-message-id="saved-120"]');
      const history = last?.closest('[aria-label="Chat history"]');
      if (!history) return;
      observer.disconnect();
      history.scrollTop = 0;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/chat/agents/avery');
  await page.getByRole('button', { name: 'Open conversation with Saved agent' }).click();
  await expect(page.locator('[data-message-id="saved-71"]')).toBeInViewport();
  await page.waitForTimeout(500);
  await expect(page.locator('[data-message-id="saved-71"]')).toBeInViewport();
});

test('agent pages and history failures can be retried without duplicate cards or browser persistence', async ({
  page,
}) => {
  let failAgents = true;
  let failHistory = true;
  await page.route(/\/api\/agents(?:\?.*)?$/, route => {
    if (failAgents) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
    const more = new URL(route.request().url()).searchParams.has('after');
    return route.fulfill({
      json: {
        agents: [
          {
            ...agent,
            id: more ? 'second-agent' : agent.id,
            channelId: more ? 'second-channel' : agent.channelId,
            name: more ? 'Second saved agent' : agent.name,
            lastMessage: null,
          },
        ],
        nextCursor: more ? null : 1,
      },
    });
  });
  await page.route('**/api/channels/saved-channel/messages*', route =>
    failHistory
      ? route.fulfill({ status: 503, json: { message: 'Unavailable' } })
      : route.fulfill({ json: { messages: messages.slice(-1), nextCursor: null } }),
  );
  await page.goto('/chat');
  await expect(page.getByRole('button', { name: 'Retry loading chats' })).toBeVisible();
  failAgents = false;
  await page.getByRole('button', { name: 'Retry loading chats' }).click();
  // The chat list pages through agents.
  await page.getByRole('button', { name: 'Load more chats' }).click();
  const rows = page.locator('[data-chat-kind="dm"]');
  await expect(rows.filter({ hasText: 'Second saved agent' })).toHaveCount(1);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Open conversation with Saved agent' }).click();
  await expect(page.getByRole('button', { name: 'Retry loading messages' })).toBeVisible();
  await page.getByLabel('Message Saved agent').fill('Draft');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
  failHistory = false;
  await page.getByRole('button', { name: 'Retry loading messages' }).click();
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText('Saved message 120');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('Saved message');
});
