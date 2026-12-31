import { test, expect, type Locator, type Page } from './fixtures';
import { home, mockComputerFiles, openFileBrowser, project } from './computer-file-mocks';

const row = (panel: Locator, name: string) => panel.getByRole('treeitem', { name, exact: true });
const names = (panel: Locator) =>
  panel.getByRole('treeitem').evaluateAll(rows => rows.map(item => item.getAttribute('aria-label')));
const dragged = (page: Page) =>
  page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'dropped.txt', { type: 'text/plain' }));
    return data;
  });
/** Every kind of refresh at once: a tab that comes back. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('folders open in place, the open file is beside them, and both are there again next time', async ({ page }) => {
  const computer = await mockComputerFiles(page, project);
  let panel = await openFileBrowser(page);
  await expect(panel).toContainText('No file open');
  const src = row(panel, 'src');
  // "projects" holds nothing but "weather", so that opens as well.
  await row(panel, 'projects').click();
  await expect(row(panel, 'weather')).toHaveAttribute('aria-expanded', 'true');
  // A folder is listed once it is opened, not before.
  expect(computer.log.listed).not.toContain(`${home}/projects/weather/src`);
  await expect(src).toHaveAttribute('aria-expanded', 'false');
  await src.click();
  await expect(src).toHaveAttribute('aria-level', '3');
  await row(panel, 'main.ts').click();
  await expect(row(panel, 'main.ts')).toHaveAttribute('aria-selected', 'true');
  const file = panel.getByRole('region', { name: 'Open file: main.ts' });
  await expect(file).toContainText(`${home}/projects/weather/src`);
  await expect(file).toContainText('Read-only');
  await expect(file.getByLabel('File preview')).toContainText('export async function week');
  await expect(file.locator('.hljs-keyword').first()).toBeVisible();
  // One listing or preview at a time: the computer takes no more.
  expect(computer.log.most).toBe(1);

  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  panel = await openFileBrowser(page);
  await expect(row(panel, 'main.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByLabel('File preview')).toContainText('week');
  await row(panel, 'src').click();
  await expect(row(panel, 'main.ts')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close all folders' }).click();
  await expect(row(panel, 'weather')).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Open file: main.ts' })).toBeVisible();
});

test('the tree works from the keyboard', async ({ page }) => {
  await mockComputerFiles(page, project);
  const panel = await openFileBrowser(page);
  const filter = panel.getByLabel('Filter files');
  await filter.focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(panel, 'Desktop')).toBeFocused();
  await expect(row(panel, 'Desktop')).not.toHaveCSS('box-shadow', 'none');
  await page.keyboard.press('End');
  await expect(row(panel, 'results.csv')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(row(panel, 'src')).toBeVisible();
  await expect(row(panel, 'projects')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(row(panel, 'weather')).toBeFocused();
  // Letters go to the next name that begins with them.
  await page.keyboard.type('run');
  await expect(row(panel, 'run.sh')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByLabel('File preview')).toContainText('bun run start');
  await expect(row(panel, 'run.sh')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row(panel, 'weather')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row(panel, 'weather')).toHaveAttribute('aria-expanded', 'false');
  // One stop for Tab in the whole tree.
  await expect(panel.locator('[role=treeitem][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await expect(filter).toBeFocused();
});

test('the filter finds names in opened folders and, in long ones, what is not loaded yet', async ({ page }) => {
  const many = Object.fromEntries(
    Array.from({ length: 450 }, (_, index) => [`${home}/logs/day-${String(index).padStart(3, '0')}.log`, 'ok']),
  );
  await mockComputerFiles(page, { ...project, ...many });
  const panel = await openFileBrowser(page);
  await row(panel, 'projects').click();
  await row(panel, 'logs').click();
  await expect(row(panel, 'day-199.log')).toBeAttached();
  await expect(row(panel, 'day-200.log')).toHaveCount(0);
  const filter = panel.getByLabel('Filter files');
  await filter.fill('DAY-44');
  await expect.poll(() => names(panel)).toEqual(['logs', ...Array.from({ length: 10 }, (_, i) => `day-44${i}.log`)]);
  await filter.fill('readme');
  await expect.poll(() => names(panel)).toEqual(['projects', 'weather', 'README.md']);
  await expect(panel).toContainText('Only folders you have opened are searched');
  await filter.press('Enter');
  await expect(panel.getByRole('region', { name: 'Open file: README.md' })).toBeVisible();
  await filter.fill('no such file');
  await expect(panel).toContainText('No matches.');
  // Escape clears the filter first; the open file is still in the tree.
  await filter.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(row(panel, 'README.md')).toBeInViewport();
  await panel.getByRole('treeitem', { name: 'Show more (200 shown)' }).click();
  await expect(row(panel, 'day-399.log')).toBeAttached();
  await panel.getByRole('treeitem', { name: 'Show more (400 shown)' }).click();
  await expect(row(panel, 'day-449.log')).toBeAttached();
  await expect(panel.getByRole('treeitem', { name: /^Show more/ })).toHaveCount(0);
});

test('a refresh shows what changed on the computer and leaves everything else as it was', async ({ page }) => {
  const computer = await mockComputerFiles(page, project);
  const panel = await openFileBrowser(page);
  await row(panel, 'projects').click();
  await row(panel, 'src').click();
  await row(panel, 'run.sh').click();
  await expect(panel.getByLabel('File preview')).toContainText('bun run start');
  await row(panel, 'package.json').focus();
  computer.put(`${home}/projects/weather/new.txt`, 'fresh');
  computer.put(`${home}/projects/weather/run.sh`, '#!/bin/sh\nbun run changed\n');
  // By itself, without a click.
  await expect(row(panel, 'new.txt')).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByLabel('File preview')).toContainText('bun run changed');
  await expect(row(panel, 'src')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(panel, 'run.sh')).toHaveAttribute('aria-selected', 'true');
  await expect(row(panel, 'package.json')).toBeFocused();
  // The focused row goes: the focus stays in the tree, on what took its place.
  computer.remove(`${home}/projects/weather/package.json`);
  computer.remove(`${home}/projects/weather/run.sh`);
  await comeBack(page);
  await expect(row(panel, 'package.json')).toHaveCount(0);
  await expect(panel.locator('[role=treeitem]:focus')).toHaveCount(1);
  await expect(panel).toContainText('This file is no longer on the computer.');
  await expect(panel.getByLabel('File preview')).toContainText('bun run changed');
});

test('a folder that cannot be read, or not in full, says so in its place', async ({ page }) => {
  const computer = await mockComputerFiles(page, project);
  computer.denied.add(`${home}/Desktop`);
  computer.partial.add(home);
  const panel = await openFileBrowser(page);
  await expect(panel).toContainText('This folder exceeds the scan limit');
  await row(panel, 'Desktop').click();
  const error = panel.getByRole('treeitem', { name: /Permission denied/ });
  await expect(error).toBeVisible();
  await expect(row(panel, 'projects')).toBeVisible();
  computer.denied.clear();
  await error.click();
  await expect(row(panel, 'notes.txt')).toBeVisible();
});

test('uploads go into the chosen folder, a folder of the tree, or one from its menu', async ({ page }) => {
  const computer = await mockComputerFiles(page, project);
  const panel = await openFileBrowser(page);
  await expect(panel).toContainText('Uploads go into the home folder');
  await row(panel, 'projects').click();
  await row(panel, 'src').click();
  await expect(panel).toContainText('Uploads go into ~/projects/weather/src');
  const pick = async (press: () => Promise<void>, name: string) => {
    const chooser = page.waitForEvent('filechooser');
    await press();
    await (await chooser).setFiles([{ name, mimeType: 'text/plain', buffer: Buffer.from('x') }]);
  };
  await pick(() => panel.getByRole('button', { name: 'Upload', exact: true }).click(), 'button.txt');
  await expect(row(panel, 'button.txt')).toBeVisible();
  await row(panel, 'docs').click({ button: 'right' });
  await pick(() => page.getByRole('menuitem', { name: 'Upload files here…' }).click(), 'menu.txt');
  await expect(row(panel, 'menu.txt')).toBeVisible();
  // Dropped on a folder it goes in there; on a file, into that file's folder; the row says so meanwhile.
  const data = await dragged(page);
  const desktop = row(panel, 'Desktop');
  await desktop.dispatchEvent('dragenter', { dataTransfer: data });
  await desktop.dispatchEvent('dragover', { dataTransfer: data });
  await expect(desktop).toHaveAttribute('data-drop', 'true');
  await expect(panel).toContainText(`Into ${home}/Desktop.`);
  await desktop.dispatchEvent('drop', { dataTransfer: data });
  await expect(row(panel, 'dropped.txt')).toBeVisible();
  await expect(panel.locator('[data-drop]')).toHaveCount(0);
  await row(panel, 'guide.md').dispatchEvent('drop', { dataTransfer: data });
  await expect(row(panel, 'dropped.txt')).toHaveCount(2);
  expect(computer.log.uploads).toEqual([
    { path: `${home}/projects/weather/src`, name: 'button.txt' },
    { path: `${home}/projects/weather/docs`, name: 'menu.txt' },
    { path: `${home}/Desktop`, name: 'dropped.txt' },
    { path: `${home}/projects/weather/docs`, name: 'dropped.txt' },
  ]);
});

test('pictures, sound, video, PDFs and other files open beside the tree', async ({ page }) => {
  await mockComputerFiles(page, { ...project, [`${home}/fake.png`]: 'only text\n' });
  const panel = await openFileBrowser(page);
  await row(panel, 'chart.png').click();
  await expect(panel.getByRole('img', { name: 'chart.png' })).toHaveJSProperty('complete', true);
  await row(panel, 'chime.wav').click();
  await expect(panel.locator('audio')).toHaveAttribute('src', /chime\.wav$/);
  await row(panel, 'demo.webm').click();
  await expect(panel.locator('video')).toHaveAttribute('src', /demo\.webm$/);
  await row(panel, 'report.pdf').click();
  await expect(panel.getByLabel('Page 1 of 1')).toBeVisible({ timeout: 20_000 });
  await row(panel, 'model.bin').click();
  await expect(panel).toContainText('No text preview for this file');
  // Its bytes say it is not a picture.
  await row(panel, 'fake.png').click();
  await expect(panel.getByLabel('File preview')).toHaveText('only text');
});

test('the edge of the tree resizes it and is remembered', async ({ page }) => {
  await mockComputerFiles(page, project);
  let panel = await openFileBrowser(page);
  const edge = () => panel.getByRole('separator', { name: 'Resize the file tree' });
  await edge().focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(edge()).toHaveAttribute('aria-valuenow', '364');
  expect((await panel.getByRole('region', { name: 'Files', exact: true }).boundingBox())!.width).toBe(364);
  await page.reload();
  panel = await openFileBrowser(page);
  await expect(edge()).toHaveAttribute('aria-valuenow', '364');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the file slides over the tree, and Back returns to where one was', async ({ page }) => {
    await mockComputerFiles(page, project);
    const panel = await openFileBrowser(page);
    await row(panel, 'projects').tap();
    const file = row(panel, 'run.sh');
    expect((await file.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await file.tap();
    const pane = panel.getByRole('region', { name: 'Open file: run.sh' });
    await expect(pane).toBeInViewport({ ratio: 1 });
    await expect(panel.getByLabel('File preview')).toContainText('bun run start');
    // The tree is not reachable behind it.
    const files = panel.getByRole('region', { name: 'Files', exact: true });
    await expect(files).toHaveAttribute('inert', '');
    const back = panel.getByRole('button', { name: 'Back to files' });
    const box = (await back.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await back.tap();
    await expect(files).not.toHaveAttribute('inert');
    await expect(file).toBeFocused();
    await expect(file).toBeInViewport();
    await expect(pane).toHaveCount(0);
    await expect(panel.getByLabel('File preview')).toHaveCount(0);
    // Escape goes back first, then closes.
    await file.tap();
    await expect(pane).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(file).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('nothing slides with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockComputerFiles(page, project);
    const panel = await openFileBrowser(page);
    await expect(panel.locator('.file-pane')).toHaveCSS('transition-duration', '0s');
    await row(panel, 'projects').tap();
    expect(await panel.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  });
});
