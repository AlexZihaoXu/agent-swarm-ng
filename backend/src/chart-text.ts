import { replaceCharts, type Chart } from './chart-block';

/** A chart as Discord can show it: its title and a table in fixed-width text, a row per label. */
function chartTable({ title, unit, labels, series }: Chart) {
  // A backtick could end the code block early.
  const cell = (value: string | number) => String(value).replace(/`/g, "'");
  const rows = [
    ['', ...series.map(item => cell(item.name))],
    ...labels.map((label, i) => [cell(label), ...series.map(item => cell(item.values[i]!))]),
  ];
  const length = (value: string) => Array.from(value).length;
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map(row => length(row[column]!))));
  const table = rows.map(row =>
    row
      .map((value, column) => {
        const room = ' '.repeat(widths[column]! - length(value));
        return column ? room + value : value + room;
      })
      .join('  '),
  );
  const heading = `${title}${unit ? ` (${unit})` : ''}`.replace(/[\\*_~`|]/g, '\\$&');
  return [`**${heading}**`, '```', ...table, '```'].join('\n');
}

/** A message for a place that cannot draw charts. */
export const chartsAsTables = (text: string) => replaceCharts(text, chartTable);
