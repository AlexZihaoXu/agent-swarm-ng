import { useState, type ReactNode, type RefObject } from 'react';
import { ChevronLeftIcon, SearchIcon } from '@/components/ui/icons';
import { settingsPath, type SettingsPage } from '@/lib/dashboard-location';
import { cn } from '@/lib/utils';

export type MenuEntry = {
  id: SettingsPage;
  label: string;
  icon: ReactNode;
  /** What else to find it by; pages with settings are searched themselves. */
  words?: string;
};
type Found = { entry: MenuEntry; settings: { label: string; element: HTMLElement }[] };

/** The pages a search fits: by their name or the names of the settings in them, else by any text of theirs. */
function find(entries: MenuEntry[], pages: HTMLElement | null, query: string): Found[] {
  const words = query.toLowerCase().split(/\s+/);
  const fits = (text: string) => words.every(word => text.toLowerCase().includes(word));
  // Every page stays in the document, hidden while another shows.
  const page = (id: string) => pages?.querySelector<HTMLElement>(`[data-settings-page="${id}"]`);
  const named = entries
    .map(entry => {
      const settings = new Map<string, HTMLElement>();
      for (const element of page(entry.id)?.querySelectorAll<HTMLElement>('h3, h4, label, legend, [data-setting]') ??
        []) {
        const label = element.textContent?.trim() ?? '';
        if (label !== entry.label && fits(label) && !element.classList.contains('sr-only') && !settings.has(label))
          settings.set(label, element);
      }
      return { entry, settings: [...settings].map(([label, element]) => ({ label, element })) };
    })
    .filter(({ entry, settings }) => settings.length || fits(`${entry.label} ${entry.words ?? ''}`));
  return named.length
    ? named
    : entries.filter(entry => fits(page(entry.id)?.textContent ?? '')).map(entry => ({ entry, settings: [] }));
}

/**
 * The pages of Settings under group titles, with a search over them and the settings in them (after
 * home-inference-cluster-v1's, MIT). Beside the page where there is room; on a phone it is a page of its own.
 */
export function SettingsMenu({
  groups,
  current,
  unsaved,
  pages,
  alone,
  onOpen,
}: {
  groups: { title: string; entries: MenuEntry[] }[];
  current: SettingsPage | null;
  /** Pages with edits that are not saved yet. */
  unsaved: SettingsPage[];
  /** Holds every page's `data-settings-page` element, for the search. */
  pages: RefObject<HTMLElement | null>;
  /** The list is the page (phones). */
  alone: boolean;
  onOpen: (page: SettingsPage, setting?: HTMLElement) => void;
}) {
  const [query, setQuery] = useState('');
  const found = query.trim()
    ? find(
        groups.flatMap(group => group.entries),
        pages.current,
        query.trim(),
      )
    : null;
  const link = (page: SettingsPage, className: string, children: ReactNode, setting?: HTMLElement) => (
    <a
      href={settingsPath(page)}
      aria-current={!setting && page === current ? 'page' : undefined}
      onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onOpen(page, setting);
      }}
      className={cn(
        'flex w-full items-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        className,
      )}
    >
      {children}
    </a>
  );
  const row = ({ id, label, icon }: MenuEntry) => (
    <li key={id}>
      {link(
        id,
        cn(
          alone
            ? 'min-h-12 gap-3 px-2.5 text-[15px] active:bg-accent [&_svg]:size-[18px]'
            : 'min-h-8 gap-2.5 px-2.5 text-sm',
          id === current ? 'bg-sidebar-active font-medium' : 'hover:bg-sidebar-hover',
        ),
        <>
          <span aria-hidden="true" className="flex shrink-0 items-center justify-center">
            {icon}
          </span>
          <span className="min-w-0 truncate">{label}</span>
          {unsaved.includes(id) && (
            <span title="Not saved yet" className="size-1.5 shrink-0 rounded-full bg-warning">
              <span className="sr-only">Not saved yet</span>
            </span>
          )}
          {alone && <ChevronLeftIcon className="ml-auto rotate-180 text-muted-foreground" />}
        </>,
      )}
    </li>
  );
  return (
    <nav
      aria-label="Settings pages"
      className={cn(
        'shrink-0 overflow-y-auto',
        alone
          ? 'w-full px-2.5 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-3 motion-safe:animate-[fade-in_120ms_ease-out] md:pb-6'
          : 'w-[220px] border-r border-border bg-sidebar px-2.5 pb-4 pt-3 [scrollbar-width:none]',
      )}
    >
      <label
        className={cn(
          'mb-2.5 flex cursor-text items-center gap-2 rounded-lg border border-transparent bg-foreground/[0.06] px-2.5 transition-colors focus-within:border-ring',
          alone ? 'h-11' : 'h-[34px]',
        )}
      >
        <SearchIcon className="text-muted-foreground" />
        <input
          type="search"
          aria-label="Search settings"
          placeholder="Search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              setQuery('');
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              event.currentTarget.closest('nav')?.querySelector('a')?.focus();
            } else if (event.key === 'Enter' && found?.length) {
              event.preventDefault();
              onOpen(found[0].entry.id, found[0].settings[0]?.element);
            }
          }}
          className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      {found ? (
        <>
          <ul className="space-y-0.5">
            {found.flatMap(({ entry, settings }) => [
              row(entry),
              ...settings.map(({ label, element }) => (
                <li key={`${entry.id} ${label}`}>
                  {link(
                    entry.id,
                    cn(
                      'py-1 pl-9 pr-2.5 text-[13px] leading-[18px] text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
                      alone ? 'min-h-11' : 'min-h-7',
                    ),
                    label,
                    element,
                  )}
                </li>
              )),
            ])}
          </ul>
          {!found.length && (
            <p role="status" className="px-2.5 py-1.5 text-[13px] leading-[18px] text-muted-foreground">
              Nothing found for “{query.trim()}”.
            </p>
          )}
        </>
      ) : (
        groups.map(({ title, entries }) => (
          <div
            key={title}
            className="border-border not-first-of-type:mt-3 not-first-of-type:border-t not-first-of-type:pt-3"
          >
            <p id={`settings-${title}`} className="px-2.5 pb-1.5 text-[13px] leading-[18px] text-muted-foreground">
              {title}
            </p>
            <ul aria-labelledby={`settings-${title}`} className="space-y-0.5">
              {entries.map(row)}
            </ul>
          </div>
        ))
      )}
    </nav>
  );
}
