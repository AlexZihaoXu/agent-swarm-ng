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

/** The word for a computer's state in lists that only tell running from not. */
export const stateWord = (state: string) =>
  state === 'running' ? 'Running' : state === 'restarting' ? 'Restarting' : 'Stopped';

/**
 * A computer as the page shows it: a restart just asked for (or refused) here shows at once, before the server's own
 * answer or next list arrives. What the server says about a running restart always wins.
 */
export function withLocalRestart(computer: Computer, local: ComputerRestart | undefined): Computer {
  if (!local || computer.state === 'restarting') return computer;
  if (local.step === 'failed') return { ...computer, restart: local };
  return { ...computer, state: 'restarting', cpuPercent: null, memoryBytes: null, restart: local };
}
