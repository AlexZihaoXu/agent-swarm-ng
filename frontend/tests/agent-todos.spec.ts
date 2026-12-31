import { test, expect } from './fixtures';
import { sampleAgents } from './sample-agents';

test("an agent's todo list sits on its message box, opens upwards, updates live and goes when it is done", async ({
  page,
}) => {
  const agents = structuredClone(sampleAgents);
  agents[0]!.todos = [
    { content: 'Draft the release notes', status: 'completed' },
    { content: 'Check the changelog links', status: 'in_progress' },
    { content: 'Post the announcement', status: 'pending' },
    { content: 'Tag the release', status: 'pending' },
  ];
  await page.route(/\/api\/agents(?:\?.*)?$/, route => route.fulfill({ json: { agents, nextCursor: null } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/chat/agents/${agents[0]!.id}`);
  const conversation = page.getByRole('region', { name: `Conversation with ${agents[0]!.name}` });
  const toggle = conversation.getByRole('button', { name: /^Todos:/ });
  await expect(toggle).toHaveAccessibleName('Todos: 1 of 4 done. Working on: Check the changelog links');
  // A bit narrower than the message box, and touching its top.
  const composer = conversation.locator('form').last();
  const boxes = async () =>
    [
      (await conversation.getByRole('region', { name: 'Todos' }).boundingBox())!,
      (await composer.boundingBox())!,
    ] as const;
  const [strip, box] = await boxes();
  expect(strip.x).toBeGreaterThan(box.x + 10);
  expect(strip.x + strip.width).toBeLessThan(box.x + box.width - 10);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const items = conversation.getByRole('list', { name: 'Todo items' }).getByRole('listitem');
  await expect(items).toHaveCount(4);
  await expect(items.first()).toHaveText('done: Draft the release notes');
  // It grows upwards: the message box stays where it is.
  await expect.poll(async () => (await boxes())[0].height).toBeGreaterThan(strip.height + 80);
  expect((await boxes())[1].y).toBeCloseTo(box.y, 0);
  await page.screenshot({ path: '../.scratch/shots/agent-todos.png' });
  // A todo_write elsewhere arrives as an event.
  const write = (todos: object[]) =>
    page.evaluate(
      ([id, todos]) =>
        (window as unknown as { emitAgentEvent: (event: object) => void }).emitAgentEvent({
          type: 'todos_updated',
          eventId: crypto.randomUUID(),
          runId: 'platform',
          agentId: id,
          channelId: 'platform',
          todos,
        }),
      [agents[0]!.id, todos] as const,
    );
  await write([
    { content: 'Draft the release notes', status: 'completed' },
    { content: 'Check the changelog links', status: 'completed' },
    { content: 'Post the announcement', status: 'in_progress' },
    { content: 'Tag the release', status: 'pending' },
  ]);
  await expect(toggle).toHaveAccessibleName('Todos: 2 of 4 done. Working on: Post the announcement');
  // All done: it says so for a moment, but what is open stays until it is closed.
  await write(agents[0]!.todos!.map(todo => ({ ...todo, status: 'completed' })));
  await expect(toggle).toHaveAccessibleName('Todos: 4 of 4 done. All done');
  await page.waitForTimeout(3000);
  await expect(items).toHaveCount(4);
  await toggle.click();
  await expect(toggle).toHaveCount(0);
  // An agent without a list shows nothing.
  await page.goto(`/chat/agents/${agents[1]!.id}`);
  await expect(
    page.getByRole('region', { name: `Conversation with ${agents[1]!.name}` }).getByRole('button', { name: /^Todos:/ }),
  ).toHaveCount(0);
});

test('waiting items say what they wait for, in the line on the message box and in the list', async ({ page }) => {
  const agents = structuredClone(sampleAgents);
  agents[0]!.todos = [
    { content: 'Collect the brand colors', status: 'completed' },
    { content: 'Draw two directions', status: 'completed' },
    { content: 'Finish the chosen logo', status: 'blocked', reason: 'your choice of logo' },
    { content: 'Export all sizes', status: 'blocked', reason: 'the finished logo' },
  ];
  await page.route(/\/api\/agents(?:\?.*)?$/, route => route.fulfill({ json: { agents, nextCursor: null } }));
  for (const [look, colorScheme, width] of [
    ['dark', 'dark', 1280],
    ['light', 'light', 1280],
    ['phone', 'dark', 390],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/chat/agents/${agents[0]!.id}`);
    const toggle = page.getByRole('button', { name: /^Todos:/ });
    await expect(toggle).toHaveAccessibleName('Todos: 2 of 4 done. Waiting for: your choice of logo');
    await expect(toggle.getByText('Waiting for: your choice of logo')).toBeVisible();
    await toggle.click();
    await expect(page.getByRole('list', { name: 'Todo items' }).getByRole('listitem').nth(3)).toHaveText(
      'waiting: Export all sizesWaiting for: the finished logo',
    );
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../.scratch/shots/todos-waiting-${look}.png` });
  }
});

test('Legacy keeps the list under the conversation header', async ({ page }) => {
  const agents = structuredClone(sampleAgents);
  agents[0]!.todos = [{ content: 'Draft the release notes', status: 'in_progress' }];
  await page.route(/\/api\/agents(?:\?.*)?$/, route => route.fulfill({ json: { agents, nextCursor: null } }));
  await page.addInitScript(() =>
    localStorage.setItem('appearance', JSON.stringify({ mode: 'dark', preset: 'legacy', accent: null })),
  );
  await page.goto(`/chat/agents/${agents[0]!.id}`);
  await expect(page.getByRole('button', { name: /^Todos:/ })).toHaveAccessibleName(
    'Todos: 0 pending, 1 in progress, 0 done. Working on: Draft the release notes',
  );
});
