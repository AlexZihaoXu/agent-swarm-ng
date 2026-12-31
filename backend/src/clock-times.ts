import { offsetMinutes } from './time-notes';

/** Days of the week a clock-time reminder may name, in calendar order. */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];
export const CLOCK_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Saved form: "mon,tue", in order; empty for every day. */
export const daysColumn = (days: readonly string[] = DAYS) => {
  const chosen = DAYS.filter(day => days.includes(day));
  return chosen.length === DAYS.length ? '' : chosen.join(',');
};
export const daysOf = (column: string): Day[] =>
  column ? DAYS.filter(day => column.split(',').includes(day)) : [...DAYS];

/** "every weekday at 08:30". */
export function clockWords(at: string, column: string) {
  const which = {
    '': 'day',
    'mon,tue,wed,thu,fri': 'weekday',
    'sat,sun': 'Saturday and Sunday',
  }[column];
  const named = daysOf(column).map(day => day[0]!.toUpperCase() + day.slice(1));
  return `every ${which ?? named.join(', ')} at ${at}`;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * The moment a wall-clock time (as if it were UTC) happens in `zone`. When the clocks skip it, the moment they jump
 * (the next time that exists); when they repeat it, the first of the two.
 */
function instant(wall: number, zone: string) {
  const offset = (at: number) => offsetMinutes(new Date(at), zone) * MINUTE;
  const before = offset(wall - DAY);
  const after = offset(wall + DAY);
  const valid = [wall - before, wall - after].filter(at => at + offset(at) === wall);
  if (valid.length) return Math.min(...valid);
  // Skipped: the change lies between the two readings of it.
  let low = wall - after;
  let high = wall - before;
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (offset(middle) === before) low = middle;
    else high = middle;
  }
  return high;
}

/** The first time after `after` (ms) that it is `at` on one of these days in `zone`. */
export function nextClockTime(at: string, days: string, zone: string, after: number) {
  const allowed = daysOf(days);
  const local = new Date(after + offsetMinutes(new Date(after), zone) * MINUTE);
  const [hour, minute] = at.split(':').map(Number) as [number, number];
  // Up to eight days on: a weekly time that has passed today comes round in seven.
  for (let ahead = 0; ahead <= 8; ahead++) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + ahead, hour, minute);
    if (!allowed.includes(DAYS[(new Date(wall).getUTCDay() + 6) % 7]!)) continue;
    const found = instant(wall, zone);
    if (found > after) return found;
  }
  throw new Error('No such time.');
}
