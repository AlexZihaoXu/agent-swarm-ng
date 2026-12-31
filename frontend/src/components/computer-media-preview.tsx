import { lazy, Suspense, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  checkComputerMedia,
  computerMediaUrl,
  MediaPreviewError,
  type ComputerFile,
  type MediaKind,
} from '@/lib/computer-files';

// Players load only when a file of their kind is opened (the chat's video player is shared).
const ChatVideoPlayer = lazy(() => import('@/components/chat-video-player'));
const ComputerAudioPlayer = lazy(() => import('@/components/computer-audio-player'));
const ComputerPdfPreview = lazy(() => import('@/components/computer-pdf-preview'));

const loading = (
  <p role="status" className="text-sm text-muted-foreground">
    Loading preview…
  </p>
);

/**
 * A video, audio file, image or PDF in the file browser. A one-byte check first asks the computer what the file
 * really is (its first bytes, not its name) and surfaces a refusal as text; a file that is not media after all
 * (`onNotMedia`) falls back to the text preview.
 */
export function ComputerMediaPreview({
  computerId,
  file,
  onNotMedia,
}: {
  computerId: string;
  file: ComputerFile;
  onNotMedia: () => void;
}) {
  const check = useQuery<MediaKind, Error>({
    queryKey: ['computer-files', computerId, 'media', file.path, file.modifiedAt],
    queryFn: ({ signal }) => checkComputerMedia(computerId, file.path, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const notMedia = check.error instanceof MediaPreviewError && check.error.status === 415;
  useEffect(() => {
    if (notMedia) onNotMedia();
  }, [notMedia, onNotMedia]);
  if (check.isPending || notMedia) return loading;
  if (check.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {check.error.message}{' '}
        <button type="button" className="cursor-pointer underline" onClick={() => void check.refetch()}>
          Retry preview
        </button>
      </p>
    );
  const src = computerMediaUrl(computerId, file.path);
  return (
    <Suspense fallback={loading}>
      {check.data === 'video' ? (
        // Narrow enough that the whole 16:9 player, controls included, fits in the dialog (its height less header, path,
        // footer and file rows) without scrolling.
        <div className="mx-auto w-full max-w-[calc(max(10rem,min(85dvh,48rem)-25rem)*16/9)] max-sm:max-w-full [@media(max-height:32rem)]:max-w-[calc(max(8rem,100dvh-14rem)*16/9)] overflow-hidden rounded-lg border border-border bg-black">
          <ChatVideoPlayer
            src={src}
            name={file.name}
            renderBar={speed => (
              <div className="flex min-w-0 items-center justify-end border-b border-border bg-sidebar px-2 py-1">
                {speed}
              </div>
            )}
          />
        </div>
      ) : check.data === 'audio' ? (
        <div className="rounded-lg border border-border bg-sidebar p-2">
          <ComputerAudioPlayer src={src} name={file.name} />
        </div>
      ) : check.data === 'image' ? (
        <div className="flex justify-center rounded-lg border border-border bg-sidebar p-2">
          <img
            src={src}
            alt={file.name}
            decoding="async"
            className="max-h-[min(60dvh,36rem)] max-w-full object-contain"
          />
        </div>
      ) : (
        <ComputerPdfPreview src={src} name={file.name} />
      )}
    </Suspense>
  );
}
