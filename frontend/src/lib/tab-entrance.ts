import { useLayoutEffect, type RefObject } from 'react';

/** A little longer than a tab's own entrance (.tab-enter), so a page that loads with it is covered as well. */
const ENTERING_MS = 400;

/**
 * Marks the tabs while a tab's page comes in, so what mounts together with it does not animate on top (styles.css,
 * `data-tab-entering`): the page moves once, as one piece.
 */
export function useTabEntrance(root: RefObject<HTMLElement | null>, tab: string) {
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    element.dataset.tabEntering = '';
    const timer = setTimeout(() => delete element.dataset.tabEntering, ENTERING_MS);
    return () => clearTimeout(timer);
  }, [root, tab]);
}
