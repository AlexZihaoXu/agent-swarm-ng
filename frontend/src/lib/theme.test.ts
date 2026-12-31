import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { bundleThemeBoot } from '../../theme-boot-plugin';
import { blend, contrast, parseHex, readable } from './color';
import {
  applyAppearance,
  DEFAULTS,
  isDark,
  parseAppearance,
  PRESETS,
  STORAGE_KEY,
  SWATCHES,
  tokens,
  type Tokens,
} from './theme';

const NASTY = [
  '#ffffff',
  '#000000',
  '#ffff00',
  '#00ff00',
  '#0000ff',
  '#808080',
  '#ff00ff',
  '#191919',
  '#f9f9f7',
  '#010203',
];
const accents: (string | null)[] = [null, ...SWATCHES.map(s => s.color), ...NASTY];

/** What's below its target in today's light Default look, which stays as it is. */
const AS_IS = new Set(['primary-foreground on primary', 'ring on background', 'ring on dialog', 'ring on sidebar']);

type Pair = [name: string, front: string, back: string, target: number];
function pairs(t: Tokens): Pair[] {
  const on = (fronts: (keyof Tokens)[], backs: (keyof Tokens)[], target: number): Pair[] =>
    fronts.flatMap(f => backs.map((b): Pair => [`${f} on ${b}`, t[f], t[b], target]));
  const edge = t['primary-edge'] === 'transparent' ? t.primary : t['primary-edge'];
  return [
    // Text
    ...on(
      ['foreground'],
      [
        'background',
        'card',
        'popover',
        'dialog',
        'muted',
        'accent',
        'bubble',
        'code',
        'sidebar',
        'sidebar-hover',
        'sidebar-active',
      ],
      4.5,
    ),
    ...on(
      ['muted-foreground'],
      ['background', 'card', 'popover', 'dialog', 'muted', 'accent', 'bubble', 'code', 'sidebar'],
      4.5,
    ),
    ...on(['link'], ['background', 'card', 'popover', 'dialog'], 4.5),
    ...on(['destructive'], ['background', 'popover', 'dialog', 'accent'], 4.5),
    ['error on its tint', t.destructive, blend(t.destructive, t.background, 0.08), 4.5],
    ['white on destructive-solid', '#ffffff', t['destructive-solid'], 4.5],
    ['background on foreground (tooltips)', t.background, t.foreground, 4.5],
    ...on(['primary-foreground'], ['primary'], 4.5),
    // Icons and controls
    ['sidebar icons', blend(t.foreground, t['sidebar-active'], 0.8), t['sidebar-active'], 3],
    ...on(['muted-foreground'], ['sidebar-hover'], 3),
    ...on(['primary-icon'], ['primary'], 3),
    ['accent fill or its outline on card', edge, t.card, 3],
    ["accent on the slider's knob", t['primary-knob'], '#ffffff', 3],
    ...on(['ring'], ['background', 'card', 'popover', 'dialog', 'sidebar'], 3),
    ...on(['disabled'], ['card'], 3),
    ...on(['disabled-foreground'], ['disabled'], 3),
  ];
}

const MODERN = PRESETS.filter(p => !p.legacy);

describe('contrast', () => {
  for (const preset of MODERN) {
    for (const dark of [false, true]) {
      test(`${preset.name}, ${dark ? 'dark' : 'light'}: every accent`, () => {
        const low: string[] = [];
        for (const accent of accents) {
          const asIs = preset.id === 'default' && !dark && accent === null;
          for (const [name, front, back, target] of pairs(tokens(preset, dark, accent))) {
            const c = contrast(front, back);
            if (c < target && !(asIs && AS_IS.has(name)))
              low.push(`accent ${accent ?? 'own'}: ${name} ${front}/${back} = ${c.toFixed(2)}`);
          }
        }
        expect(low).toEqual([]);
      });
    }
  }

  test('the accent stays as chosen for fills', () => {
    for (const p of MODERN)
      for (const dark of [false, true]) for (const a of NASTY) expect(tokens(p, dark, a).primary).toBe(a);
  });
});

describe('colors', () => {
  test("contrast matches WCAG's examples", () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
  test("readable leaves a color that's fine, and keeps the hue of one that isn't", () => {
    expect(readable('#a85a3b', ['#f9f9f7'], 4.5)).toBe('#a85a3b');
    expect(readable('#cc7d5e', ['#f9f9f7', '#ffffff'], 4.5)).toBe('#a95e3f');
  });
  test('hex', () => {
    expect(['#CC7D5E', ' cc7d5e ', '#c75', 'FFF'].map(parseHex)).toEqual(['#cc7d5e', '#cc7d5e', '#cc7755', '#ffffff']);
    expect(['', '#', '#cc7d5', '#cc7d5e0', 'red', '#ggg', 'url(x)', '#12 345'].map(parseHex)).toEqual(
      Array(8).fill(null),
    );
  });
});

test('styles.css has Default dark as its fallback', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const root = /\/\* Fallback[^]*?:root \{([^}]*)\}/.exec(css)![1]!;
  const inCss = Object.fromEntries([...root.matchAll(/--([\w-]+): ([^;]+);/g)].map(m => [m[1]!, m[2]!]));
  const expected = tokens(PRESETS[0]!, true, null);
  expect(Object.fromEntries(Object.keys(expected).map(k => [k, inCss[k]]))).toEqual({ ...expected });
});

test('Legacy is always dark and keeps its own accent', () => {
  const legacy = PRESETS.find(p => p.legacy)!;
  expect(isDark({ mode: 'light', preset: 'legacy', accent: null }, false)).toBe(true);
  expect(tokens(legacy, true, '#ff0000')).toEqual(tokens(legacy, false, null));
  expect(tokens(legacy, true, null)).toMatchObject({ background: '#242424', sidebar: '#151515', primary: '#ededed' });
});

const SAVED: (string | null)[] = [
  null,
  'not json',
  '{"mode":"dark"}',
  '{"mode":"system","preset":"black","accent":"#2b70e4"}',
  '{"mode":"pink","preset":"__proto__","accent":"red;} body{display:none"}',
  ...PRESETS.flatMap(p => ['light', 'dark'].map(mode => JSON.stringify({ mode, preset: p.id, accent: null }))),
];

describe('what was saved', () => {
  test("nothing saved: the device's mode, Default", () => {
    expect(parseAppearance(null)).toEqual({ mode: 'system', preset: 'default', accent: null });
  });
  test('bad data falls back, field by field', () => {
    for (const raw of ['', 'not json', 'null', '[]', '42', '{"mode":"dark"'])
      expect(parseAppearance(raw)).toEqual(DEFAULTS);
    expect(parseAppearance('{"mode":"pink","preset":"black","accent":"red"}')).toEqual({
      mode: 'system',
      preset: 'black',
      accent: null,
    });
    expect(parseAppearance('{"mode":"dark","preset":"__proto__","accent":"#FF0"}')).toEqual({
      mode: 'dark',
      preset: 'default',
      accent: '#ffff00',
    });
  });
});

/** Just enough of a document to see what gets applied. */
function fakeDocument() {
  const seen = { dark: null as boolean | null, scheme: '', themeColor: '', vars: {} as Record<string, string> };
  const style = {
    setProperty: (k: string, v: string) => (seen.vars[k] = v),
    set colorScheme(v: string) {
      seen.scheme = v;
    },
  };
  const documentElement = {
    style,
    dataset: {} as Record<string, string>,
    classList: { toggle: (_: 'dark', on: boolean) => (seen.dark = on) },
  };
  const querySelector = () => ({ setAttribute: (_: string, v: string) => (seen.themeColor = v) });
  return { seen, doc: { documentElement, querySelector } as unknown as Document };
}

test("the script in the page's head applies exactly what the app does", async () => {
  const code = await bundleThemeBoot();
  expect(code.length).toBeLessThan(12_000);
  for (const raw of SAVED) {
    for (const systemDark of [false, true]) {
      const app = fakeDocument();
      applyAppearance(app.doc, parseAppearance(raw), systemDark);
      const boot = fakeDocument();
      const storage = { getItem: (k: string) => (k === STORAGE_KEY ? raw : null) };
      new Function('document', 'localStorage', 'matchMedia', code)(boot.doc, storage, () => ({ matches: systemDark }));
      expect(boot.seen).toEqual(app.seen);
      expect(boot.seen.vars['--background']).toMatch(/^#[0-9a-f]{6}$/);
    }
  }
  // Storage blocked (it throws): the defaults (the device's mode), not a broken page.
  for (const systemDark of [false, true]) {
    const blocked = fakeDocument();
    new Function('document', 'localStorage', 'matchMedia', code)(
      blocked.doc,
      {
        getItem() {
          throw new Error('blocked');
        },
      },
      () => ({ matches: systemDark }),
    );
    expect(blocked.seen.dark).toBe(systemDark);
  }
});
