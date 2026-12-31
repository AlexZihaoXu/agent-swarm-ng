import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { BorderedBreadcrumb } from '@/components/ui/bordered-breadcrumb';
import { ScrollArea } from '@/components/ui/scroll-area';
import { dialogOverlay } from '@/lib/styles';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { FolderIcon, UploadIcon } from '@/components/ui/icons';
import { FileKindIcon } from '@/components/ui/file-icon';
import { downloadComputerFile, fileBreadcrumbs, type ComputerFile } from '@/lib/computer-files';
import { droppedFiles } from '@/lib/computer-uploads';
import { between, isEntry, isInside, onlyFolder, parentOf, rowsOf } from '@/lib/file-tree';
import { useComputerTree } from '@/lib/use-computer-tree';
import { useTouchHold } from '@/lib/use-touch-hold';
import type { Computer } from './computer-card';
import { ComputerFileView } from './computer-file-view';
import { menuItem, menuSurface } from './computer-styles';
import { plural, useDropZone } from './file-drop-zone';
import { FileTree, type TreeHandle } from './file-tree';
import { PanelResizeHandle, usePanelWidth } from './panel-resize';
import { UploadList, useComputerUploads } from './computer-uploads';

// Agents keep their work in the home folder (the Desktop and its projects), so the browser opens there.
const home = '/home/agent';
const TREE_WIDTH = { min: 220, max: 520, initial: 300 };
/** A closed folder that dragged files stay over opens after this long. */
const HOVER_OPENS_MS = 800;
/** The open file's way out on a phone (file-tree.css). */
const SLIDE_OUT_MS = 130;
const inputClass =
  'h-10 min-w-0 rounded-lg border border-input bg-field px-3 text-base legacy:rounded-md outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring sm:h-9 sm:text-[13px]';

/** Where one was on each computer, for as long as the dashboard stays open. */
interface Place {
  /** The folder at the top of the tree. */
  root: string;
  open: ReadonlySet<string>;
  file: ComputerFile | null;
  /** The folder last chosen, or the one of the file last opened: uploads go there. */
  spot: string;
}
const START: Place = { root: home, open: new Set(), file: null, spot: home };
const places = new Map<string, Place>();
const scrolled = new Map<string, number>();
/** For reading, not for asking: the home folder as people write it. */
const short = (path: string) =>
  path === home ? 'the home folder' : isInside(home, path) ? `~${path.slice(home.length)}` : path;
const plus = (open: ReadonlySet<string>, paths: readonly string[]) =>
  paths.every(path => open.has(path)) ? open : new Set([...open, ...paths]);

const roomy = '(min-width: 40rem)';
const useRoomy = () =>
  useSyncExternalStore(
    changed => {
      const query = window.matchMedia(roomy);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => window.matchMedia(roomy).matches,
  );

/**
 * A computer's files: a folder tree with the open file beside it, or, with little room, the file over the tree. After
 * the file panel of home-inference-cluster-v1 (MIT, Copyright (c) 2026 Alex Xu), in a Kibo dialog-standard-3 container.
 */
export function ComputerFileBrowser({
  computer,
  open,
  connected,
  onOpenChange,
}: {
  computer: Computer;
  open: boolean;
  connected: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { id } = computer;
  const client = useQueryClient();
  const [place, setPlace] = useState(() => places.get(id) ?? START);
  useEffect(() => void places.set(id, place), [id, place]);
  const { root, file } = place;
  const available = connected && computer.state === 'running';

  // ---- the room ----
  const both = useRoomy();
  const panel = usePanelWidth('computer-files', TREE_WIDTH);
  /** With little room: the file is in front of the tree. */
  const [front, setFront] = useState(false);
  const inFront = !both && front && file !== null;
  // What slid out of sight is gone a moment later: a video does not play on behind the tree.
  const [shows, setShows] = useState(false);
  useEffect(() => {
    if (inFront) return setShows(true);
    const timer = setTimeout(() => setShows(false), SLIDE_OUT_MS);
    return () => clearTimeout(timer);
  }, [inFront]);

  // ---- the tree ----
  const [query, setQuery] = useState('');
  const filter = query.trim();
  /** Folders opened or closed by hand in what the filter found. */
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(new Map());
  const { folders, errors, rootError, searching, growing, showMore, refresh } = useComputerTree({
    computerId: id,
    root,
    open: place.open,
    opened: turned,
    filter,
    enabled: open && available,
    only: inFront ? (parentOf(file!.path) ?? '/') : null,
  });
  const rows = useMemo(
    () => rowsOf({ root, folders, open: place.open, errors, filter, turned }),
    [root, folders, place.open, errors, filter, turned],
  );
  const tree = useRef<TreeHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const loaded = folders.has(root);

  const search = (text: string) => {
    setQuery(text);
    setTurned(new Map());
  };
  /** Opened by hand with nothing in it but another folder: that one opens as well. */
  const follows = useRef<string | null>(null);
  useEffect(() => {
    const path = follows.current;
    if (path === null || !folders.has(path)) return;
    const next = place.open.has(path) ? onlyFolder(folders.get(path)) : null;
    follows.current = next;
    if (next) setPlace(was => ({ ...was, open: plus(was.open, [next]) }));
  }, [folders, place.open]);
  const toggle = (path: string) => {
    const row = rows.find(other => other.key === path);
    const opens = !(row && isEntry(row) && row.open);
    follows.current = opens && !filter ? path : null;
    if (filter) setTurned(was => new Map(was).set(path, opens));
    setPlace(was => {
      const next = new Set(was.open);
      if (opens) next.add(path);
      else if (!filter) next.delete(path);
      return { ...was, open: next, spot: path };
    });
  };
  const openFile = (entry: ComputerFile) => {
    setDownloadError('');
    setPlace(was => ({
      ...was,
      file: entry,
      spot: parentOf(entry.path) ?? '/',
      // Where it is stays in sight when the filter goes.
      open: plus(was.open, between(was.root, entry.path)),
    }));
    setFront(true);
  };
  const back = useCallback(() => setFront(false), []);
  /** Another folder at the top; going up keeps the way down to where one was open. */
  const goTo = (path: string) => {
    setEditingPath(false);
    search('');
    setDownloadError('');
    setDownloadNotice('');
    setFront(false);
    if (path === root) return refresh(root);
    setPlace(was => ({
      ...was,
      root: path,
      spot: path,
      open: isInside(path, was.root) ? plus(was.open, [...between(path, was.root), was.root]) : was.open,
    }));
    scroller.current?.scrollTo({ top: 0 });
  };
  // The computer may know the folder by a plainer path than the one typed.
  const real = folders.get(root) as { path?: string } | undefined;
  useEffect(() => {
    if (real?.path && real.path !== root) setPlace(was => ({ ...was, root: real.path!, spot: real.path! }));
  }, [real, root]);
  // Opened again: as far down as it was.
  useEffect(() => {
    if (open && loaded) scroller.current?.scrollTo({ top: scrolled.get(id) ?? 0 });
  }, [open, loaded, id]);
  // The filter is gone: the open file is in sight again.
  const filtered = useRef(false);
  useEffect(() => {
    if (filtered.current && !filter && file) tree.current?.reveal(file.path);
    filtered.current = filter !== '';
  }, [filter, file]);
  // With little room, what is out of sight has no focus.
  const pane = useRef<HTMLElement>(null);
  const wasFront = useRef(false);
  useEffect(() => {
    if (wasFront.current === inFront) return;
    wasFront.current = inFront;
    if (both) return;
    if (inFront) pane.current?.focus({ preventScroll: true });
    else tree.current?.focus(file?.path);
  }, [inFront, both, file]);
  const inFolder = file ? folders.get(parentOf(file.path) ?? '/') : undefined;
  const now = file && inFolder?.entries.find(entry => entry.path === file.path);

  // ---- another path ----
  const [editingPath, setEditingPath] = useState(false),
    [pathDraft, setPathDraft] = useState(home);
  const pathInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editingPath) {
      pathInput.current?.focus();
      pathInput.current?.select();
    }
  }, [editingPath]);

  // ---- downloads ----
  const [downloading, setDownloading] = useState<string | null>(null),
    [downloadError, setDownloadError] = useState(''),
    [downloadNotice, setDownloadNotice] = useState('');
  const download = useRef<AbortController | null>(null);
  const startDownload = async (entry: ComputerFile) => {
    if (download.current || !available || entry.type !== 'file') return;
    const controller = new AbortController();
    download.current = controller;
    setDownloading(entry.name);
    setDownloadError('');
    setDownloadNotice('');
    try {
      await downloadComputerFile(id, entry, controller.signal);
      if (!controller.signal.aborted) setDownloadNotice(`Download started: ${entry.name}`);
    } catch (error) {
      if (!controller.signal.aborted) setDownloadError(error instanceof Error ? error.message : 'Download failed.');
    } finally {
      if (download.current === controller) {
        download.current = null;
        setDownloading(null);
      }
    }
  };

  // ---- uploads ----
  const uploads = useComputerUploads(id, () => refresh());
  const [confirmClose, setConfirmClose] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const pickedFor = useRef(root);
  // The folder last chosen, or, once that is gone or out of the tree, the nearest one around it that is there.
  const target = useMemo(() => {
    const there = (path: string) =>
      folders.get(parentOf(path) ?? '')?.entries.some(entry => entry.path === path && entry.type === 'directory') ??
      false;
    let at: string | null = place.spot;
    while (at && at !== root && !there(at)) at = parentOf(at);
    return at ?? root;
  }, [place.spot, root, folders]);
  const pickFiles = (into: string) => {
    pickedFor.current = into;
    picker.current?.click();
  };
  const upload = (picked: Parameters<typeof uploads.add>[0], into: string) => {
    uploads.add(picked, into);
    // What arrives is seen.
    if (into !== root)
      setPlace(was => ({ ...was, spot: into, open: plus(was.open, [...between(was.root, into), into]) }));
  };
  /** The folder dragged files are over; null: anywhere else in the browser. */
  const [over, setOver] = useState<string | null>(null);
  const folderAt = (event: DragEvent) => {
    const row = (event.target as Element).closest?.<HTMLElement>('[data-path]');
    return row ? (row.dataset.kind === 'folder' ? row.dataset.path! : (parentOf(row.dataset.path!) ?? '/')) : null;
  };
  const into = over ?? target;
  const drop = useDropZone(
    available
      ? event => {
          const folder = folderAt(event) ?? target;
          setOver(null);
          void droppedFiles(event.dataTransfer).then(
            picked => upload(picked, folder),
            () => setDownloadError('Could not read what was dropped. Try the Upload button.'),
          );
        }
      : undefined,
    dragged => ({
      title: dragged.count ? `Drop ${plural(dragged.count, 'item')} to upload` : 'Drop files to upload',
      note: `Into ${into}. Folders are uploaded with everything in them.`,
    }),
  );
  const dragging = drop.shown !== null;
  useEffect(() => {
    if (!dragging) setOver(null);
  }, [dragging]);
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const overClosed = rows.some(row => row.key === over && row.kind === 'folder' && !row.open);
  useEffect(() => {
    if (!over || !overClosed) return;
    const timer = setTimeout(() => toggleRef.current(over), HOVER_OPENS_MS);
    return () => clearTimeout(timer);
  }, [over, overClosed]);

  // ---- closing ----
  const requestClose = (next: boolean) => {
    if (!next && uploads.active) setConfirmClose(true);
    else onOpenChange(next);
  };
  const { cancelAll } = uploads;
  useEffect(() => {
    if (!open || !available) {
      void client.cancelQueries({ queryKey: ['computer-files', id] });
      download.current?.abort();
      cancelAll();
      setConfirmClose(false);
      setFront(false);
      setEditingPath(false);
      setQuery('');
      setTurned(new Map());
      setDownloading(null);
      setDownloadNotice('');
      setDownloadError('');
    }
    return () => {
      download.current?.abort();
    };
  }, [open, available, id, client, cancelAll]);

  // ---- a row's menu ----
  const [menu, setMenu] = useState<{ path: string; entry: ComputerFile | null }>({ path: root, entry: null });
  const [menuOpen, setMenuOpen] = useState(false);
  const touchHold = useTouchHold();
  const copyPath = async (path: string) => {
    setDownloadError('');
    try {
      await navigator.clipboard.writeText(path);
      setDownloadNotice(`Copied ${path}`);
    } catch {
      setDownloadError('Could not copy the path.');
    }
  };

  const crumbs = fileBreadcrumbs(root);
  const iconTool = 'size-10 shrink-0 p-0 text-muted-foreground legacy:text-foreground sm:size-8';
  return (
    <Dialog.Root open={open} onOpenChange={requestClose}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content
          onCloseAutoFocus={event => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(`[data-computer-id="${CSS.escape(id)}"] button[aria-label^="Actions for"]`)
              ?.focus();
          }}
          // Escape goes back one step at a time: the path being edited, the filter, the file on a phone.
          onEscapeKeyDown={event => {
            const less = editingPath
              ? () => setEditingPath(false)
              : query && event.target === field.current
                ? () => search('')
                : inFront
                  ? back
                  : null;
            if (!less) return;
            event.preventDefault();
            less();
          }}
          {...drop.handlers}
          onDragOver={event => {
            drop.handlers.onDragOver?.(event);
            if (dragging) setOver(folderAt(event));
          }}
          // Full screen on phones (narrow, or short in landscape), with the notch and home bar kept clear; a centered
          // dialog on larger screens.
          className="fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-dialog pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] [@media(min-width:40rem)_and_(min-height:32rem)]:inset-auto [@media(min-width:40rem)_and_(min-height:32rem)]:left-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:top-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:h-[min(85dvh,48rem)] [@media(min-width:40rem)_and_(min-height:32rem)]:w-[calc(100%-2rem)] [@media(min-width:40rem)_and_(min-height:32rem)]:max-w-6xl [@media(min-width:40rem)_and_(min-height:32rem)]:-translate-x-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:-translate-y-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:rounded-2xl legacy:[@media(min-width:40rem)_and_(min-height:32rem)]:rounded-xl [@media(min-width:40rem)_and_(min-height:32rem)]:border [@media(min-width:40rem)_and_(min-height:32rem)]:border-border [@media(min-width:40rem)_and_(min-height:32rem)]:ao-card [@media(min-width:40rem)_and_(min-height:32rem)]:shadow-xl [@media(min-width:40rem)_and_(min-height:32rem)]:p-0 motion-safe:data-[state=open]:animate-[dialog-in_200ms_cubic-bezier(0.22,1,0.36,1)] motion-safe:data-[state=closed]:animate-[dialog-out_130ms_ease-in]"
        >
          <header className="shrink-0 border-b border-border px-3 py-2 sm:px-4">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <Dialog.Title className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
                File browser · {computer.name}
              </Dialog.Title>
              <Dialog.Close asChild>
                <Button
                  variant="flat"
                  size="sm"
                  className="size-10 shrink-0 p-0 text-lg font-normal legacy:text-sm legacy:font-medium sm:size-8"
                  aria-label="Close file browser"
                >
                  ×
                </Button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">
              Files on this computer. Browse the folders, preview text, images, PDFs, video and audio, download, and
              upload into the folder you choose.
            </Dialog.Description>
          </header>
          {!available ? (
            <p role="status" className="min-h-0 flex-1 p-4 text-sm text-muted-foreground">
              {connected
                ? 'This computer is not running. Power it on from Computers to browse its files.'
                : 'Computer management is offline. Reconnect before browsing files.'}
            </p>
          ) : (
            <div className="file-panes" data-narrow={!both || undefined} data-front={inFront || undefined}>
              <section aria-label="Files" className="file-side" style={panel.style} inert={inFront}>
                <div className="shrink-0 space-y-1 px-2 pt-2">
                  <input
                    ref={field}
                    type="text"
                    aria-label="Filter files"
                    placeholder="Filter files…"
                    maxLength={200}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    value={query}
                    onChange={event => search(event.target.value)}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        tree.current?.focus(rows.find(isEntry)?.key);
                      } else if (event.key === 'Enter' && filter) {
                        const first = rows.find(row => row.kind === 'file');
                        if (first && isEntry(first)) openFile(first.entry);
                      }
                    }}
                    className={`${inputClass} w-full`}
                  />
                  {editingPath ? (
                    <form
                      className="flex min-w-0 gap-1.5 py-0.5"
                      onSubmit={event => {
                        event.preventDefault();
                        if (pathDraft) goTo(pathDraft);
                      }}
                    >
                      <input
                        ref={pathInput}
                        aria-label="Folder path"
                        maxLength={4096}
                        className={`${inputClass} flex-1`}
                        value={pathDraft}
                        onChange={event => setPathDraft(event.target.value)}
                      />
                      <Button type="submit" size="sm" className="min-h-10 sm:min-h-9" disabled={!pathDraft}>
                        Go
                      </Button>
                    </form>
                  ) : (
                    <div className="flex min-w-0 items-center legacy:gap-1">
                      <BorderedBreadcrumb
                        label="Folder breadcrumbs"
                        className="mr-auto max-h-24 overflow-y-auto border-transparent px-2 legacy:border-transparent legacy:px-2 legacy:py-1"
                        items={crumbs.map((crumb, index) => ({
                          id: crumb.path,
                          text: crumb.name,
                          current: index === crumbs.length - 1,
                          onSelect: () => goTo(crumb.path),
                        }))}
                      />
                      {root !== home && (
                        <Button
                          variant="tool"
                          size="sm"
                          aria-label="Home folder"
                          title={`Home folder (${home})`}
                          className={iconTool}
                          onClick={() => goTo(home)}
                        >
                          <Glyph d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21v-8h6v8" />
                        </Button>
                      )}
                      {!filter && rows.some(row => row.kind === 'folder' && row.open) && (
                        <Button
                          variant="tool"
                          size="sm"
                          aria-label="Close all folders"
                          title="Close all folders"
                          className={iconTool}
                          onClick={() => {
                            follows.current = null;
                            setPlace(was => ({ ...was, open: new Set(), spot: was.root }));
                          }}
                        >
                          <Glyph d="m7 20 5-5 5 5M7 4l5 5 5-5" />
                        </Button>
                      )}
                      <Button
                        variant="tool"
                        size="sm"
                        aria-label="Edit path"
                        title="Edit path"
                        className={iconTool}
                        onClick={() => {
                          setPathDraft(root);
                          setEditingPath(true);
                        }}
                      >
                        <Glyph d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15zM12 20h8" />
                      </Button>
                    </div>
                  )}
                </div>
                <ContextMenu.Root onOpenChange={setMenuOpen}>
                  <ContextMenu.Trigger
                    asChild
                    {...touchHold}
                    onContextMenuCapture={event => {
                      const path = (event.target as Element).closest<HTMLElement>('[data-path]')?.dataset.path;
                      const row = rows.find(other => other.key === path);
                      setMenu(row && isEntry(row) ? { path: row.path, entry: row.entry } : { path: root, entry: null });
                    }}
                  >
                    <div className="touch-menu-target flex min-h-0 flex-1 flex-col">
                      <ScrollArea
                        label="Folder tree"
                        viewportRef={scroller}
                        viewportTabIndex={-1}
                        onScroll={event => scrolled.set(id, event.currentTarget.scrollTop)}
                        className="min-h-0 min-w-0 flex-1"
                      >
                        {!loaded && !rootError && (
                          <p role="status" className="px-4 py-2 text-[13px] text-muted-foreground">
                            Loading folder…
                          </p>
                        )}
                        {rootError && (
                          <p role="alert" className="px-4 py-2 text-[13px] text-destructive">
                            {rootError}{' '}
                            <button type="button" className="cursor-pointer underline" onClick={() => refresh(root)}>
                              Retry folder
                            </button>
                          </p>
                        )}
                        {loaded && !filter && !folders.get(root)!.entries.length && (
                          <Empty className="min-h-64">
                            <EmptyHeader>
                              <EmptyMedia>
                                <FolderIcon />
                              </EmptyMedia>
                              <EmptyTitle>This folder is empty</EmptyTitle>
                              <EmptyDescription>Nothing has been saved here yet.</EmptyDescription>
                            </EmptyHeader>
                          </Empty>
                        )}
                        {rows.length > 0 && (
                          <FileTree
                            ref={tree}
                            label={`Files in ${root}`}
                            rows={rows}
                            file={file?.path ?? null}
                            drop={dragging ? into : null}
                            menu={menuOpen ? menu.path : null}
                            filter={filter}
                            growing={growing}
                            onLeaveTop={() => field.current?.focus()}
                            actions={{
                              openFile: row => openFile(row.entry),
                              toggle,
                              showMore,
                              retry: refresh,
                              download: row => void startDownload(row.entry),
                            }}
                          />
                        )}
                        {filter && loaded && (
                          <p role="status" className="px-4 pb-4 pt-2 text-xs leading-[18px] text-muted-foreground">
                            {searching ? 'Searching…' : rows.length ? '' : 'No matches. '}
                            {!searching && 'Only folders you have opened are searched; open more to look in them.'}
                          </p>
                        )}
                      </ScrollArea>
                    </div>
                  </ContextMenu.Trigger>
                  <ContextMenu.Portal>
                    <ContextMenu.Content
                      aria-label={`Actions for ${menu.path}`}
                      className={`context-menu-content phone-menu-targets z-[60] min-w-48 ${menuSurface}`}
                    >
                      {menu.entry?.type === 'file' && (
                        <ContextMenu.Item className={menuItem} onSelect={() => void startDownload(menu.entry!)}>
                          Download
                        </ContextMenu.Item>
                      )}
                      {(!menu.entry || menu.entry.type === 'directory') && (
                        <ContextMenu.Item className={menuItem} onSelect={() => pickFiles(menu.path)}>
                          Upload files here…
                        </ContextMenu.Item>
                      )}
                      {menu.entry?.type === 'directory' && (
                        <ContextMenu.Item className={menuItem} onSelect={() => goTo(menu.path)}>
                          Show only this folder
                        </ContextMenu.Item>
                      )}
                      <ContextMenu.Item className={menuItem} onSelect={() => void copyPath(menu.path)}>
                        Copy path
                      </ContextMenu.Item>
                    </ContextMenu.Content>
                  </ContextMenu.Portal>
                </ContextMenu.Root>
                {both && <PanelResizeHandle panel={panel} side="right" label="Resize the file tree" />}
              </section>
              <section
                ref={pane}
                tabIndex={-1}
                aria-label={file ? `Open file: ${file.name}` : 'Open file'}
                className="file-pane"
                inert={!both && !inFront}
              >
                {file && (both || inFront || shows) ? (
                  <ComputerFileView
                    key={file.path}
                    computerId={id}
                    file={file}
                    now={now ?? (inFolder && !inFolder.more && !inFolder.partial ? null : undefined)}
                    busy={downloading !== null}
                    onBack={both ? null : back}
                    onDownload={() => void startDownload(now ?? file)}
                  />
                ) : (
                  both && (
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia>
                          <FileKindIcon name="readme" />
                        </EmptyMedia>
                        <EmptyTitle>No file open</EmptyTitle>
                        <EmptyDescription>
                          Choose a file in the tree to read it here. Text, images, PDFs, video and audio open; anything
                          else can be downloaded.
                        </EmptyDescription>
                      </EmptyHeader>
                      <p className="text-xs text-muted-foreground max-md:hidden">
                        <Key>↑</Key> <Key>↓</Key> move · <Key>→</Key> <Key>←</Key> open and close folders ·{' '}
                        <Key>Enter</Key> opens · type to jump to a name
                      </p>
                    </Empty>
                  )
                )}
                {both && drop.overlay}
              </section>
            </div>
          )}
          <UploadList queue={uploads} />
          <footer className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-3 py-2 sm:px-4">
            <div className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {downloadError && (
                <p role="alert" className="mb-1 text-destructive">
                  {downloadError}
                </p>
              )}
              <p role="status" className="line-clamp-2">
                {confirmClose
                  ? 'Uploads are still running. Closing cancels them.'
                  : downloading
                    ? `Preparing download: ${downloading}`
                    : downloadNotice ||
                      (available &&
                        (!both && drop.shown
                          ? `${drop.shown.title} into ${short(into)}`
                          : `Uploads go into ${short(target)}`))}
              </p>
              {/* Phones cannot drop files; the hint would only take room from the files. */}
              <p className="mt-0.5 text-[11px] max-sm:hidden [@media(max-height:32rem)]:hidden">
                No size limit · Drop files or folders onto a folder in the tree · Files may change while in use.
              </p>
            </div>
            {confirmClose ? (
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" className="min-h-10" onClick={() => setConfirmClose(false)}>
                  Keep uploading
                </Button>
                <Button
                  size="sm"
                  className="min-h-10"
                  onClick={() => {
                    uploads.cancelAll();
                    setConfirmClose(false);
                    onOpenChange(false);
                  }}
                >
                  Cancel uploads and close
                </Button>
              </div>
            ) : (
              <div className="flex shrink-0 gap-2">
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={event => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = '';
                    if (files.length)
                      upload(
                        files.map(picked => ({ file: picked, folders: [] })),
                        pickedFor.current,
                      );
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-10 gap-1.5"
                  disabled={!available}
                  title={`Upload files into ${target}`}
                  onClick={() => pickFiles(target)}
                >
                  <UploadIcon />
                  Upload
                </Button>
                <Button size="sm" variant="outline" className="min-h-10" onClick={() => requestClose(false)}>
                  Close
                </Button>
              </div>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const Glyph = ({ d }: { d: string }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);
const Key = ({ children }: { children: string }) => (
  <kbd className="rounded border border-border bg-muted px-1 font-sans text-[11px]">{children}</kbd>
);
