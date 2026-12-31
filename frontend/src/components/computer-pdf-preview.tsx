import { useEffect, useRef, useState } from 'react';
import {
  GlobalWorkerOptions,
  InvalidPDFException,
  PasswordException,
  getDocument,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = worker;

/** Pages drawn at most; a longer document says so and offers its download. */
const MAX_PAGES = 500;
/** A page's shape before it has been measured (A4). */
const A4 = 297 / 210;

/**
 * A PDF in the file browser, drawn by pdf.js (loaded on demand) rather than the browser's own viewer: no scripts, no
 * eval, no forms. It reads the file in byte ranges as pages come into view, so a large document does not load whole,
 * and draws each page to a canvas only while it is near the screen.
 */
export default function ComputerPdfPreview({ src, name }: { src: string; name: string }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    setDocument(null);
    setError('');
    const task = getDocument({
      url: src,
      enableXfa: false,
      disableAutoFetch: true,
      rangeChunkSize: 1024 * 1024,
    });
    // A load cancelled by the cleanup (another file, or closing) rejects later: it must not overwrite the next one.
    let current = true;
    task.promise.then(
      loaded => current && setDocument(loaded),
      (reason: unknown) =>
        current &&
        setError(
          reason instanceof PasswordException
            ? 'This PDF is password-protected. Download it to open it.'
            : reason instanceof InvalidPDFException
              ? 'This file is not a readable PDF. Download it instead.'
              : 'Could not open this PDF. Download it instead.',
        ),
    );
    return () => {
      current = false;
      void task.destroy();
    };
  }, [src]);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const pages = document ? Math.min(document.numPages, MAX_PAGES) : 0;
  return (
    <div ref={frame} aria-label={`PDF: ${name}`} className="min-w-0 space-y-3">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : !document ? (
        <p role="status" className="text-sm text-muted-foreground">
          Opening PDF…
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {document.numPages} {document.numPages === 1 ? 'page' : 'pages'}
            {document.numPages > MAX_PAGES ? ` · showing the first ${MAX_PAGES}; download it for the rest` : ''}
          </p>
          {width > 0 &&
            Array.from({ length: pages }, (_, index) => (
              <PdfPage key={index} document={document} number={index + 1} width={width} total={document.numPages} />
            ))}
        </>
      )}
    </div>
  );
}

function PdfPage({
  document,
  number,
  width,
  total,
}: {
  document: PDFDocumentProxy;
  number: number;
  width: number;
  total: number;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(A4);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    // Measured against the scrolling pane, not the window: the pane clips what is outside it before a window margin
    // could apply, so pages would only be drawn once on screen instead of ahead of time.
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), {
      root: element.closest('[data-radix-scroll-area-viewport]'),
      rootMargin: '800px 0px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let render: RenderTask | null = null;
    let cancelled = false;
    void document.getPage(number).then(
      page => {
        if (cancelled || !canvas.current) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.height / base.width);
        const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const target = canvas.current;
        target.width = Math.floor(viewport.width);
        target.height = Math.floor(viewport.height);
        render = page.render({ canvas: target, viewport });
        render.promise.catch(() => {
          if (!cancelled) setFailed(true);
        });
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [near, document, number, width]);
  return (
    <div
      ref={holder}
      className="relative overflow-hidden rounded-md border border-border bg-white"
      style={{ width, height: Math.round(width * ratio) }}
    >
      {near && <canvas ref={canvas} aria-label={`Page ${number} of ${total}`} className="block size-full" />}
      {failed && (
        <p role="alert" className="absolute inset-0 flex items-center justify-center text-sm text-red-600">
          Could not draw page {number}.
        </p>
      )}
      <span className="absolute bottom-1.5 right-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] tabular-nums text-white">
        {number} / {total}
      </span>
    </div>
  );
}
