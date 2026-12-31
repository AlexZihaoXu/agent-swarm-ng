import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { m } from 'motion/react';
import { SearchIcon } from '@/components/ui/icons';
import { glide } from '@/lib/motion';
import { cn } from '@/lib/utils';

type Item = { id: string; label: string; element: HTMLElement };
type Found = { item: Item; settings: { label: string; element: HTMLElement }[] };

/** The sections a search fits: by their name or the names of the settings in them, else by any text of theirs. */
function find(items: Item[], query: string): Found[] {
  const words = query.toLowerCase().split(/\s+/);
  const fits = (text: string) => words.every(word => text.toLowerCase().includes(word));
  const named = items
    .map(item => {
      const settings = new Map<string, HTMLElement>();
      for (const element of item.element.querySelectorAll<HTMLElement>('h3, h4, label, legend, [data-setting]')) {
        const label = element.textContent?.trim() ?? '';
        if (label !== item.label && fits(label) && !element.classList.contains('sr-only') && !settings.has(label))
          settings.set(label, element);
      }
      return { item, settings: [...settings].map(([label, element]) => ({ label, element })) };
    })
    .filter(({ item, settings }) => settings.length || fits(item.label));
  return named.length
    ? named
    : items.filter(item => fits(item.element.textContent ?? '')).map(item => ({ item, settings: [] }));
}

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

/**
 * Jump links for a long settings page, listed down a side panel outside the scrolling page, with the side panels'
 * row highlight. Every section stays on the page, so these are links with `aria-current`, not tabs. The lit row
 * follows the reader's scroll position and glides between sections. The Settings page adds group titles and a search
 * over the sections and the settings in them (after home-inference-cluster-v1's, MIT).
 */
export function SectionNav({
  container,
  label = 'Jump to section',
  className,
  icons = {},
  groups,
}: {
  /** The element whose direct `section[aria-label]` children (`section[id]` with groups), each with an h3, are listed. */
  container: RefObject<HTMLElement | null>;
  label?: string;
  className?: string;
  /** An icon per section, by its aria-label (its id with groups). */
  icons?: Record<string, ReactNode>;
  /** The sections' ids under group titles, in the page's order; with a search field above. */
  groups?: readonly { title: string; ids: readonly string[] }[];
}) {
  const group = useId();
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState('');
  const [query, setQuery] = useState('');
  const list = useRef<HTMLElement>(null);
  // The clicked target and when the hold ends; the page may bottom out before the target is computed.
  const jumping = useRef<{ id: string; until: number } | null>(null);
  // The last clicked target, while the page rests at its end: a short section there may never reach the line.
  const clicked = useRef('');
  const grouped = Boolean(groups);

  // Sections can appear later (model settings wait for their data), so rebuild the list when children change.
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const read = () => {
      const attribute = grouped ? 'id' : 'aria-label';
      const next = [...root.querySelectorAll<HTMLElement>(`:scope > section[${attribute}]`)].map(element => ({
        id: element.getAttribute(attribute)!,
        label: element.querySelector('h3')?.textContent?.trim() || element.getAttribute(attribute)!,
        element,
      }));
      setItems(current =>
        current.length === next.length && current.every((item, i) => item.element === next[i].element) ? current : next,
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [container, grouped]);

  // Scroll spy: the active section is the last one whose top has passed a line a third of the way down.
  useEffect(() => {
    const scroller = scrollParent(container.current);
    if (!scroller || !items.length) return;
    let frame = 0;
    let recheck: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top;
      const line = top + scroller.clientHeight / 3;
      const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4;
      let current = items[0].id;
      for (const item of items) if (item.element.getBoundingClientRect().top <= line) current = item.id;
      if (atEnd) {
        const at = (id: string) => items.findIndex(item => item.id === id);
        current = at(clicked.current) >= at(current) ? clicked.current : items.at(-1)!.id;
      } else if (!jumping.current) clicked.current = '';
      // While a clicked jump is gliding, keep its target lit instead of flickering through the ones passed.
      if (jumping.current) {
        const left = jumping.current.until - performance.now();
        if (current !== jumping.current.id && left > 0) {
          // Look again once the hold ends, even if no further scroll event arrives.
          clearTimeout(recheck);
          recheck = setTimeout(schedule, left + 20);
          return;
        }
        jumping.current = null;
      }
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    // Sections that load or expand change what is in view without any scrolling.
    const resize = new ResizeObserver(schedule);
    if (container.current) resize.observe(container.current);
    return () => {
      scroller.removeEventListener('scroll', schedule);
      resize.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(recheck);
    };
  }, [container, items]);

  // The panel may be shorter than the list: keep the lit item in it, scrolling only the panel (scrollIntoView would
  // also move the page and cancel a gliding jump).
  useEffect(() => {
    const item = list.current?.querySelector<HTMLElement>('[aria-current="location"]');
    const panel = scrollParent(item ?? null);
    if (!item || !panel) return;
    const top = item.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
    if (top < panel.scrollTop) panel.scrollTo({ top: top - 8, behavior: 'smooth' });
    else if (top + item.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTo({ top: top + item.offsetHeight - panel.clientHeight + 8, behavior: 'smooth' });
  }, [active]);

  const jump = (item: Item, setting?: HTMLElement) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    jumping.current = reduced ? null : { id: item.id, until: performance.now() + 900 };
    clicked.current = item.id;
    setActive(item.id);
    const scroller = scrollParent(item.element);
    if (scroller) {
      // A page with a sticky header leaves room for it with the sections' scroll margin.
      const room = parseFloat(getComputedStyle(item.element).scrollMarginTop) || 16;
      const top =
        scroller.scrollTop +
        (setting ?? item.element).getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        room;
      scroller.scrollTo({ top, behavior: reduced ? 'instant' : 'smooth' });
    }
    // Like a skip link, move focus to the section so the next Tab continues from there.
    item.element.tabIndex = -1;
    item.element.style.outline = 'none';
    item.element.focus({ preventScroll: true });
    // The setting that was looked for lights up for a moment.
    const light = 'color-mix(in srgb, var(--primary) 30%, transparent)';
    setting?.animate({ backgroundColor: [light, light, 'transparent'] }, 1800);
  };

  if (items.length < 2) return null;
  const row = (item: Item) => {
    const on = item.id === active;
    return (
      <li key={item.id}>
        <a
          href={`#${encodeURIComponent(item.id)}`}
          aria-current={on ? 'location' : undefined}
          onClick={event => {
            event.preventDefault();
            jump(item);
          }}
          className={cn(
            'relative isolate flex min-h-9 items-center gap-2.5 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            grouped && 'min-h-8 px-2.5',
            on
              ? 'font-medium text-foreground'
              : grouped
                ? 'hover:bg-sidebar-hover'
                : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
          )}
        >
          {on && (
            <m.span
              aria-hidden="true"
              layoutId={`${group}-section`}
              transition={glide}
              className={cn(
                'ao-raised absolute inset-0 -z-10 rounded-lg',
                grouped ? 'bg-sidebar-active' : 'bg-foreground/10',
              )}
            />
          )}
          {icons[item.id] && (
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
              {icons[item.id]}
            </span>
          )}
          {item.label}
        </a>
      </li>
    );
  };
  const found = grouped && query.trim() ? find(items, query.trim()) : null;
  return (
    <nav
      ref={list}
      aria-label={label}
      className={cn('motion-safe:animate-[view-in_260ms_cubic-bezier(0.22,1,0.36,1)]', className)}
    >
      {grouped && (
        <label className="mb-2.5 flex h-[34px] cursor-text items-center gap-2 rounded-lg border border-transparent bg-foreground/[0.06] px-2.5 transition-colors focus-within:border-ring">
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
              } else if (event.key === 'Enter' && found?.length) {
                event.preventDefault();
                jump(found[0].item, found[0].settings[0]?.element);
              }
            }}
            className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
      )}
      {found ? (
        <>
          <ul className="space-y-0.5">
            {found.flatMap(({ item, settings }) => [
              row(item),
              ...settings.map(setting => (
                <li key={`${item.id} ${setting.label}`}>
                  <a
                    href={`#${encodeURIComponent(item.id)}`}
                    onClick={event => {
                      event.preventDefault();
                      jump(item, setting.element);
                    }}
                    className="flex min-h-7 items-center rounded-lg py-1 pl-9 pr-2.5 text-[13px] leading-[18px] text-muted-foreground outline-none transition-colors hover:bg-sidebar-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {setting.label}
                  </a>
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
      ) : groups ? (
        groups.map(({ title, ids }) => {
          const own = items.filter(item => ids.includes(item.id));
          return (
            own.length > 0 && (
              <div
                key={title}
                className="border-border not-first-of-type:mt-3 not-first-of-type:border-t not-first-of-type:pt-3"
              >
                <p id={`${group}-${title}`} className="px-2.5 pb-1.5 text-[13px] leading-[18px] text-muted-foreground">
                  {title}
                </p>
                <ul aria-labelledby={`${group}-${title}`} className="space-y-0.5">
                  {own.map(row)}
                </ul>
              </div>
            )
          );
        })
      ) : (
        <ul className="space-y-0.5">{items.map(row)}</ul>
      )}
    </nav>
  );
}
