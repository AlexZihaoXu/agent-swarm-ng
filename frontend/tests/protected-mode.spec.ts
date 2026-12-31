import { test, expect, type Page } from './fixtures';

const problems = [
  { label: 'Second SSD (Sabrent)', detail: 'This disk is not connected, or was not found.' },
  { label: 'pool bulk', detail: 'This ZFS pool is not imported.' },
];

/** The server in protected mode; `state` is what it would answer now. */
async function protectedServer(page: Page, admin = true) {
  const state = { mode: true, missing: problems, asked: [] as object[] };
  await page.route(
    url => url.pathname.startsWith('/api/'),
    route =>
      route.fulfill(
        state.mode
          ? {
              status: 503,
              headers: { 'x-swarm-protected': '1' },
              json: { message: 'Agent Swarm is in protected mode.' },
            }
          : { json: {} },
      ),
  );
  await page.route('**/api/auth/session', route =>
    route.fulfill({
      json: {
        signedIn: true,
        name: admin ? 'Admin' : 'Kim',
        admin,
        timeZone: 'UTC',
        ...(state.mode ? { protectedMode: true } : {}),
      },
    }),
  );
  await page.route('**/api/startup', route =>
    route.fulfill({ json: { protected: state.missing.length > 0, problems: state.missing } }),
  );
  await page.route('**/api/startup/leave', route => {
    const body = route.request().postDataJSON() as { anyway?: boolean };
    state.asked.push(body);
    if (body.anyway) state.missing = [];
    return route.fulfill({ json: { protected: state.missing.length > 0, problems: state.missing } });
  });
  return state;
}

test('protected mode says what is missing instead of the dashboard, and starts once it is back', async ({ page }) => {
  const state = await protectedServer(page);
  for (const [name, width, colorScheme] of [
    ['wide', 1280, 'dark'],
    ['phone', 360, 'light'],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: 'Protected mode' })).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `../.scratch/shots/protected-${name}.png` });
  }
  await expect(page.getByText('Second SSD (Sabrent)')).toBeVisible();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 things are still missing.' })).toBeVisible();
  // It is back: the server restarts, and the page loads anew when it answers normally.
  state.missing = [];
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('heading', { name: 'Starting Agent Swarm…' })).toBeVisible();
  const loaded = page.waitForEvent('load');
  state.mode = false;
  await loaded;
  await expect(page.getByRole('heading', { name: 'Protected mode' })).toHaveCount(0);
});

test('starting anyway asks first, and only the admin can', async ({ page }) => {
  const state = await protectedServer(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start anyway…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start with something missing?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(state.asked).toEqual([]);
  await page.getByRole('button', { name: 'Start anyway…' }).click();
  await dialog.getByRole('button', { name: 'Start anyway' }).click();
  await expect(page.getByRole('heading', { name: 'Starting Agent Swarm…' })).toBeVisible();
  expect(state.asked).toEqual([{ anyway: true }]);

  await page.unrouteAll();
  await protectedServer(page, false);
  await page.goto('/');
  await expect(page.getByText('Ask the admin of this server')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start anyway…' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check again' })).toHaveCount(0);
});
