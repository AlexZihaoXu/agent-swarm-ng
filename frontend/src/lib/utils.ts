import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// The radii of styles.css, so that a caller's own rounding replaces them.
const twMerge = extendTailwindMerge({ extend: { theme: { radius: ['control', 'card'] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
