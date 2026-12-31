// From home-inference-cluster-v1 (MIT, Copyright (c) 2026 Alex Xu).
// Color maths for the themes: WCAG contrast, and finding a readable shade of a color for a background.
// Pure functions, shared by the app and the blocking script in the page's head (theme-boot.ts).

type Triple = [number, number, number];

/** "#CC7D5E", "cc7d5e" or "#c75" → "#cc7d5e"; anything else → null. */
export function parseHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return '#' + (h.length === 3 ? [...h].map(c => c + c).join('') : h);
}

/** Red, green and blue as linear light, 0 to 1. */
function linear(hex: string): Triple {
  const at = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [at(1), at(3), at(5)];
}

function luminance(hex: string): number {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const worst = (color: string, backgrounds: readonly string[]) => Math.min(...backgrounds.map(b => contrast(color, b)));

/** `top` painted over `under` at the given opacity (as the browser blends: per sRGB channel). */
export function blend(top: string, under: string, alpha: number): string {
  let out = '#';
  for (const i of [1, 3, 5]) {
    const v = parseInt(top.slice(i, i + 2), 16) * alpha + parseInt(under.slice(i, i + 2), 16) * (1 - alpha);
    out += Math.round(v).toString(16).padStart(2, '0');
  }
  return out;
}

// OKLab (Björn Ottosson): changing its lightness keeps the hue looking the same, unlike HSL.
function toLab(hex: string): Triple {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** null when the color is outside sRGB. */
function fromLab([L, a, b]: Triple): string | null {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  let out = '#';
  for (const v of [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]) {
    if (v < -0.002 || v > 1.002) return null;
    const c = Math.min(1, Math.max(0, v));
    const g = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    out += Math.round(g * 255)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

/**
 * The shade of `color` nearest to it that has at least `target` contrast on every background: the color
 * itself if it does already, otherwise darker (on light backgrounds) or lighter (on dark ones), with
 * less saturation where the screen can't show the full one.
 */
export function readable(color: string, backgrounds: readonly string[], target: number): string {
  if (worst(color, backgrounds) >= target) return color;
  const darker = worst('#000000', backgrounds) > worst('#ffffff', backgrounds);
  const [L, a, b] = toLab(color);
  for (let i = 1; i <= 200; i++) {
    const l = darker ? L - i / 200 : L + i / 200;
    if (l <= 0 || l >= 1) break;
    for (let k = 1; k >= 0; k -= 0.05) {
      const hex = fromLab([l, a * k, b * k]);
      if (!hex) continue;
      if (worst(hex, backgrounds) >= target) return hex;
      break;
    }
  }
  return darker ? '#000000' : '#ffffff';
}
