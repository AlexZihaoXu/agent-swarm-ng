import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as backend from './chart-block';
import * as frontend from '../../frontend/src/lib/chart-block';
import { chartsAsTables } from './chart-text';

const chart = {
  type: 'bar',
  title: 'Nightly build time',
  labels: ['Mon', 'Tue', 'Wed'],
  series: [{ name: 'Build', values: [3.8, 3.7, 9.2] }],
  unit: 'min',
};
const many = (count: number) => Array.from({ length: count }, (_, i) => `${i}`);
const block = (value: unknown = chart, fence = '```') => `${fence}chart\n${JSON.stringify(value, null, 2)}\n${fence}`;

it('is the same file on both sides', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  expect(read('../../frontend/src/lib/chart-block.ts')).toBe(read('./chart-block.ts'));
});

describe.each([
  ['backend', backend],
  ['frontend', frontend],
])('%s', (_, { parseChart, replaceCharts, chartLine }) => {
  const parse = (value: unknown) => parseChart(JSON.stringify(value));

  it('reads bar and line charts up to the limits', () => {
    expect(parse(chart)).toEqual(chart);
    const { unit: _unit, ...bare } = chart;
    expect(parse({ ...bare, type: 'line' })).toEqual({ ...bare, type: 'line' });
    const full = {
      type: 'line',
      title: 'x'.repeat(120),
      labels: many(60),
      series: many(4).map(name => ({ name, values: many(60).map(Number) })),
    };
    expect(parse(full)).toEqual(full);
    expect(parse({ ...chart, series: [{ name: 'Change', values: [-1, 0, 1e15] }] })).not.toBeNull();
  });

  it.each([
    ['another type', { ...chart, type: 'pie' }],
    ['no title', { ...chart, title: ' ' }],
    ['a long title', { ...chart, title: 'x'.repeat(121) }],
    ['a title over two lines', { ...chart, title: 'a\nb' }],
    ['an unknown key', { ...chart, color: 'red' }],
    ['an unknown series key', { ...chart, series: [{ ...chart.series[0], href: 'https://x.test' }] }],
    ['no labels', { ...chart, labels: [], series: [{ name: 'Build', values: [] }] }],
    ['a label that is not text', { ...chart, labels: ['Mon', 2, 'Wed'] }],
    ['61 points', { ...chart, labels: many(61), series: [{ name: 'Build', values: many(61).map(Number) }] }],
    ['no series', { ...chart, series: [] }],
    ['five series', { ...chart, series: Array(5).fill(chart.series[0]) }],
    ['a value short', { ...chart, series: [{ name: 'Build', values: [1, 2] }] }],
    ['a value that is text', { ...chart, series: [{ name: 'Build', values: [1, '=A1', 3] }] }],
    ['a missing value', { ...chart, series: [{ name: 'Build', values: [1, null, 3] }] }],
    ['a huge value', { ...chart, series: [{ name: 'Build', values: [1, 1e16, 3] }] }],
    ['a long unit', { ...chart, unit: 'x'.repeat(13) }],
    ['a list', [chart]],
    ['nothing', null],
  ])('refuses %s', (_, value) => expect(parse(value)).toBeNull());

  it('refuses text that is not (yet) JSON, too long, or out of number range', () => {
    const source = JSON.stringify(chart);
    for (let end = 0; end < source.length; end++) expect(parseChart(source.slice(0, end))).toBeNull();
    expect(parseChart(source + ' '.repeat(20_000))).toBeNull();
    expect(parseChart(source.replace('9.2', '1e999'))).toBeNull();
    expect(parseChart(source.replace('"type"', '"__proto__":{},"type"'))).toBeNull();
  });

  it('replaces only valid chart blocks, whatever their fence', () => {
    const line = (text: string) => replaceCharts(text, chartLine);
    expect(line(`Slow night.\n\n${block()}\n\nLook at Wed.`)).toBe(
      'Slow night.\n\nNightly build time: chart\n\nLook at Wed.',
    );
    expect(line(`${block(chart, '~~~')}\n${block()}`)).toBe('Nightly build time: chart\nNightly build time: chart');
    expect(line(block().replaceAll('\n', '\r\n'))).toBe('Nightly build time: chart');
    // In a list, and left open at the end of the message: Markdown sees both as blocks.
    expect(line(`- one\n\n${block().replace(/^/gm, '  ')}`)).toBe('- one\n\nNightly build time: chart');
    expect(line(block().slice(0, -4))).toBe('Nightly build time: chart');
    for (const text of [
      'A chart in words, and ```chart``` inline.',
      block({ ...chart, type: 'pie' }),
      block().slice(0, -10),
      block().replace('```chart', '```json'),
      block().replace('```chart', '```charts'),
      `\`\`\`\`markdown\n${block()}\n\`\`\`\``,
      `~~~\n${block()}\n~~~`,
    ])
      expect(line(text)).toBe(text);
  });
});

it('writes a chart as a table for Discord', () => {
  expect(chartsAsTables(`Slow night.\n${block()}\nLook at Wed.`)).toBe(
    [
      'Slow night.',
      '**Nightly build time (min)**',
      '```',
      '     Build',
      'Mon    3.8',
      'Tue    3.7',
      'Wed    9.2',
      '```',
    ]
      .concat('Look at Wed.')
      .join('\n'),
  );
  // Nothing in a name can end the code block or style the title.
  const table = chartsAsTables(
    block({ ...chart, title: 'a_b*', labels: ['```', 'é', 'c'], series: [chart.series[0], chart.series[0]] }),
  );
  expect(table).toContain("**a\\_b\\* (min)**\n```\n     Build  Build\n'''    3.8    3.8\né      3.7    3.7");
  expect(table.match(/```/g)).toHaveLength(2);
});
