// The computer file browser's tree, worked out: its rows, what a filter leaves of them, and where a key goes. No React
// here, so it can be tested. After home-inference-cluster-v1's file panel (MIT, Copyright (c) 2026 Alex Xu).

import type { ComputerFile } from './computer-files';

/** What is known of a folder. */
export interface Folder {
  entries: readonly ComputerFile[];
  /** There are more entries than these. */
  more: boolean;
  /** It is past the scan limit, so even all of its pages are not everything. */
  partial: boolean;
}
export type Folders = ReadonlyMap<string, Folder>;

type Place = { key: string; depth: number };
export type EntryRow = Place & {
  kind: 'folder' | 'file' | 'other';
  path: string;
  entry: ComputerFile;
  open: boolean;
  /** Opened, but what is in it is not here yet. */
  waits: boolean;
  /** Its place among its siblings, from 1, and how many they are. */
  at: number;
  of: number;
};
export type ActionRow = Place & { kind: 'more' | 'error'; folder: string; text: string };
export type NoteRow = Place & { kind: 'note'; text: string };
export type Row = EntryRow | ActionRow | NoteRow;
export const isEntry = (row: Row): row is EntryRow =>
  row.kind === 'folder' || row.kind === 'file' || row.kind === 'other';

export const parentOf = (path: string): string | null =>
  path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/';
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1) || '/';
export const isInside = (folder: string, path: string) =>
  path !== folder && path.startsWith(folder === '/' ? '/' : `${folder}/`);
/** The folders between `root` and `path` (neither included), outermost first; none when it is not in there. */
export function between(root: string, path: string): string[] {
  const out: string[] = [];
  if (isInside(root, path)) for (let at = parentOf(path); at && at !== root; at = parentOf(at)) out.unshift(at);
  return out;
}

/** The server's own folder filter: part of the name, whatever its case. */
export const matches = (name: string, filter: string) => name.toLowerCase().includes(filter.toLowerCase());
/** A name around the part the filter found. */
export function pieces(name: string, filter: string): [string, string, string] {
  const at = filter ? name.toLowerCase().indexOf(filter.toLowerCase()) : -1;
  return at < 0
    ? [name, '', '']
    : [name.slice(0, at), name.slice(at, at + filter.length), name.slice(at + filter.length)];
}

export const PARTIAL = 'This folder exceeds the scan limit, so this is only part of it.';

interface Tree {
  root: string;
  folders: Folders;
  open: ReadonlySet<string>;
  /** Folders that could not be listed, and why. */
  errors?: ReadonlyMap<string, string>;
  /** Only what has this in its name, and the folders that is in. */
  filter?: string;
  /** Folders opened or closed by hand while filtering. */
  turned?: ReadonlyMap<string, boolean>;
}

/** Everything shown below `root`, from top to bottom. */
export function rowsOf({ root, folders, open, errors, filter = '', turned }: Tree): Row[] {
  const out: Row[] = [];
  const found = new Map<string, boolean>();
  /** Something loaded in this folder has the filter in its name. */
  const finds = (path: string): boolean => {
    let known = found.get(path);
    if (known === undefined) {
      known = !!folders
        .get(path)
        ?.entries.some(entry => matches(entry.name, filter) || (entry.type === 'directory' && finds(entry.path)));
      found.set(path, known);
    }
    return known;
  };
  const into = (folder: string, depth: number, all: boolean) => {
    const { entries, more, partial } = folders.get(folder)!;
    const shown = all
      ? entries
      : entries.filter(entry => matches(entry.name, filter) || (entry.type === 'directory' && finds(entry.path)));
    if (partial) out.push({ kind: 'note', key: `note:${folder}`, depth, text: PARTIAL });
    if (!entries.length && all && folder !== root)
      out.push({ kind: 'note', key: `empty:${folder}`, depth, text: 'Empty folder' });
    const of = shown.length + (more && all ? 1 : 0);
    shown.forEach((entry, index) => {
      const { path } = entry;
      const row = { key: path, path, entry, depth, at: index + 1, of };
      if (entry.type !== 'directory') {
        out.push({ ...row, kind: entry.type === 'file' ? 'file' : 'other', open: false, waits: false });
        return;
      }
      const inside = !all && finds(path);
      const isOpen = all ? open.has(path) : (turned?.get(path) ?? inside);
      const error = errors?.get(path);
      const known = folders.has(path);
      out.push({ ...row, kind: 'folder', open: isOpen, waits: isOpen && !known && error === undefined });
      if (!isOpen) return;
      // A folder that was found by its own name and opened by hand shows everything in it.
      if (known) into(path, depth + 1, all || (matches(entry.name, filter) && turned?.get(path) === true));
      else if (error !== undefined)
        out.push({ kind: 'error', key: `error:${path}`, folder: path, depth: depth + 1, text: error });
    });
    if (more && all)
      out.push({
        kind: 'more',
        key: `more:${folder}`,
        folder,
        depth,
        text: `Show more (${entries.length.toLocaleString('en-US')} shown)`,
      });
  };
  if (folders.has(root)) into(root, 0, !filter);
  return out;
}

/** The folders whose contents are in sight, so worth listing; ones that are gone from their own folder are not. */
export function wantedFolders(root: string, folders: Folders, wants: (path: string) => boolean): string[] {
  const out: string[] = [];
  const into = (path: string) => {
    out.push(path);
    for (const entry of folders.get(path)?.entries ?? [])
      if (entry.type === 'directory' && wants(entry.path)) into(entry.path);
  };
  into(root);
  return out;
}

/** Opening a folder that holds nothing but one folder goes on to that one. */
export function onlyFolder(folder: Folder | undefined): string | null {
  const [only, second] = folder?.entries ?? [];
  return only && !second && !folder!.more && only.type === 'directory' ? only.path : null;
}

/** What an arrow, Home or End does at the row `key`: go to another row, or open or close this folder. */
export function moveOf(rows: readonly Row[], key: string, pressed: string): { to: string } | { toggle: string } | null {
  const all = rows.filter(row => row.kind !== 'note');
  const index = all.findIndex(row => row.key === key);
  const row = all[index];
  if (!row) return null;
  const to = (target: Row | undefined) => (target && target !== row ? { to: target.key } : null);
  switch (pressed) {
    case 'ArrowDown':
      return to(all[index + 1]);
    case 'ArrowUp':
      return to(all[index - 1]);
    case 'Home':
      return to(all[0]);
    case 'End':
      return to(all.at(-1));
    case 'ArrowRight': {
      if (row.kind !== 'folder') return null;
      if (!row.open) return { toggle: row.path };
      const next = all[index + 1];
      return next && next.depth > row.depth ? to(next) : null;
    }
    case 'ArrowLeft':
      if (row.kind === 'folder' && row.open) return { toggle: row.path };
      return to(
        all
          .slice(0, index)
          .reverse()
          .find(other => other.depth < row.depth),
      );
    default:
      return null;
  }
}

/** Letters typed one after another go to the next row that begins with them; one letter again and again goes on. */
export function typedTo(rows: readonly Row[], key: string, typed: string): string | null {
  const all = rows.filter(isEntry);
  const again = typed.length > 1 && [...typed].every(letter => letter === typed[0]);
  const begin = (again ? typed[0]! : typed).toLowerCase();
  // With more letters the row one is on may still be the one.
  const from =
    Math.max(
      0,
      all.findIndex(row => row.key === key),
    ) + (typed.length === 1 || again ? 1 : 0);
  for (let step = 0; step < all.length; step++) {
    const row = all[(from + step) % all.length]!;
    if (row.entry.name.toLowerCase().startsWith(begin)) return row.key;
  }
  return null;
}
