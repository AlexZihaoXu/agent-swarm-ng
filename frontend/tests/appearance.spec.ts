import { test, expect, type Page } from './fixtures';

const root = (page: Page) => page.locator('html');
const variable = (page: Page, name: string) =>
  page.evaluate(name => document.documentElement.style.getPropertyValue(name), name);

test('a theme, mode and accent apply at once, survive a reload without a flash, and reset', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/appearance');
  const appearance = page.getByRole('region', { name: 'Appearance' });
  await expect(root(page)).toHaveAttribute('data-look', 'modern');
  // As the device is, until the reader chooses; and in the app's own blue.
  await expect(appearance.getByRole('radio', { name: 'System', exact: true })).toBeChecked();
  await expect(root(page)).toHaveClass(/dark/);
  expect(await variable(page, '--primary')).toBe('#2b70e4');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root(page)).not.toHaveClass(/dark/);
  await appearance.getByRole('radio', { name: 'Neutral', exact: true }).click();
  await expect.poll(() => variable(page, '--background')).toBe('#ffffff');
  await appearance.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(root(page)).toHaveClass(/dark/);
  await expect.poll(() => variable(page, '--background')).toBe('#212121');
  await appearance.getByRole('radio', { name: 'Green', exact: true }).click();
  await expect.poll(() => variable(page, '--primary')).toBe('#0b8650');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(33, 33, 33)');

  // Without the app's own script, the page already has the chosen colours: nothing to flash from.
  await page.route('**/src/main.tsx*', route => route.abort());
  await page.reload();
  await expect(page.getByRole('region', { name: 'Appearance' })).toHaveCount(0);
  await expect(root(page)).toHaveClass(/dark/);
  await expect(root(page)).toHaveAttribute('data-look', 'modern');
  expect(await variable(page, '--background')).toBe('#212121');
  expect(await variable(page, '--primary')).toBe('#0b8650');
  await page.unroute('**/src/main.tsx*');
  await page.reload();
  for (const name of ['Neutral', 'Dark', 'Green'])
    await expect(appearance.getByRole('radio', { name, exact: true })).toBeChecked();

  await appearance.getByRole('button', { name: 'Reset appearance' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const name of ['Default', 'System', 'Theme’s own'])
    await expect(appearance.getByRole('radio', { name, exact: true })).toBeChecked();
  await expect(root(page)).toHaveClass(/dark/);
  await expect.poll(() => variable(page, '--background')).toBe('#191919');
});

test('Legacy has the header across the top, and Settings in one column', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/appearance');
  const header = page.locator('header.app-header');
  const list = page.getByRole('navigation', { name: 'Settings pages' });
  await expect(list).toBeVisible();
  const beside = (await header.boundingBox())!;
  expect(beside.height).toBe(900);
  expect(beside.width).toBeLessThan(400);
  const appearance = page.getByRole('region', { name: 'Appearance' });
  await appearance.getByRole('radio', { name: 'Legacy', exact: true }).click();
  await expect(root(page)).toHaveAttribute('data-look', 'legacy');
  await expect(root(page)).toHaveClass(/dark/);
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close sidebar' })).toHaveCount(0);
  await expect(appearance.getByRole('radiogroup', { name: 'Color mode' })).toHaveCount(0);
  await expect.poll(async () => (await header.boundingBox())!.width).toBe(1280);
  expect((await header.boundingBox())!.height).toBeLessThan(80);
  await page.reload();
  await expect(root(page)).toHaveAttribute('data-look', 'legacy');
  await expect.poll(async () => (await header.boundingBox())!.width).toBe(1280);
});

test('the sidebar folds down to its icons, stays folded after a reload, and unfolds', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/appearance');
  const width = async () => (await page.locator('header.app-header').boundingBox())!.width;
  expect(await width()).toBeGreaterThan(200);
  await page.getByRole('button', { name: 'Close sidebar' }).click();
  await expect.poll(width).toBeLessThan(60);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open sidebar' })).toHaveAttribute('aria-expanded', 'false');
  expect(await width()).toBeLessThan(60);
  // The tabs keep their names without their labels.
  await expect(page.getByRole('tab', { name: 'Computers', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  await expect.poll(width).toBeGreaterThan(200);
});
