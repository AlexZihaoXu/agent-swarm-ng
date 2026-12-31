// From home-inference-cluster-v1 (MIT, Copyright (c) 2026 Alex Xu), plus Legacy, this dashboard's look before 2027.
//
// The themes: what can be chosen (color mode, preset, accent), and the CSS variables that follow from a
// choice. No React and no reading of globals here: the app (lib/appearance.ts) and the blocking script
// in the page's head (theme-boot.ts) both use it, so they can't disagree.
//
// Adding a preset: add it to PRESETS; theme.test.ts checks its contrast in both modes. Colours that do not depend on
// the preset (status, charts) are in styles.css.

import { contrast, parseHex, readable } from './color';

export type Mode = 'system' | 'light' | 'dark';
export type PresetId = 'default' | 'neutral' | 'black' | 'legacy';

export interface Appearance {
  mode: Mode;
  preset: PresetId;
  /** "#rrggbb", or null for the preset's own accent. */
  accent: string | null;
}

export const DEFAULTS: Appearance = { mode: 'system', preset: 'default', accent: null };

/** Where the choice is kept, per browser for now. */
export const STORAGE_KEY = 'appearance';

/** The colors a preset sets by hand, for one mode. The names are the CSS variables' names. */
interface Shades {
  background: string;
  foreground: string;
  /** The composer. */
  card: string;
  /** Menus, the effort card, the stats. */
  popover: string;
  dialog: string;
  muted: string;
  'muted-foreground': string;
  /** Hovered and highlighted rows and buttons (not the accent color; shadcn's name). */
  accent: string;
  /** Red text and icons; -solid is the Delete button's fill, under white text. */
  destructive: string;
  'destructive-solid': string;
  border: string;
  input: string;
  bubble: string;
  sidebar: string;
  'sidebar-hover': string;
  'sidebar-active': string;
  /** Behind code blocks. In light themes white: the code colors need it for 4.5:1. */
  code: string;
  /** The line under a table's header row. */
  'table-rule': string;
  scrollbar: string;
  /** The send button while there's nothing to send. */
  disabled: string;
  'disabled-foreground': string;
}

/** The variables that follow from the accent. */
interface AccentShades {
  /** The accent as chosen: fills. */
  primary: string;
  /** Text on the accent (4.5:1). */
  'primary-foreground': string;
  /** Icons on the accent (3:1): white as long as it's readable. */
  'primary-icon': string;
  /** A thin line inside fills that would vanish against the surface; otherwise transparent. */
  'primary-edge': string;
  /** The accent on the slider's white knob. */
  'primary-knob': string;
  /** Focus rings and the ring around a selected choice (3:1 on every surface). */
  ring: string;
  /** Links (4.5:1). */
  link: string;
}

export type Tokens = Shades & AccentShades;

interface PresetMode {
  accent: string;
  /** Today's look, kept as it is: with the preset's own accent, white text on it and focus rings in it. */
  asIs?: true;
  shades: Shades;
}

export interface Preset {
  id: PresetId;
  name: string;
  light: PresetMode;
  dark: PresetMode;
  /** The dashboard as it was: always dark, its own white accent, the lit surfaces and the header across the top (`legacy:` in styles.css). */
  legacy?: true;
}

const LEGACY: PresetMode = {
  accent: '#ededed',
  shades: {
    background: '#242424',
    foreground: '#ededed',
    card: 'color-mix(in oklab, #151515 30%, transparent)',
    popover: '#242424',
    dialog: '#242424',
    muted: '#303030',
    'muted-foreground': '#a3a3a3',
    accent: '#303030',
    destructive: '#ff6467',
    'destructive-solid': '#dc2626',
    border: '#363636',
    input: '#363636',
    bubble: '#ededed',
    sidebar: '#151515',
    'sidebar-hover': '#202020',
    'sidebar-active': '#2b2b2b',
    code: '#151515',
    'table-rule': '#4d4d4d',
    scrollbar: '#555555',
    disabled: '#767676',
    'disabled-foreground': '#151515',
  },
};

export const PRESETS: readonly Preset[] = [
  {
    id: 'default',
    name: 'Default',
    // From the reference (INF-1, screenshot 08); index.css has the same values as a fallback.
    light: {
      accent: '#cc7d5e',
      asIs: true, // a little under the targets: white text 3.15:1, rings 2.77 to 3.15:1
      shades: {
        background: '#f9f9f7',
        foreground: '#2d2d2b',
        card: '#ffffff',
        popover: '#ffffff',
        dialog: '#f9f9f7',
        muted: '#efede9',
        'muted-foreground': '#6b6a65',
        accent: '#ecebe6',
        destructive: '#c0392b',
        'destructive-solid': '#c0392b',
        border: '#e5e3de',
        input: '#e5e3de',
        bubble: '#efebe6',
        sidebar: '#f1f0ec',
        'sidebar-hover': '#e8e6e1',
        'sidebar-active': '#dfdcd5',
        code: '#ffffff',
        'table-rule': '#cfccc5',
        scrollbar: '#d8d6d0',
        disabled: '#8f8d87',
        'disabled-foreground': '#ffffff',
      },
    },
    // The user's example: Claude's #191919 page and #1f1f1f panel.
    dark: {
      accent: '#cc7d5e',
      shades: {
        background: '#191919',
        foreground: '#ebebe8',
        card: '#242424',
        popover: '#262626',
        dialog: '#212121',
        muted: '#323231',
        'muted-foreground': '#a6a5a0',
        accent: '#353534',
        destructive: '#f08373',
        'destructive-solid': '#c0392b',
        border: '#353534',
        input: '#454543',
        bubble: '#2b2b2a',
        sidebar: '#1f1f1f',
        'sidebar-hover': '#2a2a29',
        'sidebar-active': '#343433',
        code: '#1f1f1f',
        'table-rule': '#4d4d4a',
        scrollbar: '#464644',
        disabled: '#7d7c77',
        'disabled-foreground': '#242424',
      },
    },
  },
  {
    id: 'neutral',
    name: 'Neutral',
    light: {
      accent: '#2b70e4',
      shades: {
        background: '#ffffff',
        foreground: '#0d0d0d',
        card: '#ffffff',
        popover: '#ffffff',
        dialog: '#ffffff',
        muted: '#efefef',
        'muted-foreground': '#666666',
        accent: '#ececec',
        destructive: '#c0392b',
        'destructive-solid': '#c0392b',
        border: '#e3e3e3',
        input: '#dcdcdc',
        bubble: '#f1f1f1',
        sidebar: '#f7f7f7',
        'sidebar-hover': '#ececec',
        'sidebar-active': '#e2e2e2',
        code: '#ffffff',
        'table-rule': '#c9c9c9',
        scrollbar: '#d3d3d3',
        disabled: '#8c8c8c',
        'disabled-foreground': '#ffffff',
      },
    },
    dark: {
      accent: '#2b70e4',
      shades: {
        background: '#212121',
        foreground: '#ececec',
        card: '#2c2c2c',
        popover: '#2c2c2c',
        dialog: '#282828',
        muted: '#393939',
        'muted-foreground': '#afafaf',
        accent: '#3b3b3b',
        destructive: '#f58a7a',
        'destructive-solid': '#c0392b',
        border: '#3b3b3b',
        input: '#4c4c4c',
        bubble: '#323232',
        sidebar: '#181818',
        'sidebar-hover': '#252525',
        'sidebar-active': '#303030',
        code: '#1a1a1a',
        'table-rule': '#555555',
        scrollbar: '#4c4c4c',
        disabled: '#858585',
        'disabled-foreground': '#2c2c2c',
      },
    },
  },
  {
    id: 'black',
    name: 'Black',
    light: {
      accent: '#d25e28',
      shades: {
        background: '#ffffff',
        foreground: '#1a1a1a',
        card: '#ffffff',
        popover: '#ffffff',
        dialog: '#ffffff',
        muted: '#f0f0f0',
        'muted-foreground': '#666666',
        accent: '#ededed',
        destructive: '#c0392b',
        'destructive-solid': '#c0392b',
        border: '#e2e2e2',
        input: '#dadada',
        bubble: '#f2f2f2',
        sidebar: '#fafafa',
        'sidebar-hover': '#efefef',
        'sidebar-active': '#e5e5e5',
        code: '#ffffff',
        'table-rule': '#c9c9c9',
        scrollbar: '#d3d3d3',
        disabled: '#8c8c8c',
        'disabled-foreground': '#ffffff',
      },
    },
    // The user's dark ChatGPT (INF-1, screenshots 09 and 10); the orange is that screenshot's.
    dark: {
      accent: '#d25e28',
      shades: {
        background: '#000000',
        foreground: '#ededed',
        card: '#1a1a1a',
        popover: '#1a1a1a',
        dialog: '#121212',
        muted: '#282828',
        'muted-foreground': '#a8a8a8',
        accent: '#2a2a2a',
        destructive: '#f08373',
        'destructive-solid': '#c0392b',
        border: '#2a2a2a',
        input: '#3d3d3d',
        bubble: '#242424',
        sidebar: '#0c0c0c',
        'sidebar-hover': '#1b1b1b',
        'sidebar-active': '#262626',
        code: '#0c0c0c',
        'table-rule': '#444444',
        scrollbar: '#3a3a3a',
        disabled: '#757575',
        'disabled-foreground': '#1a1a1a',
      },
    },
  },
  { id: 'legacy', name: 'Legacy', light: LEGACY, dark: LEGACY, legacy: true },
];

/** Ready-made accents: white text reads on each (4.5:1), and each is 3:1 on the composer in every preset and mode. */
export const SWATCHES: readonly { name: string; color: string }[] = [
  { name: 'Blue', color: '#2b70e4' },
  { name: 'Purple', color: '#8657eb' },
  { name: 'Pink', color: '#ce3e82' },
  { name: 'Orange', color: '#c45117' },
  { name: 'Green', color: '#0b8650' },
  { name: 'Gray', color: '#767676' },
];

export const presetById = (id: PresetId): Preset => PRESETS.find(p => p.id === id) ?? PRESETS[0]!;

/** Text on `fill`: white if that's readable, otherwise near-black, otherwise whichever reads better. */
function textOn(fill: string): string {
  for (const c of ['#ffffff', '#1a1a1a']) if (contrast(c, fill) >= 4.5) return c;
  return '#000000'; // black or white is always at least 4.58:1, and white was tried
}

/** Every color of a preset in one mode, with the accent (null: the preset's own). */
export function tokens(preset: Preset, dark: boolean, accent: string | null): Tokens {
  const { shades: s, accent: own, asIs } = dark ? preset.dark : preset.light;
  if (preset.legacy)
    return {
      ...s,
      primary: own,
      'primary-foreground': s.sidebar,
      'primary-icon': s.sidebar,
      'primary-edge': 'transparent',
      'primary-knob': s.sidebar,
      ring: s['muted-foreground'],
      link: '#00bcff',
    };
  const primary = accent ?? own;
  const surfaces = [s.background, s.card, s.popover, s.dialog, s.sidebar];
  const keep = !!asIs && primary === own;
  const ring = keep ? primary : readable(primary, surfaces, 3);
  return {
    ...s,
    primary,
    'primary-foreground': keep ? '#ffffff' : textOn(primary),
    'primary-icon': contrast('#ffffff', primary) >= 3 ? '#ffffff' : '#1a1a1a',
    'primary-edge': contrast(primary, s.card) >= 3 ? 'transparent' : readable(primary, surfaces, 3),
    'primary-knob': readable(primary, ['#ffffff'], 3),
    ring,
    link: readable(primary, [s.background, s.card, s.popover, s.dialog], 4.5),
  };
}

/** Whatever was saved → a valid choice; what's missing or wrong falls back to the default. */
export function parseAppearance(raw: string | null): Appearance {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    // not ours, or cut off: the defaults
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mode: o.mode === 'system' || o.mode === 'light' || o.mode === 'dark' ? o.mode : DEFAULTS.mode,
    preset: PRESETS.find(p => p.id === o.preset)?.id ?? DEFAULTS.preset,
    accent: typeof o.accent === 'string' ? parseHex(o.accent) : null,
  };
}

export const isDark = (a: Appearance, systemDark: boolean) =>
  a.preset === 'legacy' || a.mode === 'dark' || (a.mode === 'system' && systemDark);

/** Put a choice on the page: the variables, the `dark` class, color-scheme and the browser bar's color. */
export function applyAppearance(doc: Document, a: Appearance, systemDark: boolean) {
  const root = doc.documentElement;
  const dark = isDark(a, systemDark);
  const t = tokens(presetById(a.preset), dark, a.accent);
  root.classList.toggle('dark', dark);
  root.dataset.look = a.preset === 'legacy' ? 'legacy' : 'modern';
  root.style.colorScheme = dark ? 'dark' : 'light';
  for (const [name, value] of Object.entries(t)) root.style.setProperty(`--${name}`, value);
  doc
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', a.preset === 'legacy' ? t.sidebar : t.background);
}
