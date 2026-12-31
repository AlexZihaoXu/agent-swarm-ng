import { createContext, useContext, useEffect, useId } from 'react';
import type { SettingsPage } from '@/lib/dashboard-location';

/** A part of the agent settings page that can hold unsaved changes. Sections register with the page, which owns Save and Discard. */
export type SettingsSection = { label: string; dirty: boolean; save: () => Promise<void>; discard: () => void };
export type RegisterSection = (name: string, section?: SettingsSection) => void;

/** Global Settings: which pages hold unsaved edits, marked in its menu since only one page shows at a time. */
export const UnsavedPages = createContext<(key: string, page: SettingsPage | null) => void>(() => undefined);
export function useUnsaved(page: SettingsPage, dirty: boolean) {
  const key = useId();
  const tell = useContext(UnsavedPages);
  useEffect(() => {
    if (!dirty) return;
    tell(key, page);
    return () => tell(key, null);
  }, [tell, key, page, dirty]);
}
