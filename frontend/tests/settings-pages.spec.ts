import { test, expect, openSettings, type Page } from './fixtures';
import { fullSettings } from './settings-mocks';

const menu = (page: Page) => page.getByRole('navigation', { name: 'Settings pages' });
const current = (page: Page) => menu(page).locator('[aria-current="page"]');
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const path = (page: Page) => () => new URL(page.url()).pathname + new URL(page.url()).hash;
const noOverflow = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

const PAGES = {
  account: 'Account',
  appearance: 'Appearance',
  codex: 'OpenAI Codex',
  endpoints: 'API endpoints',
  discord: 'Discord',
  organizations: 'Organizations',
  users: 'Users',
  knowledge: 'Swarm Knowledge',
  swarm: 'Swarm',
  'computer-storage': 'Computer storage',
  security: 'Security',
  audit: 'Audit log',
  access: 'Access log',
};

test.describe('beside the menu', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1190, height: 900 });
    await fullSettings(page);
  });

  test('every entry is a page with an address, and the menu stays beside it', async ({ page }) => {
    await page.goto('/settings');
    await expect(menu(page).getByRole('link')).toHaveText(Object.values(PAGES));
    // Without a page in the address, the first one.
    await expect(current(page)).toHaveText('Account');
    for (const [id, title] of Object.entries(PAGES)) {
      await menu(page).getByRole('link', { name: title, exact: true }).click();
      await expect.poll(path(page)).toBe(`/settings/${id}`);
      await expect(current(page)).toHaveText(title);
      await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText(title);
      await noOverflow(page);
    }
  });

  test('Back, Forward and reload keep the page, and old links still lead there', async ({ page }) => {
    await page.goto('/chat');
    await openSettings(page, 'Swarm');
    await menu(page).getByRole('link', { name: 'Access log' }).click();
    await menu(page).getByRole('link', { name: 'Security' }).click();
    await page.goBack();
    await expect(heading(page, 'Access log')).toBeVisible();
    await page.goBack();
    await expect(heading(page, 'Swarm')).toBeVisible();
    await expect(heading(page, 'Access log')).toHaveCount(0);
    await page.goForward();
    await expect(heading(page, 'Access log')).toBeVisible();
    await page.reload();
    await expect(heading(page, 'Access log')).toBeVisible();
    await expect(current(page)).toHaveText('Access log');
    for (const [old, now, title] of [
      ['/settings#security', '/settings/security', 'Security'],
      ['/settings#computer-storage', '/settings/computer-storage', 'Computer storage'],
      ['/settings#organizations', '/settings/organizations#new', 'Organizations'],
      ['/settings/audit', '/settings/audit', 'Audit log'],
      ['/settings/endpoints/new', '/settings/endpoints/new', 'API endpoints'],
    ] as const) {
      await page.goto(old);
      await expect.poll(path(page)).toBe(now);
      // A new endpoint's page is also marked as not saved yet.
      await expect(current(page)).toContainText(title);
      await expect(heading(page, title)).toBeVisible();
    }
  });

  test('a page keeps its edits and its place while others show, and the menu marks it', async ({ page }) => {
    await page.goto('/settings/swarm');
    const swarm = page.getByRole('region', { name: 'Swarm' });
    const computers = swarm.getByLabel('Computers', { exact: true });
    const before = Number(await computers.inputValue());
    await swarm.getByRole('button', { name: 'Increase Computers' }).click();
    await expect(computers).toHaveValue(String(before + 1));
    // Save stays in view while there is something to save.
    await expect(swarm.getByRole('button', { name: 'Save changes' })).toBeInViewport();
    const entry = menu(page).getByRole('link', { name: 'Swarm Not saved yet' });
    await expect(entry).toBeVisible();
    const scroller = page.getByRole('group', { name: 'Settings page' });
    await scroller.evaluate(element => element.scrollTo(0, 300));
    await menu(page).getByRole('link', { name: 'Swarm Knowledge' }).click();
    await expect(computers).toBeHidden();
    await menu(page).getByRole('link', { name: 'Users' }).click();
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(0);
    await page.goBack();
    await page.goBack();
    await expect(computers).toHaveValue(String(before + 1));
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(300);
    // Another tab in between, too.
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await page.goBack();
    await expect(computers).toHaveValue(String(before + 1));
    await swarm.getByRole('button', { name: 'Discard changes' }).click();
    await expect(entry).toHaveCount(0);
  });

  test('the search finds settings on every page and opens the page at the setting', async ({ page }) => {
    await page.goto('/settings/users');
    const search = page.getByLabel('Search settings');
    await search.fill('time zone');
    await expect(menu(page).getByRole('link')).toHaveText(['Account', 'Time zone']);
    await search.fill('memories per agent');
    await menu(page).getByRole('link', { name: 'Memories per agent' }).click();
    await expect.poll(path(page)).toBe('/settings/swarm');
    await expect(page.getByLabel('Memories per agent', { exact: true })).toBeInViewport();
    await search.fill('keep folder');
    await search.press('Enter');
    await expect.poll(path(page)).toBe('/settings/computer-storage');
    await expect(page.getByLabel('Keep folder')).toBeInViewport();
    // Pages without settings are found by what they are about.
    await search.fill('sign-in history');
    await expect(menu(page).getByRole('link')).toHaveText(['Audit log']);
    await search.fill('no such setting');
    await expect(menu(page).getByRole('status')).toHaveText('Nothing found for “no such setting”.');
    await search.press('Escape');
    await expect(menu(page).getByRole('link')).toHaveCount(13);
  });

  test('long lists scroll inside, with the row to add one below them; short ones do not', async ({ page }) => {
    await page.goto('/settings/organizations');
    const list = page.getByRole('group', { name: 'Organization list' });
    await expect(list.getByRole('listitem')).toHaveCount(14);
    await expect(page.getByLabel('New organization name')).toBeInViewport();
    expect((await list.boundingBox())!.height).toBeLessThanOrEqual(420);
    // One line each.
    expect((await list.getByRole('listitem').first().boundingBox())!.height).toBeLessThan(50);
    // The keyboard scrolls it, and the hint that there is more goes at its end.
    const frame = list.locator('..');
    await expect(frame).toHaveAttribute('data-below', 'true');
    await list.focus();
    await page.keyboard.press('End');
    await expect(list.getByRole('listitem').last()).toBeInViewport({ ratio: 1 });
    await expect(frame).toHaveAttribute('data-below', 'false');

    await menu(page).getByRole('link', { name: 'Users' }).click();
    const users = page.getByRole('group', { name: 'User table' });
    const header = users.getByRole('columnheader', { name: 'Name' });
    const top = (await header.boundingBox())!.y;
    await users.evaluate(element => element.scrollTo(0, 9999));
    await expect(users.getByRole('row').last()).toBeInViewport();
    expect(Math.abs((await header.boundingBox())!.y - top)).toBeLessThan(2);

    await menu(page).getByRole('link', { name: 'Audit log' }).click();
    const events = page.getByRole('group', { name: 'Audit events' });
    await expect(events.getByRole('row')).toHaveCount(61);
    await expect(page.getByRole('button', { name: 'Load older events' })).toBeInViewport();

    // Three are just three rows: nothing to scroll, no stop for the keyboard.
    await fullSettings(page, 3);
    await page.goto('/settings/organizations');
    await expect(page.getByRole('list', { name: 'Organizations' }).getByRole('listitem')).toHaveCount(3);
    await expect(list).toHaveCount(0);
  });

  test('a number is typed, stepped with the keys, or held down', async ({ page }) => {
    await page.goto('/settings/swarm');
    const field = page.getByLabel('Largest chat file (MB)', { exact: true });
    await field.fill('100');
    await field.press('ArrowUp');
    expect(Number(await field.inputValue())).toBeGreaterThan(100);
    await field.press('ArrowDown');
    await expect(field).toHaveValue('100');
    await page.getByRole('button', { name: 'Decrease Largest chat file (MB)' }).click();
    expect(Number(await field.inputValue())).toBeLessThan(100);
    // Held, it goes on, and stops at the limit.
    await field.fill('1000');
    await page.getByRole('button', { name: 'Increase Largest chat file (MB)' }).hover();
    await page.mouse.down();
    await expect(field).toHaveValue('1024');
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Increase Largest chat file (MB)' })).toBeDisabled();
    // As wide as it needs to be, not as the page.
    expect((await field.locator('xpath=ancestor::*[.//button][1]').boundingBox())!.width).toBeLessThan(200);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 320, height: 700 }, hasTouch: true });

  test('Settings is a list; an entry opens its page, with the way back at the left', async ({ page }) => {
    await fullSettings(page);
    await page.goto('/settings');
    await expect(menu(page).getByRole('link')).toHaveCount(13);
    await expect(page.getByRole('group', { name: 'Settings page' })).toBeHidden();
    await expect(current(page)).toHaveCount(0);
    const back = page.getByRole('button', { name: 'Back to settings' });
    for (const [id, title] of Object.entries(PAGES)) {
      const entry = menu(page).getByRole('link', { name: title, exact: true });
      expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await entry.tap();
      await expect.poll(path(page)).toBe(`/settings/${id}`);
      await expect(menu(page)).toHaveCount(0);
      await expect(heading(page, title)).toBeVisible();
      await noOverflow(page);
      const box = (await back.boundingBox())!;
      expect(box.x).toBeLessThan(24);
      expect(box.height).toBeGreaterThanOrEqual(44);
      await back.tap();
      await expect.poll(path(page)).toBe('/settings');
    }
    // Opened by its address there is no list to go back to in the history; Back leads to it all the same.
    await page.goto('/settings/security');
    await back.tap();
    await expect.poll(path(page)).toBe('/settings');
    await expect(menu(page)).toBeVisible();
  });

  test('lists there have no scroll area of their own', async ({ page }) => {
    await fullSettings(page);
    await page.goto('/settings/organizations');
    const list = page.getByRole('list', { name: 'Organizations' });
    await expect(list.getByRole('listitem')).toHaveCount(14);
    await expect(page.getByRole('group', { name: 'Organization list' })).toHaveCount(0);
    await page.getByRole('group', { name: 'Settings page' }).evaluate(element => element.scrollTo(0, 99_999));
    await expect(page.getByLabel('New organization name')).toBeInViewport();
  });
});

test('Legacy keeps one long column; an address scrolls to its section', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await fullSettings(page);
  await page.addInitScript(() =>
    localStorage.setItem('appearance', JSON.stringify({ mode: 'dark', preset: 'legacy', accent: null })),
  );
  await page.goto('/settings/swarm');
  await expect(menu(page)).toHaveCount(0);
  await expect(heading(page, 'Swarm')).toBeInViewport();
  await expect(heading(page, 'Settings')).toBeInViewport();
  await expect(heading(page, 'Account')).toBeVisible();
  await page.getByRole('button', { name: 'Open the audit log' }).click();
  await expect.poll(path(page)).toBe('/settings/audit');
  await page.getByRole('button', { name: 'Back to settings' }).click();
  await expect(heading(page, 'Account')).toBeVisible();
});
