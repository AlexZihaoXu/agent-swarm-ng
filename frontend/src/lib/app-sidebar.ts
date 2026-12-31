import { useState, type CSSProperties } from 'react';
import { SIDEBAR_WIDTH, usePanelWidth } from '@/components/panel-resize';

const KEY = 'sidebar-collapsed';

/** The app's sidebar: its width, and whether it is folded down to its icons. Both are remembered in this browser. */
export function useAppSidebar() {
  const panel = usePanelWidth('sidebar', SIDEBAR_WIDTH);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(KEY, collapsed ? '0' : '1');
    } catch {
      // Blocked storage: it lasts until the page closes.
    }
  };
  return { panel, collapsed, toggle, style: panel.style as CSSProperties };
}
