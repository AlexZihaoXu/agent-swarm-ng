import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { ability, classify, type AgentTool } from './tool-access';
import { Type } from '@sinclair/typebox';
import {
  MAX_ACTIVE_TIMERS,
  MAX_DELAY_SECONDS,
  MIN_QUIET_SECONDS,
  MIN_REMINDER_SECONDS,
  TIMER_NOTE_MAX,
  TimerError,
  type AgentTimers,
} from './agent-timers';
import { DAYS, type Day } from './clock-times';
import type { ComputerWatches } from './computer-use/watches';
import type { AgentRecordings } from './computer-use/recordings';

const reply = (value: unknown, isError = false) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  details: {},
  ...(isError ? { isError: true } : {}),
});
/** Timer mistakes (a bad range, too many timers) are the agent's to correct, not failures of the platform. */
const guarded = async (work: () => Promise<unknown>) => {
  try {
    return reply(await work());
  } catch (error) {
    if (error instanceof TimerError) return reply({ error: error.message }, true);
    throw error;
  }
};
const note = Type.String({
  maxLength: TIMER_NOTE_MAX,
  description: `Up to ${TIMER_NOTE_MAX} characters, shown when it fires.`,
});

/** The platform clock in a given IANA time zone (the server's own zone by default). */
export function currentTime(timeZone?: string, now = new Date()) {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const local = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'long',
    timeZoneName: 'longOffset',
  }).format(now);
  return { utc: now.toISOString(), unixMs: now.getTime(), timeZone: zone, local };
}

/**
 * Time awareness for every agent, with or without a computer: the current time, one-shot timers and repeating
 * reminders (at an interval or, where its owner allows it, at clock times and quiet) that wake it with a platform event.
 */
export function createTimeTools(
  timers: AgentTimers,
  agentId: string,
  humanAuthority: () => boolean,
  watches?: ComputerWatches,
  recordings?: AgentRecordings,
  /** The default zone: the agent's owner's (docs/users.md#time-zone), else the platform's. */
  zone?: string,
): AgentTool[] {
  return ability(
    TIME_GUIDANCE,
    classify({ current_time: 'r', set_timer: 'w', set_reminder: 'w', list_timers: 'r', cancel_timer: 'w' }, [
      defineTool({
        name: 'current_time',
        label: 'Current time',
        description: `The current date and time (UTC, Unix ms, and local time in an IANA time zone such as "America/Toronto"; your owner's zone${zone ? ` (${zone})` : ''} by default). Use it before computing a delay for set_timer. Read practices/scheduling for scheduling patterns.`,
        parameters: Type.Object(
          { timezone: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })) },
          { additionalProperties: false },
        ),
        async execute(_call, { timezone }) {
          try {
            return reply(currentTime(timezone ?? zone));
          } catch {
            return reply({ error: 'Unknown time zone; use an IANA name such as "Europe/London".' }, true);
          }
        },
      }),
      defineTool({
        name: 'set_timer',
        label: 'Set timer',
        description: `Wake yourself once after a number of seconds (1..${MAX_DELAY_SECONDS}, i.e. up to 30 days; accurate to about a second). When it fires you receive a platform event with your note, in your own turn: if you are idle it starts one; if you are busy it arrives like a new message. Typical use: start something long, set_timer({seconds:60, note:"check the build in terminal X"}), then finish your turn instead of waiting. Survives restarts. At most ${MAX_ACTIVE_TIMERS} timers and reminders at once.`,
        parameters: Type.Object(
          { seconds: Type.Number({ minimum: 1, maximum: MAX_DELAY_SECONDS }), note: Type.Optional(note) },
          { additionalProperties: false },
        ),
        async execute(_call, { seconds, note }) {
          return guarded(() =>
            timers.create(agentId, { kind: 'timer', delaySeconds: seconds, note, human: humanAuthority() }),
          );
        },
      }),
      defineTool({
        name: 'set_reminder',
        label: 'Set reminder',
        description: `A repeating reminder, by exactly one of every_seconds (${MIN_REMINDER_SECONDS}..${MAX_DELAY_SECONDS}) or at (a time of day "HH:MM" in your owner's time zone${zone ? `, ${zone}` : ''}, right across clock changes, on days: ${DAYS.join(', ')}; every day when left out). It fires times times in all (1 or more; leave out to repeat until cancel_timer). More often than every 300 seconds, times is required and at most 360. With every_seconds the first firing is start_in_seconds from now (default: one interval). Each firing wakes you with your note (required, up to ${TIMER_NOTE_MAX} characters), its index/total, the previous firing time, and whether it is the last. quiet:true ("only tell me if something changed"; at most every ${MIN_QUIET_SECONDS} seconds) runs each firing as a private branch once you are idle: reading is free, your first change makes it your real turn, otherwise it is dropped with at most a short note for its next check. Each check reads your whole context, so check no more often than useful. at and quiet need your owner's permission; the tool says so when you lack it. Survives restarts; occurrences missed while the platform was offline are counted, not replayed.`,
        parameters: Type.Object(
          {
            every_seconds: Type.Optional(Type.Number({ minimum: MIN_REMINDER_SECONDS, maximum: MAX_DELAY_SECONDS })),
            at: Type.Optional(Type.String({ maxLength: 5, description: 'A time of day, 24 hours: "08:30".' })),
            days: Type.Optional(
              Type.Array(Type.Union(DAYS.map(day => Type.Literal(day))), { maxItems: 7, description: 'With at.' }),
            ),
            quiet: Type.Optional(Type.Boolean()),
            times: Type.Optional(Type.Integer({ minimum: 1 })),
            note: Type.String({ minLength: 1, maxLength: TIMER_NOTE_MAX }),
            start_in_seconds: Type.Optional(Type.Number({ minimum: 0, maximum: MAX_DELAY_SECONDS })),
          },
          { additionalProperties: false },
        ),
        async execute(_call, { every_seconds, at, days, quiet, times, note, start_in_seconds }) {
          return guarded(() =>
            timers.create(agentId, {
              kind: 'reminder',
              // Neither with at: its next time is worked out in the owner's zone.
              delaySeconds: start_in_seconds ?? every_seconds,
              everySeconds: every_seconds,
              at,
              days: days as Day[] | undefined,
              quiet,
              times,
              note,
              human: humanAuthority(),
            }),
          );
        },
      }),
      defineTool({
        name: 'list_timers',
        label: 'List timers',
        description:
          'Your pending timers and reminders, soonest first, with their ids, notes and next firing time (a paused one does not fire), and your computer watches (watch_terminal/watch_desktop) and monitors (monitor), under watches, with their next check or output and timeout, and your recordings (start_recording).',
        parameters: Type.Object({}, { additionalProperties: false }),
        async execute() {
          const watching = watches?.list(agentId) ?? [];
          const recording = recordings?.list(agentId) ?? [];
          return reply({
            timers: (await timers.list(agentId)).map(({ outcomes: _, ...timer }) =>
              timer.paused
                ? {
                    ...timer,
                    paused: 'Your owner does not allow clock times and quiet checks now; it resumes when they do.',
                  }
                : timer,
            ),
            ...(watching.length ? { watches: watching } : {}),
            ...(recording.length ? { recordings: recording } : {}),
          });
        },
      }),
      defineTool({
        name: 'cancel_timer',
        label: 'Cancel timer',
        description:
          'Cancel one of your timers, reminders, computer watches or monitors by id (from set_timer, set_reminder, watch_terminal, watch_desktop, monitor or list_timers).',
        parameters: Type.Object({ id: Type.String({ minLength: 1, maxLength: 64 }) }, { additionalProperties: false }),
        async execute(_call, { id }) {
          const cancelled = (await watches?.cancel(agentId, id)) || (await timers.cancel(agentId, id));
          return reply(
            cancelled ? { cancelled: true, id } : { error: 'No such timer, reminder, watch or monitor of yours.' },
            !cancelled,
          );
        },
      }),
    ]),
  );
}

export const TIME_GUIDANCE = `## Time, timers and reminders
You have a sense of time. Call current_time instead of guessing the date or time. To come back to something later, set_timer({seconds, note}) and end your turn rather than waiting or polling; the note (up to 256 characters) is what you will see when it fires. set_reminder repeats every N seconds, or at a time of day on chosen days (at:"08:30", days:["mon","fri"], in your owner's time zone), for a number of times or until cancel_timer; with quiet:true it checks in a private branch that is dropped when nothing changed ("only tell me if something changed"). Times of day and quiet need your owner's permission. A firing arrives as a platform event, not a human message: act on your note and message the human only if useful. For one moment ("at 9 tomorrow") compute the delay from current_time. While you work, the platform may add a time note ("[Time note from the platform (not a message): it is now …]") before your next step; it is information, not a request. Read Swarm Knowledge practices/waiting and practices/scheduling before relying on these for anything scheduled.`;
