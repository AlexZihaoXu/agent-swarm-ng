import { useId, useState } from 'react';
import type { RealAgent } from '@/use-chat';
import { cn } from '@/lib/utils';

type Todo = RealAgent['todos'][number];

function StatusIcon({ status, className }: { status: Todo['status']; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      className={cn(
        'size-3.5 shrink-0',
        status === 'completed'
          ? 'text-success'
          : status === 'in_progress'
            ? 'text-info'
            : status === 'blocked'
              ? 'text-warning'
              : 'text-muted-foreground',
        className,
      )}
    >
      <circle cx="8" cy="8" r="6.2" />
      {status === 'in_progress' && <path d="M8 1.8a6.2 6.2 0 0 1 0 12.4Z" fill="currentColor" stroke="none" />}
      {status === 'blocked' && <path d="M6.4 5.6v4.8M9.6 5.6v4.8" strokeLinecap="round" />}
      {status === 'completed' && <path d="m5.2 8.2 1.9 1.9 3.8-4" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

const LABELS: Record<Todo['status'], string> = {
  pending: 'pending',
  in_progress: 'in progress',
  blocked: 'waiting',
  completed: 'done',
};

/**
 * The agent's todo list (docs/agent-todos.md), live, under the conversation header: shown only while it has one.
 * Collapsed, icons with counts (pending, in progress, waiting when any, done) and the item in progress, else what it
 * waits for; expanded, the items. Kibo
 * collapsible/card/collapsible-card-4 (Card with Badge) with checkbox/standard/checkbox-standard-5 (Todo Style)
 * rows, read-only: the list is the agent's.
 */
export function AgentTodos({ todos }: { todos: Todo[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!todos.length) return null;
  const count = (status: Todo['status']) => todos.filter(todo => todo.status === status).length;
  const current = todos.find(todo => todo.status === 'in_progress');
  const waiting = current ? undefined : todos.find(todo => todo.status === 'blocked')?.reason;
  const shown = (['pending', 'in_progress', 'blocked', 'completed'] as const).filter(
    // What it waits for needs the room more than zeros do.
    status => count(status) || (status !== 'blocked' && !waiting),
  );
  const summary = shown.map(status => `${count(status)} ${LABELS[status]}`).join(', ');
  return (
    // A card on the messages' column (Legacy: a strip across the conversation).
    <div className="mx-auto w-[calc(100%-2rem)] max-w-[53.5rem] shrink-0 rounded-xl border border-border bg-card px-3.5 legacy:w-full legacy:max-w-none legacy:rounded-none legacy:border-0 legacy:border-b legacy:px-4 view-enter">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={`Todos: ${summary}${current ? `. Working on: ${current.content}` : waiting ? `. Waiting for: ${waiting}` : ''}`}
        onClick={() => setOpen(value => !value)}
        className="flex min-h-11 w-full cursor-pointer items-center gap-3 text-left text-xs outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:min-h-8"
      >
        <span className="font-medium text-foreground">Todos</span>
        <span className="flex items-center gap-2.5 tabular-nums text-muted-foreground" aria-hidden="true">
          {shown.map(status => (
            <span key={status} className="flex items-center gap-1" title={`${count(status)} ${LABELS[status]}`}>
              <StatusIcon status={status} />
              {count(status)}
            </span>
          ))}
        </span>
        <span
          className={cn('min-w-0 flex-1 truncate', waiting ? 'text-warning' : 'text-muted-foreground')}
          aria-hidden="true"
        >
          {current?.content ?? (waiting && `Waiting for: ${waiting}`)}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {/* Expands smoothly (grid rows 0fr → 1fr); instant with reduced motion. */}
      <div
        id={`${id}-list`}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
        inert={!open}
      >
        <ul className="min-h-0 space-y-1.5 overflow-hidden text-sm" aria-label="Todo items">
          {todos.map((todo, index) => (
            <li key={index} className={cn('flex items-start gap-2 last:pb-2.5')}>
              <StatusIcon status={todo.status} className="mt-0.5" />
              <span
                className={cn(
                  'min-w-0 break-words transition-colors',
                  todo.status === 'completed' && 'text-muted-foreground line-through',
                  todo.status === 'in_progress' && 'font-medium',
                )}
              >
                <span className="sr-only">{LABELS[todo.status]}: </span>
                {todo.content}
                {todo.reason && <span className="block text-xs text-warning">Waiting for: {todo.reason}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
