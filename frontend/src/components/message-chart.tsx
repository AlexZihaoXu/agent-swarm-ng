import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/copy-button';
import type { Chart } from '@/lib/chart-block';
import { chartColor, exactValue } from '@/lib/chart-format';

// Recharts is large, so it loads the first time a message actually has a chart.
type Plot = typeof import('./message-chart-plot').default;
let plot: Plot | undefined;
let plotLoading: Promise<Plot> | undefined;
/** The drawing: undefined while it loads, null when it cannot be (the table shows instead). */
function usePlot() {
  const [loaded, setLoaded] = useState<Plot | null | undefined>(() => plot);
  useEffect(() => {
    if (plot) return;
    let cancelled = false;
    plotLoading ??= import('./message-chart-plot').then(module => (plot = module.default));
    plotLoading
      .catch(() => {
        plotLoading = undefined;
        return null;
      })
      .then(value => {
        if (!cancelled) setLoaded(() => value);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return loaded;
}

/** A chart in a message (docs/chat-and-groups.md#charts). Its height is the same before, while and after it loads. */
export function MessageChart({ chart, source }: { chart: Chart; source: string }) {
  const { title, unit, series } = chart;
  const Plot = usePlot();
  const [table, setTable] = useState(false);
  const asTable = table || Plot === null;
  return (
    <figure
      aria-label={title}
      className="w-[34rem] max-w-full rounded-xl border border-border bg-code text-foreground legacy:rounded-lg"
    >
      <div className="flex items-start justify-between gap-2 pt-1 pr-2 pl-3">
        <figcaption className="min-w-0 py-1.5 text-xs leading-4 font-medium">
          {title}
          {unit && <span className="font-normal text-muted-foreground">, {unit}</span>}
        </figcaption>
        <div className="flex shrink-0 legacy:gap-1">
          {Plot !== null && (
            <Button
              type="button"
              variant="tool"
              size="sm"
              className="h-7 border-0 px-2 text-xs text-muted-foreground legacy:text-foreground"
              aria-label={table ? 'Show as a chart' : 'Show as a table'}
              onClick={() => setTable(value => !value)}
            >
              {table ? 'Chart' : 'Table'}
            </Button>
          )}
          <CopyButton text={`\`\`\`chart\n${source.trim()}\n\`\`\``} what="chart source" />
        </div>
      </div>
      <div className="h-48 px-3 sm:h-56">{asTable ? <ChartTable chart={chart} /> : Plot && <Plot chart={chart} />}</div>
      <div className="flex min-h-3 flex-wrap gap-x-4 gap-y-1 px-3 pb-3 text-xs text-muted-foreground legacy:text-foreground">
        {series.length > 1 &&
          series.map((item, index) => (
            <span key={index} className="flex min-w-0 items-center gap-1.5 pt-2">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-[3px] legacy:rounded-[2px]"
                style={{ background: chartColor(index) }}
              />
              {item.name}
            </span>
          ))}
      </div>
    </figure>
  );
}

function ChartTable({ chart: { title, labels, series, unit } }: { chart: Chart }) {
  return (
    <div
      role="region"
      aria-label={`${title}: table`}
      tabIndex={0}
      className="message-table h-full overflow-y-auto text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-safe:animate-[fade-in_160ms_ease-out]"
    >
      <table className="w-full">
        <thead>
          <tr>
            <td />
            {series.map((item, index) => (
              <th key={index} scope="col" className="text-right!">
                {item.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((label, at) => (
            <tr key={at}>
              <th scope="row" className="font-normal!">
                {label}
              </th>
              {series.map((item, index) => (
                <td key={index} className="text-right! whitespace-nowrap tabular-nums">
                  {exactValue(item.values[at]!, unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
