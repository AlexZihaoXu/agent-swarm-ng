import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueries, useQueryClient, type Query } from '@tanstack/react-query';
import { inLane } from './computer-file-lane';
import { listComputerFiles, type ComputerFile } from './computer-files';
import { matches, wantedFolders, type Folder } from './file-tree';

/**
 * Every folder in sight is listed again this often while the page is visible, so files an agent adds, removes or grows
 * show up by themselves; a folder past the scan limit (slow to list) less often. With many folders open each waits
 * longer: about one listing a second at most, whatever is open.
 */
const REFRESH_MS = 4000;
const REFRESH_LARGE_MS = 15_000;
const EACH_MS = 1000;
/** A filter that asks the computer waits for a pause in typing. */
const TYPING_MS = 250;

interface Listing extends Folder {
  path: string;
  /** Pages of 200 these entries came in. */
  pages: number;
}
const NO_PAGES: ReadonlyMap<string, number> = new Map();

/**
 * The folders of a computer's file tree, each listed when it first comes into sight and then kept up to date. A failed
 * refresh keeps what is shown (the next one tries again); only a folder that was never listed has an error.
 */
export function useComputerTree({
  computerId,
  root,
  open,
  opened,
  filter,
  enabled,
  only,
}: {
  computerId: string;
  root: string;
  open: ReadonlySet<string>;
  /** Folders opened by hand while filtering. */
  opened: ReadonlyMap<string, boolean>;
  filter: string;
  enabled: boolean;
  /** The one folder to keep up to date while the tree itself is out of sight. */
  only: string | null;
}) {
  const client = useQueryClient();
  const keyOf = (path: string) => ['computer-files', computerId, 'list', path];
  const cached = (path: string) => client.getQueryData<Listing>(keyOf(path));
  const [pages, setPages] = useState(NO_PAGES);
  const asked = useRef(pages);
  asked.current = pages;

  // What was loaded before stays in the filter's reach, also in folders that are closed again.
  const wanted = wantedFolders(
    root,
    { get: cached } as ReadonlyMap<string, Folder>,
    path => open.has(path) || (filter !== '' && (opened.get(path) === true || cached(path) !== undefined)),
  );
  const every = Math.max(REFRESH_MS, wanted.length * EACH_MS);
  const refetchInterval = (query: Query<Listing, Error, Listing, string[]>) =>
    query.state.data?.partial ? Math.max(REFRESH_LARGE_MS, every) : every;
  const list = (path: string, offset: number, name: string, signal: AbortSignal) =>
    inLane(computerId, !cached(path) || offset > 0 || name !== '', signal, () =>
      listComputerFiles(computerId, path, offset, name, signal),
    );
  const results = useQueries({
    queries: wanted.map(path => ({
      queryKey: keyOf(path),
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Listing> => {
        const entries = new Map<string, ComputerFile>();
        let next: number | null = 0,
          count = 0,
          partial = false,
          real = path;
        while (next !== null && count < (asked.current.get(path) ?? 1)) {
          const page = await list(path, next, '', signal);
          // Files can come and go between two pages: one that moved to the next page is not shown twice.
          for (const entry of page.entries) entries.set(entry.path, entry);
          partial ||= page.truncated;
          real = page.path;
          next = page.nextOffset;
          count++;
        }
        return { path: real, entries: [...entries.values()], more: next !== null, partial, pages: count };
      },
      enabled: enabled && (only === null || only === path),
      retry: false,
      // Hidden pages do not poll (React Query's default); coming back refreshes at once.
      refetchInterval,
      refetchOnWindowFocus: true,
    })),
  });

  // Folders with more entries than are loaded are filtered by the computer.
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSettled(filter), TYPING_MS);
    return () => clearTimeout(timer);
  }, [filter]);
  const long = filter && settled === filter ? wanted.filter(path => cached(path)?.more) : [];
  const finds = useQueries({
    queries: long.map(path => ({
      queryKey: [...keyOf(path), 'find', filter],
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Listing> => {
        const page = await list(path, 0, filter, signal);
        return { path, entries: page.entries, more: page.nextOffset !== null, partial: page.truncated, pages: 1 };
      },
      enabled: enabled && only === null,
      retry: false,
      refetchInterval,
    })),
  });

  const data = results.map(result => result.data);
  const found = finds.map(result => result.data);
  const failed = results.map(result => (result.isLoadingError ? result.error.message : ''));
  // Equal answers stay the same objects (React Query), so these change only when something in them does.
  const folders = useKept([wanted.join('\n'), filter, ...data, ...found], () => {
    const map = new Map<string, Listing>();
    wanted.forEach((path, index) => {
      const own = data[index];
      if (!own) return;
      const known = new Set(own.entries.map(entry => entry.path));
      const extra = found[long.indexOf(path)]?.entries.filter(
        entry => matches(entry.name, filter) && !known.has(entry.path),
      );
      map.set(path, extra?.length ? { ...own, entries: [...own.entries, ...extra] } : own);
    });
    return map;
  });
  const errors = useKept([wanted.join('\n'), ...failed], () => {
    const map = new Map<string, string>();
    wanted.forEach((path, index) => failed[index] && map.set(path, failed[index]!));
    return map;
  });

  const refresh = useCallback(
    (path?: string) =>
      void client.invalidateQueries({ queryKey: ['computer-files', computerId, 'list', ...(path ? [path] : [])] }),
    [client, computerId],
  );
  const showMore = (path: string) => {
    const next = new Map(asked.current).set(path, (cached(path)?.pages ?? 1) + 1);
    asked.current = next;
    setPages(next);
    refresh(path);
  };
  const top = results[0]!;
  return {
    folders,
    errors,
    rootError: top.isLoadingError ? top.error.message : null,
    /** The computer is still looking through the longer folders. */
    searching: filter !== '' && (settled !== filter || finds.some(result => result.isPending)),
    /** The next pages of this folder were asked for and are not here yet. */
    growing: (path: string) => {
      const known = folders.get(path);
      return !!known?.more && (pages.get(path) ?? 1) > known.pages;
    },
    showMore,
    refresh,
  };
}

/** Made again only when one of `parts` changes (useMemo with as many parts as there are folders). */
function useKept<T>(parts: unknown[], make: () => T): T {
  const kept = useRef<{ parts: unknown[]; value: T } | null>(null);
  const was = kept.current?.parts;
  if (!was || was.length !== parts.length || parts.some((part, index) => part !== was[index]))
    kept.current = { parts, value: make() };
  return kept.current!.value;
}
