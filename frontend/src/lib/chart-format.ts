/** A chart's colours by series, in an order whose neighbours stay apart for colour-blind eyes too. */
export const chartColor = (series: number) => `var(--chart-${[1, 4, 3, 2][series]})`;

/** A value as given, every digit of it, with its unit: 9.2 min, 42%, $1,200. */
export function exactValue(value: number, unit?: string) {
  const text = value.toLocaleString(undefined, { maximumFractionDigits: 20 });
  if (!unit) return text;
  if (/^\p{Sc}$/u.test(unit)) return text.replace(/^-?/, sign => sign + unit);
  return /^[%‰°]/.test(unit) ? text + unit : `${text}\u00a0${unit}`;
}

/** Round numbers from at or below `low` to at or above `high`, four to seven of them: the value axis. */
export function niceTicks(low: number, high: number) {
  if (low === high) {
    const around = Math.abs(low) / 2 || 1;
    return niceTicks(low === 0 ? 0 : low - around, high + around);
  }
  const rough = (high - low) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find(size => rough <= size * power * 1.000001) ?? 10) * power;
  const first = Math.floor(low / step) * step;
  const count = Math.ceil((high - first) / step - 1e-9);
  // Without the last digits' noise (0.30000000000000004).
  return Array.from({ length: count + 1 }, (_, i) => Number((first + i * step).toPrecision(15)));
}
