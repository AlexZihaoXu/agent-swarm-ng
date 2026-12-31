import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * What this machine must have before the swarm starts normally (REQUIRED_STORAGE, docs/protected-mode.md). When
 * something is missing at start, no computer is started and the backend runs in protected mode, saying what.
 */
export type Requirement = { kind: 'disk' | 'pool' | 'folder'; value: string; label: string };
export type Problem = { label: string; detail: string };
export type StartupStatus = { protected: boolean; bootId: string; problems: Problem[] };

const VALID = /^(disk|pool|folder):([^=;]+?)(?:=(.+))?$/;
const FOLDER = /^\/[A-Za-z0-9._@+/-]+$/;

/** "disk:name=What it is; pool:tank; folder:/srv/data". What cannot be read is a problem too, never skipped quietly. */
export function parseRequirements(text = '') {
  const requirements: Requirement[] = [];
  const problems: Problem[] = [];
  for (const entry of text.split(/[;\n]/).map(part => part.trim())) {
    if (!entry) continue;
    const match = VALID.exec(entry);
    const [kind, value] = [match?.[1] as Requirement['kind'], match?.[2]?.trim() ?? ''];
    const usable =
      match && (kind === 'folder' ? FOLDER.test(value) && !value.split('/').includes('..') : !/[/\s]/.test(value));
    if (usable) requirements.push({ kind, value, label: match[3]?.trim() || `${kind} ${value}` });
    else
      problems.push({
        label: 'REQUIRED_STORAGE',
        detail: `“${entry.slice(0, 100)}” is not disk:<name>, pool:<name> or folder:</path>. Correct it in .env.`,
      });
  }
  return { requirements, problems };
}

const read = (path: string) =>
  readFile(path, 'utf8').then(
    text => text.trim(),
    () => '',
  );

/** Looks at the host through what a container sees of it: /sys, /proc, and a helper container for folders. */
export class HostStorage {
  constructor(
    private readonly folderReady: (path: string) => Promise<boolean>,
    private readonly sys = '/sys',
    private readonly proc = '/proc',
  ) {}

  /** The names a disk or partition answers to: device, partition label, partition UUID (newer kernels), WWID. */
  private async diskNames() {
    const names = new Set<string>();
    const root = join(this.sys, 'class/block');
    for (const device of await readdir(root).catch(() => [])) {
      names.add(device);
      const facts = await read(join(root, device, 'uevent'));
      for (const [, name] of facts.matchAll(/^(?:PARTNAME|PARTUUID)=(.+)$/gm)) names.add(name!);
      const wwid = (await read(join(root, device, 'wwid'))) || (await read(join(root, device, 'device/wwid')));
      if (wwid) names.add(wwid.replace(/\s+/g, '_'));
    }
    return names;
  }

  async missing(requirements: Requirement[]): Promise<Problem[]> {
    const disks = requirements.some(item => item.kind === 'disk') ? await this.diskNames() : new Set<string>();
    const found = await Promise.all(
      requirements.map(async ({ kind, value, label }): Promise<Problem | null> => {
        if (kind === 'disk')
          return disks.has(value) ? null : { label, detail: 'This disk is not connected, or was not found.' };
        if (kind === 'pool') {
          const state = await read(join(this.proc, 'spl/kstat/zfs', value, 'state'));
          // Degraded still works: which of its disks must be there is said with "disk:".
          if (state === 'ONLINE' || state === 'DEGRADED') return null;
          return {
            label,
            detail: state ? `This ZFS pool is ${state.toLowerCase()}.` : 'This ZFS pool is not imported.',
          };
        }
        return (await this.folderReady(value).catch(() => false))
          ? null
          : { label, detail: `The folder ${value} is missing or empty: its disk may not be mounted.` };
      }),
    );
    return found.filter(item => item !== null);
  }
}

/** Decides once, when the controller starts, whether computers may be started. */
export class StartupGate {
  private problems: Problem[] = [];
  private held = false;
  private bootId = '';

  constructor(
    private readonly spec: string | undefined,
    private readonly host: Pick<HostStorage, 'missing'>,
    private readonly start: () => Promise<void>,
    private readonly options: { waitMs?: number; stepMs?: number; proc?: string } = {},
  ) {}

  private async look() {
    const { requirements, problems } = parseRequirements(this.spec);
    return [...problems, ...(await this.host.missing(requirements))];
  }

  /** A disk can take a while to show up after a start, so what is missing gets some time first. */
  async open() {
    this.bootId = await read(join(this.options.proc ?? '/proc', 'sys/kernel/random/boot_id'));
    const until = Date.now() + (this.options.waitMs ?? 20_000);
    this.problems = await this.look();
    while (this.problems.length && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, this.options.stepMs ?? 2_000));
      this.problems = await this.look();
    }
    this.held = this.problems.length > 0;
    if (!this.held) return this.start();
    console.error(
      'computer-controller: protected mode, no computer is started:',
      this.problems.map(problem => `${problem.label}: ${problem.detail}`).join(' '),
    );
  }

  status(): StartupStatus {
    return { protected: this.held, bootId: this.bootId, problems: this.held ? this.problems : [] };
  }

  /** Looks again; with everything there (or `force`), leaves protected mode and starts the computers. */
  async release(force: boolean) {
    if (!this.held) return this.status();
    this.problems = await this.look();
    if (this.problems.length && !force) return this.status();
    this.held = false;
    void this.start().catch(error => console.error('computer-controller: starting computers failed:', String(error)));
    return this.status();
  }
}
