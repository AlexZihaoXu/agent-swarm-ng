import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { operations } from '@/api/schema';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { BorderedBreadcrumb } from '@/components/ui/bordered-breadcrumb';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { BookIcon, ChevronLeftIcon } from '@/components/ui/icons';
import { SettingsPageHead } from '@/components/settings-page-head';
import { useAppearance } from '@/lib/appearance';
import { backLink, pageFade, subpage } from '@/lib/styles';
import { knowledgePath } from '@/lib/dashboard-location';
import { cn } from '@/lib/utils';
import { m } from 'motion/react';
import { glide } from '@/lib/motion';

type Topic = operations['listKnowledge']['responses'][200]['content']['application/json']['entries'][number] & {
  snippet?: string;
};
type Crumb = { id: string; title: string };
type Entry = operations['readKnowledgeEntry']['responses'][200]['content']['application/json'];

// Kibo Item Group (title/description rows) and Breadcrumb with Border, adapted
// to read-only, URL-addressable knowledge instead of demo people/navigation.
export function KnowledgeBrowser({
  id,
  onNavigate,
  onAbove,
  alone = false,
}: {
  id?: string;
  onNavigate: (path: string, options?: { replace?: boolean }) => void;
  /** Tells what lies one level above the topic, for a phone's way back. */
  onAbove?: (above: { label: string; path: string } | null) => void;
  /** No settings menu beside it, but that way back above. */
  alone?: boolean;
}) {
  const { legacy } = useAppearance();
  const [search, setSearch] = useState('');
  const [entry, setEntry] = useState<Entry | null>(null),
    [entryError, setEntryError] = useState(''),
    [entryAttempt, setEntryAttempt] = useState(0);
  const [entryLoading, setEntryLoading] = useState(false),
    [moreLoading, setMoreLoading] = useState(false),
    [moreError, setMoreError] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]),
    [nextOffset, setNextOffset] = useState<number | null>(null);
  const [listLoading, setListLoading] = useState(false),
    [listError, setListError] = useState(''),
    [listAttempt, setListAttempt] = useState(0);
  // An old ID (from before a reorganisation) resolves to its entry, then the address moves to the current ID.
  // Only with an ID: at the Knowledge root an entry without movedFrom must not match `undefined`.
  const selected = id && entry && (entry.id === id || entry.movedFrom === id) ? entry : null;
  useEffect(() => {
    if (selected && selected.id !== id) onNavigate(knowledgePath(selected.id), { replace: true });
  }, [selected, id, onNavigate]);
  // The path to the topic, and the level the list shows: a topic's subtopics, or its neighbours if it has none. Both
  // stay as they are while the next topic loads.
  const [last, setLast] = useState<{ path: Crumb[]; level: Crumb[] } | null>(null);
  const now = !id
    ? { path: [], level: [] }
    : selected
      ? {
          path: selected.breadcrumbs,
          level: selected.hasChildren ? selected.breadcrumbs : selected.breadcrumbs.slice(0, -1),
        }
      : // Not there, or not loaded: at least the topics to go on from.
        (last ?? (entryError ? { path: [], level: [] } : null));
  useEffect(() => {
    if (!id || selected) setLast(now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, selected]);
  const path = now?.path ?? [];
  const level = now?.level.at(-1);
  const parentId = level?.id ?? null;
  const listKey = `${now ? '' : 'waiting'}|${parentId ?? ''}|${search}`;
  const currentListKey = useRef(listKey),
    currentId = useRef(id);
  currentListKey.current = listKey;
  currentId.current = id;
  const held = useRef(entry);
  held.current = entry;

  useEffect(() => {
    if (!id) {
      setEntry(null);
      setEntryError('');
      setEntryLoading(false);
      return;
    }
    // Already held: the address just moved from an old ID to this entry's current one.
    if (held.current?.id === id) return;
    const controller = new AbortController();
    setEntry(null);
    setEntryError('');
    setMoreError('');
    setEntryLoading(true);
    void api
      .GET('/api/knowledge/entry', { params: { query: { id, length: 4000 } }, signal: controller.signal })
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (!data || error) setEntryError('Could not load knowledge entry.');
        else setEntry(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEntryError('Could not load knowledge entry.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setEntryLoading(false);
      });
    return () => controller.abort();
  }, [id, entryAttempt]);

  useEffect(() => {
    if (!now) return;
    const controller = new AbortController();
    setListLoading(true);
    setListError('');
    setNextOffset(null);
    setTopics([]);
    const timer = setTimeout(
      () => {
        const query = search.trim();
        const request = query
          ? api.GET('/api/knowledge/search', { params: { query: { query, limit: 20 } }, signal: controller.signal })
          : api.GET('/api/knowledge', {
              params: { query: { ...(parentId ? { parentId } : {}), limit: 20 } },
              signal: controller.signal,
            });
        void request
          .then(({ data, error }) => {
            if (controller.signal.aborted) return;
            if (!data || error) {
              setListError('Could not load knowledge topics.');
              return;
            }
            setTopics('matches' in data ? data.matches : data.entries);
            setNextOffset(data.nextOffset);
          })
          .catch(() => {
            if (!controller.signal.aborted) setListError('Could not load knowledge topics.');
          })
          .finally(() => {
            if (!controller.signal.aborted) setListLoading(false);
          });
      },
      search.trim() ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, listAttempt]);

  async function loadMoreTopics() {
    if (nextOffset === null || listLoading) return;
    const key = listKey,
      offset = nextOffset,
      query = search.trim();
    setListLoading(true);
    setListError('');
    try {
      const response = query
        ? await api.GET('/api/knowledge/search', { params: { query: { query, offset, limit: 20 } } })
        : await api.GET('/api/knowledge', {
            params: { query: { ...(parentId ? { parentId } : {}), offset, limit: 20 } },
          });
      if (currentListKey.current !== key) return;
      if (!response.data || response.error) throw new Error();
      setTopics(current => [
        ...current,
        ...('matches' in response.data! ? response.data.matches : response.data.entries),
      ]);
      setNextOffset(response.data.nextOffset);
    } catch {
      if (currentListKey.current === key) setListError('Could not load knowledge topics.');
    } finally {
      if (currentListKey.current === key) setListLoading(false);
    }
  }

  async function loadMoreEntry() {
    if (!selected || selected.nextOffset === null || moreLoading) return;
    const target = selected.id,
      offset = selected.nextOffset;
    setMoreLoading(true);
    setMoreError('');
    try {
      const { data, error } = await api.GET('/api/knowledge/entry', {
        params: { query: { id: target, offset, length: 4000 } },
      });
      if (currentId.current !== target) return;
      if (!data || error || data.id !== target || data.offset !== offset) throw new Error();
      setEntry(current =>
        current?.id === target ? { ...current, text: current.text + data.text, nextOffset: data.nextOffset } : current,
      );
    } catch {
      if (currentId.current === target) setMoreError('Could not load more knowledge.');
    } finally {
      if (currentId.current === target) setMoreLoading(false);
    }
  }

  const open = (topicId: string) => {
    setSearch('');
    onNavigate(knowledgePath(topicId));
  };
  const above = now?.level.at(-2);
  const parent = selected?.breadcrumbs.at(-2);
  useEffect(() => {
    onAbove?.(parent ? { label: parent.title, path: knowledgePath(parent.id) } : null);
  }, [onAbove, parent?.id, parent?.title]);
  const crumbs = (
    <BorderedBreadcrumb
      label="Knowledge path"
      className={legacy ? undefined : '[&_ol]:text-[13px]'}
      items={[
        {
          id: 'knowledge-root',
          text: legacy ? 'Knowledge' : 'Swarm Knowledge',
          onSelect: () => onNavigate(knowledgePath()),
        },
        ...path.map((part, index) => ({
          id: part.id,
          text: part.title,
          current: index === path.length - 1,
          onSelect: index === path.length - 1 ? undefined : () => open(part.id),
        })),
      ]}
    />
  );
  return (
    <section aria-label="Swarm Knowledge" className={subpage}>
      {/* Where one is: the path to the topic, in the title's place (Legacy: above the topic). */}
      {!legacy && id ? (
        <header
          // One level down, the way back above says it already.
          className={cn('shrink-0 border-b border-border px-4 py-2 md:px-8', alone && path.length < 2 && 'hidden')}
        >
          {crumbs}
        </header>
      ) : (
        <div className="shrink-0 border-border md:border-b md:pb-4 legacy:contents">
          <SettingsPageHead
            title="Swarm Knowledge"
            about="Read-only operator-curated reference"
            onNavigate={onNavigate}
          />
        </div>
      )}
      <div className="@container min-h-0 flex-1">
        <div className="flex h-full min-h-0">
          <aside
            aria-label="Knowledge topics"
            className={cn(
              'min-h-0 w-full shrink-0 flex-col border-border @min-[38rem]:flex @min-[38rem]:w-60 @min-[38rem]:border-r @min-[54rem]:w-72',
              legacy && 'phone-list-enter',
              id ? 'hidden' : 'flex',
            )}
          >
            <div className="space-y-3 px-4 pb-2 pt-3 md:px-2.5 legacy:border-b legacy:border-border legacy:p-4">
              <label htmlFor="knowledge-search" className="sr-only">
                Search knowledge
              </label>
              <input
                id="knowledge-search"
                type="search"
                maxLength={200}
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Search knowledge"
                className="ao-inset h-11 w-full rounded-lg border border-input bg-field px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:text-sm"
              />
              {/* Which level this is, and the way up from it. */}
              {!search.trim() && (
                <div className="space-y-0.5">
                  {level && (
                    <button
                      type="button"
                      onClick={() => onNavigate(knowledgePath(above?.id))}
                      className="flex min-h-8 w-full items-center gap-1 rounded-lg px-1.5 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-sidebar-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChevronLeftIcon />
                      <span className="truncate">{above?.title ?? 'All topics'}</span>
                    </button>
                  )}
                  <p className="flex min-h-6 items-baseline justify-between gap-2 px-0.5 text-sm font-semibold md:px-2.5 legacy:px-1.5">
                    {level ? (
                      <button
                        type="button"
                        aria-current={id === level.id ? 'page' : undefined}
                        onClick={() => open(level.id)}
                        className="min-w-0 truncate rounded outline-none focus-visible:ring-2 focus-visible:ring-ring not-aria-[current=page]:hover:underline"
                      >
                        {level.title}
                      </button>
                    ) : (
                      <span>All topics</span>
                    )}
                    {topics.length > 0 && (
                      <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                        {topics.length}
                        {nextOffset !== null && '+'}
                      </span>
                    )}
                  </p>
                </div>
              )}
            </div>
            <ScrollArea label="Knowledge topics list" className="min-h-0 flex-1">
              <div className="pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-4">
                {listError && (
                  <div className="p-4 text-sm">
                    <p role="alert">{listError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      onClick={() => setListAttempt(value => value + 1)}
                    >
                      Retry knowledge topics
                    </Button>
                  </div>
                )}
                {listLoading && !topics.length && (
                  <p role="status" className="p-4 text-xs text-muted-foreground">
                    Loading topics…
                  </p>
                )}
                {!listLoading && !listError && !topics.length && (
                  <p className="p-4 text-xs text-muted-foreground">
                    {search.trim() ? 'No matching topics.' : 'No subtopics here.'}
                  </p>
                )}
                <ul className="space-y-0.5 px-2 legacy:space-y-0 legacy:divide-y legacy:divide-border legacy:px-0">
                  {topics.map(topic => (
                    <li key={topic.id}>
                      <button
                        type="button"
                        aria-label={`Open knowledge topic ${topic.title}`}
                        aria-current={id === topic.id ? 'page' : undefined}
                        onClick={() => open(topic.id)}
                        className={cn(
                          'relative isolate flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left legacy:min-h-16 legacy:rounded-none legacy:px-4 legacy:py-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                          id !== topic.id && 'hover:bg-sidebar-hover legacy:hover:bg-muted/60',
                        )}
                      >
                        {id === topic.id && (
                          <m.span
                            aria-hidden="true"
                            layoutId="knowledge-selection"
                            transition={glide}
                            className="absolute inset-0 -z-10 rounded-lg bg-sidebar-active legacy:rounded-none legacy:bg-muted"
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{topic.title}</span>
                          <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground legacy:mt-1 legacy:block">
                            {topic.snippet ?? topic.summary}
                          </span>
                        </span>
                        {/* It has topics of its own. */}
                        {(topic.hasChildren || legacy) && (
                          <span aria-hidden="true" className="text-muted-foreground">
                            ›
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
                {nextOffset !== null && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="m-4"
                    disabled={listLoading}
                    onClick={() => void loadMoreTopics()}
                  >
                    {listLoading ? 'Loading topics…' : 'Load more topics'}
                  </Button>
                )}
              </div>
            </ScrollArea>
          </aside>
          <article
            aria-label="Knowledge entry"
            className={cn(
              'min-h-0 min-w-0 flex-1 flex-col @min-[38rem]:flex',
              legacy && 'phone-detail-enter',
              id ? 'flex' : 'hidden',
            )}
          >
            <ScrollArea label="Knowledge entry content" className="min-h-0 flex-1">
              <div
                key={selected?.id ?? id ?? 'none'}
                className={cn(
                  pageFade,
                  'max-w-[50.5rem] space-y-5 px-4 py-5 pb-[calc(5rem+env(safe-area-inset-bottom))] md:px-8 md:pb-8 legacy:mx-auto legacy:max-w-none',
                )}
              >
                {legacy && id && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      onNavigate(knowledgePath());
                    }}
                    className={cn(backLink, '@min-[38rem]:hidden')}
                  >
                    <ChevronLeftIcon />
                    Back to knowledge topics
                  </button>
                )}
                {!id && (
                  <Empty className="min-h-[60dvh]">
                    <EmptyHeader>
                      <EmptyMedia>
                        <BookIcon />
                      </EmptyMedia>
                      <EmptyTitle>Pick a topic</EmptyTitle>
                      <EmptyDescription>Choose a topic to review its content and source.</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
                {entryLoading && (
                  <p role="status" className="text-sm text-muted-foreground">
                    Loading knowledge entry…
                  </p>
                )}
                {entryError && (
                  <div>
                    <p role="alert" className="text-sm">
                      {entryError}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => setEntryAttempt(value => value + 1)}
                    >
                      Retry knowledge entry
                    </Button>
                  </div>
                )}
                {selected && (
                  <>
                    {legacy && crumbs}
                    <div>
                      <h3 className="text-xl font-semibold">{selected.title}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">{selected.summary}</p>
                      <p className="mt-2 text-xs text-muted-foreground">Source: {selected.source}</p>
                    </div>
                    <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                      <LinkedText text={selected.text} links={selected.related ?? []} onOpen={open} />
                    </div>
                    {moreError && (
                      <p role="alert" className="text-sm">
                        {moreError}
                      </p>
                    )}
                    {selected.nextOffset !== null && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={moreLoading}
                        onClick={() => void loadMoreEntry()}
                      >
                        {moreLoading ? 'Loading knowledge…' : 'Load more knowledge'}
                      </Button>
                    )}
                    {/* On a phone the list is a page of its own: a topic's subtopics follow it here. */}
                    {selected.hasChildren && topics.length > 0 && !search.trim() && (
                      <TopicLinks label="Subtopics" topics={topics} className="@min-[38rem]:hidden" onOpen={open}>
                        {nextOffset !== null && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="mt-3 min-h-11"
                            disabled={listLoading}
                            onClick={() => void loadMoreTopics()}
                          >
                            {listLoading ? 'Loading topics…' : 'Load more topics'}
                          </Button>
                        )}
                      </TopicLinks>
                    )}
                    {(selected.related ?? []).length > 0 && (
                      <TopicLinks
                        label="Related knowledge"
                        title="Related"
                        topics={selected.related ?? []}
                        onOpen={open}
                      />
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </article>
        </div>
      </div>
    </section>
  );
}

/** Topics to go on to, under an entry. */
function TopicLinks({
  label,
  title = label,
  topics,
  className,
  onOpen,
  children,
}: {
  label: string;
  title?: string;
  topics: { id: string; title: string; summary: string }[];
  className?: string;
  onOpen: (id: string) => void;
  children?: ReactNode;
}) {
  return (
    <nav aria-label={label} className={cn('border-t border-border pt-4', className)}>
      <h4 className="mb-2 text-xs font-medium text-muted-foreground legacy:uppercase legacy:tracking-wide">{title}</h4>
      <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card legacy:rounded-lg legacy:bg-transparent">
        {topics.map(link => (
          <li key={link.id}>
            <button
              type="button"
              onClick={() => onOpen(link.id)}
              className="flex w-full cursor-pointer flex-col items-start gap-0.5 px-3 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring legacy:hover:bg-muted/60"
            >
              <span className="text-sm font-medium">{link.title}</span>
              <span className="line-clamp-1 text-xs text-muted-foreground">
                <span className="font-mono">{link.id}</span> · {link.summary}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {children}
    </nav>
  );
}

/** Entry text with the IDs of linked entries (for example practices/waiting) as links to them. */
function LinkedText({
  text,
  links,
  onOpen,
}: {
  text: string;
  links: { id: string; title: string }[];
  onOpen: (id: string) => void;
}) {
  const known = new Map(links.map(link => [link.id, link.title]));
  const parts = text.split(/([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+)/g);
  return parts.map((part, index) =>
    known.has(part) ? (
      <button
        key={index}
        type="button"
        title={known.get(part)}
        onClick={() => onOpen(part)}
        className="cursor-pointer rounded font-mono text-[0.92em] text-link underline decoration-link/40 legacy:text-live legacy:decoration-live/40 underline-offset-2 outline-none hover:decoration-link legacy:hover:decoration-live focus-visible:ring-2 focus-visible:ring-ring"
      >
        {part}
      </button>
    ) : (
      part
    ),
  );
}
