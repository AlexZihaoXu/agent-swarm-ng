import { test, expect } from './fixtures';

test.beforeEach(async ({ page }) => {
  // Never load or modify the developer's actual saved endpoint settings.
  await page.route('**/api/model-endpoints*', route => route.fulfill({ json: [] }));
});

async function openEndpoint(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Add endpoint', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Local model server');
  await page.getByLabel('Base URL', { exact: true }).fill('http://localhost:11434/v1');
}

test('unsaved endpoint form tests models and clears on refresh', async ({ page }) => {
  await page.route('**/api/model-endpoints/test', async route => {
    expect(route.request().postDataJSON()).toEqual({
      baseUrl: 'http://localhost:11434/v1',
      kind: 'openai',
      apiKey: 'test-only-key',
    });
    await route.fulfill({ json: { models: ['local-chat', 'local-code'] } });
  });
  await openEndpoint(page);
  const key = page.getByLabel('API key', { exact: true });
  await expect(key).toHaveAttribute('type', 'text');
  await expect(key).toHaveAttribute('data-masked', 'true');
  await expect(key).toHaveAttribute('data-lpignore', 'true');
  await key.fill('test-only-key');
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('Connected');
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('2 models');
  await page.getByText('View models', { exact: true }).click();
  await expect(page.getByText('local-chat', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Chat', exact: true }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(key).toHaveValue('test-only-key');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('test-only-key');
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByText('No endpoints yet')).toBeVisible();
});

test('saving restores endpoint metadata after refresh without exposing its key', async ({ page }) => {
  let saved: { id: string; name: string; baseUrl: string; hasApiKey: boolean } | undefined;
  await page.route('**/api/model-endpoints*', async route => {
    if (route.request().method() === 'POST') {
      const { id, name, baseUrl, apiKey } = route.request().postDataJSON();
      expect(apiKey).toBe('saved-test-key');
      saved = { id, name, baseUrl, hasApiKey: true };
      await route.fulfill({ json: saved });
    } else await route.fulfill({ json: saved ? [saved] : [] });
  });
  await openEndpoint(page);
  await page.getByLabel('API key', { exact: true }).fill('saved-test-key');
  await page.getByRole('button', { name: 'Save endpoint' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toHaveText('Saved locally.');
  // A successful save folds the card to its summary; the key itself is never shown.
  await expect(page.getByLabel('API key', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'API endpoints' })).toContainText('key saved');
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Local model server');
  await expect(page.getByLabel('API key', { exact: true })).toHaveAttribute(
    'placeholder',
    'Saved key — enter to replace',
  );
  await page.route('**/api/model-endpoints/test', async route => {
    expect(route.request().postDataJSON()).toEqual({ endpointId: saved!.id, baseUrl: saved!.baseUrl });
    await route.fulfill({ json: { models: ['example'] } });
  });
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('Connected');
});

test('model limits save with the endpoint and come back after a reload', async ({ page }) => {
  let saved: Record<string, unknown> | undefined;
  await page.route('**/api/model-endpoints*', async route => {
    if (route.request().method() === 'POST') {
      const { apiKey: _, ...body } = route.request().postDataJSON();
      saved = { ...body, hasApiKey: false };
      await route.fulfill({ json: saved });
    } else await route.fulfill({ json: saved ? [saved] : [] });
  });
  await openEndpoint(page);
  const context = page.getByLabel('Context window (tokens)');
  const reply = page.getByLabel('Max reply length (tokens)');
  await expect(context).toHaveAttribute('placeholder', 'Default: 32,768');
  await expect(reply).toHaveAttribute('placeholder', 'Default: 8,192');
  await expect(context).toHaveAttribute('inputmode', 'numeric');
  await context.fill('500');
  await expect(page.getByText('Enter a whole number from 1,024 to 10,000,000.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save endpoint' })).toBeDisabled();
  await context.fill('131,072');
  // An empty reply length follows the context: a quarter of it, at most 32,768.
  await expect(reply).toHaveAttribute('placeholder', 'Default: 32,768');
  await reply.fill('16384');
  const images = page.getByRole('switch', { name: 'Image input' });
  const reasoning = page.getByRole('switch', { name: 'Reasoning' });
  await expect(images).toHaveAttribute('aria-checked', 'false');
  await expect(images).toHaveCSS('cursor', 'pointer');
  await images.click();
  await reasoning.click();
  await page.getByRole('button', { name: 'Save endpoint' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toHaveText('Saved locally.');
  expect(saved).toMatchObject({ contextWindow: 131072, maxOutputTokens: 16384, images: true, reasoning: true });
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(context).toHaveValue('131072');
  await expect(reply).toHaveValue('16384');
  await expect(images).toHaveAttribute('aria-checked', 'true');
  await expect(reasoning).toHaveAttribute('aria-checked', 'true');
  // Emptied fields go back to what the server reports (null clears the saved value).
  await context.fill('');
  await page.getByRole('button', { name: 'Save endpoint' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toHaveText('Saved locally.');
  expect(saved).toMatchObject({ contextWindow: null, maxOutputTokens: 16384 });
});

test('the context size a server reports shows as the placeholder', async ({ page }) => {
  await page.route('**/api/model-endpoints/test', route =>
    route.fulfill({ json: { models: ['qwen3'], details: [{ id: 'qwen3', contextWindow: 131072 }] } }),
  );
  await openEndpoint(page);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('Connected');
  await expect(page.getByLabel('Context window (tokens)')).toHaveAttribute('placeholder', 'Detected: 131,072');
  await expect(page.getByLabel('Max reply length (tokens)')).toHaveAttribute('placeholder', 'Default: 32,768');
  // OpenRouter's catalog sets its own limits: no fields to fill.
  await page.getByLabel('Base URL', { exact: true }).fill('https://openrouter.ai/api/v1');
  await expect(page.getByLabel('Context window (tokens)')).toHaveCount(0);
});

for (const width of [390, 1280])
  test(`OpenRouter preset uses existing secure endpoint flow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let saved: { id: string; name: string; baseUrl: string; hasApiKey: boolean } | undefined;
    await page.route('**/api/model-endpoints*', async route => {
      if (route.request().method() === 'POST') {
        const { id, name, baseUrl, apiKey } = route.request().postDataJSON();
        expect(apiKey).toBe('sk-or-test-only');
        expect(baseUrl).toBe('https://openrouter.ai/api/v1');
        saved = { id, name, baseUrl, hasApiKey: true };
        await route.fulfill({ json: saved });
      } else await route.fulfill({ json: saved ? [saved] : [] });
    });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Add OpenRouter', exact: true }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('OpenRouter');
    await expect(page.getByLabel('Base URL', { exact: true })).toHaveValue('https://openrouter.ai/api/v1');
    await expect(page.getByText('OpenRouter · API credits')).toBeVisible();
    await page.getByLabel('API key', { exact: true }).fill('sk-or-test-only');
    await page.getByRole('button', { name: 'Save endpoint' }).click();
    await expect(page.getByLabel('API key', { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel('API key', { exact: true })).toHaveAttribute(
      'placeholder',
      'Saved key — enter to replace',
    );
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('sk-or-test-only');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

test('endpoint testing reports errors and config changes clear the result', async ({ page }) => {
  await page.route('**/api/model-endpoints/test', route =>
    route.fulfill({ status: 502, json: { message: 'Endpoint returned HTTP 401. Check the base URL and API key.' } }),
  );
  await openEndpoint(page);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('alert')).toContainText('401');
  await page.getByLabel('API key', { exact: true }).fill('replacement');
  await expect(page.getByRole('alert')).not.toBeVisible();
  await page.getByRole('button', { name: 'Remove endpoint' }).click();
  await expect(page.getByText('No endpoints yet')).toBeVisible();
});

test('endpoint test shows loading and supports a small viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/model-endpoints/test', async route => {
    await wait;
    await route.fulfill({ json: { models: [] } });
  });
  await openEndpoint(page);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('button', { name: 'Testing…' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  release();
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('Connected');
  await expect(page.getByRole('region', { name: 'API endpoints' }).getByRole('status')).toContainText('0 models');
});

test('saved endpoints rest collapsed; Edit expands, and Cancel reverts unsaved changes', async ({ page }) => {
  const saved = { id: 'kept', name: 'Kept server', baseUrl: 'http://127.0.0.1:9000/v1', hasApiKey: false };
  await page.route('**/api/model-endpoints*', route => route.fulfill({ json: [saved] }));
  await page.goto('/settings');
  const card = page.getByRole('region', { name: 'Kept server' });
  await expect(card).toContainText('http://127.0.0.1:9000/v1');
  await expect(card.getByLabel('Base URL', { exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(card.getByLabel('Base URL', { exact: true })).toHaveValue('http://127.0.0.1:9000/v1');
  await expect(card.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await card.getByLabel('Name', { exact: true }).fill('Renamed');
  await page.getByRole('region', { name: 'Renamed' }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(card.getByLabel('Base URL', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Kept server' })).toBeVisible();
});

test('Settings → Swarm edits limits within their bounds, saves only changes, and discards drafts', async ({ page }) => {
  const bounds = {
    maxComputers: { min: 1, max: 100, default: 4, label: 'Computers', unit: '' },
    uploadMaxMb: { min: 1, max: 1024, default: 100, label: 'Largest chat file', unit: 'MB' },
    scratchFileMaxKb: { min: 16, max: 16384, default: 1024, label: 'Largest scratch file', unit: 'KB' },
    scratchMaxFiles: { min: 10, max: 10000, default: 500, label: 'Scratch files per agent', unit: '' },
    scratchTotalMb: { min: 1, max: 10240, default: 50, label: 'Scratch space per agent', unit: 'MB' },
    storageBudgetGb: { min: 1, max: 10000, default: 10, label: 'Total file storage', unit: 'GB' },
    discordHistoryDays: { min: 1, max: 365, default: 30, label: 'Discord history kept', unit: 'days' },
    memoryIndexMaxLines: { min: 5, max: 500, default: 60, label: 'Memory index lines', unit: '' },
    memoryIndexMaxChars: { min: 500, max: 40000, default: 4000, label: 'Memory index size', unit: 'chars' },
    memoryMaxChars: { min: 200, max: 20000, default: 2000, label: 'Largest memory', unit: 'chars' },
    memoryMaxCount: { min: 10, max: 10000, default: 1000, label: 'Memories per agent', unit: '' },
    lockdownFailures: {
      min: 0,
      max: 1000,
      default: 20,
      label: 'Lock down after failed sign-ins in an hour (0: never)',
      unit: '',
    },
  };
  // In-memory settings: the shared test backend's real settings stay untouched.
  let settings = Object.fromEntries(Object.entries(bounds).map(([key, bound]) => [key, bound.default]));
  const patches: object[] = [];
  await page.route('**/api/settings/swarm', async route => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON());
      settings = { ...settings, ...route.request().postDataJSON() };
    }
    await route.fulfill({ json: { settings, bounds } });
  });
  await page.goto('/settings');
  const swarm = page.getByRole('region', { name: 'Swarm' });
  await expect(swarm.getByLabel('Memories per agent', { exact: true })).toHaveValue('1000');
  const computers = swarm.getByLabel('Computers', { exact: true });
  await expect(computers).toHaveValue('4');
  const save = swarm.getByRole('button', { name: 'Save changes' });
  await expect(save).toBeDisabled();
  await swarm.getByRole('button', { name: 'Increase Computers' }).click();
  await swarm.getByLabel('Largest chat file (MB)', { exact: true }).fill('0');
  await expect(swarm.getByRole('alert')).toContainText('Largest chat file must be a whole number from 1 to 1024.');
  await expect(save).toBeDisabled();
  await swarm.getByLabel('Largest chat file (MB)', { exact: true }).fill('250');
  await swarm.getByLabel('Discord history kept (days)', { exact: true }).fill('7');
  await save.click();
  await expect(swarm.getByRole('status')).toHaveText('Saved.');
  expect(patches).toEqual([{ maxComputers: 5, uploadMaxMb: 250, discordHistoryDays: 7 }]);
  await swarm.getByLabel('Total file storage (GB)', { exact: true }).fill('20');
  await swarm.getByRole('button', { name: 'Discard changes' }).click();
  await expect(swarm.getByLabel('Total file storage (GB)', { exact: true })).toHaveValue('10');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Swarm' }).getByLabel('Computers', { exact: true })).toHaveValue('5');
});

test('Settings → Computer storage chooses host folders only once their marker exists', async ({ page }) => {
  // In-memory settings: the shared test backend's real settings stay untouched.
  let saved = { keepFolder: null as string | null, cacheFolder: null as string | null };
  const markers = { keep: '.agent-swarm-keep-root', cache: '.agent-swarm-cache-root' };
  const puts: object[] = [];
  await page.route('**/api/computer-storage', async route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      puts.push(body);
      if (body.keepFolder === '/mnt/unplugged')
        return route.fulfill({
          status: 409,
          json: { message: 'The Keep folder /mnt/unplugged is not ready: its disk may not be mounted.' },
        });
      saved = body;
    }
    await route.fulfill({ json: { ...saved, markers } });
  });
  await page.goto('/settings');
  const storage = page.getByRole('region', { name: 'Computer storage' });
  const keep = storage.getByLabel('Keep folder');
  await expect(keep).toHaveValue('');
  await expect(storage.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await keep.fill('/mnt/unplugged');
  // Choosing a folder says how to mark it on the host.
  await expect(storage.getByText('touch /mnt/unplugged/.agent-swarm-keep-root')).toBeVisible();
  await storage.getByRole('button', { name: 'Save changes' }).click();
  await expect(storage.getByRole('status')).toContainText('not ready');
  await keep.fill('/srv/agent-swarm/keep');
  await storage.getByLabel('Cache folder').fill('/srv/agent-swarm/cache');
  // It shows where a computer's files would go with these folders.
  const layout = storage.getByRole('region', { name: "Where each computer's files go" });
  await expect(layout).toContainText('Keep: /srv/agent-swarm/keep/computers/<computer-id>/');
  await expect(layout).toContainText('Cache: /srv/agent-swarm/cache/computers/<computer-id>/');
  await expect(layout).toContainText('/home/agent→ root/home/agent');
  await expect(layout).toContainText('/tmp→ root/tmp');
  await layout.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '../.scratch/shots/storage-layout.png', fullPage: false });
  await storage.getByRole('button', { name: 'Save changes' }).click();
  await expect(storage.getByRole('status')).toHaveText('Saved. New computers use these folders.');
  expect(puts.at(-1)).toEqual({ keepFolder: '/srv/agent-swarm/keep', cacheFolder: '/srv/agent-swarm/cache' });
  await page.reload();
  await expect(page.getByRole('region', { name: 'Computer storage' }).getByLabel('Keep folder')).toHaveValue(
    '/srv/agent-swarm/keep',
  );
});

test('wide screens list the sections beside the settings, follow the scroll, and find a setting', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/settings');
  const list = page.getByRole('navigation', { name: 'Jump to section' });
  const current = list.locator('[aria-current="location"]');
  await expect(list.getByRole('link')).toHaveText([
    ...['Account', 'Appearance'],
    ...['OpenAI Codex', 'API endpoints', 'Discord'],
    ...['Organizations', 'Users', 'Security', 'Swarm Knowledge', 'Audit log', 'Swarm', 'Computer storage'],
  ]);
  await expect(current).toHaveText('Account');
  await list.getByRole('link', { name: 'Security' }).click();
  await expect(current).toHaveText('Security');
  // Clear of the title bar that stays above the page.
  const heading = page.getByRole('heading', { name: 'Security', exact: true });
  await expect.poll(async () => (await heading.boundingBox())!.y).toBeLessThan(120);
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(48);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, -20_000);
  await expect(current).toHaveText('Account');
  // The search goes over the sections and the settings in them.
  const search = page.getByLabel('Search settings');
  await search.fill('time zone');
  await expect(list.getByRole('link')).toHaveText(['Account', 'Time zone']);
  await search.fill('keep folder');
  await search.press('Enter');
  await expect(page.getByLabel('Keep folder')).toBeInViewport();
  await expect(current).toHaveText('Computer storage');
  await search.fill('no such setting');
  await expect(list.getByRole('status')).toHaveText('Nothing found for “no such setting”.');
  await search.press('Escape');
  await expect(list.getByRole('link')).toHaveCount(12);
  // A link opens at its section; phones keep the page alone.
  await page.goto('/settings#computer-storage');
  await expect(page.getByRole('heading', { name: 'Computer storage' })).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).toBeHidden();
});
