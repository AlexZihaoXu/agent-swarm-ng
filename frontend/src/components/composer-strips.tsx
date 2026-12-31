import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { paths } from '@/api/schema';
import { StatusIcon, TODO_LABELS, type Todo } from '@/components/agent-todos';
import { helperView, isHelperEntry } from '@/lib/activity-helpers';
import { cn } from '@/lib/utils';
import type { ActivityEntry } from '@/use-chat';

/**
 * What an agent has going, as lines tucked behind the top of its message box (after home-inference-cluster-v1): its
 * todo list, and what runs in the background. Each is one line that unfolds upwards, and goes when it is over
 * (docs/agent-todos.md#in-the-chat).
 */
export function ComposerStrips({
  agentId,
  todos,
  activity,
  working,
}: {
  agentId: string;
  todos: Todo[];
  activity?: readonly ActivityEntry[];
  /** The agent is in a turn: only then is an item really being worked on. */
  working: boolean;
}) {
  const background = useBackground(agentId, activity, working);
  return (
    <>
      <TodoStrip todos={todos} working={working} />
      <BackgroundStrip items={background} />
    </>
  );
}

const STAYS_MS = 2500;
const FOLDS_MS = 220;

/**
 * One strip: there while `on`, then a moment longer (`stays`), then folded away with what it last showed. What the
 * reader has open is not taken from under their eyes.
 */
function Strip({
  on,
  stays = 0,
  label,
  name,
  line,
  children,
}: {
  on: boolean;
  stays?: number;
  /** The section's name, and the button's with what the line says. */
  label: string;
  name: string;
  line: (open: boolean) => ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'there' | 'folding' | 'gone'>(on ? 'there' : 'gone');
  // There from the start (a chat just opened): it does not unfold, only one that comes later does.
  const first = useRef(on);
  useEffect(() => {
    if (on) return setState('there');
    first.current = false;
    if (open) return;
    let fold: ReturnType<typeof setTimeout>;
    const stay = setTimeout(() => {
      setState(current => (current === 'gone' ? current : 'folding'));
      fold = setTimeout(() => setState('gone'), FOLDS_MS);
    }, stays);
    return () => {
      clearTimeout(stay);
      clearTimeout(fold);
    };
  }, [on, open, stays]);
  if (state === 'gone' && !on) return null;
  return (
    <div
      className="composer-strip"
      data-fresh={!first.current || undefined}
      data-folds={(state === 'folding' && !on) || undefined}
    >
      <div>
        <section
          aria-label={label}
          className="mx-5 overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card/60 text-xs text-muted-foreground sm:mx-7"
        >
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-more`}
            aria-label={name}
            onClick={() => setOpen(value => !value)}
            className="flex h-11 w-full min-w-0 cursor-pointer items-center gap-2.5 px-3.5 text-left tabular-nums outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:h-[34px]"
          >
            {line(open)}
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className={cn(
                'size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none',
                open && 'rotate-180',
              )}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              {/* It opens upwards. */}
              <path d="m4 10 4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div
            id={`${id}-more`}
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
              open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
            inert={!open}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="max-h-[min(40dvh,20rem)] overflow-y-auto overscroll-contain border-t border-border px-3.5 py-2">
                {children}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

/** What it says beside its first words: gone while the whole is open below. */
function Gist({ open, className, children }: { open: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cn('min-w-0 flex-1 truncate transition-opacity duration-150', open && 'opacity-0', className)}>
      {children}
    </span>
  );
}

const ROUND = 2 * Math.PI * 6.2;

function TodoStrip({ todos, working }: { todos: Todo[]; working: boolean }) {
  // When the list is cleared, what folds away is what was there.
  const last = useRef(todos);
  if (todos.length) last.current = todos;
  const list = last.current;
  const done = list.filter(todo => todo.status === 'completed').length;
  const current = list.find(todo => todo.status === 'in_progress');
  const blocked = current ? undefined : list.find(todo => todo.status === 'blocked');
  const next = list.find(todo => todo.status === 'pending');
  const says = current
    ? current.content
    : blocked
      ? `Waiting for: ${blocked.reason ?? blocked.content}`
      : (next?.content ?? 'All done');
  return (
    <Strip
      on={todos.some(todo => todo.status !== 'completed')}
      stays={todos.length ? STAYS_MS : 0}
      label="Todos"
      name={`Todos: ${done} of ${list.length} done. ${current ? 'Working on: ' : !blocked && next ? 'Next: ' : ''}${says}`}
      line={open => (
        <>
          {blocked ? (
            <StatusIcon status="blocked" />
          ) : done === list.length ? (
            <StatusIcon status="completed" />
          ) : (
            // How much of it is done.
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="size-3.5 shrink-0 text-info"
            >
              <circle cx="8" cy="8" r="6.2" opacity={0.28} />
              <circle
                cx="8"
                cy="8"
                r="6.2"
                strokeDasharray={`${(ROUND * done) / Math.max(1, list.length)} ${ROUND}`}
                transform="rotate(-90 8 8)"
                className="transition-[stroke-dasharray] duration-300 ease-out motion-reduce:transition-none"
              />
            </svg>
          )}
          <span className="shrink-0 text-foreground">
            {done} of {list.length}
          </span>
          <Gist open={open} className={blocked && 'text-warning'}>
            {says}
          </Gist>
        </>
      )}
    >
      <ul className="space-y-1.5 text-sm" aria-label="Todo items">
        {list.map((todo, index) => (
          <li key={index} className="flex items-start gap-2.5">
            <StatusIcon
              status={todo.status}
              className={cn('mt-[3px]', todo.status === 'in_progress' && working && 'motion-safe:animate-pulse')}
            />
            <span
              className={cn(
                'min-w-0 break-words transition-colors',
                todo.status === 'completed' ? 'line-through' : 'text-foreground',
                todo.status === 'in_progress' && 'font-medium',
              )}
            >
              <span className="sr-only">{TODO_LABELS[todo.status]}: </span>
              {todo.content}
              {todo.reason && <span className="block text-xs text-warning">Waiting for: {todo.reason}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Strip>
  );
}

type Item =
  paths['/api/agents/{id}/background']['get']['responses'][200]['content']['application/json']['items'][number];
/** `said`: what kind of thing it is, before its own words. */
type Running = {
  id: string;
  kind: Item['kind'] | 'helper';
  said: string;
  text: string;
  detail?: string;
  startedAt: number;
  dueAt?: number | null;
};

const SAID: Record<Item['kind'], string> = {
  command: 'Watching',
  watch: 'Waiting until',
  listener: 'Listening to',
  recording: 'Recording',
  timer: 'Timer',
};
const ICONS: Record<Running['kind'], string> = {
  helper: 'M8 7.4a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM3 13.8c.3-2.6 2.3-4.2 5-4.2s4.7 1.6 5 4.2',
  command: 'm3.5 5 3 3-3 3M8.5 11.5h4',
  watch:
    'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8Zm6.2 1.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z',
  listener: 'M4 6.5a4 4 0 0 1 8 0c0 3 1.5 4 1.5 4.7h-11C2.5 10.5 4 9.5 4 6.5ZM6.7 13.5h2.6',
  recording: 'M8 13.8A5.8 5.8 0 1 0 8 2.2a5.8 5.8 0 0 0 0 11.6Zm0-3.8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  timer: 'M8 14A5.2 5.2 0 1 0 8 3.6 5.2 5.2 0 0 0 8 14Zm0-8v2.8l1.8 1.2M6.5 1.8h3',
};

/** Its helpers at work (live, from its activity) and what the server knows of the rest, oldest first. */
function useBackground(agentId: string, activity: readonly ActivityEntry[] | undefined, working: boolean): Running[] {
  const client = useQueryClient();
  const key = ['agent-background', agentId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const { data, error } = await api.GET('/api/agents/{id}/background', {
        params: { path: { id: agentId } },
        signal,
      });
      if (!data || error) throw new Error('Could not load what runs in the background.');
      return data.items;
    },
    refetchInterval: 5000,
    retry: false,
  });
  // Its timers changed, or a turn began or ended: likely something here did too.
  useEffect(() => {
    void client.invalidateQueries({ queryKey: key });
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === agentId) void client.invalidateQueries({ queryKey: key });
    };
    window.addEventListener('swarm-timers-updated', refresh);
    return () => window.removeEventListener('swarm-timers-updated', refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, working]);
  const helpers = (working ? (activity ?? []) : [])
    .filter(entry => isHelperEntry(entry.id) && entry.state === 'running')
    .map((entry): Running => {
      const view = helperView(entry);
      return {
        id: entry.id,
        kind: 'helper',
        said: view.kind,
        text: view.task,
        detail: view.doing,
        startedAt: entry.timestamp,
      };
    });
  const rest = (data ?? []).map((item): Running => ({
    ...item,
    said: SAID[item.kind],
    detail: item.computer ? `on ${item.computer}` : undefined,
  }));
  return [...helpers, ...rest].sort((a, b) => a.startedAt - b.startedAt);
}

/** "40s", "12m", "3h 5m": how long, in at most two units. */
export function span(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${Math.floor(hours / 24)}d`;
}

function KindIcon({ kind }: { kind: Running['kind'] }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-3.5 shrink-0', kind === 'recording' ? 'text-destructive' : 'text-info')}
    >
      <path d={ICONS[kind]} />
    </svg>
  );
}

function BackgroundStrip({ items }: { items: Running[] }) {
  const last = useRef(items);
  if (items.length) last.current = items;
  const list = last.current;
  const [now, setNow] = useState(() => Date.now());
  const some = items.length > 0;
  useEffect(() => {
    if (!some) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [some]);
  const one = list.length === 1 ? list[0]! : null;
  const time = (item: Running) =>
    item.dueAt ? (item.dueAt > now ? `in ${span(item.dueAt - now)}` : 'now') : span(now - item.startedAt);
  const words = (item: Running) => [item.said, item.text].filter(Boolean).join(' ');
  return (
    <Strip
      on={some}
      label="In the background"
      name={`In the background: ${one ? words(one) : `${list.length} things`}`}
      line={open => (
        <>
          {list.length > 0 && <KindIcon kind={(one ?? list.at(-1)!).kind} />}
          <span className="shrink-0 text-foreground">{one ? one.said : `${list.length} in the background`}</span>
          <Gist open={open} className={one?.kind === 'command' ? 'font-mono' : undefined}>
            {one ? one.text : list.map(words).join(' · ')}
          </Gist>
          {one && <span className="shrink-0">{time(one)}</span>}
        </>
      )}
    >
      <ul className="space-y-2 text-sm" aria-label="Running in the background">
        {list.map(item => (
          <li key={item.id} className="flex items-start gap-2.5">
            <span className="mt-[3px]">
              <KindIcon kind={item.kind} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-3 break-words text-foreground">
                {item.said}{' '}
                {item.kind === 'command' ? <code className="font-mono text-xs">{item.text}</code> : item.text}
              </span>
              {item.detail && <span className="line-clamp-2 break-words text-xs">{item.detail}</span>}
            </span>
            <span className="shrink-0 pt-0.5 text-xs tabular-nums">{time(item)}</span>
          </li>
        ))}
      </ul>
    </Strip>
  );
}
