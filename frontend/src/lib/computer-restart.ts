import type { Computer } from '@/components/computer-card';

export type ComputerRestart = NonNullable<Computer['restart']>;

/** In order: what the progress bar steps through. */
export const RESTART_STEPS = ['stopping', 'rebuilding', 'starting'] as const;

export function restartLabel(restart: Pick<ComputerRestart, 'step' | 'update'>) {
  switch (restart.step) {
    case 'stopping':
      return 'Powering off…';
    case 'rebuilding':
      return restart.update ? 'Updating…' : 'Applying changes…';
    case 'starting':
      return 'Starting…';
    default:
      return 'Restart failed';
  }
}

/** A computer image's version: the day it was built. */
const version = (built: number) => new Date(built).toISOString().slice(0, 10).replaceAll('-', '.');

/** "2026.10.24 → 2026.12.26" for a computer that can be updated; null when the versions are not known. */
export function updateVersions(computer: Pick<Computer, 'update'>) {
  const { from, to } = computer.update ?? {};
  if (!from || !to) return null;
  const versions = [version(from), version(to)];
  // Two builds on one day: tell them apart by the time.
  if (versions[0] === versions[1])
    [from, to].forEach((built, i) => (versions[i] += ` ${new Date(built).toISOString().slice(11, 16)}`));
  return { from: versions[0]!, to: versions[1]! };
}

/** The word for a computer's state in lists that only tell running from not. */
export const stateWord = (state: string) =>
  ({ running: 'Running', restarting: 'Restarting', creating: 'Creating', deleting: 'Deleting' })[state] ?? 'Stopped';

/**
 * A computer as the page shows it: a restart just asked for (or refused) here shows at once, before the server's own
 * answer or next list arrives. What the server says about a running restart always wins.
 */
export function withLocalRestart(computer: Computer, local: ComputerRestart | undefined): Computer {
  if (!local || computer.state === 'restarting') return computer;
  if (local.step === 'failed') return { ...computer, restart: local };
  return { ...computer, state: 'restarting', cpuPercent: null, memoryBytes: null, restart: local };
}
