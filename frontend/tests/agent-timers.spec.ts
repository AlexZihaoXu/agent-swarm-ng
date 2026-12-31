import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { sampleAgents } from './sample-agents';

test('shows the agent’s timers and saves the owner’s changes after saying the agent will be told', async ({ page }) => {
  const now = Date.now();
  let timers: Record<string, unknown>[] = [
    {
      id: 't1',
      kind: 'timer',
      note: 'check the build',
      nextAt: new Date(now + 3_600_000).toISOString(),
      createdAt: new Date(now).toISOString(),
    },
    {
      id: 'r1',
      kind: 'reminder',
      note: 'stretch',
      nextAt: new Date(now + 1_800_000).toISOString(),
      everySeconds: 3600,
      fired: 2,
      total: 'unlimited',
      createdAt: new Date(now).toISOString(),
    },
  ];
  const puts: unknown[] = [];
  await page.route('**/api/agents/avery/timers', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { timers } });
    const body = route.request().postDataJSON();
    puts.push(body);
    timers = timers.filter(timer => timer.id !== 't1').map(timer => ({ ...timer, note: 'stand up', total: 5 }));
    return route.fulfill({ json: { timers } });
  });
  await page.goto('/agents/avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  const section = settings.getByRole('region', { name: 'Timers' });
  const list = section.getByRole('list', { name: "Avery's timers" });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').nth(1)).toContainText('fired 2');
  await section.getByRole('button', { name: 'Cancel check the build' }).click();
  await expect(section.getByText('Cancelled when you save.')).toBeVisible();
  const reminder = list.getByRole('listitem', { name: 'Reminder: stretch' });
  await reminder.getByLabel('Note').fill('stand up');
  await reminder.getByLabel('Times in all').fill('5');
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Save timer changes?' });
  await expect(dialog).toContainText('Avery will be told what you changed (2 timers)');
  // Cancelling keeps the changes unsaved.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(puts).toHaveLength(0);
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Save timer changes?' })
    .getByRole('button', { name: 'Save and tell it' })
    .click();
  await expect
    .poll(() => puts)
    .toEqual([
      {
        changes: [
          { id: 't1', cancel: true },
          { id: 'r1', note: 'stand up', total: 5 },
        ],
      },
    ]);
  await expect(section.getByRole('status')).toContainText('Avery has been told what changed');
  await expect(list.getByRole('listitem')).toHaveCount(1);
});

/** Tuesday 2026-12-29, 13:00 in Toronto: a quiet weekday reminder that has run, and an ordinary one. */
async function quietReminders(page: Page, allowed: boolean) {
  await page.clock.setFixedTime(new Date('2026-12-29T18:00:00Z'));
  const state = { allowed };
  const patches: unknown[] = [];
  const puts: unknown[] = [];
  const reminders = () => [
    {
      id: 'q1',
      kind: 'reminder',
      note: 'Check the course page',
      nextAt: '2026-12-30T13:30:00.000Z',
      at: '08:30',
      days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      timeZone: 'America/Toronto',
      quiet: true,
      outcomes: [
        { at: '2026-12-29T13:30:40.000Z', result: 'nothing' },
        { at: '2026-12-28T13:30:52.000Z', result: 'told', text: 'Assignment 3 is posted, due on 12 January.' },
        { at: '2026-12-25T13:31:10.000Z', result: 'acted' },
      ],
      ...(state.allowed ? {} : { paused: true }),
      fired: 9,
      total: 'unlimited',
      createdAt: '2026-12-16T18:00:00.000Z',
    },
    {
      id: 'r1',
      kind: 'reminder',
      note: 'stretch',
      nextAt: '2026-12-29T18:30:00.000Z',
      everySeconds: 3600,
      fired: 2,
      total: 'unlimited',
      createdAt: '2026-12-29T16:00:00.000Z',
    },
  ];
  await page.route('**/api/agents/avery/timers', route => {
    if (route.request().method() !== 'GET') puts.push(route.request().postDataJSON());
    return route.fulfill({ json: { timers: reminders() } });
  });
  await page.route('**/api/agents/avery', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const body = route.request().postDataJSON() as { quietChecks: boolean };
    patches.push(body);
    state.allowed = body.quietChecks;
    return route.fulfill({ json: { ...sampleAgents[0], quietChecks: state.allowed } });
  });
  await page.goto('/agents/avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  return { settings, section: settings.getByRole('region', { name: 'Timers' }), patches, puts };
}

test('allows clock times and quiet checks, and edits a quiet reminder’s days, time and switch', async ({ page }) => {
  const { settings, section, patches, puts } = await quietReminders(page, false);
  const course = section.getByRole('listitem', { name: 'Reminder: Check the course page' });
  await expect(course).toContainText('Paused');
  await expect(course).not.toContainText('next');
  await section.getByRole('switch', { name: 'Clock times and quiet checks' }).click();
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(() => patches).toEqual([{ quietChecks: true }]);
  // Permission alone tells the agent nothing, so nothing to confirm.
  await expect(page.getByRole('dialog', { name: 'Save timer changes?' })).toHaveCount(0);
  await expect(course).not.toContainText('Paused');
  await expect(course).toContainText(/next Wed 8:30\sAM, Toronto time · fired 9/);
  const checks = course.getByRole('list', { name: 'Last checks' }).getByRole('listitem');
  await expect(checks).toHaveText([/Tue 8:30\sAMNothing new/, /Told you: Assignment 3 is posted/, /Took action/]);

  const days = course.getByRole('group', { name: 'Days' });
  await expect(days.getByRole('button', { name: 'Monday' })).toHaveAttribute('aria-pressed', 'true');
  for (const day of ['Tuesday', 'Thursday', 'Saturday']) await days.getByRole('button', { name: day }).click();
  await course.getByLabel('Time', { exact: true }).fill('07:15');
  await course.getByRole('switch', { name: 'Only tell me if something changed' }).click();
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Save timer changes?' })
    .getByRole('button', { name: 'Save and tell it' })
    .click();
  await expect
    .poll(() => puts)
    .toEqual([{ changes: [{ id: 'q1', at: '07:15', days: ['mon', 'wed', 'fri', 'sat'], quiet: false }] }]);
});
