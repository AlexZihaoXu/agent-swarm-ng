import { menuAnchorX } from '@/lib/menu-anchor';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import { advanceFrames, settleFrames, type PreviewLayer } from '@/lib/computer-preview-frames';
import { UsageDial } from './usage-dial';
import type { paths } from '@/api/schema';
import { useQuery } from '@tanstack/react-query';
import { useRetained } from '@/lib/use-retained';
import { ComputerRestartProgress, ComputerWorkProgress } from './computer-restart-progress';
import { workOf } from '@/lib/computer-work';
import { terminalSessionsQuery } from '@/lib/computer-terminals';
import { TerminalIcon } from '@/components/ui/icons';
import { AgentAvatar } from './chat-identity';
import { defaultAvatar } from '@/lib/agent-avatar';
import type { AvatarAppearance } from '@/lib/agent-avatar';

/** An agent on a computer, for its card: who (avatar only) and whether it is working now. */
export type CardAgent = { id: string; name: string; avatar?: AvatarAppearance; working: boolean; ready: boolean };

type ComputerRestart = NonNullable<Computer['restart']>;
export type Computer =
  paths['/api/computers']['get']['responses'][200]['content']['application/json']['computers'][number];

// 2 fps thumbnails, with the dissolve comfortably shorter than the poll
// interval so a fade is not normally interrupted mid-ramp.
const POLL_MS = 500,
  FADE_MS = 300;
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ComputerCard({
  computer,
  canManage,
  index = 0,
  onOpen,
  onDismissFailure,
  problem,
  recording = [],
  holder,
  readers = [],
}: {
  computer: Computer;
  canManage: boolean;
  /** Agents recording this computer now (start_recording). */
  recording?: string[];
  /** The agent holding it (write), and those only reading it: avatars with their status dot. */
  holder?: CardAgent;
  readers?: CardAgent[];
  /** Position in the grid, for the entrance cascade. */
  index?: number;
  onOpen: (computer: Computer) => void;
  /** Hides the notice of a failed restart. */
  onDismissFailure?: () => void;
  /** What was asked for and did not work, with what can be done about it. */
  problem?: { message: string; onRetry?: () => void; onDismiss?: () => void };
}) {
  const card = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible');
  const [layers, setLayers] = useState<PreviewLayer[]>([]);
  const [failed, setFailed] = useState(false);
  const running = computer.state === 'running';
  const stopped = computer.state === 'exited';
  const restarting = computer.state === 'restarting';
  const work = workOf(computer);
  const changing = restarting || work !== null;
  // The progress stays a moment after the change, to fill up and fade into the desktop.
  const [covered, setCovered] = useState(changing);
  useEffect(() => {
    if (changing) return setCovered(true);
    const timer = window.setTimeout(() => setCovered(false), 700);
    return () => window.clearTimeout(timer);
  }, [changing]);
  const progress = useRetained<ComputerRestart | string | null>(restarting ? computer.restart : work, changing);
  const failure = computer.restart?.step === 'failed' ? computer.restart : null;
  const polling = running && visible && pageVisible;
  // Open terminals, for the chip beside the status: refreshed while the card is on screen (Portal shares the list).
  const terminals = useQuery({
    ...terminalSessionsQuery(computer.id),
    enabled: polling && canManage,
    refetchInterval: 10_000,
  });
  const openTerminals = running ? (terminals.data?.sessions.filter(session => session.alive).length ?? 0) : 0;

  useEffect(() => {
    const observer = new IntersectionObserver(entries => setVisible(Boolean(entries[0]?.isIntersecting)), {
      threshold: 0.01,
    });
    if (card.current) observer.observe(card.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const changed = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  // Poll a fresh thumbnail, then dissolve it in over the opaque floor.
  useEffect(() => {
    if (!polling) return;
    let cancelled = false,
      last = 0;
    const tick = () => {
      // Frame IDs must never repeat, even across visits: Chrome reuses an already-decoded image for an identical
      // URL in the same page regardless of no-store, so a counter restarting at 1 replayed old frames after
      // returning to this page. A timestamp is unique per card and increases.
      const id = Math.max(Date.now(), last + 1);
      last = id;
      // One stable URL per frame, shared by the preload and the rendered <img>,
      // so the fade never triggers a second fetch.
      const src = `/api/computers/${encodeURIComponent(computer.id)}/preview?at=${id}`;
      const probe = new Image();
      probe.onload = () => {
        if (cancelled) return;
        setFailed(false);
        if (prefersReducedMotion()) {
          setLayers(settleFrames(id));
          return;
        }
        setLayers(current => advanceFrames(current, id, 0));
        const started = performance.now();
        const step = () => {
          if (cancelled) return;
          const t = Math.min(1, (performance.now() - started) / FADE_MS);
          setLayers(current => advanceFrames(current, id, t));
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      };
      probe.onerror = () => {
        if (!cancelled) setFailed(true);
      };
      probe.src = src;
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [polling, computer.id]);

  const status = running
    ? 'Running'
    : stopped
      ? 'Stopped'
      : computer.state === 'unavailable'
        ? 'Unavailable'
        : restarting
          ? 'Restarting'
          : (work ??
            (computer.state === 'deleting' ? 'Not deleted' : computer.state === 'failed' ? 'Failed' : computer.state));
  // Docker sums CPU across cores, so divide by the container's own CPU count to
  // keep the dial a true fraction of capacity instead of saturating at 100%.
  const cpuFraction =
    computer.cpuPercent === null ? null : computer.cpuPercent / (100 * Math.max(1, computer.cpuCount ?? 1));
  const memoryMiB = computer.memoryBytes === null ? null : Math.round(computer.memoryBytes / (1024 * 1024));
  const limitMiB = computer.memoryLimitBytes === null ? null : Math.round(computer.memoryLimitBytes / (1024 * 1024));
  const openMenu = (event: ReactMouseEvent<HTMLElement>) => {
    // Radix opens on the DOM contextmenu event; a button click does not fire
    // one, so the trigger synthesises it on the card (the dashboard's existing
    // pattern for keyboard/touch access to a context menu). It opens at the ⋯
    // button, kept where the menu fits on screen.
    const anchor = card.current;
    if (!anchor) return;
    const button = event.currentTarget.getBoundingClientRect();
    anchor.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: Math.round(menuAnchorX(button.right)),
        clientY: Math.round(button.bottom),
      }),
    );
  };

  return (
    <article
      ref={card}
      data-computer-id={computer.id}
      aria-label={computer.name}
      style={{ animationDelay: `${Math.min(index, 8) * 25}ms` }}
      className="card-enter min-w-0 overflow-hidden rounded-xl border border-border bg-card ao-card transition-colors legacy:bg-sidebar legacy:shadow-sm duration-200 hover:border-foreground/20"
    >
      <button
        type="button"
        data-testid="computer-preview"
        aria-label={`Open ${computer.name} desktop`}
        onClick={() => onOpen(computer)}
        disabled={!running || !canManage}
        className={`relative block aspect-video w-full overflow-hidden text-left enabled:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring legacy:bg-black/55 ${changing || covered ? 'bg-neutral-800' : 'bg-muted'}`}
      >
        {/* At most two layers, in paint order: the previous frame is a fully
          opaque floor and the newest dissolves over it, so brightness never
          dips the way a sum-to-one crossfade does. */}
        {(polling || changing) &&
          layers.map(layer => (
            <img
              key={layer.id}
              alt=""
              aria-hidden="true"
              data-testid="computer-preview-layer"
              src={`/api/computers/${encodeURIComponent(computer.id)}/preview?at=${layer.id}`}
              style={{ opacity: layer.opacity }}
              data-covered={changing}
              className="computer-picture absolute inset-0 h-full w-full object-cover will-change-[opacity]"
            />
          ))}
        {!changing && !covered && (!running || !layers.length) && (
          <div
            role="status"
            className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground"
          >
            {!running ? 'Desktop offline' : failed ? 'Preview unavailable' : 'Loading preview…'}
          </div>
        )}
        {(changing || covered) && progress && (
          <span
            data-testid="restart-progress"
            data-leaving={!changing}
            className="restart-cover absolute inset-0 flex items-center justify-center bg-black/60 px-6 pb-6"
          >
            {typeof progress === 'string' ? (
              <ComputerWorkProgress label={progress} done={!changing} />
            ) : (
              <ComputerRestartProgress restart={progress} done={running} />
            )}
          </span>
        )}
        <span className="absolute bottom-2 left-2 flex items-center gap-1.5">
          <span className="flex items-center gap-1.5 rounded-full bg-black/75 legacy:rounded-md px-2 py-1 text-xs text-white">
            {running && <span aria-hidden="true" className="size-2 rounded-full bg-emerald-400" />}
            {changing && (
              <span aria-hidden="true" className="size-2 rounded-full bg-amber-400 motion-safe:animate-pulse" />
            )}
            {status}
          </span>
          {openTerminals > 0 && (
            <span
              title={`${openTerminals} terminal${openTerminals === 1 ? '' : 's'} open`}
              aria-label={`${openTerminals} terminal${openTerminals === 1 ? '' : 's'} open`}
              className="flex items-center gap-1 rounded-full bg-black/75 legacy:rounded-md px-2 py-1 text-xs tabular-nums text-white"
            >
              <TerminalIcon className="size-3.5" />
              {openTerminals}
            </span>
          )}
        </span>
        {(holder || readers.length > 0) && (
          // Bottom right: the holder alone, then the readers grouped (like a shared document's viewers).
          <span className="absolute bottom-2 right-2 flex items-center gap-1.5">
            {holder && (
              <span
                role="img"
                aria-label={`${holder.name} is using it${holder.working ? ', working' : ''}`}
                title={`${holder.name} is using it`}
                className="relative flex rounded-full bg-black/75 p-0.5"
              >
                <AgentAvatar
                  initials={holder.name.slice(0, 2).toUpperCase()}
                  avatar={holder.avatar ?? defaultAvatar(holder.id)}
                  ready={holder.ready}
                  working={holder.working}
                />
              </span>
            )}
            {readers.length > 0 && (
              <span
                role="img"
                aria-label={`Viewing: ${readers.map(reader => reader.name).join(', ')}`}
                title={`Viewing: ${readers.map(reader => reader.name).join(', ')}`}
                className="flex items-center -space-x-2 rounded-full bg-black/75 p-0.5"
              >
                {readers.slice(0, 3).map(reader => (
                  <span key={reader.id} className="relative flex rounded-full ring-2 ring-black/75">
                    <AgentAvatar
                      initials={reader.name.slice(0, 2).toUpperCase()}
                      avatar={reader.avatar ?? defaultAvatar(reader.id)}
                      ready={reader.ready}
                      working={reader.working}
                    />
                  </span>
                ))}
                {readers.length > 3 && (
                  <span className="relative flex size-7 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-white ring-2 ring-black/75">
                    +{readers.length - 3}
                  </span>
                )}
              </span>
            )}
          </span>
        )}
        {recording.length > 0 && (
          <span
            role="status"
            aria-label={`Being recorded by ${recording.join(', ')}`}
            title={`Being recorded by ${recording.join(', ')}`}
            className="absolute right-2 top-2 flex items-center gap-1.5 rounded-full bg-black/75 legacy:rounded-md px-2 py-1 text-[11px] font-medium text-white"
          >
            <span aria-hidden="true" className="size-2 rounded-full bg-red-500 motion-safe:animate-pulse" />
            Rec
          </span>
        )}
      </button>
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {/* The notes sit under the name, so they never cut it short (Legacy: beside it). */}
          <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 legacy:contents">
            <h3
              className="w-full truncate text-sm font-semibold legacy:w-auto legacy:min-w-0 legacy:flex-1"
              title={computer.name}
            >
              {computer.name}
            </h3>
            {computer.outdated && !changing && (
              <span
                title="A newer computer image exists: Update it from its … menu"
                className="shrink-0 rounded-full bg-warning/15 px-1.5 py-px text-[10px] font-medium text-warning"
              >
                Update available
              </span>
            )}
            {computer.resourceViewStale && (
              <span
                title="Its own memory and CPU figures (free, top) could not be restored after the LXCFS service restarted: restart this computer to refresh them"
                className="shrink-0 rounded-full bg-warning/15 px-1.5 py-px text-[10px] font-medium text-warning"
              >
                Restart to refresh
              </span>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Actions for ${computer.name}`}
            aria-haspopup="menu"
            disabled={!canManage}
            onClick={openMenu}
            className="min-h-11 min-w-11 shrink-0 cursor-pointer rounded-lg px-2 text-muted-foreground legacy:rounded-md hover:text-foreground focus-visible:border-border focus-visible:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:min-h-9 md:min-w-9"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="currentColor">
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </Button>
        </div>
        {failure && (
          <div
            role="alert"
            className="restart-note flex items-start gap-2 rounded-lg border border-destructive/30 legacy:rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1 break-words">{failure.message ?? 'The restart failed.'}</span>
            {onDismissFailure && (
              <button
                type="button"
                aria-label={`Dismiss the failed restart of ${computer.name}`}
                title="Dismiss"
                onClick={onDismissFailure}
                className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-destructive outline-none hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring"
              >
                ×
              </button>
            )}
          </div>
        )}
        {problem && (
          <div
            role="alert"
            className="restart-note space-y-1.5 rounded-lg border border-destructive/30 legacy:rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
          >
            <p className="break-words">{problem.message}</p>
            <div className="flex gap-2">
              {problem.onRetry && (
                <Button type="button" size="sm" variant="outline" onClick={problem.onRetry} disabled={!canManage}>
                  Try again
                </Button>
              )}
              {problem.onDismiss && (
                <Button type="button" size="sm" variant="ghost" onClick={problem.onDismiss}>
                  Dismiss
                </Button>
              )}
            </div>
          </div>
        )}
        {/* CPU starts at the left edge; memory begins at the card's centre. */}
        <div className="flex items-center gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <UsageDial
              label="CPU"
              value={computer.cpuPercent === null ? '—' : `${computer.cpuPercent.toFixed(1)}%`}
              fraction={cpuFraction}
            />
          </div>
          <div className="min-w-0 flex-1">
            <UsageDial
              label="Memory"
              value={memoryMiB === null ? '—' : `${memoryMiB} MB`}
              caption={limitMiB ? `of ${limitMiB} MB` : undefined}
              fraction={memoryMiB === null || !limitMiB ? null : memoryMiB / limitMiB}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
