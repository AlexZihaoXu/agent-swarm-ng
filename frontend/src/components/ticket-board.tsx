import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  getFirstCollision,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DropAnimation,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createPortal } from 'react-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { AssigneeAvatar } from '@/components/ticket-assignee';
import { TicketContextMenu, type TicketCommands } from '@/components/ticket-menu';
import {
  dueLabel,
  dueState,
  priorityOf,
  stateColor,
  type BoardState,
  type TicketPlace,
  type TicketState,
  type TicketSummary,
} from '@/lib/tickets';
import type { ChatAgent } from '@/use-chat';
import { cn } from '@/lib/utils';

/** Ticket numbers per column, by state id. */
type Columns = Record<string, number[]>;
const COLUMN = 'column:';
const columnId = (stateId: string) => `${COLUMN}${stateId}`;
/** Clicks right after a drop are the drop's own (a mouse released on its card, a Space key's keyup), not "open". */
const CLICK_AFTER_DROP_MS = 400;

const group = (tickets: TicketSummary[], states: BoardState[]) => {
  const columns: Columns = Object.fromEntries(states.map(state => [state.id, [] as number[]]));
  for (const ticket of tickets) columns[ticket.state.id]?.push(ticket.number);
  return columns;
};

/** A state's colour dot (its name is beside it, or read out). */
export function StateDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-2 shrink-0 rounded-full', className)}
      style={{ backgroundColor: stateColor(color) }}
    />
  );
}
const reducedQuery = () => window.matchMedia('(prefers-reduced-motion: reduce)');
function useReducedMotion() {
  return useSyncExternalStore(
    notify => {
      const query = reducedQuery();
      query.addEventListener('change', notify);
      return () => query.removeEventListener('change', notify);
    },
    () => reducedQuery().matches,
  );
}

export function Working() {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-live">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-live motion-safe:animate-pulse" />
      working
    </span>
  );
}
export const isWorking = (ticket: TicketSummary, working: Set<string>) =>
  ticket.state.category === 'started' && ticket.assignee?.kind === 'agent' && working.has(ticket.assignee.id);
export function Labels({ labels }: { labels: string[] }) {
  return labels.map(label => (
    <span
      key={label}
      className="rounded-full border border-border px-2 py-px text-[11px] text-muted-foreground legacy:rounded-md legacy:px-1.5 legacy:py-0.5"
    >
      {label}
    </span>
  ));
}

/**
 * A ticket's marks on a card or a list row (docs/tickets.md): "Archived", "Blocked" while an open ticket blocks it,
 * its sub-issues done of all, and its due date (amber today, red once overdue).
 */
export function BoardMarks({ ticket, today }: { ticket: TicketSummary; today: string }) {
  const due = dueState(ticket.due, ticket.state.category, today);
  const { done, total } = ticket.subIssues;
  return (
    <>
      {ticket.archived && <ArchivedMark />}
      {ticket.blocked && (
        <span
          title="An open ticket blocks it"
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-1.5 text-[11px] font-medium text-destructive legacy:rounded-md legacy:border-destructive/40 legacy:text-red-300"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="m5.7 5.7 12.6 12.6" />
          </svg>
          Blocked
        </span>
      )}
      {total > 0 && (
        <span
          title={`${done} of ${total} sub-issues done`}
          className={cn(
            'inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-muted-foreground',
            done === total && 'text-success',
          )}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3 -rotate-90">
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2.5" />
            <circle
              cx="8"
              cy="8"
              r="6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeDasharray={`${(done / total) * 37.7} 37.7`}
            />
          </svg>
          {done}/{total}
          <span className="sr-only"> sub-issues done</span>
        </span>
      )}
      {ticket.due && (
        <span
          title={`Due ${ticket.due}${due === 'overdue' ? ' (overdue)' : ''}`}
          className={cn(
            'inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground',
            due === 'today' && 'text-warning',
            due === 'overdue' && 'font-medium text-destructive legacy:text-red-300',
          )}
        >
          <span className="sr-only">{due === 'overdue' ? 'Overdue, was due' : 'Due'} </span>
          {dueLabel(ticket.due, today)}
        </span>
      )}
    </>
  );
}

/** Shown on an archived ticket (its card, row, chip or detail). */
export function ArchivedMark() {
  return (
    <span
      title="Archived: hidden from the board unless Show archived is on"
      className="inline-flex shrink-0 items-center rounded-full border border-border bg-muted px-2 legacy:rounded-md legacy:px-1.5 text-[11px] font-medium text-muted-foreground"
    >
      Archived
    </span>
  );
}

const cardClass =
  'relative flex w-full cursor-pointer touch-manipulation select-none flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left ao-raised outline-none transition-colors [-webkit-touch-callout:none] hover:border-foreground/25 legacy:rounded-md legacy:border-white/10 legacy:bg-muted legacy:hover:border-foreground/25 legacy:hover:bg-[#383838] focus-visible:ring-2 focus-visible:ring-ring';

function CardBody({
  ticket,
  agents,
  working,
  today,
}: {
  ticket: TicketSummary;
  agents: ChatAgent[];
  working: Set<string>;
  today: string;
}) {
  // Without marks to show, the last row holds the assignee alone, which sits in the card's corner (Legacy: in the row).
  const bare =
    !ticket.labels.length &&
    !ticket.links.length &&
    !ticket.archived &&
    !ticket.blocked &&
    !ticket.due &&
    !ticket.subIssues.total;
  return (
    <>
      <span className="flex items-center gap-2 pr-6 text-xs legacy:pr-0">
        <span className="text-muted-foreground tabular-nums legacy:font-mono">{ticket.key}</span>
        {ticket.priority !== 'none' && (
          <span className={priorityOf(ticket.priority).tone}>{priorityOf(ticket.priority).label}</span>
        )}
        {isWorking(ticket, working) && <Working />}
      </span>
      <span className="text-sm leading-snug [overflow-wrap:anywhere]">{ticket.title}</span>
      <span className={cn('flex flex-wrap items-center gap-1.5', bare && '-mt-2 legacy:mt-0')}>
        <Labels labels={ticket.labels} />
        <span className="ml-auto flex flex-wrap items-center justify-end gap-2 text-[11px] text-muted-foreground">
          <BoardMarks ticket={ticket} today={today} />
          {ticket.links.length > 0 && (
            <span>
              {ticket.links.length} link{ticket.links.length === 1 ? '' : 's'}
            </span>
          )}
          <AssigneeAvatar
            assignee={ticket.assignee}
            agents={agents}
            className="absolute right-2.5 top-2.5 legacy:static"
          />
          <span className="sr-only">{ticket.assignee ? `Assigned to ${ticket.assignee.name}` : 'Unassigned'}</span>
        </span>
      </span>
    </>
  );
}

/**
 * A card: click (or Enter) opens it; dragging it (mouse, press-and-hold, or Space and the arrows) moves it; a
 * right-click (or the context-menu key) opens its menu, never a touch (press-and-hold is the drag).
 */
function SortableCard({
  ticket,
  reduced,
  commands,
  onOpen,
  children,
}: {
  ticket: TicketSummary;
  reduced: boolean;
  commands: TicketCommands;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: ticket.number,
    transition: reduced ? null : { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <TicketContextMenu ticket={ticket} commands={commands} touch={false}>
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-roledescription="draggable ticket"
          data-ticket-number={ticket.number}
          onClick={onOpen}
          className={cn(
            cardClass,
            // The spot it will land in: a dashed outline of the card, its text faded.
            isDragging &&
              'border-dashed border-primary/60 bg-primary/5 shadow-none legacy:border-primary/60 legacy:bg-primary/5 [&>*]:opacity-30',
            commands.leaving.has(ticket.number) && 'ticket-leaving',
          )}
        >
          {children}
        </button>
      </TicketContextMenu>
    </li>
  );
}

function Column({
  state,
  count,
  active,
  children,
}: {
  state: BoardState;
  count: number;
  /** The dragged card is in this column now. */
  active: boolean;
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: columnId(state.id) });
  const label = state.name;
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        'flex max-h-full w-[min(18rem,82vw)] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-transparent bg-sidebar ao-card ring-2 legacy:rounded-lg legacy:border-border legacy:bg-background ring-transparent transition-[box-shadow,background-color,border-color] duration-200 md:w-auto md:min-w-52 md:flex-1 legacy:md:min-w-56',
        active && 'border-primary/40 bg-primary/5 ring-primary/40 legacy:border-primary/40 legacy:bg-primary/5',
      )}
    >
      <h3 className="flex shrink-0 items-center gap-2 p-3 text-sm font-semibold">
        <StateDot color={state.color} />
        {label}
        <span className="text-xs font-normal text-muted-foreground">{count}</span>
      </h3>
      <ScrollArea label={`${label} tickets`} className="min-h-0 flex-1">
        <ul className="flex min-h-12 flex-col gap-2 px-2 pb-2">{children}</ul>
      </ScrollArea>
    </section>
  );
}

/**
 * Kibo kanban (docs/tickets.md#dragging): one column per workflow state, cards that open the ticket and drag (dnd-kit,
 * as Kibo's kanban) to another column or place. A drop shows at once and saves as the detail's state change plus a
 * place; a failure puts it back with a message. While a card is held the board keeps the order it had when picked up
 * (live changes land after the drop). Phones scroll the columns sideways; a press-and-hold picks a card up.
 */
export function Board({
  states,
  tickets,
  agents,
  working,
  today,
  commands,
  onOpen,
  onMove,
}: {
  /** The columns: the board's states in order (canceled ones only when the filter asks for them). */
  states: BoardState[];
  tickets: TicketSummary[];
  agents: ChatAgent[];
  working: Set<string>;
  /** Today in the viewer's time zone (YYYY-MM-DD): due dates before it are overdue. */
  today: string;
  /** The cards' menus (docs/tickets.md#archive). */
  commands: TicketCommands;
  onOpen: (ticket: TicketSummary) => void;
  onMove: (ticket: TicketSummary, state: TicketState, place: TicketPlace) => Promise<unknown>;
}) {
  const reduced = useReducedMotion();
  const live = useMemo(() => group(tickets, states), [tickets, states]);
  const byNumber = useMemo(() => new Map(tickets.map(ticket => [ticket.number, ticket])), [tickets]);
  const byId = useMemo(() => new Map(states.map(state => [state.id, state])), [states]);
  const [drag, setDrag] = useState<{ number: number; from: string; start: Columns; columns: Columns } | null>(null);
  const [error, setError] = useState('');
  const dropped = useRef(0);
  const release = () => {
    dropped.current = Date.now();
    setDrag(null);
  };
  const [landed, setLanded] = useState<{ columns: Columns } | null>(null);
  const columns = drag?.columns ?? landed?.columns ?? live;
  // Kept for the announcements and the collision check, which dnd-kit calls outside React's render.
  const current = useRef(columns);
  current.current = columns;

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      // Enter opens the ticket; Space picks it up.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] },
    }),
  );
  function columnOf(id: UniqueIdentifier | undefined, from = current.current): string | undefined {
    if (typeof id === 'string' && id.startsWith(COLUMN)) return id.slice(COLUMN.length);
    return states.find(state => from[state.id]?.includes(id as number))?.id;
  }
  // Up and down move within the column (dnd-kit's sortable keys); left and right go to the top of the next column.
  function keyboardCoordinates(...[event, args]: Parameters<KeyboardCoordinateGetter>) {
    const step = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0;
    if (!step) return sortableKeyboardCoordinates(event, args);
    event.preventDefault();
    const { active, droppableRects } = args.context;
    const index = states.findIndex(state => state.id === columnOf(active?.id));
    const next = states[index + step]?.id;
    const column = next && droppableRects.get(columnId(next));
    if (!column) return undefined;
    const first = droppableRects.get(current.current[next]?.[0] ?? '');
    return {
      x: column.left + (column.width - (args.context.collisionRect?.width ?? 0)) / 2,
      y: first ? first.top - 4 : column.top + 48,
    };
  }
  // Over a column, the card nearest the pointer in it (dnd-kit's multiple-containers recipe), else the column.
  const collision: CollisionDetection = args => {
    const pointer = pointerWithin(args);
    const hits = pointer.length ? pointer : rectIntersection(args);
    const over = getFirstCollision(hits, 'id');
    const column = typeof over === 'string' ? columnOf(over) : undefined;
    if (column && current.current[column]?.length) {
      const cards = new Set<UniqueIdentifier>(current.current[column]);
      const nearest = closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter(container => cards.has(container.id)),
      });
      if (nearest.length) return nearest;
    }
    return over === null ? [] : [{ id: over }];
  };

  const describe = (number: UniqueIdentifier) => {
    const ticket = byNumber.get(number as number);
    return ticket ? `${ticket.key} “${ticket.title}”` : 'The ticket';
  };
  const spot = (number: UniqueIdentifier) => {
    const column = columnOf(number);
    const items = column ? current.current[column] : undefined;
    if (!column || !items) return '';
    return `${byId.get(column)?.name ?? 'Column'}, position ${items.indexOf(number as number) + 1} of ${items.length}`;
  };
  // Only a new spot is announced (dnd-kit reports every change of what the card is over).
  const announced = useRef('');
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      announced.current = spot(active.id);
      return `Picked up ${describe(active.id)} in ${announced.current}.`;
    },
    onDragOver: ({ active, over }) => {
      const now = over ? spot(active.id) : '';
      if (now === announced.current) return undefined;
      announced.current = now;
      return now ? `${describe(active.id)}: ${now}.` : `${describe(active.id)} is not over a column.`;
    },
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${describe(active.id)} in ${spot(active.id)}.` : `${describe(active.id)} was put back.`,
    onDragCancel: ({ active }) => `Cancelled. ${describe(active.id)} was put back.`,
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const from = columnOf(active.id);
    const to = columnOf(over?.id);
    if (!over || !from || !to || from === to) return;
    setDrag(previous => {
      if (!previous) return previous;
      const target = previous.columns[to] ?? [];
      const overIndex = target.indexOf(over.id as number);
      const translated = active.rect.current.translated;
      const below = overIndex >= 0 && translated && translated.top > over.rect.top + over.rect.height / 2;
      const index = overIndex < 0 ? target.length : overIndex + (below ? 1 : 0);
      const number = active.id as number;
      return {
        ...previous,
        columns: {
          ...previous.columns,
          [from]: (previous.columns[from] ?? []).filter(item => item !== number),
          [to]: [...target.slice(0, index), number, ...target.slice(index)],
        },
      };
    });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const held = drag;
    release();
    const column = held && over ? columnOf(active.id, held.columns) : undefined;
    const state = column ? byId.get(column) : undefined;
    if (!held || !column || !state) return;
    let items = held.columns[column] ?? [];
    const from = items.indexOf(held.number);
    const to = items.indexOf(over!.id as number);
    if (to >= 0 && to !== from) items = arrayMove(items, from, to);
    const index = items.indexOf(held.number);
    if (column === held.from && held.start[column]?.indexOf(held.number) === index) return;
    const ticket = byNumber.get(held.number);
    if (!ticket) return;
    setError('');
    // The board shows where it landed until the save answers (no frame of the old order under the drop animation).
    const token = { columns: { ...held.columns, [column]: items } };
    setLanded(token);
    const { id, name, color, category } = state;
    onMove(ticket, { id, name, color, category }, { after: items[index - 1], before: items[index + 1] })
      .catch((failure: unknown) =>
        setError(
          `${ticket.key} could not be moved to ${state.name}: ${(failure instanceof Error ? failure.message : 'the change was not saved').replace(/\.$/, '')}. It is back where it was.`,
        ),
      )
      .finally(() => setLanded(current => (current === token ? null : current)));
  };

  const held = drag ? byNumber.get(drag.number) : undefined;
  const dropAnimation: DropAnimation | null = reduced
    ? null
    : {
        duration: 220,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        sideEffects: defaultDropAnimationSideEffects({
          className: { dragOverlay: 'ticket-settling' },
          styles: { active: { opacity: '0' } },
        }),
      };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && (
        <p
          role="alert"
          className="mx-4 mt-3 flex items-start gap-3 rounded-xl legacy:rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive motion-safe:animate-[view-in_200ms_ease-out] md:mx-6"
        >
          <span className="flex-1">{error}</span>
          <button type="button" className="cursor-pointer text-xs underline" onClick={() => setError('')}>
            Dismiss
          </button>
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'Press Enter to open the ticket. To move it, press Space, use the arrow keys to choose a column and place, then Space to drop it or Escape to cancel.',
          },
        }}
        onDragStart={({ active }) => {
          const number = active.id as number;
          const from = columnOf(number, columns);
          if (from) setDrag({ number, from, start: columns, columns });
        }}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={release}
      >
        <div
          className={cn(
            // Three flat layers: the page, columns, cards (Legacy, darkest first: the header's near-black, the page's grey, cards).
            'flex min-h-0 flex-1 snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 legacy:bg-sidebar pb-[calc(6rem+env(safe-area-inset-bottom))] pt-1 legacy:pt-4 motion-safe:animate-[view-in_260ms_cubic-bezier(0.22,1,0.36,1)] md:snap-none md:px-6 md:pb-6',
            // Snapping would fight the auto-scroll near the edges while a card is held.
            drag && 'snap-none',
          )}
        >
          {states.map(state => {
            const cards = (columns[state.id] ?? []).flatMap(number => byNumber.get(number) ?? []);
            return (
              <Column
                key={state.id}
                state={state}
                count={cards.length}
                active={Boolean(drag) && columnOf(drag?.number) === state.id}
              >
                <SortableContext items={cards.map(ticket => ticket.number)} strategy={verticalListSortingStrategy}>
                  {cards.map(ticket => (
                    <SortableCard
                      key={ticket.id}
                      ticket={ticket}
                      reduced={reduced}
                      commands={commands}
                      onOpen={() => {
                        if (!drag && Date.now() - dropped.current > CLICK_AFTER_DROP_MS) onOpen(ticket);
                      }}
                    >
                      <CardBody ticket={ticket} agents={agents} working={working} today={today} />
                    </SortableCard>
                  ))}
                </SortableContext>
                {!cards.length && <li className="px-1 py-2 text-xs text-muted-foreground">Nothing here.</li>}
              </Column>
            );
          })}
        </div>
        {/* In the body, as Kibo's: a transformed ancestor (the tab's own transition) would offset a fixed overlay. */}
        {createPortal(
          <DragOverlay dropAnimation={dropAnimation} zIndex={60}>
            {held && (
              <div
                className={cn(
                  cardClass,
                  'ticket-lift cursor-grabbing border-primary/50 ring-2 legacy:border-primary/50 ring-primary/60',
                )}
              >
                <CardBody ticket={held} agents={agents} working={working} today={today} />
              </div>
            )}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
    </div>
  );
}
