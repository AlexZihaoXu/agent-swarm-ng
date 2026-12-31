import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { BorderedBreadcrumb } from '@/components/ui/bordered-breadcrumb';
import { ScrollArea } from '@/components/ui/scroll-area';
import { dialogOverlay } from '@/lib/styles';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { FolderIcon } from '@/components/ui/icons';
import { FileIcon } from '@/components/ui/file-icon';
import {
  downloadComputerFile,
  fileBreadcrumbs,
  fileSize,
  listComputerFiles,
  mediaKindOf,
  previewComputerFile,
  type ComputerFile,
} from '@/lib/computer-files';
import { droppedFiles } from '@/lib/computer-uploads';
import type { Computer } from './computer-card';
import { plural, useDropZone } from './file-drop-zone';
import { UploadList, useComputerUploads } from './computer-uploads';
import { ComputerMediaPreview } from './computer-media-preview';

// Agents keep their work in the home folder (the Desktop and its projects), so the browser opens there.
const home = '/home/agent';
/**
 * The folder being viewed is listed again this often while the page is visible, so files an agent adds, removes or
 * grows show up without reopening the browser; a folder past the scan limit (slow to list) less often.
 */
const REFRESH_MS = 4000;
const REFRESH_LARGE_MS = 15_000;
const inputClass =
  'h-10 min-w-0 rounded-lg border border-input bg-field px-3 text-base legacy:rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring sm:text-sm';
function modified(time: number | null) {
  return time === null ? '—' : new Date(time).toLocaleDateString();
}

/** Kibo dialog-standard-3 container; owner-approved file-browser body, no nested modal. */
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
  const client = useQueryClient();
  const [location, setLocation] = useState({ path: home, offset: 0 });
  const [filter, setFilter] = useState(''),
    [appliedFilter, setAppliedFilter] = useState('');
  const [editingPath, setEditingPath] = useState(false),
    [pathDraft, setPathDraft] = useState(home);
  const pathInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<ComputerFile | null>(null);
  // Videos, audio, images and PDFs get a player or reader; a file whose bytes say otherwise falls back to text.
  const [notMedia, setNotMedia] = useState<string | null>(null);
  const media = selected && selected.path !== notMedia ? mediaKindOf(selected.name) : null;
  const selectedPath = selected?.path;
  const showAsText = useCallback(() => setNotMedia(selectedPath ?? null), [selectedPath]);
  const [downloading, setDownloading] = useState<string | null>(null),
    [downloadError, setDownloadError] = useState('');
  const [downloadNotice, setDownloadNotice] = useState('');
  const download = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const available = connected && computer.state === 'running';
  const uploads = useComputerUploads(computer.id, () => {
    void client.invalidateQueries({ queryKey: ['computer-files', computer.id, 'list'] });
  });
  const listing = useQuery({
    queryKey: ['computer-files', computer.id, 'list', location.path, location.offset, appliedFilter],
    queryFn: ({ signal }) => listComputerFiles(computer.id, location.path, location.offset, appliedFilter, signal),
    enabled: open && available && selected === null,
    retry: false,
    // Hidden pages do not poll (React Query's default); coming back refreshes at once.
    refetchInterval: query => (query.state.data?.truncated ? REFRESH_LARGE_MS : REFRESH_MS),
    refetchOnWindowFocus: true,
  });
  const preview = useQuery({
    queryKey: ['computer-files', computer.id, 'preview', selected?.path],
    queryFn: ({ signal }) => previewComputerFile(computer.id, selected!.path, signal),
    enabled: open && available && selected !== null && media === null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  // A background refresh keeps the current list usable: it neither disables controls nor shows its failure (the next
  // refresh tries again).
  const busy = (listing.isFetching && !listing.isRefetching) || preview.isFetching || downloading !== null;
  const path = listing.data?.path ?? location.path;
  const crumbs = fileBreadcrumbs(path);
  // Uploads go into the folder being viewed (also while one of its files is previewed).
  const drop = useDropZone(
    available
      ? event => {
          const target = path;
          void droppedFiles(event.dataTransfer).then(
            picked => uploads.add(picked, target),
            () => setDownloadError('Could not read what was dropped. Try the Upload button.'),
          );
        }
      : undefined,
    dragged => ({
      title: dragged.count ? `Drop ${plural(dragged.count, 'item')} to upload` : 'Drop files to upload',
      note: `Into ${path}. Folders are uploaded with everything in them.`,
    }),
  );
  const requestClose = (next: boolean) => {
    if (!next && uploads.active) setConfirmClose(true);
    else onOpenChange(next);
  };
  useEffect(() => {
    if (filter === appliedFilter || busy) return;
    const timer = setTimeout(() => {
      setAppliedFilter(filter);
      setLocation(current => ({ ...current, offset: 0 }));
    }, 250);
    return () => clearTimeout(timer);
  }, [filter, appliedFilter, busy]);
  // Each folder, page and file opens at its top (a long PDF scrolled down must not leave the folder scrolled out of
  // view); a background refresh of the same folder keeps the position.
  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [selectedPath, location.path, location.offset]);
  useEffect(() => {
    if (editingPath) {
      pathInput.current?.focus();
      pathInput.current?.select();
    }
  }, [editingPath]);
  useEffect(() => {
    if (!open || !available) {
      void client.cancelQueries({ queryKey: ['computer-files', computer.id] });
      download.current?.abort();
      uploads.cancelAll();
      setConfirmClose(false);
      setSelected(null);
      setDownloading(null);
      setDownloadNotice('');
      setDownloadError('');
    }
    return () => {
      download.current?.abort();
    };
  }, [open, available, computer.id, client, uploads.cancelAll]);
  const navigate = (next: string) => {
    setSelected(null);
    setEditingPath(false);
    setFilter('');
    setAppliedFilter('');
    setLocation({ path: next, offset: 0 });
    setDownloadError('');
    setDownloadNotice('');
  };
  const startDownload = async (file: ComputerFile) => {
    if (download.current || !available || file.type !== 'file') return;
    const controller = new AbortController();
    download.current = controller;
    setDownloading(file.name);
    setDownloadError('');
    setDownloadNotice('');
    try {
      await downloadComputerFile(computer.id, file, controller.signal);
      if (!controller.signal.aborted) setDownloadNotice(`Download started: ${file.name}`);
    } catch (error) {
      if (!controller.signal.aborted) setDownloadError(error instanceof Error ? error.message : 'Download failed.');
    } finally {
      if (download.current === controller) {
        download.current = null;
        setDownloading(null);
      }
    }
  };
  const downloadButton = (file: ComputerFile, compact = false) => (
    <Button
      type="button"
      size="sm"
      variant={compact ? 'tool' : 'outline'}
      aria-label={`Download ${file.name}`}
      disabled={!available || busy}
      title={`Download ${file.name}`}
      className={compact ? 'min-h-10 shrink-0 text-muted-foreground legacy:text-foreground' : 'min-h-10 shrink-0'}
      onClick={() => void startDownload(file)}
    >
      {compact ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />
        </svg>
      ) : (
        'Download'
      )}
    </Button>
  );
  return (
    <Dialog.Root open={open} onOpenChange={requestClose}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content
          onCloseAutoFocus={event => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(
                `[data-computer-id="${CSS.escape(computer.id)}"] button[aria-label^="Actions for"]`,
              )
              ?.focus();
          }}
          {...drop.handlers}
          // Full screen on phones (narrow, or short in landscape), with the notch and home bar kept clear; a centered
          // dialog on larger screens.
          className="fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-dialog pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] [@media(min-width:40rem)_and_(min-height:32rem)]:inset-auto [@media(min-width:40rem)_and_(min-height:32rem)]:left-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:top-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:h-[min(85dvh,48rem)] [@media(min-width:40rem)_and_(min-height:32rem)]:w-[calc(100%-2rem)] [@media(min-width:40rem)_and_(min-height:32rem)]:max-w-5xl [@media(min-width:40rem)_and_(min-height:32rem)]:-translate-x-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:-translate-y-1/2 [@media(min-width:40rem)_and_(min-height:32rem)]:rounded-2xl legacy:[@media(min-width:40rem)_and_(min-height:32rem)]:rounded-xl [@media(min-width:40rem)_and_(min-height:32rem)]:border [@media(min-width:40rem)_and_(min-height:32rem)]:border-border [@media(min-width:40rem)_and_(min-height:32rem)]:ao-card [@media(min-width:40rem)_and_(min-height:32rem)]:shadow-xl [@media(min-width:40rem)_and_(min-height:32rem)]:p-0 motion-safe:data-[state=open]:animate-[dialog-in_200ms_cubic-bezier(0.22,1,0.36,1)] motion-safe:data-[state=closed]:animate-[dialog-out_130ms_ease-in]"
        >
          <header className="shrink-0 border-b border-border px-3 py-3 sm:px-5">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <Dialog.Title className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
                File browser · {computer.name}
              </Dialog.Title>
              <Dialog.Close asChild>
                <Button
                  variant="flat"
                  size="sm"
                  className="size-10 shrink-0 p-0 text-lg font-normal legacy:text-sm legacy:font-medium"
                  aria-label="Close file browser"
                >
                  ×
                </Button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="mt-1 text-xs text-muted-foreground max-sm:sr-only [@media(max-height:32rem)]:sr-only">
              Files on this computer. Browse, preview text, images, PDFs, video and audio, download, and upload into the
              folder you are viewing.
            </Dialog.Description>
          </header>
          {/* The path and the filter share a row where there is room, leaving more of the files (Legacy: two rows). */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2 sm:flex-row sm:items-center sm:px-5 legacy:sm:flex-col legacy:sm:items-stretch">
            {editingPath ? (
              <form
                className="flex min-w-0 gap-2 sm:flex-1 legacy:sm:flex-none"
                onSubmit={event => {
                  event.preventDefault();
                  if (pathDraft) navigate(pathDraft);
                }}
              >
                <input
                  ref={pathInput}
                  aria-label="Folder path"
                  maxLength={4096}
                  className={`${inputClass} flex-1`}
                  value={pathDraft}
                  onChange={event => setPathDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setEditingPath(false);
                    }
                  }}
                />
                <Button type="submit" size="sm" className="min-h-10" disabled={!pathDraft || !available || busy}>
                  Go
                </Button>
              </form>
            ) : (
              <div className="flex min-w-0 items-center gap-1 sm:flex-1 legacy:gap-2 legacy:sm:flex-none">
                <BorderedBreadcrumb
                  label="Folder breadcrumbs"
                  disabled={!available || busy}
                  className="max-h-28 overflow-y-auto border-transparent px-0 legacy:border-border legacy:px-3 max-sm:px-1"
                  items={crumbs.map((crumb, index) => ({
                    id: crumb.path,
                    text: crumb.name,
                    current: index === crumbs.length - 1,
                    onSelect: () => navigate(crumb.path),
                  }))}
                />
                <Button
                  variant="tool"
                  size="sm"
                  aria-label="Edit path"
                  title="Edit path"
                  className="size-10 shrink-0 p-0"
                  disabled={!available || busy}
                  onClick={() => {
                    setPathDraft(path);
                    setEditingPath(true);
                  }}
                >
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
                    <path d="m16 4 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15zM12 20h8" />
                  </svg>
                </Button>
              </div>
            )}
            {!selected && (
              <input
                aria-label="Filter this folder"
                placeholder="Filter this folder…"
                maxLength={200}
                value={filter}
                disabled={!available}
                onChange={event => setFilter(event.target.value)}
                className={`${inputClass} w-full sm:w-64 sm:shrink-0 legacy:sm:w-full`}
              />
            )}
          </div>
          <div className="flex min-h-0 min-w-0 flex-1">
            <ScrollArea label="Computer files" viewportRef={scroller} className="min-h-0 min-w-0 flex-1">
              <div className="min-w-0 p-3 sm:p-4">
                {!available ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    {connected
                      ? 'This computer is not running. Power it on from Computers to browse its files.'
                      : 'Computer management is offline. Reconnect before browsing files.'}
                  </p>
                ) : selected ? (
                  <div className="min-w-0 space-y-3 motion-safe:animate-[fade-in_120ms_ease-out]">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <h3 className="min-w-0 break-all pt-2.5 text-sm font-medium">{selected.name}</h3>
                      {downloadButton(selected)}
                    </div>
                    {media && (
                      <>
                        <p className="text-xs text-muted-foreground">{fileSize(selected.size)} · Read-only</p>
                        <ComputerMediaPreview computerId={computer.id} file={selected} onNotMedia={showAsText} />
                      </>
                    )}
                    {!media && preview.isPending && (
                      <p role="status" className="text-sm text-muted-foreground">
                        Loading preview…
                      </p>
                    )}
                    {!media && preview.isError && (
                      <p role="alert" className="text-sm text-destructive">
                        {preview.error.message}{' '}
                        <button
                          type="button"
                          className="cursor-pointer underline"
                          onClick={() => void preview.refetch()}
                        >
                          Retry preview
                        </button>
                      </p>
                    )}
                    {!media && preview.data && (
                      <>
                        <p className="text-xs text-muted-foreground">
                          {fileSize(preview.data.size)} · Read-only
                          {preview.data.truncated ? ' · Preview truncated to 64 KiB' : ''}
                        </p>
                        {preview.data.binary ? (
                          <p className="text-sm text-muted-foreground">
                            No text preview for this file. Download it to open locally.
                          </p>
                        ) : (
                          <pre
                            aria-label="File preview"
                            className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-code p-3 font-mono text-xs [overflow-wrap:anywhere]"
                          >
                            {preview.data.text || '(Empty file)'}
                          </pre>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    {listing.isPending && (
                      <p role="status" className="text-sm text-muted-foreground">
                        Loading folder…
                      </p>
                    )}
                    {listing.isLoadingError && (
                      <p role="alert" className="text-sm text-destructive">
                        {listing.error.message}{' '}
                        <button
                          type="button"
                          className="cursor-pointer underline"
                          onClick={() => void listing.refetch()}
                        >
                          Retry folder
                        </button>
                      </p>
                    )}
                    {listing.data && (
                      <>
                        {listing.data.truncated && (
                          <p
                            role="status"
                            className="mb-3 rounded-lg border border-border p-2 text-xs text-muted-foreground"
                          >
                            This folder exceeds the scan limit. Results are partial; open a more specific path.
                          </p>
                        )}
                        {/* An empty folder replaces the table (no orphaned header over blank space). */}
                        {!listing.data.entries.length && (
                          <Empty className="min-h-64">
                            <EmptyHeader>
                              <EmptyMedia>
                                <FolderIcon />
                              </EmptyMedia>
                              <EmptyTitle className="text-base">
                                {appliedFilter ? 'No matches' : 'This folder is empty'}
                              </EmptyTitle>
                              <EmptyDescription>
                                {appliedFilter
                                  ? 'No matching files in this folder.'
                                  : 'Nothing has been saved here yet.'}
                              </EmptyDescription>
                            </EmptyHeader>
                          </Empty>
                        )}
                        <div
                          className={`hidden grid-cols-[minmax(0,1fr)_5rem_6rem_2.5rem] gap-3 border-b border-border px-2 pb-2 text-xs text-muted-foreground ${listing.data.entries.length ? 'sm:grid' : ''}`}
                        >
                          <span>Name</span>
                          <span>Size</span>
                          <span>Modified</span>
                          <span className="sr-only">Download</span>
                        </div>
                        <ul
                          aria-label="Folder entries"
                          className="min-w-0 pt-1 legacy:divide-y legacy:divide-border legacy:pt-0"
                        >
                          {listing.data.entries.map(file => (
                            <li
                              key={file.path}
                              className="grid min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-3 rounded-lg px-2 py-0.5 transition-colors has-[button:enabled]:hover:bg-accent/60 legacy:rounded-none legacy:py-2 legacy:has-[button:enabled]:hover:bg-transparent sm:grid-cols-[minmax(0,1fr)_5rem_6rem_2.5rem]"
                            >
                              <button
                                type="button"
                                disabled={file.type === 'other' || busy}
                                className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded text-left legacy:min-h-10 sm:min-h-10 outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 legacy:hover:text-primary"
                                title={file.name}
                                onClick={() => {
                                  setDownloadError('');
                                  if (file.type === 'directory') navigate(file.path);
                                  else setSelected(file);
                                }}
                              >
                                <FileIcon directory={file.type === 'directory'} />
                                <span className="min-w-0">
                                  <span className="block truncate text-sm">
                                    {file.name}
                                    {file.type === 'directory' ? '/' : ''}
                                    {file.isSymlink ? ' ↗' : ''}
                                  </span>
                                  <span className="block text-[11px] text-muted-foreground sm:hidden">
                                    {file.type === 'directory' ? 'Folder' : fileSize(file.size)} ·{' '}
                                    {modified(file.modifiedAt)}
                                  </span>
                                </span>
                              </button>
                              <span className="hidden text-xs text-muted-foreground sm:block">
                                {file.type === 'directory' ? '—' : fileSize(file.size)}
                              </span>
                              <span className="hidden text-xs text-muted-foreground sm:block">
                                {modified(file.modifiedAt)}
                              </span>
                              {file.type === 'file' ? (
                                downloadButton(file, true)
                              ) : (
                                <span aria-hidden="true" className="text-center text-muted-foreground">
                                  {file.type === 'directory' ? '›' : '—'}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                        {(location.offset > 0 || listing.data.nextOffset !== null) && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-10"
                              disabled={location.offset === 0 || busy}
                              onClick={() =>
                                setLocation(current => ({ ...current, offset: Math.max(0, current.offset - 200) }))
                              }
                            >
                              Previous page
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-10"
                              disabled={listing.data.nextOffset === null || busy}
                              onClick={() =>
                                setLocation(current => ({ ...current, offset: listing.data!.nextOffset! }))
                              }
                            >
                              Next page
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </div>
          <UploadList queue={uploads} />
          <footer className="flex min-w-0 shrink-0 flex-wrap items-center gap-3 border-t border-border px-3 py-3 sm:px-5">
            <div className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {downloadError && (
                <p role="alert" className="mb-1 text-destructive">
                  {downloadError}
                </p>
              )}
              <p role="status">
                {confirmClose
                  ? 'Uploads are still running. Closing cancels them.'
                  : downloading
                    ? `Preparing download: ${downloading}`
                    : downloadNotice || `${listing.data?.entries.length ?? 0} items on this page`}
              </p>
              {/* Phones cannot drop files; the hint would only take room from the files. */}
              <p className="mt-1 text-[10px] max-sm:hidden [@media(max-height:32rem)]:hidden">
                No size limit · Drop files or folders here · Files may change while in use.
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
                      uploads.add(
                        files.map(file => ({ file, folders: [] })),
                        path,
                      );
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-10 gap-1.5"
                  disabled={!available}
                  title={`Upload files into ${path}`}
                  onClick={() => picker.current?.click()}
                >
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
                    <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
                  </svg>
                  Upload
                </Button>
                <Button size="sm" variant="outline" className="min-h-10" onClick={() => requestClose(false)}>
                  Close
                </Button>
              </div>
            )}
          </footer>
          {drop.overlay}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
