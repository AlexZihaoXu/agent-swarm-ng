import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer } from '@/components/ui/chart';
import type { Chart } from '@/lib/chart-block';
import { chartColor, exactValue, niceTicks } from '@/lib/chart-format';
import { cn } from '@/lib/utils';

// Where Recharts puts the points, so a pointer anywhere above or below one finds it.
const RIGHT = 8,
  /** A line's first and last point keep this from the edges, so their labels fit. */
  INSET = 14;
// Ticks are round numbers: every digit they have is shown.
const tickFormat = (top: number) =>
  new Intl.NumberFormat(undefined, {
    notation: top >= 10_000 ? 'compact' : 'standard',
    maximumSignificantDigits: 15,
  });

/** The drawing itself (docs/chat-and-groups.md#charts), apart from the messages because Recharts is large. */
export default function MessageChartPlot({ chart }: { chart: Chart }) {
  const { type, labels, series, unit } = chart;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrolled, setScrolled] = useState(0);
  /** The label whose values are shown. */
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // A finger leaves nothing hovered: the values stay until it touches somewhere else.
  const shown = at !== null;
  useEffect(() => {
    if (!shown) return;
    const away = (event: Event) => !box.current?.contains(event.target as Node) && setAt(null);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [shown]);

  const drawn = useMemo(() => {
    const values = series.flatMap(item => item.values);
    const low = Math.min(...values),
      high = Math.max(...values);
    // Bars are read by their length, so theirs always starts at zero.
    const ticks = type === 'bar' ? niceTicks(Math.min(0, low), Math.max(0, high)) : niceTicks(low, high);
    const format = tickFormat(Math.max(...ticks.map(Math.abs)));
    return {
      ticks,
      format: (value: number) => format.format(value),
      left: Math.max(...ticks.map(tick => format.format(tick).length)) * 7 + 12,
      zero: low < 0 && high > 0,
      data: labels.map((_, i) =>
        Object.fromEntries([['at', i], ...series.map((item, s) => [`s${s}`, item.values[i]])]),
      ),
      config: Object.fromEntries(series.map((_, s) => [`s${s}`, { color: chartColor(s) }])),
    };
  }, [type, labels, series]);
  const { ticks, left } = drawn;

  // Bars thinner than this cannot be told apart: past it, the chart scrolls sideways, like a wide table.
  const inner = Math.max(width, type === 'bar' ? left + labels.length * (series.length * 5 + 4) + RIGHT : 0);
  const room = inner - left - RIGHT;
  const slot = room / labels.length;
  // Labels are cut to their own room; with too little for that, only every few are shown.
  const letters = slot < 36 ? 8 : Math.floor(slot / 7);
  const step = type === 'bar' ? slot : (room - 2 * INSET) / Math.max(1, labels.length - 1);
  const start = left + (type === 'bar' ? slot / 2 : labels.length === 1 ? room / 2 : INSET);
  const x = start + (at ?? 0) * step - scrolled;
  // The values stand beside the point, or beside its bars.
  const beside = type === 'bar' ? Math.min(slot / 2, 60) + 4 : 10;

  const clamp = (index: number) => Math.min(labels.length - 1, Math.max(0, index));
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const from = event.clientX - box.current!.getBoundingClientRect().left + scrolled;
    setAt(from < left - 4 ? null : clamp(Math.round((from - start) / step)));
  };
  const press = (event: KeyboardEvent) => {
    const to = { ArrowLeft: (at ?? 1) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: labels.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setAt(clamp(to));
    // Its place in a chart that scrolls: the middle.
    box.current!.scrollLeft = start + clamp(to) * step - width / 2;
  };
  const Frame = type === 'bar' ? BarChart : LineChart;
  return (
    <div className="relative h-full motion-safe:animate-[fade-in_160ms_ease-out]">
      {shown && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bottom-[30px] overflow-hidden">
          <div
            className={cn('absolute inset-y-0', type === 'bar' ? 'bg-foreground/8' : 'bg-foreground/30')}
            style={type === 'bar' ? { left: x - slot / 2, width: slot } : { left: x, width: 1 }}
          />
        </div>
      )}
      <div
        ref={box}
        role="application"
        aria-label={`${chart.title}: ${type} chart, ${labels.length} ${labels.length === 1 ? 'point' : 'points'}. The left and right arrow keys read the values.`}
        tabIndex={0}
        className="relative h-full overflow-x-auto overflow-y-hidden rounded-md outline-none select-none focus-visible:ring-1 focus-visible:ring-ring"
        onPointerDown={point}
        onPointerMove={point}
        onPointerLeave={event => event.pointerType === 'mouse' && setAt(null)}
        onFocus={() => setAt(index => index ?? 0)}
        onBlur={() => setAt(null)}
        onKeyDown={press}
        onScroll={event => setScrolled(event.currentTarget.scrollLeft)}
      >
        {width > 0 && (
          <ChartContainer aria-hidden config={drawn.config} style={{ width: inner }} className="aspect-auto h-full">
            <Frame data={drawn.data} margin={{ left: 0, right: RIGHT, top: 8, bottom: 0 }} barGap={2} maxBarSize={24}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="at"
                tickFormatter={(index: number) => {
                  const label = labels[index]!;
                  return label.length > letters ? `${label.slice(0, letters - 1).trimEnd()}…` : label;
                }}
                interval="equidistantPreserveStart"
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                minTickGap={4}
                padding={type === 'line' ? { left: INSET, right: INSET } : undefined}
              />
              <YAxis
                tickFormatter={drawn.format}
                ticks={ticks}
                interval={0}
                domain={[ticks[0]!, ticks.at(-1)!]}
                axisLine={false}
                tickLine={false}
                width={left}
              />
              {drawn.zero && <ReferenceLine y={0} className="[&_line]:stroke-muted-foreground" />}
              {series.map((_, s) =>
                type === 'bar' ? (
                  <Bar
                    key={s}
                    dataKey={`s${s}`}
                    fill={`var(--color-s${s})`}
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                ) : (
                  <Line
                    key={s}
                    dataKey={`s${s}`}
                    stroke={`var(--color-s${s})`}
                    strokeWidth={2}
                    // The point whose value is shown, and a line's only point: alone it would draw nothing.
                    dot={({ index, cx, cy }: { index: number; cx: number; cy: number }) => (
                      <circle
                        key={index}
                        cx={cx}
                        cy={cy}
                        r={index === at || labels.length === 1 ? 4.5 : 0}
                        fill={`var(--color-s${s})`}
                        className="stroke-code stroke-2"
                      />
                    )}
                    isAnimationActive={false}
                  />
                ),
              )}
            </Frame>
          </ChartContainer>
        )}
      </div>
      <div aria-live="polite">
        {shown && (
          <div
            data-slot="chart-value"
            className="pointer-events-none absolute top-1 z-10 grid w-max gap-1.5 rounded-xl border border-border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg legacy:rounded-lg"
            style={
              x > width / 2
                ? { right: width - x + beside, maxWidth: Math.max(144, x - beside) }
                : { left: x + beside, maxWidth: Math.max(144, width - x - beside) }
            }
          >
            <div className="font-medium">{labels[at]}</div>
            {series.map((item, s) => (
              <div key={s} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-[3px] legacy:rounded-[2px]"
                  style={{ background: chartColor(s) }}
                />
                <span className="min-w-0 flex-1 text-muted-foreground">{item.name}</span>
                <span className="shrink-0 font-medium tabular-nums">{exactValue(item.values[at]!, unit)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
