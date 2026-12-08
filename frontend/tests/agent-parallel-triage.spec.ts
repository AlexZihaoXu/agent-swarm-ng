import { test, expect } from './fixtures';
import { sampleAgents, sampleHistory } from './sample-agents';

test('parallel triage defaults on and turns off with the page’s Save changes', async ({ page }) => {
  let body: unknown;
  await page.route('**/api/agents/avery', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    body = route.request().postDataJSON();
    return route.fulfill({ json: { ...sampleAgents[0], parallelTriage: false } });
  });
  await page.goto('/agents/avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  const section = settings.getByRole('region', { name: 'Messages while it works' });
  await section.scrollIntoViewIfNeeded();
  const toggle = section.getByRole('switch', { name: 'Decide in parallel whether to interrupt' });
  await expect(toggle).toBeChecked();
  await expect(section).toContainText('@Avery interrupts it at once');
  await toggle.click();
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(section.getByRole('status')).toContainText('next message');
  expect(body).toEqual({ parallelTriage: false });
  await expect(toggle).not.toBeChecked();
});

test('a message that interrupted the agent with an @mention says what it was doing', async ({ page }) => {
  const messages = sampleHistory.avery!.map(message =>
    message.role === 'user' ? { ...message, text: '@Avery stop', interruptedWhile: 'tool:web_search' } : message,
  );
  await page.route('**/api/channels/avery/messages*', route => route.fulfill({ json: { messages, nextCursor: null } }));
  await page.goto('/chat/agents/avery');
  const list = page.getByRole('list', { name: 'Messages' });
  await expect(list.getByText('@Avery stop')).toBeVisible();
  await expect(list.getByText('Interrupted Avery while browsing the web')).toBeVisible();
});
