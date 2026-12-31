import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HostStorage, parseRequirements, StartupGate } from './startup';

let root: string;
beforeEach(async () => (root = await mkdtemp(join(tmpdir(), 'startup-'))));
afterEach(() => rm(root, { recursive: true, force: true }));
const put = async (path: string, text: string) => {
  await mkdir(join(root, path, '..'), { recursive: true });
  await writeFile(join(root, path), text);
};

it('reads the requirements, and reports what it cannot read instead of skipping it', () => {
  expect(parseRequirements('disk:a-tank=The first SSD; pool:tank;\n folder:/srv/data = Files ;')).toEqual({
    requirements: [
      { kind: 'disk', value: 'a-tank', label: 'The first SSD' },
      { kind: 'pool', value: 'tank', label: 'pool tank' },
      { kind: 'folder', value: '/srv/data', label: 'Files' },
    ],
    problems: [],
  });
  expect(parseRequirements(undefined)).toEqual({ requirements: [], problems: [] });
  for (const wrong of ['disc:a', 'pool:', 'pool:../x', 'folder:relative', 'folder:/a/../b'])
    expect(parseRequirements(wrong)).toMatchObject({ requirements: [], problems: [{ label: 'REQUIRED_STORAGE' }] });
});

it('finds disks by partition label or device, pools by state, and folders through the helper', async () => {
  await put('sys/class/block/sda1/uevent', 'DEVNAME=sda1\nPARTNAME=a-tank\n');
  await put('proc/spl/kstat/zfs/tank/state', 'DEGRADED\n');
  await put('proc/spl/kstat/zfs/lost/state', 'SUSPENDED\n');
  const host = new HostStorage(async path => path === '/srv/data', join(root, 'sys'), join(root, 'proc'));
  const missing = (text: string) => host.missing(parseRequirements(text).requirements);
  expect(await missing('disk:a-tank; disk:sda1; pool:tank; folder:/srv/data')).toEqual([]);
  expect((await missing('disk:b-tank=Second SSD; pool:bulk; pool:lost; folder:/srv/none')).map(item => item)).toEqual([
    { label: 'Second SSD', detail: 'This disk is not connected, or was not found.' },
    { label: 'pool bulk', detail: 'This ZFS pool is not imported.' },
    { label: 'pool lost', detail: 'This ZFS pool is suspended.' },
    { label: 'folder /srv/none', detail: 'The folder /srv/none is missing or empty: its disk may not be mounted.' },
  ]);
});

it('starts computers when all is there, also when a disk only shows up a little late', async () => {
  const start = vi.fn(async () => {});
  let looks = 0;
  const late = { missing: async () => (++looks < 3 ? [{ label: 'SSD', detail: 'gone' }] : []) };
  const gate = new StartupGate('disk:a', late, start, { waitMs: 1000, stepMs: 1 });
  await gate.open();
  expect(gate.status()).toMatchObject({ protected: false, problems: [] });
  expect(start).toHaveBeenCalledTimes(1);
});

it('starts nothing while something is missing, until it is back or a person decides', async () => {
  const start = vi.fn(async () => {});
  let gone = [{ label: 'SSD', detail: 'gone' }];
  const host = { missing: async () => gone };
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const gate = new StartupGate('disk:a', host, start, { waitMs: 0 });
  await gate.open();
  expect(gate.status()).toMatchObject({ protected: true, problems: gone });
  expect(await gate.release(false)).toMatchObject({ protected: true });
  expect(start).not.toHaveBeenCalled();
  gone = [];
  expect(await gate.release(false)).toMatchObject({ protected: false });
  expect(start).toHaveBeenCalledTimes(1);

  gone = [{ label: 'SSD', detail: 'gone' }];
  const forced = new StartupGate('disk:a', host, start, { waitMs: 0 });
  await forced.open();
  expect(await forced.release(true)).toMatchObject({ protected: false, problems: [] });
  expect(start).toHaveBeenCalledTimes(2);
  quiet.mockRestore();
});
