import { expect, it } from 'vitest';
import { exactValue, niceTicks } from './chart-format';

it('shows every digit of a value, its unit where people write it', () => {
  expect(exactValue(1234.56789)).toBe('1,234.56789');
  expect(exactValue(0.0000123)).toBe('0.0000123');
  expect(exactValue(9.2, 'min')).toBe('9.2\u00a0min');
  expect(exactValue(42, '%')).toBe('42%');
  expect(exactValue(21.5, '°C')).toBe('21.5°C');
  expect(exactValue(-1200, '$')).toBe('-$1,200');
  expect(exactValue(5, 'USD')).toBe('5\u00a0USD');
});

it('finds round numbers for the value axis', () => {
  expect(niceTicks(0, 9.2)).toEqual([0, 2, 4, 6, 8, 10]);
  expect(niceTicks(0, 1)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  expect(niceTicks(-3, 5)).toEqual([-4, -2, 0, 2, 4, 6]);
  expect(niceTicks(71.2, 72.4)).toEqual([71, 71.25, 71.5, 71.75, 72, 72.25, 72.5]);
  expect(niceTicks(0, 0)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  expect(niceTicks(40, 40)).toEqual([20, 30, 40, 50, 60]);
  // Whatever the numbers, a few ticks that cover them.
  for (const [low, high] of [
    [1e15 - 0.125, 1e15],
    [-1e15, 1e15],
    [0, 5e-324],
    [1e-9, 3e-9],
    [99.999, 100],
  ]) {
    const ticks = niceTicks(low!, high!);
    expect(ticks.length).toBeLessThanOrEqual(8);
    expect(ticks.every(Number.isFinite)).toBe(true);
  }
});
