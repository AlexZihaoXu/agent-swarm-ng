import { expect, it } from 'vitest';
import { clockWords, daysColumn, daysOf, nextClockTime } from './clock-times';

const next = (at: string, days: string[], zone: string, after: string) =>
  new Date(nextClockTime(at, daysColumn(days), zone, Date.parse(after))).toISOString();
const all = daysOf('');

it('finds the next clock time on the chosen days, in the zone', () => {
  // Friday 2027-01-08, 08:30 in Toronto is 13:30 UTC.
  const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'];
  expect(next('08:30', weekdays, 'America/Toronto', '2027-01-08T13:29:59Z')).toBe('2027-01-08T13:30:00.000Z');
  // Strictly after: at the moment itself, the next one (over the weekend).
  expect(next('08:30', weekdays, 'America/Toronto', '2027-01-08T13:30:00Z')).toBe('2027-01-11T13:30:00.000Z');
  // The local day counts, not the UTC one: Saturday 23:30 in Los Angeles is Sunday in UTC.
  expect(next('23:30', ['sat'], 'America/Los_Angeles', '2027-01-09T12:00:00Z')).toBe('2027-01-10T07:30:00.000Z');
  // Once a week, just passed: seven days on.
  expect(next('08:30', ['fri'], 'America/Toronto', '2027-01-08T13:30:00Z')).toBe('2027-01-15T13:30:00.000Z');
  expect(next('00:15', all, 'Asia/Kolkata', '2027-01-08T18:44:00Z')).toBe('2027-01-08T18:45:00.000Z');
});

it('keeps the clock time across daylight saving', () => {
  // Toronto springs forward on 2027-03-14 and falls back on 2027-11-07.
  expect(next('08:30', all, 'America/Toronto', '2027-03-13T14:00:00Z')).toBe('2027-03-14T12:30:00.000Z');
  expect(next('08:30', all, 'America/Toronto', '2027-11-06T13:00:00Z')).toBe('2027-11-07T13:30:00.000Z');
});

it('fires a skipped time at the next one that exists, and a repeated one once', () => {
  // 02:30 does not exist on 2027-03-14: 03:00 EDT, then the ordinary time the day after.
  expect(next('02:30', all, 'America/Toronto', '2027-03-14T05:00:00Z')).toBe('2027-03-14T07:00:00.000Z');
  expect(next('02:30', all, 'America/Toronto', '2027-03-14T07:00:00Z')).toBe('2027-03-15T06:30:00.000Z');
  // 01:30 happens twice on 2027-11-07: the first (EDT) only.
  expect(next('01:30', all, 'America/Toronto', '2027-11-07T04:00:00Z')).toBe('2027-11-07T05:30:00.000Z');
  expect(next('01:30', all, 'America/Toronto', '2027-11-07T05:30:00Z')).toBe('2027-11-08T06:30:00.000Z');
  // A half-hour change, and a day that starts at 01:00 (Beirut, 2027-03-28).
  expect(next('02:15', all, 'Australia/Lord_Howe', '2027-10-02T12:00:00Z')).toBe('2027-10-02T15:30:00.000Z');
  expect(next('00:30', all, 'Asia/Beirut', '2027-03-27T12:00:00Z')).toBe('2027-03-27T22:00:00.000Z');
});

it('says when in words', () => {
  expect(clockWords('08:30', daysColumn(['fri', 'mon', 'tue', 'thu', 'wed']))).toBe('every weekday at 08:30');
  expect(clockWords('08:30', '')).toBe('every day at 08:30');
  expect(clockWords('08:30', 'mon,thu')).toBe('every Mon, Thu at 08:30');
});
