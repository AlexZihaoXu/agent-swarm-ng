import { applyAppearance, parseAppearance, STORAGE_KEY } from './lib/theme';

// Runs in the page's head before anything is painted, so the page never shows in the wrong theme first. The CSP allows
// only scripts from our own origin, so this is a small file of its own, not an inline script (theme-boot-plugin.ts).
let saved: string | null = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {
  // Storage is blocked: the defaults.
}
applyAppearance(document, parseAppearance(saved), matchMedia('(prefers-color-scheme: dark)').matches);
