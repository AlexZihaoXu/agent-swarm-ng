import { useSyncExternalStore } from 'react';
import { applyAppearance, DEFAULTS, isDark, parseAppearance, STORAGE_KEY, type Appearance } from './theme';

// The appearance in the running app: read, save, apply, and follow the device and other tabs. Kept in this browser
// (docs/appearance.md). From home-inference-cluster-v1 (MIT, Copyright (c) 2026 Alex Xu).

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function load(): Appearance {
  try {
    return parseAppearance(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULTS;
  }
}

export interface AppearanceNow extends Appearance {
  /** What the mode comes to right now (System follows the device). */
  dark: boolean;
  /** The look before the redesign: lit surfaces, the header across the top. */
  legacy: boolean;
}

const resolve = (a: Appearance): AppearanceNow => ({
  ...a,
  dark: isDark(a, systemDark.matches),
  legacy: a.preset === 'legacy',
});

let current = resolve(load());
const listeners = new Set<() => void>();

/** Transitions are off while the colours change, or every button would fade at its own pace. */
function show(a: Appearance) {
  current = resolve(a);
  const root = document.documentElement;
  root.classList.add('theme-switching');
  applyAppearance(document, a, systemDark.matches);
  void root.offsetHeight; // work out the new colours now, before transitions are back
  root.classList.remove('theme-switching');
  listeners.forEach(listener => listener());
}

systemDark.addEventListener('change', () => current.mode === 'system' && show(current));
window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) show(load());
});

export function setAppearance(patch: Partial<Appearance>) {
  const { mode, preset, accent } = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode, preset, accent }));
  } catch {
    // Storage is blocked or full: the choice lasts until the page closes.
  }
  show({ mode, preset, accent });
}

export const resetAppearance = () => setAppearance(DEFAULTS);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useAppearance = (): AppearanceNow => useSyncExternalStore(subscribe, () => current);
