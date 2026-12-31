import { test, expect, type Page } from './fixtures';
import { sampleAgents } from './sample-agents';

const agent = sampleAgents[0]!;
const RUN = 'run-helpers';
let sequence = 0;
const entry = (id: string, kind: string, label: string, text: string, state = 'complete', revision = 1) => ({
  id: `${RUN}:${id}`,
  sequence: ++sequence,
  revision,
  runId: RUN,
  channelId: agent.channelId,
  kind,
  label,
  text,
  state,
  timestamp: Date.now(),
  offset: 0,
  nextOffset: null,
});
const helper = (n: number, saved: object, state = 'running', revision = 1) => ({
  ...entry(`assistant-1-${n}-helper`, 'metadata', 'Helper', JSON.stringify(saved), state, revision),
  sequence: 10 + n,
});
const tasks = ['Sizes, prices and stability of desks 1 to 3', 'Sizes, prices and stability of desks 4 and 5'];
const emit = (page: Page, value: object) =>
  page.evaluate(event => (window as unknown as { emitAgentEvent: (value: object) => void }).emitAgentEvent(event), {
    type: 'activity',
    agentId: agent.id,
    append: false,
    entry: value,
  });

async function open(page: Page) {
  sequence = 0;
  await page.addInitScript(
    run => {
      (window as unknown as { agentRunSnapshot: object[] }).agentRunSnapshot = [run];
    },
    {
      runId: RUN,
      agentId: agent.id,
      channelId: agent.channelId,
      clientMessageId: '11111111-1111-4111-8111-111111111111',
      typing: false,
    },
  );
  const main = [
    entry('input', 'user', 'Model-facing input', 'Compare these five standing desks for a small room'),
    entry(
      'assistant-1-0',
      'tool_call',
      'run_helper',
      JSON.stringify({ kind: 'researcher', task: tasks[0] }),
      'running',
    ),
    entry(
      'assistant-1-1',
      'tool_call',
      'run_helper',
      JSON.stringify({ kind: 'researcher', task: tasks[1] }),
      'running',
    ),
    helper(0, { kind: 'researcher', task: tasks[0], doing: 'Reading desks.example', toolCalls: 6, tokens: 12_400 }),
    helper(1, {
      kind: 'researcher',
      task: tasks[1],
      doing: 'Searching the web: oslo desk 120 cm',
      toolCalls: 3,
      tokens: 5600,
    }),
  ];
  const steps = [
    entry('assistant-1-0-helper:assistant-1-0', 'thinking', 'Helper · Thinking', 'Three desks, so three searches.'),
    entry('assistant-1-0-helper:assistant-1-1', 'tool_call', 'Helper · web_search', '{"query":"oslo desk wobble"}'),
    entry(
      'assistant-1-0-helper:assistant-1-1-result',
      'tool_result',
      'Helper · web_search — result',
      'Two tests found.',
    ),
  ];
  const asked: string[] = [];
  await page.route(`**/api/agents/${agent.id}/activity*`, route => {
    const of = new URL(route.request().url()).searchParams.get('helper');
    if (of) asked.push(of);
    const context = entry('context', 'status', 'Context usage', '≈ 25 / 100 tokens · 25.0%');
    return route.fulfill({
      json: { entries: of ? (of.endsWith('1-0-helper') ? steps : []) : main, nextCursor: null, contextUsage: context },
    });
  });
  await page.goto(`/chat/agents/${agent.id}`);
  await page.getByRole('button', { name: 'Agent activity', exact: true }).click();
  return { panel: page.getByRole('dialog', { name: 'Agent activity', exact: true }), asked };
}

for (const look of ['dark', 'light', 'legacy', 'phone'] as const)
  test(`shows each helper live under the turn, its own steps on demand (${look})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: look === 'light' ? 'light' : 'dark' });
    if (look === 'legacy')
      await page.addInitScript(() =>
        localStorage.setItem('appearance', JSON.stringify({ preset: 'legacy', mode: 'system', accent: null })),
      );
    if (look === 'phone') await page.setViewportSize({ width: 390, height: 844 });
    const { panel, asked } = await open(page);
    const group = panel.getByRole('region', { name: '2 helpers' });
    await expect(group).toContainText('18.0k tokens');
    const rows = group.locator('[data-activity-kind="helper"]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Researcher');
    await expect(rows.nth(0)).toContainText('Working');
    await expect(rows.nth(0)).toContainText('Reading desks.example6 tool calls · 12.4k tokens');
    await expect(rows.nth(0)).toContainText(tasks[0]!);
    // Apart from the agent's own numbers and thinking.
    await expect(panel.getByLabel('Context usage', { exact: true })).toHaveText('≈ 25 / 100 tokens · 25.0%');
    await expect(panel.locator('[data-activity-kind="thinking"]')).toHaveCount(0);
    await expect(group.getByRole('progressbar')).toHaveCount(0);
    if (look !== 'phone')
      await expect(page.getByRole('status').filter({ hasText: 'Avery has 2 helpers working' })).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../.scratch/shots/helpers-${look}.png` });

    await emit(
      page,
      helper(
        1,
        {
          kind: 'researcher',
          task: tasks[1],
          doing: 'It used all 60 tool calls',
          toolCalls: 60,
          tokens: 48_000,
        },
        'partial',
        2,
      ),
    );
    await expect(rows.nth(1)).toContainText('Incomplete');
    // A live step of a helper that nobody opened stays out of the agent's steps.
    await emit(page, {
      ...entry(
        'assistant-1-0-helper:assistant-2-0',
        'thinking',
        'Helper · Thinking',
        'Now the other side.',
        'streaming',
      ),
      sequence: 40,
    });
    await expect(panel.locator('[data-activity-kind="thinking"]')).toHaveCount(0);
    expect(asked).toEqual([]);

    await rows.nth(0).getByRole('button').first().click();
    await expect(rows.nth(0)).toContainText('Its own steps');
    await expect(rows.nth(0)).not.toContainText('"kind"');
    await expect(rows.nth(0)).toContainText('Three desks, so three searches.');
    await expect(rows.nth(0)).toContainText('Now the other side.');
    await expect(rows.nth(0)).toContainText('web_search');
    expect(asked).toEqual([`${RUN}:assistant-1-0-helper`]);
    const overflow = await panel.evaluate(element => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../.scratch/shots/helpers-open-${look}.png` });
  });

test('the owner turns an agent’s helpers off in its settings', async ({ page }) => {
  let body: unknown;
  await page.route('**/api/agents/avery', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    body = route.request().postDataJSON();
    return route.fulfill({ json: { ...agent, helpersEnabled: false } });
  });
  await page.goto('/agents/avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  const section = settings.getByRole('region', { name: 'Helpers' });
  await section.scrollIntoViewIfNeeded();
  const toggle = section.getByRole('switch', { name: 'Let Avery use helpers' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await page.screenshot({ path: '../.scratch/shots/helpers-settings.png' });
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(section.getByRole('status')).toContainText('It starts no more helpers');
  expect(body).toEqual({ helpersEnabled: false });
});
