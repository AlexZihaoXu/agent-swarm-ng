import type { Page } from './fixtures';

export const computerId = 'c4a5f16d-0042-4b70-a232-dd65591a2c4c';
export const home = '/home/agent';
const PAGE = 200;

/** One page saying "Report". */
export const pdf = [
  '%PDF-1.4',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 300]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj',
  '4 0 obj<</Length 46>>stream',
  'BT /F 32 Tf 40 200 Td (Quarterly report) Tj ET',
  'endstream endobj',
  '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
  'trailer<</Root 1 0 R>>',
].join('\n');
const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#2563eb"/><circle cx="280" cy="210" r="90" fill="#fff"/></svg>';
/** A tenth of a second of silence. */
function wav() {
  const out = Buffer.alloc(44 + 1600);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + 1600, 4);
  out.write('WAVEfmt ', 8);
  for (const [value, at] of [
    [16, 16],
    [16000, 24],
    [16000, 28],
    [1600, 40],
  ] as const)
    out.writeUInt32LE(value, at);
  for (const [value, at] of [
    [1, 20],
    [1, 22],
    [1, 32],
    [8, 34],
  ] as const)
    out.writeUInt16LE(value, at);
  out.write('data', 36);
  return out.fill(128, 44);
}
const media: Record<string, [string, string | Buffer]> = {
  png: ['image/svg+xml', picture],
  pdf: ['application/pdf', pdf],
  wav: ['audio/wav', wav()],
  webm: ['video/webm', 'not really'],
};

/**
 * A running computer named File desk with files that tests can change while the browser is open: paths ending in "/"
 * are folders, the others text files with their content (null: binary).
 */
export async function mockComputerFiles(page: Page, given: Record<string, string | null>) {
  const files = new Map<string, { text: string | null; at: number }>();
  const put = (path: string, text: string | null = '') => files.set(path, { text, at: 1_790_000_000_000 + files.size });
  for (const [path, text] of Object.entries(given)) put(path, text);
  const denied = new Set<string>();
  const partial = new Set<string>();
  const log = { listed: [] as string[], uploads: [] as { path: string; name: string }[], busy: 0, most: 0 };
  let delay = 0;
  const entriesOf = (folder: string) => {
    const base = folder === '/' ? '/' : `${folder}/`;
    const out = new Map<string, { name: string; type: string; [key: string]: unknown }>();
    for (const [path, { text, at }] of files) {
      if (!path.startsWith(base) || path === base) continue;
      const [name, ...rest] = path.slice(base.length).split('/');
      const type = rest.length ? 'directory' : 'file';
      out.set(name!, {
        name: name!,
        path: base + name,
        type,
        size: type === 'file' ? (text?.length ?? 4096) : null,
        modifiedAt: at,
        isSymlink: false,
      });
    }
    return [...out.values()].sort(
      (a, b) =>
        Number(a.type !== 'directory') - Number(b.type !== 'directory') ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
  };
  const exists = (folder: string) => folder === '/' || [...files.keys()].some(path => path.startsWith(`${folder}/`));
  await page.route('**/api/computers', route =>
    route.fulfill({
      json: {
        controllerConnected: true,
        computers: [
          { id: computerId, name: 'File desk', state: 'running', createdAt: 0, cpuPercent: 0, memoryBytes: 0 },
        ],
      },
    }),
  );
  await page.route('**/api/computers/**', async route => {
    const url = new URL(route.request().url());
    const query = Object.fromEntries(url.searchParams);
    const path = query.path ?? '';
    const refuse = (status: number, message: string) => route.fulfill({ status, json: { message } });
    if (url.pathname.endsWith('/control')) return route.fulfill({ json: { holders: [] } });
    if (url.pathname.endsWith('/files') || url.pathname.endsWith('/file-preview')) {
      log.most = Math.max(log.most, ++log.busy);
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      log.busy--;
    }
    if (url.pathname.endsWith('/files')) {
      log.listed.push(path);
      if (denied.has(path)) return refuse(403, 'Permission denied.');
      if (!exists(path)) return refuse(404, 'File or folder not found.');
      const offset = Number(query.offset ?? 0);
      const all = entriesOf(path).filter(entry =>
        entry.name.toLowerCase().includes((query.filter ?? '').toLowerCase()),
      );
      return route.fulfill({
        json: {
          path,
          parent: path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/',
          entries: all.slice(offset, offset + PAGE),
          nextOffset: offset + PAGE < all.length ? offset + PAGE : null,
          truncated: partial.has(path),
        },
      });
    }
    if (url.pathname.endsWith('/file-preview')) {
      const file = files.get(path);
      if (!file) return refuse(404, 'File or folder not found.');
      return route.fulfill({
        json: {
          path,
          name: path.split('/').at(-1),
          size: file.text?.length ?? 4096,
          text: file.text,
          truncated: false,
          binary: file.text === null,
        },
      });
    }
    if (url.pathname.endsWith('/media')) {
      const [contentType, body] = media[path.split('.').at(-1)!] ?? [];
      if (!contentType || files.get(path)?.text != null) return refuse(415, 'No media preview for this file.');
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '');
      if (!range) return route.fulfill({ contentType, body: body!, headers: { 'accept-ranges': 'bytes' } });
      const bytes = Buffer.from(body!);
      const from = Number(range[1]),
        to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
      return route.fulfill({
        status: 206,
        contentType,
        headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${bytes.length}` },
        body: bytes.subarray(from, to + 1),
      });
    }
    if (url.pathname.endsWith('/upload')) {
      if (query.offset === '0' && Number(query.size) > 0 && !route.request().postDataBuffer()?.length)
        return route.fulfill({ status: 202, json: { received: 0 } });
      log.uploads.push({ path, name: query.name! });
      put(`${path}/${query.name}`, 'uploaded');
      return route.fulfill({
        status: 201,
        json: { name: query.name, path: `${path}/${query.name}`, size: Number(query.size) },
      });
    }
    return refuse(404, 'Not found');
  });
  return {
    put,
    remove: (path: string) => files.delete(path),
    denied,
    partial,
    log,
    /** Every listing and preview takes this long. */
    slow: (ms: number) => void (delay = ms),
  };
}

/** Opens the file browser from the computer's card. */
export async function openFileBrowser(page: Page) {
  if (new URL(page.url()).pathname !== '/computers') await page.goto('/computers');
  await page.getByRole('button', { name: 'Actions for File desk' }).click();
  await page.getByRole('menuitem', { name: 'File browser', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'File browser · File desk' });
  await panel.getByRole('treeitem').first().waitFor();
  return panel;
}

export const project = {
  [`${home}/Desktop/`]: '',
  [`${home}/Desktop/notes.txt`]: 'Remember the milk.\n',
  [`${home}/projects/weather/docs/guide.md`]: '# Guide\n',
  [`${home}/projects/weather/src/components/forecast.tsx`]: 'export const Forecast = () => null;\n',
  [`${home}/projects/weather/src/main.ts`]: [
    "import { forecast, type Day } from './lib/api';",
    '',
    '/** The next seven days for a city. */',
    'export async function week(city: string): Promise<Day[]> {',
    '  const days = await forecast(city, { days: 7 });',
    '  if (!days.length) throw new Error(`Nothing for ${city}`);',
    '  return days.map(day => ({ ...day, high: Math.round(day.high) }));',
    '}',
    '',
  ].join('\n'),
  [`${home}/projects/weather/package.json`]: '{\n  "name": "weather",\n  "private": true\n}\n',
  [`${home}/projects/weather/README.md`]:
    '# Weather\n\nThe next **seven days** for a city.\n\n```sh\nbun install\nbun test\n```\n\n- Fast\n- Small\n\n| City | High |\n| --- | --- |\n| Waterloo | 21 |\n',
  [`${home}/projects/weather/run.sh`]: '#!/bin/sh\nbun run start\n',
  [`${home}/chart.png`]: null,
  [`${home}/demo.webm`]: null,
  [`${home}/chime.wav`]: null,
  [`${home}/model.bin`]: null,
  [`${home}/report.pdf`]: null,
  [`${home}/results.csv`]: 'city,high\nWaterloo,21\n',
  [`${home}/a-very-long-file-name-that-does-not-fit-in-the-column-because-it-goes-on-and-on-and-on.log`]: 'ok\n',
  '/etc/hosts': '127.0.0.1 localhost\n',
  '/tmp/scratch.txt': 'x\n',
};
