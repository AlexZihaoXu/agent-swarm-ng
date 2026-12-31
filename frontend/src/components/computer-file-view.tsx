import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ChoiceChips } from '@/components/ui/choice-chips';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { FileKindIcon } from '@/components/ui/file-icon';
import { ChevronLeftIcon, DownloadIcon } from '@/components/ui/icons';
import { ScrollArea } from '@/components/ui/scroll-area';
import { inLane } from '@/lib/computer-file-lane';
import { fileSize, mediaKindOf, previewComputerFile, type ComputerFile } from '@/lib/computer-files';
import { parentOf } from '@/lib/file-tree';
import { useHighlighted } from '@/lib/use-highlighted';
import { cn } from '@/lib/utils';
import { ComputerMediaPreview } from './computer-media-preview';
import { MessageMarkdown } from './message-markdown';

const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);
const tool = 'size-11 shrink-0 p-0 sm:size-8';

/** The open file: where it is, what can be done with it, and its preview. */
export function ComputerFileView({
  computerId,
  file,
  now,
  busy,
  onBack,
  onDownload,
}: {
  computerId: string;
  /** As it was when it was opened. */
  file: ComputerFile;
  /** As its folder lists it now; null: it is not there any more; undefined: not known. */
  now: ComputerFile | null | undefined;
  /** A download is being prepared. */
  busy: boolean;
  /** With little room: back to the tree. */
  onBack: (() => void) | null;
  onDownload: () => void;
}) {
  // Videos, audio, images and PDFs get a player or reader; a file whose bytes say otherwise falls back to text.
  const [notMedia, setNotMedia] = useState(false);
  const media = notMedia ? null : mediaKindOf(file.name);
  const showAsText = useCallback(() => setNotMedia(true), []);
  const [source, setSource] = useState(false);
  const preview = useQuery({
    queryKey: ['computer-files', computerId, 'preview', file.path],
    queryFn: ({ signal }) => inLane(computerId, true, signal, () => previewComputerFile(computerId, file.path, signal)),
    enabled: media === null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  // Text follows the file as it changes, where one is reading; a player or PDF is never restarted.
  const { refetch } = preview;
  const version = now ? `${now.modifiedAt} ${now.size}` : null;
  const seen = useRef(`${file.modifiedAt} ${file.size}`);
  useEffect(() => {
    if (media !== null || version === null || version === seen.current) return;
    seen.current = version;
    void refetch();
  }, [version, media, refetch]);

  const text = media === null && preview.data && !preview.data.binary ? (preview.data.text ?? '') : null;
  const markdown = text !== null && isMarkdown(file.name);
  const rendered = markdown && !source;
  const highlighted = useHighlighted(text !== null && !rendered ? text : undefined, file.name);
  const size = (media === null && preview.data?.size) || (now ?? file).size;
  const at = (now ?? file).modifiedAt;
  const folder = parentOf(file.path) ?? '/';
  const showAs = markdown && (
    <ChoiceChips
      label="Show as"
      value={source ? 'source' : 'preview'}
      options={[
        { value: 'preview', label: 'Preview' },
        { value: 'source', label: 'Source' },
      ]}
      onChange={value => setSource(value === 'source')}
      className={onBack ? 'mb-4' : 'mr-1 shrink-0 flex-nowrap'}
    />
  );
  return (
    <>
      <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border py-1 pl-4 pr-2 max-sm:pl-1">
        {onBack && (
          <Button variant="tool" size="sm" aria-label="Back to files" className={cn(tool, 'text-sm')} onClick={onBack}>
            <ChevronLeftIcon className="size-5" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13px] font-medium leading-[18px]" title={file.path}>
            {file.name}
          </h3>
          <p className="flex min-w-0 text-xs text-muted-foreground">
            {/* What does not fit is cut off at its beginning: its end says more. */}
            <span className="min-w-0 truncate [direction:rtl]" title={file.path}>
              <bdi>{folder}</bdi>
            </span>
            <span className="shrink-0 whitespace-pre">
              {' · '}
              {fileSize(size)}
            </span>
            {at !== null && (
              <span className="shrink-0 whitespace-pre max-lg:hidden" title={new Date(at).toLocaleString()}>
                {' · '}Modified {new Date(at).toLocaleDateString()}
              </span>
            )}
            <span className="shrink-0 whitespace-pre max-sm:hidden"> · Read-only</span>
          </p>
        </div>
        {!onBack && showAs}
        {text && <CopyText text={text} />}
        <Button
          variant="tool"
          size="sm"
          aria-label={`Download ${file.name}`}
          title={`Download ${file.name}`}
          disabled={busy}
          className={tool}
          onClick={onDownload}
        >
          <DownloadIcon />
        </Button>
      </header>
      {now === null && (
        <p role="status" className="shrink-0 border-b border-border px-4 py-2 text-xs text-warning">
          This file is no longer on the computer. This is how it was.
        </p>
      )}
      <ScrollArea label="Open file" className="min-h-0 min-w-0 flex-1">
        <div className="file-part-in flex min-h-full min-w-0 flex-col p-4">
          {media && <ComputerMediaPreview computerId={computerId} file={file} onNotMedia={showAsText} />}
          {!media && preview.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading preview…
            </p>
          )}
          {!media && preview.isLoadingError && (
            <p role="alert" className="text-sm text-destructive">
              {preview.error.message}{' '}
              <button type="button" className="cursor-pointer underline" onClick={() => void preview.refetch()}>
                Retry preview
              </button>
            </p>
          )}
          {!media && preview.data?.binary && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia>
                  <FileKindIcon name={file.name} />
                </EmptyMedia>
                <EmptyTitle>No text preview for this file</EmptyTitle>
                <EmptyDescription>Download it to open it on this device.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" variant="outline" className="min-h-10" disabled={busy} onClick={onDownload}>
                  Download file
                </Button>
              </EmptyContent>
            </Empty>
          )}
          {text !== null && (
            <>
              {onBack && showAs}
              {preview.data!.truncated && (
                <p className="mb-3 text-xs text-muted-foreground">Preview truncated to 64 KiB</p>
              )}
              {rendered && text ? (
                <div aria-label="File preview" role="document" className="max-w-3xl text-sm">
                  <MessageMarkdown text={text} />
                </div>
              ) : (
                <pre
                  aria-label="File preview"
                  className="max-w-full whitespace-pre-wrap break-words font-mono text-xs leading-relaxed [overflow-wrap:anywhere]"
                >
                  {highlighted !== null ? (
                    <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
                  ) : (
                    text || '(Empty file)'
                  )}
                </pre>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </>
  );
}

function CopyText({ text }: { text: string }) {
  const [state, setState] = useState<'Copy text' | 'Copied' | 'Copy failed'>('Copy text');
  useEffect(() => {
    if (state === 'Copy text') return;
    const timer = setTimeout(() => setState('Copy text'), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      variant="tool"
      size="sm"
      aria-label={state}
      title={state}
      className={cn(tool, state === 'Copy failed' && 'text-destructive')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('Copied');
        } catch {
          setState('Copy failed');
        }
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={
            state === 'Copied'
              ? 'M20 6 9 17l-5-5'
              : state === 'Copy failed'
                ? 'M18 6 6 18M6 6l12 12'
                : 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2'
          }
        />
      </svg>
    </Button>
  );
}
