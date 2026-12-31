import type { PlatformStore } from './platform-store';
import { CLOCK_TIME, clockWords, daysColumn, daysOf, nextClockTime, type Day } from './clock-times';
import { platformZone } from './time-notes';

export const TIMER_NOTE_MAX = 256;
/** Timers may be set up to 30 days ahead; reminders repeat no more often than every 10 seconds. */
export const MAX_DELAY_SECONDS = 30 * 24 * 60 * 60;
export const MIN_REMINDER_SECONDS = 10;
/**
 * Reminders more often than every 5 minutes need `times`, at most 360 (an hour at 10 s): untrusted content must not
 * be able to set an endless fast loop of model turns.
 */
export const FAST_REMINDER_SECONDS = 300;
export const MAX_FAST_REMINDER_TIMES = 360;
/** Pending timers and reminders one agent may hold at once. */
export const MAX_ACTIVE_TIMERS = 25;

/** A quiet check reads the agent's whole context, so it runs no more often than this. */
export const MIN_QUIET_SECONDS = 300;
/** How many of its last outcomes a quiet reminder keeps, and how much of what was said. */
export const QUIET_OUTCOMES = 5;
export const QUIET_TEXT_MAX = 80;

export type TimerKind = 'timer' | 'reminder';
/**
 * How a quiet check ended: nothing new; it told its owner (in the private chat) or did something else; it became part
 * of a turn a message started; or its model failed.
 */
export type QuietResult = 'nothing' | 'told' | 'acted' | 'joined' | 'failed';
export type QuietOutcome = { at: string; result: QuietResult; text?: string };
type Row = {
  id: string;
  agentId: string;
  kind: string;
  note: string;
  nextAt: Date;
  intervalMs: number | null;
  total: number | null;
  fired: number;
  lastFiredAt: Date | null;
  human: boolean;
  createdAt: Date;
  at: string;
  days: string;
  quiet: boolean;
  lastNote: string;
  outcomes: string;
};
type EventKind = TimerKind | 'ticket' | 'quiet';
/**
 * Hands a firing to its agent as a platform event whose message id is `eventId` (its PendingTimerEvent row). A quiet
 * check (`timerId`: its reminder) waits for the agent to be idle, so it answers at once with when the check is over.
 */
export type Deliver = (
  agentId: string,
  kind: EventKind,
  text: string,
  human: boolean,
  eventId: string,
  timerId?: string,
) => Promise<boolean | { finished: Promise<unknown> }>;

/** Reminders that need the owner's grant (Agent.quietChecks), and the rows that may fire now. */
const GATED = { OR: [{ at: { not: '' } }, { quiet: true }] };
const MAY_FIRE = { OR: [{ at: '', quiet: false }, { agent: { quietChecks: true } }] };
/** How soon a changed time zone of an owner reaches the clock-time reminders of their agents. */
const FOLLOW_ZONE_MS = 60_000;

export class TimerError extends Error {}
/** One owner change to a timer or reminder (cancel, or any of the rest). */
export type TimerChange = {
  id: string;
  cancel?: boolean;
  note?: string;
  /** ISO time of the next firing. */
  nextAt?: string;
  everySeconds?: number;
  /** Times in all (reminders); null: until cancelled. */
  total?: number | null;
  /** A clock-time reminder's time and days. */
  at?: string;
  days?: Day[];
  quiet?: boolean;
};

const outcomesOf = (row: Row): QuietOutcome[] => {
  try {
    return JSON.parse(row.outcomes) as QuietOutcome[];
  } catch {
    return [];
  }
};
/** What an agent and its owner see about one of its timers. */
export function timerView(row: Row, { zone, granted }: { zone: string; granted: boolean }) {
  return {
    id: row.id,
    kind: row.kind as TimerKind,
    note: row.note,
    nextAt: row.nextAt.toISOString(),
    ...(row.intervalMs ? { everySeconds: row.intervalMs / 1000 } : {}),
    ...(row.kind === 'reminder' ? { fired: row.fired, total: row.total ?? ('unlimited' as const) } : {}),
    ...(row.at ? { at: row.at, days: daysOf(row.days), timeZone: zone } : {}),
    ...(row.quiet ? { quiet: true, outcomes: outcomesOf(row) } : {}),
    // Kept, but not firing: its owner does not (or no longer) allow clock times and quiet checks.
    ...((row.at || row.quiet) && !granted ? { paused: true } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Agents' own timers and repeating reminders. They are rows in the platform database (committed before the tool
 * returns), so they survive restarts and power loss: on start the scheduler picks up what is pending, and anything
 * that came due while the platform was down fires once, saying how late it is. One scheduler handle always points
 * at the next due row; a firing is committed before it is delivered, so an event is never delivered twice.
 *
 * A firing is also saved as a PendingTimerEvent in the same transaction, removed once a turn processed it (`seen`).
 * Delivery hands the event to an in-memory run queue, so one still pending at start (the platform stopped before
 * the agent saw it) is delivered again, saying so: an agent always hears about every firing.
 *
 * Clock times and quiet reminders need the owner's grant, checked when they are set and by every firing: without it
 * they stay, paused. A quiet reminder has at most one check pending: a firing while one still waits or runs is
 * counted only, and a newer one replaces one that failed.
 */
export class AgentTimers {
  private handle?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private again = false;
  private closed = false;
  /** Reminders whose quiet check is waiting for its agent, or running. */
  private checking = new Set<string>();
  constructor(
    private database: PlatformStore,
    private deliver: Deliver,
    private now = () => Date.now(),
    /** An agent's timers changed (set, cancelled, fired, edited by its owner): dashboards refresh their list. */
    private changed: (agentId: string) => void = () => {},
  ) {}

  /** Resolves once the saved events were handed over again (ticket due reminders start after that). */
  start() {
    const redelivered = this.redeliver().catch(() => {});
    this.wake();
    return redelivered;
  }
  /**
   * Firings the platform stopped before their agents saw: delivered again, once per start, and for one agent when it
   * is resumed (a paused agent's firings wait: docs/agent-export.md).
   */
  async redeliver(agentId?: string) {
    await this.database.initialize();
    const pending = await this.database.client.pendingTimerEvent.findMany({
      where: agentId ? { agentId } : {},
      orderBy: { createdAt: 'asc' },
    });
    for (const event of pending) {
      if (this.closed) return;
      const why = agentId ? 'you were paused then' : 'the platform restarted before you saw it';
      const what =
        event.kind === 'ticket'
          ? 'ticket event arrived'
          : event.kind === 'quiet'
            ? 'quiet check was due'
            : `${event.kind} fired`;
      const text = `[Delivered again: this ${what} at ${event.createdAt.toISOString()}, but ${why}.]\n${event.text}`;
      const delivered = await this.hand({ ...event, text });
      if (!delivered && !(await this.database.findAgent(event.agentId)))
        await this.database.client.pendingTimerEvent.deleteMany({ where: { agentId: event.agentId } });
    }
  }
  private async hand(event: {
    id: string;
    agentId: string;
    kind: string;
    text: string;
    human: boolean;
    timerId: string | null;
  }) {
    const { timerId } = event;
    if (timerId) this.checking.add(timerId);
    const done = () => void (timerId && this.checking.delete(timerId));
    try {
      const delivered = await this.deliver(
        event.agentId,
        event.kind as EventKind,
        event.text,
        event.human,
        event.id,
        timerId ?? undefined,
      );
      if (typeof delivered === 'object') void delivered.finished.then(done, done);
      else done();
      return Boolean(delivered);
    } catch {
      done();
      return false;
    }
  }
  /** A turn processed these platform events: those that were timer firings are done. */
  async seen(eventIds: string[]) {
    if (!eventIds.length) return;
    await this.database.initialize();
    await this.database.client.pendingTimerEvent.deleteMany({ where: { id: { in: eventIds } } });
  }
  /** Whether a quiet check may start now: not cancelled or replaced meanwhile, and still granted. */
  async mayCheck(agentId: string, eventId: string) {
    const client = this.database.client;
    if (!(await client.pendingTimerEvent.findUnique({ where: { id: eventId } }))) return false;
    if ((await this.agent(agentId)).granted) return true;
    await client.pendingTimerEvent.deleteMany({ where: { id: eventId } });
    return false;
  }
  /** A quiet check ended: its outcome and the note it left are kept with the reminder, and its event is done. */
  async checked(
    agentId: string,
    timerId: string,
    eventId: string,
    { result, text, note }: { result: QuietResult; text?: string; note?: string },
  ) {
    const client = this.database.client;
    const row = await client.agentTimer.findUnique({ where: { id: timerId } });
    const at = new Date(this.now()).toISOString();
    const outcome = {
      at,
      result,
      ...(text ? { text: text.replace(/\s+/g, ' ').trim().slice(0, QUIET_TEXT_MAX) } : {}),
    };
    await client.$transaction([
      // Like any failed turn's event, a failed check's stays: the next start delivers it again, the next firing replaces it.
      ...(result === 'failed' ? [] : [client.pendingTimerEvent.deleteMany({ where: { id: eventId } })]),
      ...(row
        ? [
            client.agentTimer.updateMany({
              where: { id: timerId },
              data: {
                outcomes: JSON.stringify([outcome, ...outcomesOf(row)].slice(0, QUIET_OUTCOMES)),
                ...(note ? { lastNote: `${at.slice(0, 16).replace('T', ' ')} UTC: ${note}` } : {}),
              },
            }),
          ]
        : []),
    ]);
    this.changed(agentId);
  }
  /**
   * The owner allows clock times and quiet checks, or takes that back. What came due while they were paused is
   * skipped, not made up for.
   */
  async grant(agentId: string, on: boolean) {
    await this.database.initialize();
    const client = this.database.client;
    const now = this.now();
    const { zone } = await this.agent(agentId);
    const overdue = on
      ? await client.agentTimer.findMany({ where: { agentId, nextAt: { lte: new Date(now) }, ...GATED } })
      : [];
    await client.$transaction([
      ...overdue.map(row =>
        client.agentTimer.updateMany({ where: { id: row.id }, data: { nextAt: following(row, zone, now).nextAt } }),
      ),
      client.agent.updateMany({ where: { id: agentId }, data: { quietChecks: on } }),
    ]);
    this.wake();
    this.changed(agentId);
  }
  /** The owner's time zone (the platform's without one) and whether they allow clock times and quiet checks. */
  private async agent(agentId: string) {
    const agent = await this.database.client.agent.findUnique({
      where: { id: agentId },
      select: { quietChecks: true, organization: { select: { owner: { select: { timeZone: true } } } } },
    });
    return { zone: agent?.organization.owner.timeZone || platformZone(), granted: Boolean(agent?.quietChecks) };
  }
  /** Clock times follow the owner's zone, whatever changed it (Settings, a move to someone else's organization). */
  private async follow(agentId?: string) {
    const now = this.now();
    const rows = await this.database.client.agentTimer.findMany({
      where: { at: { not: '' }, ...(agentId ? { agentId } : {}) },
      include: { agent: { select: { organization: { select: { owner: { select: { timeZone: true } } } } } } },
    });
    let moved = false;
    for (const row of rows) {
      if (row.nextAt.getTime() <= now) continue; // due: it fires first
      const zone = row.agent.organization.owner.timeZone || platformZone();
      const nextAt = new Date(nextClockTime(row.at, row.days, zone, now));
      if (nextAt.getTime() === row.nextAt.getTime()) continue;
      moved = true;
      await this.database.client.agentTimer.updateMany({ where: { id: row.id, nextAt: row.nextAt }, data: { nextAt } });
    }
    return { any: rows.length > 0, moved };
  }
  close() {
    this.closed = true;
    clearTimeout(this.handle);
  }
  /** Resolves once no scheduler pass is running (tests and shutdown). */
  async idle() {
    while (this.running) await this.running;
  }
  /** Fires whatever is due now (the scheduler does this on its own; tests use it to step a controlled clock). */
  check() {
    this.wake();
    return this.idle();
  }

  async create(
    agentId: string,
    input: {
      kind: TimerKind;
      /** From now to the first firing (a clock-time reminder works it out). */
      delaySeconds?: number;
      everySeconds?: number;
      /** Instead of an interval: "HH:MM" in the owner's zone, on these days (all when left out). */
      at?: string;
      days?: Day[];
      quiet?: boolean;
      times?: number;
      note?: string;
      human: boolean;
    },
  ) {
    const note = (input.note ?? '').trim();
    if (note.length > TIMER_NOTE_MAX) throw new TimerError(`The note is limited to ${TIMER_NOTE_MAX} characters.`);
    const delay = input.delaySeconds ?? 0;
    if (!Number.isFinite(delay) || delay < 0 || delay > MAX_DELAY_SECONDS)
      throw new TimerError(`Choose a time from 0 to ${MAX_DELAY_SECONDS} seconds ahead (30 days).`);
    const { at } = input;
    if (input.kind === 'reminder') {
      if ((at === undefined) === (input.everySeconds === undefined))
        throw new TimerError('Give either every_seconds or at (a time of day like "08:30"), exactly one of them.');
      if (at !== undefined) {
        checkClock(at, input.days);
        if (input.delaySeconds !== undefined)
          throw new TimerError('A reminder at a time of day starts at its next time: leave start_in_seconds out.');
      } else {
        const every = input.everySeconds!;
        if (input.days) throw new TimerError('days goes with at (a time of day), not with every_seconds.');
        if (!Number.isFinite(every) || every < MIN_REMINDER_SECONDS || every > MAX_DELAY_SECONDS)
          throw new TimerError(`A reminder repeats every ${MIN_REMINDER_SECONDS} to ${MAX_DELAY_SECONDS} seconds.`);
        if (input.quiet) checkQuiet(every);
      }
      if (input.times !== undefined && (!Number.isInteger(input.times) || input.times < 1))
        throw new TimerError('times must be a whole number of at least 1 (leave it out to repeat until cancelled).');
      if (
        (input.everySeconds ?? FAST_REMINDER_SECONDS) < FAST_REMINDER_SECONDS &&
        (input.times === undefined || input.times > MAX_FAST_REMINDER_TIMES)
      )
        throw new TimerError(
          `A reminder more often than every ${FAST_REMINDER_SECONDS} seconds needs times, at most ${MAX_FAST_REMINDER_TIMES}. To follow work on a computer, use a watch or monitor.`,
        );
      if (!note) throw new TimerError('A reminder needs a note saying what it is for.');
    } else if (delay < 1) throw new TimerError('A timer needs at least 1 second.');
    await this.database.initialize();
    const agent = await this.agent(agentId);
    if ((at !== undefined || input.quiet) && !agent.granted)
      throw new TimerError(
        'You may not set reminders at a time of day or quiet ones yet. Your owner can allow it in your settings: Agent settings → Timers → "Clock times and quiet checks". Until then use set_timer or set_reminder with every_seconds.',
      );
    const days = daysColumn(input.days);
    if ((await this.database.client.agentTimer.count({ where: { agentId } })) >= MAX_ACTIVE_TIMERS)
      throw new TimerError(`At most ${MAX_ACTIVE_TIMERS} timers and reminders at once; cancel one first.`);
    const row = await this.database.client.agentTimer.create({
      data: {
        agentId,
        kind: input.kind,
        note,
        nextAt: new Date(
          at === undefined ? this.now() + Math.round(delay * 1000) : nextClockTime(at, days, agent.zone, this.now()),
        ),
        intervalMs: input.everySeconds === undefined ? null : Math.round(input.everySeconds * 1000),
        ...(at === undefined ? {} : { at, days }),
        quiet: input.kind === 'reminder' && Boolean(input.quiet),
        total: input.kind === 'reminder' ? (input.times ?? null) : 1,
        human: input.human,
      },
    });
    this.wake();
    this.changed(agentId);
    return timerView(row, agent);
  }
  async list(agentId: string) {
    await this.database.initialize();
    if ((await this.follow(agentId)).moved) this.wake();
    const rows = await this.database.client.agentTimer.findMany({ where: { agentId }, orderBy: { nextAt: 'asc' } });
    const agent = await this.agent(agentId);
    return rows.map(row => timerView(row, agent));
  }
  async cancel(agentId: string, id: string) {
    await this.database.initialize();
    const [{ count }] = await this.database.client.$transaction([
      this.database.client.agentTimer.deleteMany({ where: { agentId, id } }),
      // A quiet check still waiting for the agent goes with its reminder.
      this.database.client.pendingTimerEvent.deleteMany({ where: { agentId, timerId: id } }),
    ]);
    this.wake();
    if (count) this.changed(agentId);
    return count > 0;
  }

  /**
   * The owner's changes from the agent's settings (docs/agent-time.md#owner-changes): cancel, or set a new note, next
   * time, interval or total. Checked like the agent's own, all or nothing. Returns what changed, in words, for the
   * notice the agent gets (empty: nothing changed).
   */
  async edit(agentId: string, changes: TimerChange[]) {
    await this.database.initialize();
    const rows = new Map(
      (await this.database.client.agentTimer.findMany({ where: { agentId } })).map(row => [row.id, row]),
    );
    const now = this.now();
    const agent = await this.agent(agentId);
    const said: string[] = [];
    // Prisma's queries are lazy: they run together, in one transaction, below.
    const writes: ReturnType<PlatformStore['client']['agentTimer']['deleteMany']>[] = [];
    for (const change of changes) {
      const row = rows.get(change.id);
      if (!row) throw new TimerError('That timer or reminder no longer exists (it fired or was cancelled). Reload.');
      const label = `${row.kind} ${row.id}${row.note ? ` ("${row.note}")` : ''}`;
      if (change.cancel) {
        said.push(`Cancelled your ${label}.`);
        writes.push(
          this.database.client.agentTimer.deleteMany({ where: { id: row.id } }),
          this.database.client.pendingTimerEvent.deleteMany({ where: { timerId: row.id } }),
        );
        continue;
      }
      const data: {
        note?: string;
        nextAt?: Date;
        intervalMs?: number;
        total?: number | null;
        at?: string;
        days?: string;
        quiet?: boolean;
      } = {};
      if (row.at ? change.nextAt !== undefined || change.everySeconds !== undefined : change.at || change.days)
        throw new TimerError(
          row.at
            ? 'A reminder at a time of day has a time and days, not an interval or a next time.'
            : 'Only a reminder at a time of day has a time and days.',
        );
      const parts: string[] = [];
      if (change.note !== undefined && change.note.trim() !== row.note) {
        const note = change.note.trim();
        if (note.length > TIMER_NOTE_MAX) throw new TimerError(`A note is limited to ${TIMER_NOTE_MAX} characters.`);
        if (!note && row.kind === 'reminder') throw new TimerError('A reminder needs a note saying what it is for.');
        data.note = note;
        parts.push(`note now "${note}"`);
      }
      if (change.nextAt !== undefined && Date.parse(change.nextAt) !== row.nextAt.getTime()) {
        const at = Date.parse(change.nextAt);
        if (!Number.isFinite(at) || at < now + 1000 || at > now + MAX_DELAY_SECONDS * 1000)
          throw new TimerError('Choose a next time from now to 30 days ahead.');
        data.nextAt = new Date(at);
        parts.push(`next at ${data.nextAt.toISOString()}`);
      }
      if (row.at && (change.at !== undefined || change.days)) {
        const at = change.at ?? row.at;
        checkClock(at, change.days);
        const days = change.days ? daysColumn(change.days) : row.days;
        if (at !== row.at || days !== row.days) {
          data.at = at;
          data.days = days;
          data.nextAt = new Date(nextClockTime(at, days, agent.zone, now));
          parts.push(`${clockWords(at, days)} (${agent.zone}), next at ${data.nextAt.toISOString()}`);
        }
      }
      if (row.kind === 'reminder') {
        // A clock-time reminder comes once a day at most.
        const every = change.everySeconds ?? (row.intervalMs === null ? 86_400 : row.intervalMs / 1000);
        if (change.quiet !== undefined && change.quiet !== row.quiet) {
          if (change.quiet && !agent.granted)
            throw new TimerError('Allow clock times and quiet checks for this agent first.');
          data.quiet = change.quiet;
          parts.push(change.quiet ? 'now quiet (only tell your owner if something changed)' : 'no longer quiet');
        }
        if (data.quiet ?? row.quiet) checkQuiet(every);
        if (change.everySeconds !== undefined && change.everySeconds * 1000 !== row.intervalMs) {
          if (!Number.isFinite(every) || every < MIN_REMINDER_SECONDS || every > MAX_DELAY_SECONDS)
            throw new TimerError(`A reminder repeats every ${MIN_REMINDER_SECONDS} to ${MAX_DELAY_SECONDS} seconds.`);
          data.intervalMs = Math.round(every * 1000);
          parts.push(`every ${every}s`);
        }
        if (change.total !== undefined && change.total !== row.total) {
          if (change.total !== null && (!Number.isInteger(change.total) || change.total <= row.fired))
            throw new TimerError(`It has fired ${row.fired} time(s): its total must be more than that, or unlimited.`);
          data.total = change.total;
          parts.push(change.total === null ? 'repeats until cancelled' : `${change.total} times in all`);
        }
        const total = data.total === undefined ? row.total : data.total;
        if (every < FAST_REMINDER_SECONDS && (total === null || total > MAX_FAST_REMINDER_TIMES))
          throw new TimerError(
            `A reminder more often than every ${FAST_REMINDER_SECONDS} seconds needs a total of at most ${MAX_FAST_REMINDER_TIMES}.`,
          );
      }
      if (!parts.length) continue;
      said.push(`Changed your ${label}: ${parts.join(', ')}.`);
      writes.push(this.database.client.agentTimer.updateMany({ where: { id: row.id }, data }));
    }
    if (!writes.length) return [];
    await this.database.client.$transaction(writes);
    this.wake();
    this.changed(agentId);
    return said;
  }

  /** Re-aims the scheduler at the next due row; serialised so two passes never fire the same row. */
  private wake() {
    if (this.closed) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.pass()
      .catch(() => {})
      .finally(() => {
        this.running = undefined;
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }
  private async pass() {
    clearTimeout(this.handle);
    await this.database.initialize();
    // Best effort: whatever is wrong with one clock-time reminder must not hold up the other timers.
    const clocks = await this.follow().catch(() => ({ any: true }));
    const due = await this.database.client.agentTimer.findMany({
      where: { nextAt: { lte: new Date(this.now()) }, ...MAY_FIRE },
      orderBy: { nextAt: 'asc' },
      take: 50,
    });
    for (const row of due) if (!this.closed) await this.fire(row);
    if (this.closed) return;
    const next = await this.database.client.agentTimer.findFirst({ where: MAY_FIRE, orderBy: { nextAt: 'asc' } });
    if (!next) return;
    // Timers cap one wait at about 24.8 days; a longer wait simply re-checks then.
    const longest = clocks.any ? FOLLOW_ZONE_MS : 2 ** 31 - 1;
    const wait = Math.min(Math.max(0, next.nextAt.getTime() - this.now()), longest);
    this.handle = setTimeout(() => this.wake(), wait);
  }
  private async fire(row: Row) {
    const now = this.now();
    const late = Math.max(0, now - row.nextAt.getTime());
    const zone = row.at ? (await this.agent(row.agentId)).zone : '';
    // Occurrences that fell due while the platform was down are counted, not replayed.
    const { missed, nextAt } = following(row, zone, now);
    const index = row.fired + missed + 1;
    const final = row.total !== null && index >= row.total;
    const text = eventText(row, { now, late, missed, nextAt, zone, index: Math.min(index, row.total ?? index), final });
    const client = this.database.client;
    const event = {
      id: crypto.randomUUID(),
      agentId: row.agentId,
      kind: row.quiet ? 'quiet' : row.kind,
      text,
      human: row.human,
      timerId: row.quiet ? row.id : null,
    };
    // Its last check still waits for a busy agent (or runs): that one covers this firing.
    const covered = row.quiet && this.checking.has(row.id);
    await client.$transaction([
      final
        ? client.agentTimer.deleteMany({ where: { id: row.id } })
        : client.agentTimer.updateMany({
            where: { id: row.id },
            data: { fired: index, lastFiredAt: new Date(now), nextAt },
          }),
      ...(row.quiet && !covered ? [client.pendingTimerEvent.deleteMany({ where: { timerId: row.id } })] : []),
      ...(covered ? [] : [client.pendingTimerEvent.create({ data: event })]),
    ]);
    this.changed(row.agentId);
    if (covered) return;
    const delivered = await this.hand(event);
    // An agent that no longer exists (or cannot run) drops its timers.
    if (!delivered && !(await this.database.findAgent(row.agentId)))
      await this.database.client.agentTimer.deleteMany({ where: { agentId: row.agentId } });
  }
}

function checkClock(at: string, days?: Day[]) {
  if (!CLOCK_TIME.test(at)) throw new TimerError('at is a time of day from "00:00" to "23:59", like "08:30".');
  if (days && !days.length) throw new TimerError('Choose at least one day (leave days out for every day).');
}
function checkQuiet(everySeconds: number) {
  if (everySeconds < MIN_QUIET_SECONDS)
    throw new TimerError(`A quiet reminder repeats every ${MIN_QUIET_SECONDS} seconds at most often.`);
}

/** A row's first occurrence after `now`, and how many it passed over on the way (none for a timer). */
function following(row: Pick<Row, 'nextAt' | 'intervalMs' | 'at' | 'days'>, zone: string, now: number) {
  const due = row.nextAt.getTime();
  if (!row.at) {
    const every = row.intervalMs ?? 0;
    const missed = every ? Math.max(0, Math.floor((now - due) / every)) : 0;
    return { missed, nextAt: new Date(due + (missed + 1) * every) };
  }
  let missed = 0;
  let next = nextClockTime(row.at, row.days, zone, due);
  for (; next <= now; next = nextClockTime(row.at, row.days, zone, next)) missed++;
  return { missed, nextAt: new Date(next) };
}

const seconds = (ms: number) => Math.round(ms / 100) / 10;
function eventText(
  row: Row,
  {
    now,
    late,
    missed,
    nextAt,
    zone,
    index,
    final,
  }: { now: number; late: number; missed: number; nextAt: Date; zone: string; index: number; final: boolean },
) {
  const at = new Date(now).toISOString();
  const delay =
    late >= 2000
      ? ` It was due at ${row.nextAt.toISOString()} and is ${seconds(late)}s late (the platform was busy or offline).`
      : '';
  const note = `Note: ${row.note || '(none)'}`;
  if (row.kind === 'timer')
    return `Your timer ${row.id} fired at ${at}; you set it at ${row.createdAt.toISOString()}.${delay}\n${note}`;
  const previous = row.lastFiredAt ? `previous at ${row.lastFiredAt.toISOString()}` : 'this is the first';
  const skipped = missed
    ? ` ${missed} earlier occurrence(s) were missed while the platform was offline and are counted.`
    : '';
  const next = final ? 'This is the last reminder; it is now finished.' : `Next at ${nextAt.toISOString()}.`;
  const every = row.at ? `${clockWords(row.at, row.days)}, ${zone}` : `every ${seconds(row.intervalMs!)}s`;
  const fired = `Your ${row.quiet ? 'quiet ' : ''}reminder ${row.id} fired at ${at}: ${index}/${row.total ?? '∞'} (${every}; ${previous}).${delay}${skipped} ${next}`;
  if (!row.quiet) return `${fired}\n${note}`;
  return `${fired}
This is a private branch: reading (r tools) is free and leaves nothing in your context. Your first change (a w or rw tool, e.g. sending a message) makes it your real turn; help({class:"r"}) lists what is free. If nothing is new, end without changing anything: nobody hears of it and this check is dropped.
${row.lastNote ? `The note you left at an earlier check, ${row.lastNote}` : 'No note from an earlier check.'}
${note}`;
}
