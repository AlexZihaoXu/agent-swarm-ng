import { describe, expect, it } from 'vitest';
import type { ComputerFile } from './computer-files';
import {
  between,
  isEntry,
  moveOf,
  onlyFolder,
  parentOf,
  pieces,
  rowsOf,
  typedTo,
  wantedFolders,
  type Folder,
  type Row,
} from './file-tree';

const folder = (at: string, names: string[], extra: Partial<Folder> = {}): [string, Folder] => [
  at,
  {
    more: false,
    partial: false,
    entries: names.map((name): ComputerFile => ({
      name: name.replace(/\/$/, ''),
      path: `${at === '/' ? '' : at}/${name.replace(/\/$/, '')}`,
      type: name.endsWith('/') ? 'directory' : 'file',
      size: name.endsWith('/') ? null : 1,
      modifiedAt: 0,
      isSymlink: false,
    })),
    ...extra,
  },
];
const folders = new Map([
  folder('/home', ['docs/', 'src/', 'README.md', 'run.sh']),
  folder('/home/src', ['lib/', 'main.ts']),
  folder('/home/src/lib', ['read.ts']),
]);
const all = new Set(['/home/src', '/home/src/lib']);
const show = (rows: Row[]) =>
  rows.map(row => '  '.repeat(row.depth) + (isEntry(row) ? row.entry.name + (row.open ? ' v' : '') : row.text));

describe('rowsOf', () => {
  it('shows what is in the open folders, below them', () => {
    const rows = rowsOf({ root: '/home', folders, open: all });
    expect(show(rows)).toEqual(['docs', 'src v', '  lib v', '    read.ts', '  main.ts', 'README.md', 'run.sh']);
    expect(rows[1]).toMatchObject({ kind: 'folder', at: 2, of: 4 });
  });
  it('says what is loading, empty, unreadable, cut off or only partly scanned', () => {
    const known = new Map([folder('/', ['a/', 'b/', 'c/'], { more: true, partial: true }), folder('/b', [])]);
    const rows = rowsOf({
      root: '/',
      folders: known,
      open: new Set(['/a', '/b', '/c']),
      errors: new Map([['/c', 'No permission.']]),
    });
    expect(rows.map(row => row.kind)).toEqual(['note', 'folder', 'folder', 'note', 'folder', 'error', 'more']);
    expect(rows[1]).toMatchObject({ waits: true, of: 4 });
    expect(rows[4]).toMatchObject({ waits: false });
    expect(show(rows).at(-1)).toBe('Show more (3 shown)');
  });
  it('filters to matching names and the folders they are in, open or not', () => {
    const tree = { root: '/home', folders, open: new Set<string>() };
    expect(show(rowsOf({ ...tree, filter: 'READ' }))).toEqual(['src v', '  lib v', '    read.ts', 'README.md']);
    expect(show(rowsOf({ ...tree, filter: 'read', turned: new Map([['/home/src', false]]) }))).toEqual([
      'src',
      'README.md',
    ]);
    // A folder found by its own name stays closed, and shows everything once it is opened.
    expect(show(rowsOf({ ...tree, filter: 'src' }))).toEqual(['src']);
    expect(show(rowsOf({ ...tree, filter: 'src', turned: new Map([['/home/src', true]]) }))).toEqual([
      'src v',
      '  lib',
      '  main.ts',
    ]);
    expect(rowsOf({ ...tree, filter: 'nothing' })).toEqual([]);
  });
});

it('lists only folders in sight, and none that are gone', () => {
  const wants = (path: string) => [...all, '/home/gone', '/home/docs/old'].includes(path);
  expect(wantedFolders('/home', folders, wants)).toEqual(['/home', '/home/src', '/home/src/lib']);
  expect(wantedFolders('/home', new Map(), wants)).toEqual(['/home']);
});

it('goes on through folders that hold only a folder', () => {
  expect(onlyFolder(folder('/a', ['b/'])[1])).toBe('/a/b');
  expect(onlyFolder(folder('/a', ['b/', 'c'])[1])).toBeNull();
  expect(onlyFolder(folder('/a', ['b'])[1])).toBeNull();
  expect(onlyFolder(undefined)).toBeNull();
});

it('moves with the arrows, Home and End', () => {
  const rows = rowsOf({ root: '/home', folders, open: all });
  const press = (key: string, pressed: string) => moveOf(rows, key, pressed);
  expect(press('/home/docs', 'ArrowUp')).toBeNull();
  expect(press('/home/docs', 'ArrowDown')).toEqual({ to: '/home/src' });
  expect(press('/home/docs', 'ArrowRight')).toEqual({ toggle: '/home/docs' });
  expect(press('/home/src', 'ArrowRight')).toEqual({ to: '/home/src/lib' });
  expect(press('/home/src', 'ArrowLeft')).toEqual({ toggle: '/home/src' });
  expect(press('/home/src/lib/read.ts', 'ArrowLeft')).toEqual({ to: '/home/src/lib' });
  expect(press('/home/README.md', 'ArrowLeft')).toBeNull();
  expect(press('/home/src', 'Home')).toEqual({ to: '/home/docs' });
  expect(press('/home/src', 'End')).toEqual({ to: '/home/run.sh' });
});

it('finds names by typing their beginning', () => {
  const rows = rowsOf({ root: '/home', folders, open: all });
  expect(typedTo(rows, '/home/docs', 'r')).toBe('/home/src/lib/read.ts');
  expect(typedTo(rows, '/home/src/lib/read.ts', 'rr')).toBe('/home/README.md');
  expect(typedTo(rows, '/home/README.md', 'ru')).toBe('/home/run.sh');
  expect(typedTo(rows, '/home/docs', 'zz')).toBeNull();
});

it('knows where a path is', () => {
  expect(parentOf('/')).toBeNull();
  expect(parentOf('/a')).toBe('/');
  expect(between('/', '/a/b/c')).toEqual(['/a', '/a/b']);
  expect(between('/a', '/a/b/c')).toEqual(['/a/b']);
  expect(between('/a', '/ab/c')).toEqual([]);
  expect(pieces('README.md', 'adm')).toEqual(['RE', 'ADM', 'E.md']);
});
