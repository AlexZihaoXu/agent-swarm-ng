// Charts in messages: a ```chart block holding a small strict JSON (docs/chat-and-groups.md#charts).
// backend/src/chart-block.ts and frontend/src/lib/chart-block.ts are the same file (each image holds only its own
// side); backend/src/chart-block.test.ts checks that and runs the same cases through both.

export type Chart = {
  type: 'bar' | 'line';
  title: string;
  /** The points along the bottom. */
  labels: string[];
  /** One value per label. */
  series: { name: string; values: number[] }[];
  unit?: string;
};

export const CHART_LIMITS = { source: 20_000, series: 4, points: 60, title: 120, label: 40, name: 40, unit: 12 };

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
/** One line of text with something to read in it. */
const line = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && /\S/.test(value) && !/[\p{Cc}\u2028\u2029]/u.test(value);
const list = (value: unknown, max: number): value is unknown[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= max;
// Beyond this, a number is no longer written digit by digit.
const plain = (value: unknown) => typeof value === 'number' && Math.abs(value) <= 1e15;

/** The chart a block's JSON describes, or null for anything else: the block then stays the plain code it is. */
export function parseChart(source: string): Chart | null {
  if (source.length > CHART_LIMITS.source) return null;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (!record(value) || !only(value, ['type', 'title', 'labels', 'series', 'unit'])) return null;
  const { type, title, labels, series, unit } = value;
  if (type !== 'bar' && type !== 'line') return null;
  if (!line(title, CHART_LIMITS.title) || (unit !== undefined && !line(unit, CHART_LIMITS.unit))) return null;
  if (!list(labels, CHART_LIMITS.points) || !labels.every(label => line(label, CHART_LIMITS.label))) return null;
  const valid = (item: unknown) =>
    record(item) &&
    only(item, ['name', 'values']) &&
    line(item.name, CHART_LIMITS.name) &&
    Array.isArray(item.values) &&
    item.values.length === labels.length &&
    item.values.every(plain);
  return list(series, CHART_LIMITS.series) && series.every(valid) ? (value as Chart) : null;
}

/** A chart where only a line fits: chat lists, reply quotes, notifications. */
export const chartLine = (chart: Chart) => `${chart.title}: chart`;

/** A message's text with each valid chart block replaced by `render`'s; every other character stays. */
export function replaceCharts(text: string, render: (chart: Chart) => string) {
  if (!/(?:`{3}|~{3})\s*chart/.test(text)) return text;
  const out: string[] = [];
  // The code block being read: a chart shown inside another block (an example of one) is not a chart.
  let open: { fence: string; chart: boolean; at: number } | null = null;
  const close = (end: number) => {
    const chart = open?.chart ? parseChart(out.slice(open.at + 1, end).join('\n')) : null;
    if (chart) out.splice(open!.at, out.length, render(chart));
    open = null;
  };
  for (const row of text.split('\n')) {
    out.push(row);
    const [, fence, info] = /^\s*(`{3,}|~{3,})(.*)$/.exec(row.trimEnd()) ?? [];
    if (!fence) continue;
    if (open) {
      if (!info && fence.startsWith(open.fence)) close(out.length - 1);
    } else if (fence[0] === '~' || !info.includes('`'))
      open = { fence, chart: info.trim().split(/\s/)[0] === 'chart', at: out.length - 1 };
  }
  // Markdown ends an unclosed block with the message.
  if (open) close(out.length);
  return out.join('\n');
}
