import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { StatusIcon, TODO_LABELS, type Todo } from '@/components/agent-todos';
import { BackgroundList, KindIcon, timeOf, useNow, useRunning, type Running } from '@/components/background-work';
import { cn } from '@/lib/utils';
import type { ActivityEntry } from '@/use-chat';

/**
 * What an agent has going, as lines tucked behind the top of its message box (after home-inference-cluster-v1): its
 * todo list, and the work going on in the background. Each is one line that unfolds upwards, and goes when it is over
 * (docs/agent-todos.md#in-the-chat). What only waits, like timers, is in the header (waiting-work.tsx).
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
  const running = useRunning(agentId, activity, working);
  return (
    <>
      <TodoStrip todos={todos} working={working} />
      <RunningStrip items={running} />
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

function RunningStrip({ items }: { items: Running[] }) {
  const last = useRef(items);
  if (items.length) last.current = items;
  const list = last.current;
  const some = items.length > 0;
  const now = useNow(some);
  const one = list.length === 1 ? list[0]! : null;
  const words = (item: Running) => [item.said, item.text].filter(Boolean).join(' ');
  return (
    <Strip
      on={some}
      label="Running"
      name={`Running: ${one ? words(one).replace(/^Running /, '') : `${list.length} things`}`}
      line={open => (
        <>
          {list.length > 0 && <KindIcon kind={(one ?? list.at(-1)!).kind} />}
          <span className="shrink-0 text-foreground">{one ? one.said : `${list.length} running`}</span>
          <Gist open={open} className={one?.kind === 'command' ? 'font-mono' : undefined}>
            {one ? one.text : list.map(words).join(' · ')}
          </Gist>
          {one && <span className="shrink-0">{timeOf(one, now)}</span>}
        </>
      )}
    >
      <BackgroundList items={list} now={now} label="Running in the background" />
    </Strip>
  );
}
