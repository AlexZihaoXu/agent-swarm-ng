import { useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { BackgroundList, KindIcon, useNow, useWaiting, type Running } from '@/components/background-work';

const NAMES: [kind: Running['kind'], one: string, more: string][] = [
  ['timer', 'timer', 'timers'],
  ['watch', 'watch', 'watches'],
  ['listener', 'terminal listener', 'terminal listeners'],
];
const counts = (items: Running[]) =>
  NAMES.map(([kind, one, more]) => {
    const count = items.filter(item => item.kind === kind).length;
    return { kind, count, words: `${count} ${count === 1 ? one : more}` };
  }).filter(({ count }) => count > 0);

/** "Waiting for: 1 timer, 2 watches". */
export const waitingName = (items: Running[]) =>
  `Waiting for: ${counts(items)
    .map(({ words }) => words)
    .join(', ')}`;

/** An icon and how many, for each kind there is. */
export function WaitingCounts({ items }: { items: Running[] }) {
  return (
    <span aria-hidden="true" className="flex items-center gap-2.5 tabular-nums">
      {counts(items).map(({ kind, count }) => (
        <span key={kind} className="flex items-center gap-1">
          <KindIcon kind={kind} />×{count}
        </span>
      ))}
    </span>
  );
}

/**
 * What an agent waits for (timers, watches, terminal listeners), counted in the chat's header; the whole list opens
 * below it. Phones have no room for it there: their ⋯ menu shows the counts and opens the list under itself (`opener`).
 */
export function WaitingWork({
  agentId,
  working,
  opener,
  onClose,
}: {
  agentId: string;
  working: boolean;
  opener: HTMLElement | null;
  onClose: () => void;
}) {
  const items = useWaiting(agentId, working);
  const [here, setHere] = useState(false);
  const open = here || Boolean(opener);
  // Kept while it closes: it shrinks back to, and gives the focus back to, what opened it.
  const from = useRef(opener);
  if (opener) from.current = opener;
  else if (here) from.current = null;
  // The last one going does not close the list under the reader's eyes.
  const last = useRef(items);
  if (items.length) last.current = items;
  const now = useNow(open);
  const list = items.length ? items : last.current;
  if (!list.length || (!items.length && !open)) return null;
  return (
    <Popover.Root
      open={open}
      onOpenChange={value => {
        setHere(value);
        if (!value) onClose();
      }}
    >
      {from.current && <Popover.Anchor virtualRef={{ current: from.current }} />}
      <Popover.Trigger
        aria-label={waitingName(list)}
        title={waitingName(list)}
        className="hidden h-8 shrink-0 cursor-pointer items-center rounded-full px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground legacy:rounded-md legacy:hover:bg-muted md:flex"
      >
        <WaitingCounts items={list} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          aria-label="Waiting for"
          onCloseAutoFocus={event => {
            if (!from.current) return;
            event.preventDefault();
            from.current.focus();
          }}
          className="menu-motion z-[60] flex outline-none max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-muted-foreground ao-top shadow-lg legacy:rounded-lg"
        >
          <div className="min-h-0 overflow-y-auto overscroll-contain p-3.5">
            <BackgroundList items={list} now={now} label="Waiting for" />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
