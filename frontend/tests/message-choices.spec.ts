import { test, expect, type Page } from './fixtures';
import { sampleAgents } from './sample-agents';

const agent = sampleAgents[0]!;
const LONG = 'Keep both for now, and decide after the printer has sent samples of each on the final paper';
const emit = (page: Page, event: object) =>
  page.evaluate(
    value => (window as unknown as { emitAgentEvent: (event: object) => void }).emitAgentEvent(value),
    event,
  );
const question = (id: string, sequence: number, text: string, choices: string[]) => ({
  type: 'channel_message',
  eventId: `event-${id}`,
  runId: 'run',
  agentId: agent.id,
  channelId: agent.channelId,
  id,
  sequence,
  role: 'assistant',
  text,
  choices,
  replyTo: null,
  timestamp: Date.now(),
});
const LOGO = question('q1', 50, 'The logo works in two directions. **Which one should I finish?**', [
  'Round mark',
  'Wordmark',
  'Show me both again',
]);
/** Opens the chat once its history and the event stream are there. */
async function open(page: Page) {
  await page.goto(`/chat/agents/${agent.id}`);
  await expect(page.locator('li[data-window-id]').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}
const answers = (page: Page, id: string) =>
  page.locator(`li[data-window-id="${id}"]`).getByRole('group', { name: 'Answers' });
/** A mock that answers 202 like the backend (or the refusal given). */
async function mockChat(page: Page, refuse?: { status: number; message: string }) {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/chat', route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (refuse) return route.fulfill({ status: refuse.status, json: { message: refuse.message } });
    return route.fulfill({
      status: 202,
      json: {
        run: {
          runId: 'r2',
          agentId: agent.id,
          channelId: agent.channelId,
          clientMessageId: body.clientMessageId,
          typing: false,
        },
        message: {
          id: body.clientMessageId,
          sequence: 60 + sent.length,
          channelId: agent.channelId,
          role: 'user',
          text: body.message,
          timestamp: Date.now(),
          replyTo: { id: body.replyToMessageId, role: 'assistant', text: LOGO.text },
        },
      },
    });
  });
  return sent;
}

for (const [look, colorScheme, width] of [
  ['dark', 'dark', 1280],
  ['light', 'light', 1280],
  ['phone', 'dark', 390],
] as const)
  test(`a tap answers the question once and marks it (${look})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 844 });
    const sent = await mockChat(page);
    await open(page);
    await page.getByLabel(`Message ${agent.name}`).fill('A draft I keep');
    await emit(page, LOGO);
    const group = answers(page, 'q1');
    await expect(group.getByRole('button')).toHaveCount(3);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../.scratch/shots/choices-open-${look}.png` });
    await group.getByRole('button', { name: 'Wordmark' }).click();
    await expect(group.getByRole('button', { name: 'Chosen: Wordmark' })).toBeDisabled();
    await expect(group.getByRole('button', { name: 'Round mark' })).toBeDisabled();
    expect(sent).toMatchObject([{ message: 'Wordmark', replyToMessageId: 'q1', choice: true }]);
    await expect(page.getByLabel(`Message ${agent.name}`)).toHaveValue('A draft I keep');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../.scratch/shots/choices-answered-${look}.png` });
  });

test('long answers wrap inside the phone, and only the newest question stays open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockChat(page);
  await open(page);
  await emit(page, LOGO);
  await emit(page, question('q2', 51, 'And for the business cards?', [LONG, 'Round mark', 'Wordmark', 'None of them']));
  for (const button of await answers(page, 'q1').getByRole('button').all()) await expect(button).toBeDisabled();
  const long = answers(page, 'q2').getByRole('button', { name: LONG });
  await expect(long).toBeEnabled();
  const box = (await long.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.height).toBeGreaterThan(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.waitForTimeout(400);
  await page.screenshot({ path: '../.scratch/shots/choices-long-phone.png' });
  // Something typed closes it, with nothing marked.
  await page.getByLabel(`Message ${agent.name}`).fill('Let me think');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(long).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Chosen:/ })).toHaveCount(0);
});

test('works from the keyboard, and the focus stays with the question', async ({ page }) => {
  await mockChat(page);
  await open(page);
  await emit(page, LOGO);
  await answers(page, 'q1').getByRole('button', { name: 'Round mark' }).focus();
  await page.keyboard.press('Tab');
  await expect(answers(page, 'q1').getByRole('button', { name: 'Wordmark' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answers(page, 'q1').getByRole('button', { name: 'Chosen: Wordmark' })).toBeVisible();
  await expect(page.locator('[data-message-id="q1"]')).toBeFocused();
});

test('an old tab is told the question is closed and catches up', async ({ page }) => {
  await mockChat(page, { status: 409, message: 'This question is already closed. You can still write a message.' });
  await open(page);
  await emit(page, LOGO);
  // Answered elsewhere meanwhile.
  await page.route('**/api/channels/*/messages*', route =>
    route.fulfill({
      json: {
        messages: [
          { ...LOGO },
          {
            id: 'other-tab',
            sequence: 51,
            channelId: agent.channelId,
            role: 'user',
            text: 'Round mark',
            timestamp: Date.now(),
            replyTo: { id: 'q1', role: 'assistant', text: LOGO.text },
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await answers(page, 'q1').getByRole('button', { name: 'Wordmark' }).click();
  await expect(page.locator('li[data-window-id="q1"]').getByRole('alert')).toHaveText(
    'This question is already closed. You can still write a message.',
  );
  await expect(answers(page, 'q1').getByRole('button', { name: 'Chosen: Round mark' })).toBeDisabled();
  await expect(page.getByLabel(`Message ${agent.name}`)).toHaveValue('');
  await page.screenshot({ path: '../.scratch/shots/choices-refused.png' });
});

test('a question can be answered in the floating chat, and in the Legacy look', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('computer-consent:desk', 'yes'));
  const desk = {
    id: 'desk',
    name: 'Desk',
    organizationId: 'personal',
    state: 'running',
    createdAt: 0,
    cpuPercent: 0,
    memoryBytes: 0,
    memoryLimitBytes: 4294967296,
    cpuCount: 4,
    cpuCores: 4,
    memoryGiB: 4,
    timezone: 'UTC',
    portalFree: true,
  };
  await page.route(/\/api\/computers(?:\?.*)?$/, route =>
    route.fulfill({ json: { computers: [desk], controllerConnected: true } }),
  );
  await page.route('**/api/computers/control', route =>
    route.fulfill({ json: { holders: [{ computerId: 'desk', agent: { id: agent.id, name: agent.name } }] } }),
  );
  await page.route('**/computers/desk/desktop/**', route =>
    route.request().url().endsWith('/api/health')
      ? route.fulfill({ json: { status: 'ok' } })
      : route.fulfill({ contentType: 'text/html', body: '<html><body>Desktop fixture</body></html>' }),
  );
  const sent = await mockChat(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/computers/desk');
  await page.getByRole('button', { name: `Chat with ${agent.name}` }).click();
  const window = page.getByRole('region', { name: `Chat with ${agent.name}` });
  await expect(window.getByRole('list', { name: 'Messages' })).toBeVisible();
  await emit(page, LOGO);
  await window.getByRole('button', { name: 'Show me both again' }).click();
  await expect(window.getByRole('button', { name: 'Chosen: Show me both again' })).toBeDisabled();
  expect(sent).toMatchObject([{ message: 'Show me both again', replyToMessageId: 'q1', choice: true }]);
  await page.waitForTimeout(400);
  await page.screenshot({ path: '../.scratch/shots/choices-floating.png' });

  await page.goto('/settings/appearance');
  await page.getByRole('region', { name: 'Appearance' }).getByRole('radio', { name: 'Legacy', exact: true }).click();
  await open(page);
  await emit(page, LOGO);
  await expect(answers(page, 'q1').getByRole('button', { name: 'Wordmark' })).toBeEnabled();
  await page.waitForTimeout(400);
  await page.screenshot({ path: '../.scratch/shots/choices-legacy.png' });
});
