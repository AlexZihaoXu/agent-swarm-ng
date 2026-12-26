import { test, expect, chooseAgent, openCreateAgent, type Locator, type Page } from './fixtures';
import { avatarShapes, eyePath, eyePoses, defaultAvatar } from '../src/lib/agent-avatar';
import { projectEye } from '../src/lib/avatar-perspective';
async function openCreate(page: Page) {
  await page.goto('/');
  await openCreateAgent(page);
  await expect(page.getByRole('dialog', { name: 'Create new agent' })).toBeVisible();
}
/** Picks a choice: chips and swatches are radio groups; the look preview is a combobox. */
async function select(page: Page, label: string, option: string) {
  const group = page.getByRole('radiogroup', { name: label, exact: true });
  if (await group.count()) {
    await group.getByRole('radio', { name: option, exact: true }).click();
    return;
  }
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox', { includeHidden: true })).toHaveCount(0);
}
const previewArt = (page: Page) => page.getByTestId('agent-avatar-preview').locator('[data-avatar-shape]').first();

test('all silhouettes move; randomization is stable and preserves the state preview', async ({ page }) => {
  await openCreate(page);
  const art = previewArt(page);
  for (const shape of avatarShapes) {
    await page.getByRole('button', { name: `Preview ${shape.label}`, exact: true }).click();
    await expect(art).toHaveAttribute('data-avatar-shape', shape.id);
    await art.scrollIntoViewIfNeeded();
    await expect(art).toHaveAttribute('data-motion', 'enabled');
    const path = art.locator('path').first(),
      before = await path.getAttribute('d');
    await expect.poll(() => path.getAttribute('d')).not.toBe(before);
  }
  const sample = page.getByTestId('agent-avatar-preview').locator('[data-avatar-sample="32"]');
  await expect(sample.locator('[data-slot="online-indicator"]')).toHaveAttribute('data-state', 'ready');
  await expect(sample.locator('[data-slot="online-indicator"]')).toHaveCSS('width', '10px');
  await select(page, 'State preview', 'Working');
  await expect(sample.locator('[data-slot="online-indicator"]')).toHaveAttribute('data-state', 'working');
  await expect(sample.locator('.presence-dot')).toHaveCSS('animation-name', 'presence-pulse');
  await expect(sample.locator('[data-slot="online-indicator"]')).toHaveCSS('width', '10px');
  await select(page, 'State preview', 'Typing');
  await expect(sample.locator('[data-slot="typing-badge"]')).toHaveCSS('width', '24px');
  await expect(sample.locator('[data-slot="avatar-face"]')).toHaveAttribute('data-cutout-width', '28');
  await select(page, 'State preview', 'Working');
  // Leaving typing, the fading fill stays a pill (it flashed as a square).
  const badge = sample.locator('[data-slot="online-indicator"]');
  expect(await badge.evaluate(element => getComputedStyle(element).borderTopLeftRadius)).not.toBe('0px');
  await page.getByRole('button', { name: 'Randomize', exact: true }).click();
  const seed = await art.getAttribute('data-avatar-seed');
  await expect(art).toHaveAttribute('data-avatar-state', 'working');
  await page.getByLabel('Agent name', { exact: true }).fill('Astra');
  await expect(art).toHaveAttribute('data-avatar-seed', seed!);
  await select(page, 'Eye shape', 'Circles');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(art.locator('[data-slot="avatar-eyes"]')).toHaveAttribute('stroke-width', '8');
  await expect(art).toHaveAttribute('data-eye-style', 'round');
  await select(page, 'State preview', 'Idle');
  await expect(page.getByRole('radiogroup', { name: 'State preview' }).getByRole('radio')).toHaveCount(4);
  await page.getByRole('region', { name: 'Agent editor', exact: true }).evaluate(element => {
    element.scrollTop = 0;
  });
  await page
    .getByRole('dialog')
    .screenshot({ path: '../.scratch/agent-avatar-preview-desktop.png', animations: 'disabled' });
});

/** Sees a transition start however short it is: polling for it can miss it on a busy machine. */
async function transitions(art: Locator, act: () => Promise<void>) {
  await art.evaluate(element => {
    const started = new Promise<void>(resolve => {
      const observer = new MutationObserver(() => {
        if (element.getAttribute('data-transition') !== 'running') return;
        observer.disconnect();
        resolve();
      });
      observer.observe(element, { attributes: true, attributeFilter: ['data-transition'] });
    });
    Object.assign(window, { transitionStarted: started });
  });
  await act();
  await art.page().evaluate(() => (window as unknown as { transitionStarted: Promise<void> }).transitionStarted);
}

test('disclosure, shape and eye changes transition; the modal scrollbar is inset', async ({ page }) => {
  // The avatar folds away on phones; wide screens keep it open beside the fields.
  await page.setViewportSize({ width: 400, height: 2000 });
  await openCreate(page);
  const toggle = page.getByRole('button', { name: 'Avatar', exact: true });
  const content = page.locator('[data-slot="avatar-disclosure"]');
  const height = (await content.boundingBox())!.height;
  // A busy machine can skip every frame in between, so each change gets a few tries.
  await expect(async () => {
    await content.evaluate(element => {
      const heights: number[] = [];
      const observer = new ResizeObserver(() => heights.push(element.getBoundingClientRect().height));
      observer.observe(element);
      Object.assign(window, { avatarHeights: heights, avatarResizeObserver: observer });
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(content).toHaveAttribute('inert', '');
    await expect.poll(async () => (await content.boundingBox())!.height).toBe(0);
    const heights = await page.evaluate(() => {
      const scope = window as unknown as { avatarHeights: number[]; avatarResizeObserver: ResizeObserver };
      scope.avatarResizeObserver.disconnect();
      return scope.avatarHeights;
    });
    await toggle.click();
    await expect.poll(async () => (await content.boundingBox())!.height).toBeGreaterThan(height - 1);
    expect(heights.some(value => value > 0 && value < height - 1)).toBe(true);
  }).toPass();
  const art = previewArt(page);
  await page.getByRole('button', { name: 'Preview Pebble', exact: true }).click();
  await expect(art).toHaveAttribute('data-transition', 'idle');
  await transitions(art, () => page.getByRole('button', { name: 'Preview Triangle', exact: true }).click());
  await expect(art).toHaveAttribute('data-transition', 'idle');
  await expect(async () => {
    await select(page, 'Eye shape', 'Rounded pills');
    await expect(art).toHaveAttribute('data-transition', 'idle');
    await art.locator('[data-slot="avatar-eyes"]').evaluate(element => {
      const widths: number[] = [];
      const observer = new MutationObserver(() => widths.push(Number(element.getAttribute('stroke-width'))));
      observer.observe(element, { attributes: true, attributeFilter: ['stroke-width'] });
      Object.assign(window, { avatarWidths: widths, avatarWidthObserver: observer });
    });
    await select(page, 'Eye shape', 'Circles');
    await expect(art).toHaveAttribute('data-transition', 'idle');
    const widths = await page.evaluate(() => {
      const scope = window as unknown as { avatarWidths: number[]; avatarWidthObserver: MutationObserver };
      scope.avatarWidthObserver.disconnect();
      return scope.avatarWidths;
    });
    expect(widths.some(value => value > 4.2 && value < 8)).toBe(true);
  }).toPass();
  await transitions(art, () => page.getByRole('button', { name: 'Randomize', exact: true }).click());
  await expect(art).toHaveAttribute('data-transition', 'idle');
  await page.setViewportSize({ width: 360, height: 650 });
  const viewport = page.getByRole('region', { name: 'Agent editor', exact: true });
  await viewport.evaluate(element => {
    element.scrollTop = 150;
  });
  const scrollbar = page.getByRole('dialog').locator('[data-slot="scroll-area-scrollbar"]');
  await expect(scrollbar).toBeVisible();
  const dialogBox = (await page.getByRole('dialog').boundingBox())!,
    barBox = (await scrollbar.boundingBox())!;
  expect(dialogBox.x + dialogBox.width - barBox.x - barBox.width).toBeGreaterThanOrEqual(10);
  expect(await viewport.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await page
    .getByRole('dialog')
    .screenshot({ path: '../.scratch/avatar-editor-inset-scrollbar.png', animations: 'disabled' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  await expect(content).toHaveCSS('transition-property', 'none');
});

test('look preview glides through intermediate poses instead of snapping', async ({ page }) => {
  await openCreate(page);
  await page.getByRole('button', { name: 'Preview Pebble', exact: true }).click();
  await select(page, 'Eye shape', 'Rounded pills');
  await select(page, 'Look preview', 'Forward');
  const art = previewArt(page),
    eye = art.locator('[data-eye-view="left"]');
  await art.scrollIntoViewIfNeeded();
  const start = projectEye(eyePoses.idle[0], { x: 0, y: 0 }, 'pebble').transform;
  const target = projectEye(eyePoses.idle[0], { x: 2.5, y: -1.3 }, 'pebble').transform;
  await expect(eye).toHaveAttribute('transform', start);
  await eye.evaluate(element => {
    const frames: string[] = [];
    const observer = new MutationObserver(() => {
      if (frames.length < 512) frames.push(element.getAttribute('transform') ?? '');
    });
    observer.observe(element, { attributes: true, attributeFilter: ['transform'] });
    Object.assign(window, { avatarViewFrames: frames, avatarViewObserver: observer });
  });
  await select(page, 'Look preview', 'Upper right');
  await art.scrollIntoViewIfNeeded();
  await expect(eye).toHaveAttribute('transform', target);
  const frames = await page.evaluate(() => {
    const scope = window as unknown as { avatarViewFrames: string[]; avatarViewObserver: MutationObserver };
    scope.avatarViewObserver.disconnect();
    return scope.avatarViewFrames;
  });
  expect(frames.some(frame => frame !== start && frame !== target)).toBe(true);
});

test('direction previews turn the face in depth without rotating the eyelid closure', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openCreate(page);
  await page.getByRole('button', { name: 'Preview Pebble', exact: true }).click();
  const art = previewArt(page);
  for (const eyes of ['Rounded pills', 'Circles']) {
    await select(page, 'Eye shape', eyes);
    for (const [direction, angle] of [
      ['Upper left', 28],
      ['Upper right', -28],
      ['Lower left', -28],
      ['Lower right', 28],
    ] as const) {
      await select(page, 'Look preview', direction);
      await expect(art.locator('[data-eye-view="left"]')).toHaveAttribute(
        'transform',
        new RegExp(`rotate\\(${angle}\\)`),
      );
      await expect(art.locator('[data-eyelid="left"]')).toHaveAttribute('transform', /scale\(1 1\)/);
      expect(await art.locator('[data-eyelid="left"]').getAttribute('transform')).not.toMatch(/rotate|skew/);
      await art.scrollIntoViewIfNeeded();
      await page.getByTestId('agent-avatar-preview').screenshot({
        path: `../.scratch/avatar-depth-${eyes === 'Circles' ? 'round' : 'pill'}-${direction.replaceAll(' ', '-')}.png`,
        animations: 'disabled',
      });
    }
  }
});

test('motion pauses offscreen, hidden, collapsed and for reduced motion; keyboard controls work', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await openCreate(page);
  const art = previewArt(page);
  await page.getByRole('button', { name: 'Preview Bean', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(art).toHaveAttribute('data-avatar-shape', 'bean');
  await art.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(art).toHaveAttribute('data-motion', 'paused');
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(art).toHaveAttribute('data-motion', 'enabled');
  await page.getByRole('button', { name: 'Avatar', exact: true }).click();
  await expect(art).toHaveAttribute('data-motion', 'static');
  await page.getByRole('button', { name: 'Avatar', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await select(page, 'Eye shape', 'Rounded pills');
  await select(page, 'State preview', 'Typing');
  await expect(art).toHaveAttribute('data-motion', 'static');
  await expect(art.locator('g[stroke] path').first()).toHaveAttribute('d', eyePath(eyePoses.typing[0]));
  const before = await art.locator('path').first().getAttribute('d');
  await page.getByLabel('Agent name', { exact: true }).fill('No reshuffle');
  expect(await art.locator('path').first().getAttribute('d')).toBe(before);
});

test('existing agents can edit and persist appearance without changing their chat or identity', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/chat/agents/avery');
  const beforeMessages = await page.getByRole('list', { name: 'Messages' }).innerText();
  await chooseAgent(page, 'Avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  // The settings dialog shows the agent's avatar in its header.
  const card = page.getByRole('dialog').locator('header');
  await settings.getByRole('heading', { name: 'Avatar' }).scrollIntoViewIfNeeded();
  await settings.getByRole('button', { name: 'Preview Triangle', exact: true }).click();
  await select(page, 'Avatar color', 'Apricot');
  await select(page, 'Eye shape', 'Circles');
  const seed = await previewArt(page).getAttribute('data-avatar-seed');
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('Saved');
  // The header cross-fades to the saved look: the newest face is the last.
  await expect(card.locator('[data-avatar-shape]').last()).toHaveAttribute('data-avatar-seed', seed!);
  await page.keyboard.press('Escape');
  const header = page
    .getByRole('region', { name: 'Conversation with Avery' })
    .getByTestId('chat-avatar')
    .first()
    .locator('[data-avatar="current"] svg');
  await expect(header).toHaveAttribute('data-avatar-shape', 'triangle');
  await expect(header).toHaveAttribute('data-eye-style', 'round');
  expect(await page.getByRole('list', { name: 'Messages' }).innerText()).toBe(beforeMessages);
  await page.reload();
  await expect(header).toHaveAttribute('data-avatar-shape', 'triangle');
  await expect(header.locator('path').first()).toHaveAttribute('fill', '#f7ad51');
  await chooseAgent(page, 'Avery');
  await settings.getByRole('heading', { name: 'Avatar' }).scrollIntoViewIfNeeded();
  await settings.getByRole('button', { name: 'Randomize', exact: true }).click();
  await page.route('**/api/agents/avery/settings', route =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, json: { message: 'Save failed' } })
      : route.fallback(),
  );
  await settings.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(settings.getByRole('alert')).toHaveText('Save failed');
  await expect(settings.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(settings.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(header).toHaveAttribute('data-avatar-seed', seed!);
});

test('creation sends appearance but never the preview state', async ({ page }) => {
  await page.route('**/api/model-endpoints*', route =>
    route.fulfill({ json: [{ id: 'fixture', name: 'Fixture', baseUrl: 'http://test.invalid/v1' }] }),
  );
  await page.route('**/api/model-endpoints/test', route => route.fulfill({ json: { models: ['test-model'] } }));
  await page.route('**/api/agents/model-capabilities?*', route =>
    route.fulfill({ json: { thinkingLevels: ['off'], reasoning: false } }),
  );
  let created: Record<string, any> | undefined;
  await page.route('**/api/agents', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { agents: [], nextCursor: null } });
    created = route.request().postDataJSON();
    return route.fulfill({
      json: { ...created, id: 'new-avatar', channelId: 'new-channel', createdAt: 1, lastMessage: null },
    });
  });
  await openCreate(page);
  await page.getByLabel('Agent name', { exact: true }).fill('New avatar');
  await page.getByRole('button', { name: 'Preview Bean', exact: true }).click();
  await select(page, 'Eye shape', 'Circles');
  await select(page, 'Mouth', 'Smile');
  await select(page, 'Markings', 'Cheeks');
  await select(page, 'Accessory', 'Antenna');
  await select(page, 'Accent color', 'Cherry');
  // Proportions: a slider moves by keyboard like any other.
  await page.getByRole('button', { name: 'Fine tune proportions' }).click();
  await page.getByRole('button', { name: 'Reset proportions' }).click();
  await page.getByRole('slider', { name: 'Wide ↔ tall' }).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  const art = previewArt(page);
  await expect(art).toHaveAttribute('data-mouth', 'smile');
  await expect(art).toHaveAttribute('data-accessory', 'antenna');
  await expect(art.locator('[data-slot="avatar-accessory"] circle')).toHaveAttribute('fill', '#e8656f');
  await select(page, 'State preview', 'Typing');
  await select(page, 'Endpoint', 'Fixture');
  await select(page, 'Model', 'test-model');
  await page.getByRole('button', { name: 'Create agent', exact: true }).click();
  // A new agent opens its chat.
  await expect(page.getByRole('region', { name: 'Conversation with New avatar' })).toBeVisible();
  expect(created?.avatar).toMatchObject({
    shape: 'bean',
    eyeStyle: 'round',
    mouth: 'smile',
    marking: 'cheeks',
    accessory: 'antenna',
    accent: '#e8656f',
    stretch: 0.2,
  });
  expect(created?.avatar).not.toHaveProperty('state');
  const row = page.locator('[data-chat-kind="dm"]').filter({ hasText: 'New avatar' });
  const sidebar = row.locator('[data-avatar-state]').first();
  await expect(sidebar).toHaveAttribute('data-avatar-state', 'idle');
  await expect(sidebar).toHaveAttribute('data-mouth', 'smile');
});

test('mobile inline avatar settings scroll without overflow and unsaved changes discard', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/agents/avery');
  // The settings dialog (full screen on phones) shows the agent with its avatar in its header.
  const card = page.getByRole('dialog').locator('header');
  const original = defaultAvatar('avery');
  await expect(card).toContainText('Avery');
  const settings = page.getByRole('region', { name: 'Settings for Avery' });
  await settings.getByRole('heading', { name: 'Avatar' }).scrollIntoViewIfNeeded();
  await settings.getByRole('button', { name: 'Preview Triangle', exact: true }).click();
  await select(page, 'Eye shape', 'Circles');
  expect(await settings.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await settings.getByRole('region', { name: 'Agent editor' }).evaluate(element => {
    element.scrollTop = 0;
  });
  await settings.screenshot({ path: '../.scratch/agent-avatar-preview-mobile.png', animations: 'disabled' });
  await settings.getByRole('button', { name: 'Discard changes' }).click();
  await expect(card.locator('[data-avatar-shape]')).toHaveAttribute('data-avatar-seed', String(original.seed));
});

test('variations steer the look, Randomize reaches the extended traits, and Undo goes back', async ({ page }) => {
  await openCreate(page);
  const art = previewArt(page);
  const before = await art.getAttribute('data-avatar-seed');
  const variations = page.getByRole('group', { name: 'Variations' }).getByRole('button');
  await expect(variations).toHaveCount(8);
  await variations.nth(2).click();
  await expect(art).not.toHaveAttribute('data-avatar-seed', before!);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(art).toHaveAttribute('data-avatar-seed', before!);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  const first = await variations.first().innerHTML();
  await page.getByRole('button', { name: 'More variations', exact: true }).click();
  await expect.poll(() => variations.first().innerHTML()).not.toBe(first);
  // Across a few rolls, the extended traits show up.
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    await page.getByRole('button', { name: 'Randomize', exact: true }).click();
    for (const key of ['data-mouth', 'data-marking', 'data-accessory'])
      seen.add(`${key}=${await art.getAttribute(key)}`);
  }
  expect([...seen].filter(item => !item.endsWith('=none')).length).toBeGreaterThan(2);
});

test('the Avatar section downloads the avatar as PNG or SVG, named after the agent', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/agents/avery');
  const section = page.getByRole('region', { name: 'Avatar' });
  await section.scrollIntoViewIfNeeded();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    section.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('Avery-avatar.png');
  const bytes = await (await png.createReadStream()).toArray();
  const data = Buffer.concat(bytes);
  expect(data.subarray(1, 4).toString()).toBe('PNG');
  // 1024 × 1024 (IHDR width and height).
  expect(data.readUInt32BE(16)).toBe(1024);
  expect(data.readUInt32BE(20)).toBe(1024);
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    section.getByRole('button', { name: 'Download SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('Avery-avatar.svg');
  const text = Buffer.concat(await (await svg.createReadStream()).toArray()).toString();
  expect(text).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(text).toContain('data-avatar-shape');
});

test('wide screens keep the avatar open on the left, its preview pinned while its column scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCreate(page);
  await expect(page.getByRole('button', { name: 'Avatar', exact: true })).toHaveCount(0);
  const column = page.getByRole('region', { name: 'Avatar', exact: true });
  const fields = page.getByRole('region', { name: 'Agent details', exact: true });
  expect((await column.boundingBox())!.x).toBeLessThan((await fields.boundingBox())!.x);
  const card = page.locator('[data-slot="avatar-preview-card"]');
  const top = (await column.boundingBox())!.y;
  await column.evaluate(element => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => column.evaluate(element => element.scrollTop)).toBeGreaterThan(200);
  // Still in view at the top of its column; the fields did not move.
  expect(Math.abs((await card.boundingBox())!.y - top)).toBeLessThan(2);
  expect(await fields.evaluate(element => element.scrollTop)).toBe(0);
  await expect(page.getByLabel('Agent name')).toBeInViewport();
});
