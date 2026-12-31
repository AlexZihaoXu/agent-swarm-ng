// The folder tree of the computer file browser, after home-inference-cluster-v1's file panel (MIT, Copyright (c) 2026
// Alex Xu). It draws the rows it is given (lib/file-tree.ts) and says what was chosen; it loads nothing itself.

import {
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { ChevronLeftIcon, DownloadIcon } from '@/components/ui/icons';
import { FileKindIcon } from '@/components/ui/file-icon';
import { fileSize } from '@/lib/computer-files';
import { isEntry, moveOf, pieces, typedTo, type ActionRow, type EntryRow, type Row } from '@/lib/file-tree';
import './file-tree.css';

export interface TreeActions {
  openFile: (row: EntryRow) => void;
  toggle: (path: string) => void;
  /** The next page of a long folder. */
  showMore: (folder: string) => void;
  retry: (folder: string) => void;
  download: (row: EntryRow) => void;
}
export interface TreeHandle {
  /** Focuses the row of this path (else the one Tab goes to) and brings it into view. */
  focus: (path?: string) => void;
  /** Brings the row of this path into view. */
  reveal: (path: string) => void;
}

/** Letters typed within this time belong together. */
const TYPED_MS = 700;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const isStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function FileTree({
  label,
  rows,
  file,
  drop,
  menu,
  filter,
  growing,
  actions,
  onLeaveTop,
  ref,
}: {
  label: string;
  rows: readonly Row[];
  /** The open file. */
  file: string | null;
  /** The folder dragged files would go into. */
  drop: string | null;
  /** The row whose menu is open. */
  menu: string | null;
  filter: string;
  growing: (folder: string) => boolean;
  actions: TreeActions;
  /** ↑ on the first row. */
  onLeaveTop: () => void;
  ref?: Ref<TreeHandle>;
}) {
  const area = useRef<HTMLDivElement>(null);
  const latest = useRef(actions);
  latest.current = actions;
  const [last, setLast] = useState<{ key: string; index: number } | null>(null);
  /** The focus is in the tree, or was on a row that is gone now; `goes`: it is on its way to another one. */
  const focused = useRef(false);
  const goes = useRef(false);
  const typed = useRef({ text: '', at: 0 });

  // The row Tab goes to: where one was (or what took its place), else the open file, else the first.
  const stops = rows.filter(row => row.kind !== 'note');
  const has = (key: string | null | undefined) => key != null && stops.some(row => row.key === key);
  const at = has(last?.key)
    ? last!.key
    : focused.current && last
      ? stops[Math.min(last.index, stops.length - 1)]?.key
      : has(file)
        ? file!
        : stops[0]?.key;
  const rowOf = useCallback(
    (key: string) => area.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null,
    [],
  );
  const go = (key: string) => {
    goes.current = true;
    setLast({ key, index: stops.findIndex(row => row.key === key) });
  };
  useLayoutEffect(() => {
    const lost = focused.current && !area.current?.contains(document.activeElement);
    if ((!goes.current && !lost) || !at) return;
    goes.current = false;
    const row = rowOf(at);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  });
  useImperativeHandle(ref, () => ({
    focus: path => {
      const key = has(path) ? path! : at;
      if (key) go(key);
    },
    reveal: path => rowOf(path)?.scrollIntoView({ block: 'nearest' }),
  }));
  useGlide(area, rows, filter);

  const choose = useCallback((row: EntryRow | ActionRow) => {
    if (row.kind === 'folder') latest.current.toggle(row.path);
    else if (row.kind === 'file') latest.current.openFile(row);
    else if (row.kind === 'more') latest.current.showMore(row.folder);
    else if (row.kind === 'error') latest.current.retry(row.folder);
  }, []);
  const download = useCallback((row: EntryRow) => latest.current.download(row), []);

  const press = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !at) return;
    // The download button of a row is its own control.
    if ((event.target as Element).closest('button')) return;
    const row = stops.find(other => other.key === at)!;
    const { key } = event;
    if (key === 'Enter' || (key === ' ' && event.timeStamp - typed.current.at > TYPED_MS)) {
      event.preventDefault();
      choose(row as EntryRow | ActionRow);
      return;
    }
    if (key === 'ArrowUp' && stops[0] === row) {
      event.preventDefault();
      onLeaveTop();
      return;
    }
    if (key.startsWith('Arrow') || key === 'Home' || key === 'End') {
      event.preventDefault();
      const move = moveOf(rows, at, key);
      if (move && 'to' in move) go(move.to);
      else if (move) latest.current.toggle(move.toggle);
      return;
    }
    if (key.length !== 1) return;
    event.preventDefault();
    const text = event.timeStamp - typed.current.at < TYPED_MS ? typed.current.text + key : key;
    typed.current = { text, at: event.timeStamp };
    const to = typedTo(rows, at, text);
    if (to) go(to);
  };

  return (
    <div
      ref={area}
      role="tree"
      aria-label={label}
      className="file-tree"
      onKeyDown={press}
      onFocus={event => {
        focused.current = true;
        const key = (event.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key;
        if (key && key !== last?.key) setLast({ key, index: stops.findIndex(row => row.key === key) });
      }}
      onBlur={() => (focused.current = false)}
    >
      {rows.map(row =>
        row.kind === 'note' ? (
          <p key={row.key} role="none" data-key={row.key} className="file-tree-note" style={depthOf(row)}>
            <Guides depth={row.depth} />
            {row.text}
          </p>
        ) : isEntry(row) ? (
          <EntryLine
            key={row.key}
            row={row}
            tab={row.key === at}
            on={row.path === file}
            drop={row.path === drop}
            menu={row.path === menu}
            filter={filter}
            onChoose={choose}
            onDownload={download}
          />
        ) : (
          <div
            key={row.key}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-selected={false}
            aria-busy={growing(row.folder) || undefined}
            tabIndex={row.key === at ? 0 : -1}
            data-key={row.key}
            data-kind={row.kind}
            className="file-tree-row"
            style={depthOf(row)}
            onClick={() => choose(row)}
          >
            <Guides depth={row.depth} />
            <span className="file-tree-name">
              {row.kind === 'error' ? (
                <>
                  {row.text} <u>Retry</u>
                </>
              ) : growing(row.folder) ? (
                'Loading…'
              ) : (
                row.text
              )}
            </span>
          </div>
        ),
      )}
    </div>
  );
}

const depthOf = (row: { depth: number }) => ({ '--depth': row.depth }) as CSSProperties;
const Guides = ({ depth }: { depth: number }) =>
  depth > 0 ? <span aria-hidden="true" className="file-tree-guides" /> : null;

const EntryLine = memo(
  function EntryLine({
    tab,
    on,
    drop,
    menu,
    filter,
    onChoose,
    onDownload,
    row,
  }: {
    row: EntryRow;
    tab: boolean;
    on: boolean;
    drop: boolean;
    menu: boolean;
    filter: string;
    onChoose: (row: EntryRow) => void;
    onDownload: (row: EntryRow) => void;
  }) {
    const { entry, kind, path } = row;
    const [before, hit, after] = pieces(entry.name, filter);
    const changed = entry.modifiedAt === null ? '' : `\nModified ${new Date(entry.modifiedAt).toLocaleString()}`;
    return (
      <div
        role="treeitem"
        aria-level={row.depth + 1}
        aria-setsize={row.of}
        aria-posinset={row.at}
        aria-expanded={kind === 'folder' ? row.open : undefined}
        aria-selected={on}
        aria-disabled={kind === 'other' || undefined}
        aria-busy={row.waits || undefined}
        aria-label={entry.name}
        tabIndex={tab ? 0 : -1}
        title={`${path}${kind === 'file' ? `\n${fileSize(entry.size)}` : ''}${changed}`}
        data-key={path}
        data-path={path}
        data-kind={kind}
        data-on={on || undefined}
        data-drop={drop || undefined}
        data-menu={menu || undefined}
        className="file-tree-row group/row"
        style={depthOf(row)}
        onClick={() => onChoose(row)}
      >
        <Guides depth={row.depth} />
        {kind === 'folder' ? <ChevronLeftIcon className="file-tree-chevron" /> : <span className="file-tree-chevron" />}
        <FileKindIcon
          name={entry.name}
          folder={kind === 'folder' ? (row.open ? 'open' : 'closed') : undefined}
          className="file-tree-glyph"
        />
        <span className="file-tree-name">
          {before}
          {hit && <mark>{hit}</mark>}
          {after}
          {entry.isSymlink ? ' ↗' : ''}
        </span>
        {row.waits && <span className="file-tree-waits">Loading…</span>}
        {kind === 'file' && (
          <>
            <span className="file-tree-size">{fileSize(entry.size)}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Download ${entry.name}`}
              title={`Download ${entry.name}`}
              className="file-tree-download"
              onClick={event => {
                event.stopPropagation();
                onDownload(row);
              }}
            >
              <DownloadIcon className="size-3.5" />
            </button>
          </>
        )}
      </div>
    );
  },
  // The rows are worked out anew each time, but an unchanged file keeps its `entry`.
  ({ row: before, ...was }, { row, ...now }) =>
    (Object.keys(now) as (keyof typeof now)[]).every(key => was[key] === now[key]) &&
    (Object.keys(row) as (keyof EntryRow)[]).every(key => before[key] === row[key]),
);

/** Rows that move glide to their new place and new ones fade in, so opening a folder or a new file is seen. */
function useGlide(area: { current: HTMLDivElement | null }, rows: readonly Row[], filter: string) {
  const was = useRef<{ order: string; filter: string; tops: Map<string, number> } | null>(null);
  useLayoutEffect(() => {
    const order = rows.map(row => row.key).join('\n');
    const before = was.current;
    if (!area.current || (before?.order === order && before.filter === filter)) return;
    const lines = [...area.current.querySelectorAll<HTMLElement>('[data-key]')];
    const tops = new Map(lines.map(line => [line.dataset.key!, line.offsetTop]));
    was.current = { order, filter, tops };
    // Not while someone types a filter, nor when another folder is the top.
    if (!before?.tops.size || before.filter !== filter || isStill()) return;
    if (!lines.some(line => before.tops.has(line.dataset.key!))) return;
    const box = area.current.closest('[data-radix-scroll-area-viewport]');
    const from = (box?.scrollTop ?? 0) - 60,
      to = from + (box?.clientHeight ?? innerHeight) + 120;
    const duration = tops.size < before.tops.size ? 130 : 200;
    for (const line of lines) {
      const top = tops.get(line.dataset.key!)!;
      const old = before.tops.get(line.dataset.key!);
      if (top < from || top > to) continue;
      if (old === undefined)
        line.animate([{ opacity: 0, translate: '0 -4px' }, { opacity: 1 }], { duration, easing: EASE });
      else if (old !== top)
        line.animate([{ translate: `0 ${Math.max(-600, Math.min(600, old - top))}px` }, {}], {
          duration,
          easing: EASE,
        });
    }
  });
}
