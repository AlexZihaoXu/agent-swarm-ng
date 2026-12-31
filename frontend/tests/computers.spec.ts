import type { Locator } from '@playwright/test';
import { test, expect, type Page } from './fixtures';

type Computer = {
  id: string;
  name: string;
  state: string;
  createdAt: number;
  cpuPercent: number | null;
  memoryBytes: number | null;
  memoryLimitBytes?: number | null;
  cpuCount?: number | null;
  cpuCores?: number | null;
  memoryGiB?: number | null;
  timezone?: string | null;
  keepFolder?: string | null;
  cacheFolder?: string | null;
  keptPaths?: string[];
  outdated?: boolean | null;
  update?: { from: number | null; to: number | null } | null;
  resourceViewStale?: boolean | null;
};
async function expectCentered(page: Page, dialog: ReturnType<Page['getByRole']>) {
  // Measured once its entrance (a short rise) has settled.
  await dialog.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport).toBeTruthy();
  expect(Math.abs(box!.x + box!.width / 2 - viewport!.width / 2)).toBeLessThan(3);
  expect(Math.abs(box!.y + box!.height / 2 - viewport!.height / 2)).toBeLessThan(3);
}
async function mockComputers(page: Page, initial: Computer[] = []) {
  const computers = [...initial];
  const createdSettings: Array<{ cpuCores?: number; memoryGiB?: number; timezone?: string }> = [];
  const storageCalls: string[] = [];
  let previews = 0;
  await page.route(/\/api\/computers(?:\?.*)?$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { computers, controllerConnected: true } });
    if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
    const { name, cpuCores, memoryGiB, timezone } = route.request().postDataJSON();
    createdSettings.push({ cpuCores, memoryGiB, timezone });
    const row: Computer = {
      id: crypto.randomUUID(),
      name,
      state: 'running',
      createdAt: Date.now(),
      cpuPercent: 1.5,
      memoryBytes: 209715200,
      memoryLimitBytes: memoryGiB * 1024 ** 3,
      cpuCount: cpuCores,
      cpuCores,
      memoryGiB,
      timezone,
    };
    computers.push(row);
    return route.fulfill({ status: 201, json: row });
  });
  await page.route('**/api/computers/**', route => {
    const path = new URL(route.request().url()).pathname.split('/');
    const id = path[3];
    if (id === 'control') return route.fulfill({ json: { holders: [] } });
    if (id === 'settings-limits')
      return route.fulfill({
        json: {
          cpuCores: { min: 1, max: 8, default: 4 },
          memoryGiB: { min: 1, max: 16, default: 4 },
          timezoneDefault: 'America/Toronto',
        },
      });
    if (path[4] === 'storage')
      return route.fulfill({
        json: {
          lastStart: 'failed: apt:gone 2026-10-01T08:00:00Z',
          storage: [
            { kind: 'keep', bytes: 3 * 1024 ** 3, folder: '/srv/keep' },
            { kind: 'cache', bytes: 512 * 1024 ** 2, folder: null },
          ],
        },
      });
    if (path[4] === 'cache' && route.request().method() === 'POST') {
      storageCalls.push(`clear:${id}`);
      return route.fulfill({ json: { cleared: true } });
    }
    if (path[4] === 'preview') {
      previews++;
      return route.fulfill({ status: 503, json: { message: 'Preview warming up.' } });
    }
    if (path[4] === 'settings' && path[5] === 'replacement' && route.request().method() === 'POST') {
      const row = computers.find(item => item.id === id);
      if (!row) return route.fulfill({ status: 404 });
      const { cpuCores, memoryGiB, timezone, confirmReplacement, keptPaths, image, restart } = route
        .request()
        .postDataJSON();
      if (!confirmReplacement || row.state !== (restart ? 'running' : 'exited')) return route.fulfill({ status: 409 });
      storageCalls.push(`rebuild:${id}:${JSON.stringify({ keptPaths, image, restart })}`);
      if (restart) {
        // Answered at once; the test moves it along by changing the row.
        Object.assign(row, {
          state: 'restarting',
          restart: { step: 'stopping', update: image === 'current', at: Date.now(), message: null },
        });
        return route.fulfill({ status: 202, json: row });
      }
      if (keptPaths) Object.assign(row, { keptPaths: ['/home/agent', ...keptPaths] });
      if (image === 'current') Object.assign(row, { outdated: false });
      Object.assign(row, {
        cpuCores,
        memoryGiB,
        timezone,
        memoryLimitBytes: memoryGiB * 1024 ** 3,
        cpuCount: cpuCores,
      });
      return route.fulfill({ json: row });
    }
    if (path[4] === 'settings' && route.request().method() === 'PATCH') {
      const row = computers.find(item => item.id === id);
      if (!row) return route.fulfill({ status: 404 });
      const { cpuCores, memoryGiB, timezone } = route.request().postDataJSON();
      if (timezone !== row.timezone)
        return route.fulfill({
          status: 409,
          json: { message: 'Changing timezone requires container replacement and a desktop restart.' },
        });
      Object.assign(row, { cpuCores, memoryGiB, memoryLimitBytes: memoryGiB * 1024 ** 3, cpuCount: cpuCores });
      return route.fulfill({ json: row });
    }
    if (route.request().method() !== 'DELETE') return route.fulfill({ status: 405 });
    const index = computers.findIndex(item => item.id === id);
    if (index === -1) return route.fulfill({ status: 404, json: { message: 'Not found.' } });
    if (route.request().postDataJSON().confirmation !== computers[index].name)
      return route.fulfill({ status: 400, json: { message: 'Type the name exactly.' } });
    computers.splice(index, 1);
    return route.fulfill({ json: { deleted: true } });
  });
  return { computers, previewCount: () => previews, createdSettings, storageCalls };
}

test('Computers shows a responsive screenshot-first grid with name and CPU/memory below', async ({ page }) => {
  const { previewCount } = await mockComputers(page, [
    {
      id: 'alpha',
      name: 'Research',
      state: 'running',
      createdAt: 0,
      cpuPercent: 12.5,
      memoryBytes: 268435456,
      memoryLimitBytes: 4294967296,
      cpuCount: 4,
    },
    {
      id: 'beta',
      name: 'Offline',
      state: 'exited',
      createdAt: 0,
      cpuPercent: null,
      memoryBytes: null,
      memoryLimitBytes: null,
      cpuCount: null,
    },
  ]);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await expect(page.getByRole('heading', { name: 'Computers' })).toBeVisible();
  const card = page.getByRole('article', { name: 'Research' });
  await expect(card.getByTestId('computer-preview')).toBeVisible();
  // Circular dials: CPU at the left, memory starting at the card's centre.
  const dials = card.getByTestId('usage-dial');
  await expect(dials).toHaveCount(2);
  await expect(dials.nth(0)).toContainText('CPU');
  await expect(dials.nth(0)).toContainText('12.5%');
  await expect(dials.nth(1)).toContainText('Memory');
  await expect(dials.nth(1)).toContainText('256 MB');
  await expect(dials.nth(1)).toContainText('of 4096 MB');
  await expect(page.getByRole('article', { name: 'Offline' })).toContainText('Stopped');
  await expect.poll(previewCount).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '../.scratch/computers-grid-phone.png', animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: '../.scratch/computers-grid-desktop.png', animations: 'disabled' });
  await page.goto('/agents/avery');
  // Agent settings may fetch one still thumbnail per computer (refreshed every 10 s); the grid's fast polling stops.
  await page.waitForTimeout(800);
  const before = previewCount();
  await page.waitForTimeout(2200);
  expect(previewCount()).toBe(before);
});

/** The whole element is inside the viewport (a menu must never open past a screen edge). */
async function expectOnScreen(page: Page, locator: Locator) {
  await expect(locator).toBeVisible();
  const box = (await locator.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
}

test('a phone-width card menu opens from its ⋯ button fully on screen', async ({ page }) => {
  await mockComputers(page, [
    { id: 'phone', name: 'Phone desk', state: 'running', createdAt: 0, cpuPercent: 0, memoryBytes: 0 },
  ]);
  await page.setViewportSize({ width: 430, height: 900 });
  await page.goto('/computers');
  await page
    .getByRole('article', { name: 'Phone desk' })
    .getByRole('button', { name: 'Actions for Phone desk' })
    .click();
  await expectOnScreen(page, page.getByRole('menu'));
});

test('280px phone keeps the grid, tabs and dialogs reachable without reduced-motion animation', async ({ page }) => {
  await mockComputers(page, [
    {
      id: 'narrow',
      name: 'Very long computer name that must be bounded',
      state: 'running',
      createdAt: 0,
      cpuPercent: 0,
      memoryBytes: 0,
    },
  ]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 280, height: 640 });
  await page.goto('/');
  const tab = page.getByRole('tab', { name: 'Computers' });
  await expect(tab).toBeVisible();
  await tab.click();
  const card = page.getByRole('article', { name: 'Very long computer name that must be bounded' });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '../.scratch/computers-grid-280.png', animations: 'disabled' });
  await expect(page.getByRole('region', { name: 'Computers' })).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: 'Create computer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create computer' });
  await expect(dialog.getByLabel('Computer name')).toBeVisible();
  await expectCentered(page, dialog);
  await expect(dialog).toHaveCSS('animation-name', 'none');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await card.getByRole('button', { name: /Actions for Very long/ }).click();
  await expectOnScreen(page, page.getByRole('menu'));
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: /Remove/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Delete computer' }).getByLabel('Confirm computer name')).toBeVisible();
  await expectCentered(page, page.getByRole('dialog', { name: 'Delete computer' }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('opens a computer on the dashboard port, lets a person click its consent preview, then returns to the grid', async ({
  page,
}) => {
  const id = '83b9e248-6bf5-427a-bd85-9799b1b89eb5';
  const { computers } = await mockComputers(page, [
    { id, name: 'Work desk', state: 'running', createdAt: 0, cpuPercent: 3, memoryBytes: 104857600 },
  ]);
  const clicks: Array<{ x: number; y: number }> = [];
  await page.route(new RegExp(`/api/computers/${id}/preview\\?full=1`), route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#523348"/></svg>',
    }),
  );
  await page.route(`**/api/computers/${id}/desktop/input`, route => {
    clicks.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { accepted: true } });
  });
  await page.route(
    url => new URL(url).pathname.startsWith(`/computers/${id}/desktop/`),
    route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Selkies</title><video></video>' }),
  );
  await page.goto('/');
  const tabs = page.getByRole('tablist', { name: 'Main navigation' });
  await page.getByRole('tab', { name: 'Computers' }).click();
  await expect(tabs).toBeVisible();
  await page
    .getByRole('article', { name: 'Work desk' })
    .getByRole('button', { name: 'Open Work desk desktop' })
    .click();
  await expect(tabs).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Computer location' })).toContainText('Work desk');
  await expect(page.locator('iframe[title="Work desk desktop"]')).toHaveAttribute(
    'src',
    `/computers/${id}/desktop/?viewer=streamed-cursor-v2`,
  );
  const preview = page.getByRole('button', { name: /Click the permission dialog/ });
  await expect(preview).toBeVisible();
  await expect(preview).toBeDisabled();
  await page.getByRole('button', { name: /human desktop input/ }).click();
  await expect(page.getByTestId('computer-keyboard-target')).toHaveCount(0);
  const previewImage = preview.locator('img');
  await previewImage.evaluate(image => {
    (window as Window & { previewDragStarts?: number }).previewDragStarts = 0;
    image.addEventListener('dragstart', () => {
      const state = window as Window & { previewDragStarts?: number };
      state.previewDragStarts = (state.previewDragStarts ?? 0) + 1;
    });
  });
  const imageBox = await previewImage.boundingBox();
  expect(imageBox).toBeTruthy();
  await page.mouse.move(imageBox!.x + imageBox!.width * 0.4, imageBox!.y + imageBox!.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(imageBox!.x + imageBox!.width * 0.6, imageBox!.y + imageBox!.height * 0.6, { steps: 12 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as Window & { previewDragStarts?: number }).previewDragStarts)).toBe(0);
  expect(clicks).toHaveLength(0);
  await expect(page.getByText('Permission preview: clicks only.')).toBeVisible();
  await preview.click({ position: { x: 200, y: 100 } });
  await expect.poll(() => clicks.length).toBe(1);
  expect(clicks[0].x).toBeGreaterThan(0);
  expect(clicks[0].x).toBeLessThan(1);
  expect(clicks[0].y).toBeGreaterThan(0);
  expect(clicks[0].y).toBeLessThan(1);
  await expect(preview).toBeEnabled();
  await preview.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('computer-keyboard-target')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => clicks.length).toBe(2);
  await page.screenshot({ path: '../.scratch/computers-viewer-consent-desktop.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Show live desktop' }).click();
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Grant screen access' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to computers' }).click();
  await expect(tabs).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Computers' })).toBeFocused();
  await expect(page.getByRole('article', { name: 'Work desk' })).toBeVisible();
  await expect(page.locator('iframe[title="Work desk desktop"]')).toHaveCount(0);
  expect(computers).toHaveLength(1);
});

test('280px computer viewer keeps consent controls reachable with reduced motion', async ({ page }) => {
  const id = '4e99510e-dd0a-4751-bda3-c4679715a0ee';
  await mockComputers(page, [
    { id, name: 'Phone desk', state: 'running', createdAt: 0, cpuPercent: 2, memoryBytes: 104857600 },
  ]);
  await page.route(new RegExp(`/api/computers/${id}/preview\\?full=1`), route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#523348"/></svg>',
    }),
  );
  await page.route(
    url => new URL(url).pathname.startsWith(`/computers/${id}/desktop/`),
    route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Selkies</title><video></video>' }),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 280, height: 640 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: 'Open Phone desk desktop' }).click();
  await expect(page.getByRole('button', { name: 'Back to computers' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Click the permission dialog/ })).toBeVisible();
  await expect(page.getByText('Permission preview: clicks only.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Click the permission dialog/ }).locator('img')).toHaveAttribute(
    'draggable',
    'false',
  );
  await expect(page.getByRole('tablist', { name: 'Main navigation' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Computer location' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByTestId('computer-viewer')).toHaveCSS('animation-name', 'none');
  await page.screenshot({ path: '../.scratch/computers-viewer-consent-phone.png', animations: 'disabled' });
});

test('320px viewer with a long name keeps the back control clear of its action buttons', async ({ page }) => {
  const id = 'b0ab6a5e-1a1b-4a12-9d5f-0f3a5b6c7d8e';
  const name = 'E2E desktop 1790379814000';
  await mockComputers(page, [{ id, name, state: 'running', createdAt: 0, cpuPercent: 2, memoryBytes: 104857600 }]);
  await page.route(new RegExp(`/api/computers/${id}/preview\\?full=1`), route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#523348"/></svg>',
    }),
  );
  await page.route(
    url => new URL(url).pathname.startsWith(`/computers/${id}/desktop/`),
    route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Selkies</title><video></video>' }),
  );
  // Consent already granted, so the header renders its live action buttons.
  await page.addInitScript(key => localStorage.setItem(key, 'yes'), `computer-consent:${id}`);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: `Open ${name} desktop` }).click();
  const back = page.getByRole('button', { name: 'Back to computers' });
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  // Every header action must clear the back control, whatever the viewer state renders.
  let checked = 0;
  for (const action of await page.getByTestId('computer-viewer').locator('header button').all()) {
    if ((await action.getAttribute('aria-label')) === 'Back to computers') continue;
    await expect(action).toBeVisible();
    const rect = await action.boundingBox();
    const clear = Boolean(
      box &&
      rect &&
      (rect.x >= box.x + box.width ||
        box.x >= rect.x + rect.width ||
        rect.y >= box.y + box.height ||
        box.y >= rect.y + rect.height),
    );
    expect(clear, `a header action overlaps the back control: ${JSON.stringify({ box, rect })}`).toBe(true);
    checked += 1;
  }
  expect(checked).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '../.scratch/computers-viewer-phone-header.png', animations: 'disabled' });
  await back.click();
  await expect(page.getByRole('button', { name: `Open ${name} desktop` })).toBeVisible();
});

test('resizing the window re-fits the desktop without a reload', async ({ page }) => {
  // The guest resolution is operator-locked, so only the display may change.
  // The iframe box must always be the exact contain fit of its container at
  // 16:9, never a stretched or stale size.
  const id = '2f0bd2e2-2f1b-4a55-9b1d-6c2f6b9a1c77';
  await mockComputers(page, [
    { id, name: 'Resizable desk', state: 'running', createdAt: 0, cpuPercent: 2, memoryBytes: 104857600 },
  ]);
  await page.route(new RegExp(`/api/computers/${id}/preview\\?full=1`), route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#523348"/></svg>',
    }),
  );
  await page.route(
    url => new URL(url).pathname.startsWith(`/computers/${id}/desktop/`),
    route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Selkies</title><video></video>' }),
  );
  await page.addInitScript(key => localStorage.setItem(key, 'yes'), `computer-consent:${id}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: 'Open Resizable desk desktop' }).click();
  const stream = page.getByTestId('computer-viewer').locator('iframe[title="Resizable desk desktop"]');
  await expect(stream).toBeVisible();
  const measure = () =>
    page.evaluate(() => {
      const scroller = document.querySelector('[data-testid="computer-viewer"] [data-slot="desktop-stream"]');
      const frame = document.querySelector('iframe[title="Resizable desk desktop"]');
      if (!scroller || !frame) throw Error('viewer stream elements missing');
      const box = frame.getBoundingClientRect();
      return {
        container: [scroller.clientWidth, scroller.clientHeight],
        iframe: [Math.round(box.width), Math.round(box.height)],
      };
    });
  const seen: number[][] = [];
  for (const [width, height] of [
    [1440, 900],
    [1100, 900],
    [1100, 500],
    [900, 700],
    [768, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The container ResizeObserver feeds React state, so the re-fit lands a
    // frame or two after the viewport change rather than synchronously.
    let last = await measure();
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const container = (last.container[0] * 16) / 9;
      const wanted = Math.round(Math.min(last.container[1], container));
      if (Math.abs(last.iframe[1] - wanted) <= 1) break;
      await page.waitForTimeout(120);
      last = await measure();
    }
    const [cw, ch] = last.container,
      [fw, fh] = last.iframe;
    // Exact contain fit: fill whichever dimension binds, keep 16:9, never overflow.
    const expectedHeight = Math.round(Math.min(ch, (cw * 9) / 16));
    expect(fh, `${width}x${height}: height ${fh} in container ${cw}x${ch}`).toBeCloseTo(expectedHeight, 0);
    expect(fw / fh, `${width}x${height}: aspect at ${cw}x${ch}`).toBeCloseTo(16 / 9, 1);
    expect(fw).toBeLessThanOrEqual(cw);
    expect(fh).toBeLessThanOrEqual(ch);
    seen.push([fw, fh]);
  }
  // Genuine re-layout: the smallest and largest viewports must differ.
  expect(new Set(seen.map(box => box.join('x'))).size).toBeGreaterThan(3);
});

test('computer card offers a shared context menu and power control', async ({ page }) => {
  const id = '9c1f2a6e-3b4d-4c8a-9e11-2d5f7a9b0c13';
  // CPU is summed across cores by Docker (257.8% of 4 cores = 64% of capacity),
  // so the dial fraction must divide by the container's own CPU count.
  const { computers } = await mockComputers(page, [
    {
      id,
      name: 'Menu desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 257.8,
      memoryBytes: 1908874320,
      memoryLimitBytes: 4294967296,
      cpuCount: 4,
      cpuCores: 4,
      memoryGiB: 4,
      timezone: 'America/Toronto',
    } as unknown as Computer,
  ]);
  await page.route(new RegExp(`/api/computers/${id}/preview\\?full=1`), route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#523348"/></svg>',
    }),
  );
  await page.route(/\/api\/computers\/(?:[^/]+)\/power$/, route => {
    const body = route.request().postDataJSON();
    const row = computers.find(item => item.id === id)!;
    row.state = body.action === 'stop' ? 'exited' : 'running';
    row.cpuPercent = body.action === 'stop' ? null : 11.1;
    row.memoryBytes = body.action === 'stop' ? null : 1908874320;
    row.memoryLimitBytes = body.action === 'stop' ? null : 4294967296;
    return route.fulfill({
      status: 202,
      json: { accepted: true, action: body.action, desiredState: body.action === 'stop' ? 'stopped' : 'running' },
    });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  const card = page.getByRole('article', { name: 'Menu desk' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /^(Start|Stop)$/ })).toHaveCount(0);

  // Dials first: while a menu is open Radix aria-hides the rest of the app.
  const dials = card.getByTestId('usage-dial');
  await expect(dials).toHaveCount(2);
  await expect(dials.nth(0)).toContainText('257.8%');
  const cpuRatio = await dials.nth(0).evaluate(node => {
    const arc = node.querySelectorAll('circle')[1];
    const dash = Number(arc.getAttribute('stroke-dasharray'));
    return 1 - Number(arc.getAttribute('stroke-dashoffset')) / dash;
  });
  // 257.8% across four cores is 64.5% of capacity, not a saturated ring.
  expect(cpuRatio).toBeCloseTo(0.6445, 2);
  await expect(dials.nth(1)).toContainText('1820 MB');
  await expect(dials.nth(1)).toContainText('of 4096 MB');
  // The "..." alone is visible at rest; hover reveals its border and surface.
  const actions = card.getByRole('button', { name: 'Actions for Menu desk' });
  const rest = await actions.evaluate(node => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, border: style.borderTopColor };
  });
  expect(rest.background).toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  expect(rest.border).toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  await actions.hover();
  await expect.poll(() => actions.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(rest.background);
  // The Legacy theme outlines it as well (its layout moves the button, so hover it again).
  await page.evaluate(() => (document.documentElement.dataset.look = 'legacy'));
  await actions.hover();
  await expect.poll(() => actions.evaluate(node => getComputedStyle(node).borderTopColor)).not.toBe(rest.border);
  await page.evaluate(() => (document.documentElement.dataset.look = 'modern'));
  // The "..." trigger opens the same menu as a right click.
  await actions.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Open' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: /Power off/ })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: /File browser/ })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: /Settings/ })).toBeEnabled();
  const enabledOpacity = await menu
    .getByRole('menuitem', { name: 'Open' })
    .evaluate(node => Number(getComputedStyle(node).opacity));
  expect(enabledOpacity).toBe(1);
  await expect(menu).toContainText('Danger zone');
  await expect(menu.getByRole('menuitem', { name: /Remove/ })).toBeEnabled();
  await page.keyboard.press('Escape');

  // Right click reaches the identical menu.
  await card.click({ button: 'right' });
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /Power off/ })).toBeEnabled();

  // It stops the computer but deletes nothing: the warning colour, not the red of Remove.
  const powerOff = page.getByRole('menu').getByRole('menuitem', { name: /Power off/ });
  await expect(powerOff).toHaveClass(/text-warning/);
  // Power off from the menu stops the desktop and flips the card.
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: /Power off/ })
    .click();
  const confirmOff = page.getByRole('dialog', { name: 'Power off computer' });
  await expect(confirmOff).toContainText('Open programs and every terminal session end');
  await confirmOff.getByRole('button', { name: 'Power off', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Open Menu desk desktop' })).toBeDisabled();
  await expect(card.getByText('Stopped')).toBeVisible();
  await expect(card.getByRole('button', { name: /^(Start|Stop)$/ })).toHaveCount(0);
  // Power on remains available through the same "..."/right-click menu.
  await card.getByRole('button', { name: 'Actions for Menu desk' }).click();
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /Power on/ })).toBeEnabled();
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /File browser/ })).toBeDisabled();
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: /Power on/ })
    .click();
  await expect(card.getByText('Running')).toBeVisible();
  await expect(card.getByRole('button', { name: /^(Start|Stop)$/ })).toHaveCount(0);
});

test('computer Settings from the shared menu edits live limits and warns before timezone replacement', async ({
  page,
}) => {
  const id = '9c1f2a6e-3b4d-4c8a-9e11-2d5f7a9b0c13';
  const { computers } = await mockComputers(page, [
    {
      id,
      name: 'Settings desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 1,
      memoryBytes: 1_073_741_824,
      memoryLimitBytes: 4 * 1024 ** 3,
      cpuCount: 4,
      cpuCores: 4,
      memoryGiB: 4,
      timezone: 'America/Toronto',
    },
  ]);
  await page.goto('/computers');
  const card = page.getByRole('article', { name: 'Settings desk' });
  await card.getByRole('button', { name: 'Actions for Settings desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page).toHaveURL(new RegExp(`/computers/${id}/settings$`));
  const dialog = page.getByRole('dialog', { name: 'Settings for Settings desk' });
  await expect(dialog.getByLabel('CPU cores', { exact: true })).toHaveValue('4');
  await expect(dialog.getByLabel('Memory (GiB RAM)', { exact: true })).toHaveValue('4');
  await expect(dialog.getByLabel('Timezone', { exact: true })).toHaveValue('America/Toronto');
  await dialog.getByLabel('CPU cores', { exact: true }).fill('2');
  await dialog.getByLabel('Memory (GiB RAM)', { exact: true }).fill('6');
  await dialog.getByRole('button', { name: 'Save settings' }).click();
  await expect(dialog).toBeHidden();
  expect(computers[0]).toMatchObject({ cpuCores: 2, memoryGiB: 6, timezone: 'America/Toronto' });
  await expect(card.getByTestId('usage-dial').nth(1)).toContainText('of 6144 MB');
  await card.getByRole('button', { name: 'Actions for Settings desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const reopened = page.getByRole('dialog', { name: 'Settings for Settings desk' });
  await expect(reopened.getByLabel('CPU cores', { exact: true })).toHaveValue('2');
  await reopened.getByLabel('Timezone', { exact: true }).fill('Etc/UTC');
  await expect(reopened.getByRole('alert')).toContainText('It is running, so it has to restart');
  await expect(reopened.getByRole('button', { name: 'Restart and apply' })).toBeEnabled();
  await reopened.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/computers$/);
});

test('a stopped computer can change timezone only after explicit replacement confirmation', async ({ page }) => {
  const id = '9c1f2a6e-3b4d-4c8a-9e11-2d5f7a9b0c13';
  const { computers } = await mockComputers(page, [
    {
      id,
      name: 'Stopped desk',
      state: 'exited',
      createdAt: 0,
      cpuPercent: null,
      memoryBytes: null,
      memoryLimitBytes: null,
      cpuCount: null,
      cpuCores: 4,
      memoryGiB: 4,
      timezone: 'America/Toronto',
    },
  ]);
  await page.goto('/computers');
  await page.getByRole('button', { name: 'Actions for Stopped desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings for Stopped desk' });
  await dialog.getByLabel('Timezone', { exact: true }).fill('Etc/UTC');
  await expect(dialog.getByRole('alert')).toContainText('Keep and Cache folders stay');
  const replace = dialog.getByRole('button', { name: 'Rebuild stopped computer' });
  await expect(replace).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /I understand this will rebuild/ }).check();
  await expect(replace).toBeEnabled();
  await replace.click();
  await expect(dialog).toBeHidden();
  expect(computers[0]).toMatchObject({ timezone: 'Etc/UTC', state: 'exited' });
});

test('a computer’s settings show where its files are, clear its cache, and rebuild it to keep more or update its image', async ({
  page,
}) => {
  const id = '4d2c1b0a-9e8f-4a6b-8c5d-3e2f1a0b9c8d';
  const { computers, storageCalls } = await mockComputers(page, [
    {
      id,
      name: 'Kept desk',
      state: 'exited',
      createdAt: 0,
      cpuPercent: null,
      memoryBytes: null,
      memoryLimitBytes: null,
      cpuCount: null,
      cpuCores: 4,
      memoryGiB: 4,
      timezone: 'America/Toronto',
      keepFolder: '/srv/keep',
      cacheFolder: null,
      keptPaths: ['/home/agent', '/usr/local'],
      outdated: true,
    },
  ]);
  await page.goto('/computers');
  await expect(page.getByText('Update available')).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Kept desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings for Kept desk' });
  const storage = dialog.getByRole('group', { name: 'Storage' });
  await expect(storage).toContainText('/srv/keep/computers/…');
  await expect(storage).toContainText('3.0 GB');
  await expect(storage).toContainText('Docker storage');
  await expect(storage).toContainText('Its last start had problems: apt:gone.');
  await storage.getByRole('button', { name: 'Clear cache' }).click();
  await expect(storage).toContainText('Cache cleared.');
  expect(storageCalls).toContain(`clear:${id}`);
  // The home folder is always kept and not offered for removal.
  await expect(storage.getByRole('button', { name: 'Stop keeping /home/agent' })).toHaveCount(0);
  await storage.getByLabel('Path to keep').fill('var/lib');
  await expect(storage.getByRole('alert')).toContainText('absolute path');
  await storage.getByLabel('Path to keep').fill('/var/lib/postgresql');
  await storage.getByRole('button', { name: 'Add' }).click();
  await storage.getByRole('button', { name: 'Stop keeping /usr/local' }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Changing what it keeps rebuilds the computer');
  await dialog.getByRole('checkbox', { name: /I understand this will rebuild/ }).check();
  await dialog.getByRole('button', { name: 'Rebuild stopped computer' }).click();
  await expect(dialog).toBeHidden();
  expect(storageCalls).toContain(`rebuild:${id}:${JSON.stringify({ keptPaths: ['/var/lib/postgresql'] })}`);
  expect(computers[0]).toMatchObject({ keptPaths: ['/home/agent', '/var/lib/postgresql'], outdated: true });
  // Updating is its own action. Off, it is rebuilt and stays off; an older controller does not tell the versions.
  await page.getByRole('button', { name: 'Actions for Kept desk' }).click();
  await expect(page.getByRole('menuitem').first()).toHaveText('Update');
  await page.getByRole('menuitem', { name: 'Update' }).click();
  const update = page.getByRole('dialog', { name: 'Update computer?' });
  await expect(update).toContainText('stays off');
  await update.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(update).toBeHidden();
  expect(storageCalls).toContain(`rebuild:${id}:${JSON.stringify({ image: 'current' })}`);
  await expect(page.getByText('Update available')).toHaveCount(0);
});

test('a running computer is restarted and updated from its menu or its settings, only after a warning', async ({
  page,
}) => {
  const id = '7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b';
  const { computers, storageCalls } = await mockComputers(page, [
    {
      id,
      name: 'Live desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 1,
      memoryBytes: 1_073_741_824,
      memoryLimitBytes: 4 * 1024 ** 3,
      cpuCount: 4,
      cpuCores: 4,
      memoryGiB: 4,
      timezone: 'America/Toronto',
      keepFolder: null,
      cacheFolder: null,
      keptPaths: ['/home/agent', '/usr/local'],
      outdated: true,
      update: { from: Date.UTC(2026, 9, 24), to: Date.UTC(2026, 11, 26) },
    },
  ]);
  await page.route('**/api/computers/control', route =>
    route.fulfill({
      json: { holders: [{ computerId: id, agent: { id: 'a1', name: 'Atlas' } }], readers: [], recordings: [] },
    }),
  );
  await page.goto('/computers');
  await page.getByRole('button', { name: 'Actions for Live desk' }).click();
  // The first thing in the menu, in the warning colour, from the version it has to the newest.
  const first = page.getByRole('menuitem').first();
  await expect(first).toContainText('Update');
  await expect(first).toContainText('2026.10.24 → 2026.12.26');
  await expect(first).toHaveClass(/text-warning/);
  await first.click();
  const confirm = page.getByRole('dialog', { name: 'Update computer?' });
  await expect(confirm).toContainText('2026.10.24 → 2026.12.26');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await page.getByRole('button', { name: 'Actions for Live desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings for Live desk' });
  // A button of its own, which waits while other changes are unsaved.
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Stop keeping /usr/local' }).click();
  await expect(dialog.getByRole('button', { name: 'Update…' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Actions for Live desk' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await dialog.getByRole('button', { name: 'Update…' }).click();
  await expect(confirm).toContainText('shuts down everything running on Live desk');
  await expect(confirm).toContainText('Atlas is using this computer right now');
  // Cancelling changes nothing and leaves the settings open.
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(dialog).toBeVisible();
  expect(storageCalls).toEqual([]);
  await dialog.getByRole('button', { name: 'Update…' }).click();
  await confirm.getByRole('button', { name: 'Restart and update' }).click();
  // Both dialogs close at once; the card follows the restart and its actions wait.
  await expect(confirm).toBeHidden();
  await expect(dialog).toBeHidden();
  const card = page.getByRole('article', { name: 'Live desk' });
  const progress = card.getByRole('progressbar', { name: 'Restart and update' });
  await expect(progress).toHaveAttribute('aria-valuetext', 'Powering off…');
  await expect(card.getByText('Restarting')).toBeVisible();
  expect(storageCalls).toEqual([`rebuild:${id}:${JSON.stringify({ image: 'current', restart: true })}`]);
  const row = computers[0] as Computer & { restart: object | null };
  Object.assign(row, { restart: { step: 'rebuilding', update: true, at: 1, message: null } });
  await expect(progress).toHaveAttribute('aria-valuenow', '1');
  await expect(card.getByText('Updating…')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Open Live desk desktop' })).toBeDisabled();
  await card.getByRole('button', { name: 'Actions for Live desk' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toContainText('Its actions are back when it finishes');
  for (const name of ['Open', 'Settings', 'Remove', 'Terminals', 'File browser'])
    await expect(menu.getByRole('menuitem', { name })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: /Power/ })).toBeDisabled();
  // Finished while the menu is open: its actions come back by themselves.
  Object.assign(row, { state: 'running', outdated: false, restart: null });
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(card.getByTestId('restart-progress')).toHaveCount(0);
  await expect(page.getByText('Update available')).toHaveCount(0);
  // A failure stays on the card until it is dismissed.
  Object.assign(row, { restart: { step: 'failed', update: true, at: 2, message: 'Docker is busy.' } });
  await expect(card.getByRole('alert')).toContainText('Docker is busy.', { timeout: 15_000 });
  await card.getByRole('button', { name: /Dismiss the failed restart/ }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a computer whose LXCFS view went stale says to restart it', async ({ page }) => {
  await mockComputers(page, [
    {
      id: 'stale',
      name: 'Stale desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 0,
      memoryBytes: 0,
      resourceViewStale: true,
    },
    {
      id: 'fine',
      name: 'Fine desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 0,
      memoryBytes: 0,
      resourceViewStale: false,
    },
  ]);
  await page.goto('/computers');
  const note = page.getByText('Restart to refresh');
  await expect(note).toHaveCount(1);
  await expect(note).toHaveAttribute('title', /restart this computer/);
});

test('preview dissolves without the breathing brightness dip', async ({ page }) => {
  // Measures the user-visible fault directly: two frames of identical mean
  // luminance dissolve into each other, so any dip in rendered brightness comes
  // from the compositing, not the content. A sum-to-one crossfade over the
  // black card backdrop yields t*new + (1-t)^2*old, a 25% dip at t=0.5 (the
  // "breathing light"); an opaque floor yields a true (1-t)*old + t*new blend
  // with no dip at all.
  const id = 'b7d0c4e2-6a19-4b3e-8f2c-1a9e5d3c7b64';
  await mockComputers(page, [
    {
      id,
      name: 'Fade desk',
      state: 'running',
      createdAt: 0,
      cpuPercent: 2,
      memoryBytes: 104857600,
      memoryLimitBytes: 4294967296,
      cpuCount: 4,
    } as unknown as Computer,
  ]);
  let requests = 0;
  await page.route(new RegExp(`/api/computers/${id}/preview\\?at=`), route => {
    requests += 1;
    // Same luminance in both frames; only the 2px mark differs, so the two are
    // distinguishable as separate frames without changing the mean brightness.
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#808080"/><rect x="${requests % 2 ? 4 : 8}" y="4" width="2" height="2" fill="#000"/></svg>`,
    });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  const card = page.getByRole('article', { name: 'Fade desk' });
  const layers = card.getByTestId('computer-preview-layer');
  await expect(layers.first()).toBeVisible();
  const preview = card.getByTestId('computer-preview');
  const box = await preview.boundingBox();
  expect(box).toBeTruthy();
  const luminance = async () => {
    const png = await page.screenshot({
      clip: { x: box!.x + 4, y: box!.y + 4, width: 200, height: 100 },
      animations: 'disabled',
    });
    return page.evaluate(async data => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d');
      if (!ctx) throw Error('no 2d context for the brightness sample');
      ctx.drawImage(image, 0, 0);
      image.close();
      const { data: rgba } = ctx.getImageData(0, 0, c.width, c.height);
      let total = 0,
        count = 0;
      for (let p = 0; p < rgba.length; p += 4) {
        total += 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
        count += 1;
      }
      return Math.round((total / count) * 100) / 100;
    }, Buffer.from(png).toString('base64'));
  };
  const readings: number[] = [];
  const opacities: Array<{ count: number; floor: number; top: number }> = [];
  for (let sample = 0; sample < 40; sample += 1) {
    readings.push(await luminance());
    const states = await layers.evaluateAll(nodes => [
      {
        count: nodes.length,
        floor: Number(nodes[0]?.style.opacity ?? 1),
        top: Number(nodes[nodes.length - 1]?.style.opacity ?? 1),
      },
    ]);
    if (states.length) opacities.push(states[0]);
    await page.waitForTimeout(60);
  }
  // 1. Brightness never dips: the darkest sample stays within 3% of the
  //    settled (brightest) reading. 128 grey is the expected plateau.
  const plateau = Math.max(...readings);
  const dip = (plateau - Math.min(...readings)) / plateau;
  expect(dip, `brightness dipped ${(dip * 100).toFixed(1)}%: ${JSON.stringify(readings)}`).toBeLessThan(0.03);
  expect(plateau, `grey plateau measured ${plateau}, expected ~128`).toBeGreaterThan(120);
  // 2. The floor layer stays fully opaque throughout, and at most two exist.
  for (const state of opacities) {
    expect(state.count, 'never more than two layers').toBeLessThanOrEqual(2);
    expect(state.floor, `floor dimmed to ${state.floor}: ${JSON.stringify(opacities)}`).toBe(1);
    expect(state.top).toBeGreaterThanOrEqual(0);
  }
  // 3. Frames really were exchanged at ~2 fps.
  expect(requests).toBeGreaterThanOrEqual(4);
});

test('viewer reports an offline stream and retries its iframe without erasing the computer', async ({ page }) => {
  const id = 'da02f137-8a73-4e93-9d22-95886ca9f9fa';
  const { computers } = await mockComputers(page, [
    { id, name: 'Recoverable desk', state: 'running', createdAt: 0, cpuPercent: 2, memoryBytes: 104857600 },
  ]);
  let healthy = false;
  let loads = 0;
  await page.addInitScript(computerId => localStorage.setItem(`computer-consent:${computerId}`, 'yes'), id);
  await page.route(`**/computers/${id}/desktop/api/health`, route =>
    route.fulfill({ status: healthy ? 200 : 503, json: { status: healthy ? 'ok' : 'unavailable' } }),
  );
  await page.route(
    url => new URL(url).pathname === `/computers/${id}/desktop/`,
    route => {
      loads++;
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Trusted desktop</title><video></video>',
      });
    },
  );
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: 'Open Recoverable desk desktop' }).click();
  const viewer = page.getByTestId('computer-viewer');
  await expect(viewer.getByRole('alert')).toContainText('Desktop stream unavailable.');
  healthy = true;
  await viewer.getByRole('button', { name: 'Retry connection' }).click();
  await expect(viewer.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => loads).toBeGreaterThan(1);
  expect(computers).toHaveLength(1);
});

test('trusted desktop frame smooths a downscaled stream despite upstream pixelated sink styles', async ({ page }) => {
  // The pinned Selkies client sets crisp-edges inline even when its 1920px
  // canvas is displayed at 1280px. Exercise the exact trusted frame HTML;
  // mock only unused upstream bundles, not the frame's own CSS.
  await page.route('**/assets/index-CPWh3fQ6.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/assets/index-D97fjY6g.css', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/desktop-frame.html');
  await page.evaluate(() => {
    for (const id of ['videoCanvas', 'videoWorkerCanvas']) {
      const canvas = document.createElement('canvas');
      canvas.id = id;
      canvas.width = 1920;
      canvas.height = 1080;
      canvas.style.width = '1280px';
      canvas.style.height = '720px';
      canvas.style.imageRendering = 'pixelated';
      canvas.style.setProperty('image-rendering', 'crisp-edges');
      document.body.appendChild(canvas);
    }
    // The WebCodecs H.264 path presents through this page-level video element;
    // upstream marks it crisp inline for 1:1 display even while downscaled.
    const video = document.createElement('video');
    video.id = 'videoStream';
    video.style.width = '1280px';
    video.style.height = '720px';
    video.style.imageRendering = 'pixelated';
    video.style.setProperty('image-rendering', 'crisp-edges');
    document.body.appendChild(video);
  });
  for (const id of ['videoCanvas', 'videoWorkerCanvas', 'videoStream']) {
    await expect(page.locator(`#${id}`)).toHaveCSS('image-rendering', 'auto');
  }
});

test('trusted desktop frame touches the owner clipboard only after their own paste or copy key', async ({ page }) => {
  // The guest controls Selkies's clipboard messages; the pinned client reads on focus and writes on a push.
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as any).__clipboardCalls = calls;
    const fake = Object.fromEntries(
      ['read', 'readText', 'write', 'writeText'].map(name => [
        name,
        async () => {
          calls.push(name);
          return name === 'readText' ? 'owner secret' : undefined;
        },
      ]),
    );
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => fake, configurable: true });
  });
  await page.route('**/assets/index-CPWh3fQ6.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/assets/index-D97fjY6g.css', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/desktop-frame.html');
  const attempt = (action: string) =>
    page.evaluate(
      action =>
        (action === 'read' ? navigator.clipboard.readText() : navigator.clipboard.writeText('rm -rf ~')).then(
          () => 'allowed',
          error => error.name,
        ),
      action,
    );
  await page.keyboard.press('ControlOrMeta+V'); // input still locked
  expect(await attempt('read')).toBe('NotAllowedError');
  await page.evaluate(() => window.postMessage({ type: 'swarm:desktop-input', enabled: true }, location.origin));
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true })));
  expect(await attempt('read')).toBe('NotAllowedError');
  expect(await attempt('write')).toBe('AbortError');
  // The owner's own key opens a short window; a busy test machine may need the frame focused and another press.
  await page.bringToFront();
  await expect
    .poll(async () => {
      await page.keyboard.press('ControlOrMeta+V');
      return attempt('read');
    })
    .toBe('allowed');
  await expect
    .poll(async () => {
      await page.keyboard.press('ControlOrMeta+C');
      return attempt('write');
    })
    .toBe('allowed');
  expect(await attempt('write')).toBe('AbortError');
  // Only reads after a paste key and one write after a copy key ever reached the real clipboard.
  const calls: string[] = await page.evaluate(() => (window as any).__clipboardCalls);
  expect(calls.at(-1)).toBe('writeText');
  expect(calls.slice(0, -1).every(call => call === 'readText')).toBe(true);
});

test('keeps saved computers visible but controls disabled when their controller is offline', async ({ page }) => {
  await mockComputers(page);
  await page.route(/\/api\/computers(?:\?.*)?$/, route =>
    route.fulfill({
      json: {
        controllerConnected: false,
        computers: [
          {
            id: 'saved',
            name: 'Saved computer',
            state: 'unavailable',
            createdAt: 0,
            cpuPercent: null,
            memoryBytes: null,
          },
        ],
      },
    }),
  );
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await expect(page.getByRole('article', { name: 'Saved computer' })).toBeVisible();
  await expect(page.getByText('Computer management is offline.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create computer' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Actions for Saved computer' })).toBeDisabled();
});

test('new computer offers detected CPU/memory controls with today’s defaults and Toronto time', async ({ page }) => {
  const { createdSettings } = await mockComputers(page);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: 'Create computer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create computer' });
  const cpu = dialog.getByLabel('CPU cores', { exact: true });
  const memory = dialog.getByLabel('Memory (GiB RAM)', { exact: true });
  const timezone = dialog.getByLabel('Timezone', { exact: true });
  await expect(cpu).toHaveValue('4');
  await expect(memory).toHaveValue('4');
  await expect(timezone).toHaveValue('America/Toronto');
  await expect(dialog).toContainText('additional host swap');
  await dialog.getByRole('button', { name: 'Increase CPU cores' }).click();
  await memory.fill('6');
  await timezone.fill('Etc/UTC');
  await dialog.getByLabel('Computer name').fill('Custom resources');
  await dialog.getByRole('button', { name: 'Create computer' }).click();
  await expect(page.getByRole('article', { name: 'Custom resources' })).toBeVisible();
  expect(createdSettings).toEqual([{ cpuCores: 5, memoryGiB: 6, timezone: 'Etc/UTC' }]);
});

test('suggests a non-duplicate Workspace-NG default name and keeps an edited name', async ({ page }) => {
  const { computers } = await mockComputers(page, [
    { id: 'taken', name: 'Workspace-NGAAAA', state: 'running', createdAt: 0, cpuPercent: 0, memoryBytes: 0 },
  ]);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  const trigger = page.getByRole('button', { name: 'Create computer' });
  await trigger.click();
  const create = page.getByRole('dialog', { name: 'Create computer' });
  const field = create.getByLabel('Computer name');
  await expect(field).toHaveValue(/^Workspace-NG[A-Z]{4}$/);
  const suggested = await field.inputValue();
  expect(suggested).not.toBe('Workspace-NGAAAA');
  await create.getByRole('button', { name: 'Create computer' }).click();
  await expect(page.getByRole('article', { name: suggested })).toBeVisible();
  expect(computers.map(computer => computer.name)).toContain(suggested);
  // The dialog stays mounted through its exit animation while Radix keeps the
  // rest of the page aria-hidden; a reopen click before it hides would land on
  // the exiting submit button instead of the header trigger.
  await expect(create).toBeHidden();
  await trigger.click();
  const next = await field.inputValue();
  expect(next).toMatch(/^Workspace-NG[A-Z]{4}$/);
  expect(computers.map(computer => computer.name)).not.toContain(next);
  await field.fill('Desk prime');
  await create.getByRole('button', { name: 'Cancel' }).click();
  await expect(create).toBeHidden();
  await trigger.click();
  await expect(field).toHaveValue('Desk prime');
});

test('creates a computer and requires an exact typed name before destructive deletion', async ({ page }) => {
  const { computers } = await mockComputers(page);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Computers' }).click();
  await page.getByRole('button', { name: 'Create computer' }).click();
  const create = page.getByRole('dialog', { name: 'Create computer' });
  await expectCentered(page, create);
  await create.getByLabel('Computer name').fill('Test machine');
  await create.getByRole('button', { name: 'Create computer' }).click();
  await expect(page.getByRole('article', { name: 'Test machine' })).toBeVisible();
  expect(computers).toHaveLength(1);
  await page
    .getByRole('article', { name: 'Test machine' })
    .getByRole('button', { name: 'Actions for Test machine' })
    .click();
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: /Remove/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Delete computer' });
  await expectCentered(page, dialog);
  await expect(dialog).toContainText('Keep and Cache folders');
  const confirm = dialog.getByLabel('Confirm computer name');
  await confirm.fill('test machine');
  await expect(dialog.getByRole('button', { name: 'Delete computer' })).toBeDisabled();
  await confirm.fill('Test machine');
  await dialog.getByRole('button', { name: 'Delete computer' }).click();
  await expect(page.getByRole('article', { name: 'Test machine' })).toHaveCount(0);
  expect(computers).toHaveLength(0);
});

test('a view-only desktop passes Ctrl/⌘+K to the dashboard (Portal), a controlled one keeps it', async ({ page }) => {
  await page.route('**/assets/index-CPWh3fQ6.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/assets/index-D97fjY6g.css', route => route.fulfill({ contentType: 'text/css', body: '' }));
  // The frame stands alone here, so its parent is itself: what it would tell the dashboard arrives on this window.
  await page.goto('/desktop-frame.html');
  await page.evaluate(() => {
    (window as any).__relayed = 0;
    window.addEventListener('message', event => {
      if (event.data?.type === 'swarm:portal-shortcut') (window as any).__relayed++;
    });
  });
  const relayed = () => page.evaluate(() => (window as any).__relayed as number);
  const shortcut = process.platform === 'darwin' ? 'Meta+K' : 'Control+K';
  await page.keyboard.press(shortcut);
  await expect.poll(relayed).toBe(1);
  // Other keys are not relayed.
  await page.keyboard.press('Control+L');
  await page.keyboard.press('k');
  await page.waitForTimeout(100);
  expect(await relayed()).toBe(1);
  // In control, every key goes to the computer (Ctrl+K deletes to the end of a shell line).
  await page.evaluate(() => window.postMessage({ type: 'swarm:desktop-input', enabled: true }, location.origin));
  await page.waitForTimeout(50);
  await page.keyboard.press(shortcut);
  await page.waitForTimeout(100);
  expect(await relayed()).toBe(1);
});

const desk = (id: string, name: string, state: string) =>
  ({
    id,
    name,
    state,
    createdAt: 0,
    cpuPercent: state === 'running' ? 1 : null,
    memoryBytes: state === 'running' ? 1_073_741_824 : null,
    memoryLimitBytes: 4 * 1024 ** 3,
    cpuCount: 4,
    cpuCores: 4,
    memoryGiB: 4,
    timezone: 'America/Toronto',
    keepFolder: null,
    cacheFolder: null,
    keptPaths: ['/home/agent'],
    outdated: state === 'exited',
    removal: null,
  }) as unknown as Computer & { removal: { at: number; message: string | null } | null };

test('deleting a computer holds nothing up: its card shows it until it is gone, and offers another try when it fails', async ({
  page,
}) => {
  const { computers } = await mockComputers(page, [
    desk('big', 'Big desk', 'running'),
    desk('other', 'Other desk', 'running'),
  ]);
  const row = computers[0] as ReturnType<typeof desk>;
  let asked = 0;
  await page.route('**/api/computers/big', route => {
    expect(route.request().postDataJSON()).toEqual({ confirmation: 'Big desk' });
    asked++;
    Object.assign(row, { state: 'deleting', removal: { at: asked, message: null } });
    return route.fulfill({ status: 202, json: row });
  });
  await page.goto('/computers');
  await page.getByRole('button', { name: 'Actions for Big desk' }).click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete computer' });
  await dialog.getByLabel('Confirm computer name').fill('Big desk');
  await dialog.getByRole('button', { name: 'Delete computer' }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole('article', { name: 'Big desk' });
  await expect(card.getByRole('progressbar', { name: 'Deleting' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Open Big desk desktop' })).toBeDisabled();
  await card.getByRole('button', { name: 'Actions for Big desk' }).click();
  await expect(page.getByRole('menu')).toContainText('It leaves this page when it is done');
  for (const name of ['Remove', 'Rename', 'Settings', 'Power on'])
    await expect(page.getByRole('menuitem', { name })).toBeDisabled();
  await page.keyboard.press('Escape');
  // The others can be used meanwhile.
  await page.getByRole('button', { name: 'Actions for Other desk' }).click();
  await expect(page.getByRole('menuitem', { name: 'Power off' })).toBeEnabled();
  await page.keyboard.press('Escape');

  Object.assign(row, { removal: { at: 1, message: 'Its Keep folder is not mounted.' } });
  await expect(card.getByRole('alert')).toContainText('Its Keep folder is not mounted.');
  await expect(card.getByText('Not deleted')).toBeVisible();
  await expect(card.getByRole('progressbar', { name: 'Deleting' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('progressbar', { name: 'Deleting' })).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
  expect(asked).toBe(2);
  computers.splice(0, 1);
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Other desk' })).toBeVisible();
});

test('power and updates go on behind a closed dialog, one computer not waiting for another', async ({ page }) => {
  const { computers } = await mockComputers(page, [desk('a', 'Desk A', 'running'), desk('b', 'Desk B', 'exited')]);
  const answers: Record<string, () => void> = {};
  const held = (id: string) => new Promise<void>(resolve => (answers[id] = resolve));
  await page.route('**/api/computers/a/power', async route => {
    await held('a');
    if (computers[0].state === 'running') {
      return route.fulfill({ status: 503, json: { message: 'Docker is busy.' } });
    }
    return route.fulfill({ status: 202, json: { accepted: true, action: 'stop', desiredState: 'stopped' } });
  });
  await page.route('**/api/computers/b/settings/replacement', async route => {
    await held('b');
    Object.assign(computers[1], { outdated: false });
    return route.fulfill({ json: computers[1] });
  });
  await page.goto('/computers');
  const [a, b] = ['Desk A', 'Desk B'].map(name => page.getByRole('article', { name }));
  const powerOff = async () => {
    await a.getByRole('button', { name: 'Actions for Desk A' }).click();
    await page.getByRole('menuitem', { name: 'Power off' }).click();
    const dialog = page.getByRole('dialog', { name: 'Power off computer' });
    await dialog.getByRole('button', { name: 'Power off', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(a.getByRole('progressbar', { name: 'Powering off' })).toBeVisible();
  };
  await powerOff();
  await b.getByRole('button', { name: 'Actions for Desk B' }).click();
  await page.getByRole('menuitem', { name: 'Update' }).click();
  const update = page.getByRole('dialog', { name: 'Update computer?' });
  await update.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(update).toBeHidden();
  await expect(b.getByRole('progressbar', { name: 'Updating' })).toBeVisible();
  await expect(a.getByRole('progressbar', { name: 'Powering off' })).toBeVisible();

  // A failure is told on the card, which shows the computer as it is.
  answers.a();
  await expect(a.getByRole('alert')).toContainText('Docker is busy.');
  await expect(a.getByText('Running')).toBeVisible();
  await a.getByRole('button', { name: 'Dismiss' }).click();
  await expect(a.getByRole('alert')).toHaveCount(0);
  await powerOff();
  computers[0].state = 'exited';
  answers.a();
  await expect(a.getByText('Stopped')).toBeVisible();
  answers.b();
  await expect(b.getByText('Stopped')).toBeVisible();
  await expect(b.getByText('Update available')).toHaveCount(0);
});

test('the create dialog closes once the computer is being made, and a later failure is told on the page', async ({
  page,
}) => {
  const { computers } = await mockComputers(page);
  let answer = (_fails: boolean) => {};
  await page.route(/\/api\/computers$/, async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const row = desk('new', route.request().postDataJSON().name, 'creating');
    computers.push(row);
    const fails = await new Promise<boolean>(resolve => (answer = resolve));
    computers.splice(computers.indexOf(row), 1);
    if (fails) return route.fulfill({ status: 409, json: { message: 'Computer limit reached.' } });
    computers.push(desk('new', row.name, 'running'));
    return route.fulfill({ status: 201, json: computers.at(-1) });
  });
  await page.goto('/computers');
  const dialog = page.getByRole('dialog', { name: 'Create computer' });
  const create = async (name: string) => {
    await page.getByRole('button', { name: 'Create computer' }).click();
    await dialog.getByLabel('Computer name').fill(name);
    await dialog.getByRole('button', { name: 'Create computer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('article', { name }).getByRole('progressbar', { name: 'Creating' })).toBeVisible();
  };
  await create('First');
  answer(true);
  await expect(page.getByRole('alert')).toContainText('“First” was not created: Computer limit reached.');
  await expect(page.getByRole('article', { name: 'First' })).toHaveCount(0);
  await create('Second');
  await expect(page.getByRole('alert')).toHaveCount(0);
  answer(false);
  await expect(page.getByRole('article', { name: 'Second' }).getByText('Running')).toBeVisible();
});

test('clearing a cache goes on when its dialog closes', async ({ page }) => {
  await mockComputers(page, [desk('c', 'Cache desk', 'exited')]);
  let answer = () => {};
  await page.route('**/api/computers/c/cache/clear', async route => {
    await new Promise<void>(resolve => (answer = resolve));
    return route.fulfill({ json: { cleared: true } });
  });
  await page.goto('/computers');
  const open = async () => {
    await page.getByRole('button', { name: 'Actions for Cache desk' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  };
  const dialog = page.getByRole('dialog', { name: 'Settings for Cache desk' });
  await open();
  await dialog.getByRole('button', { name: 'Clear cache' }).click();
  await expect(dialog).toContainText('You can close this: it goes on.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await open();
  await expect(dialog.getByRole('button', { name: 'Clearing…' })).toBeDisabled();
  answer();
  await expect(dialog).toContainText('Cache cleared.');
});
