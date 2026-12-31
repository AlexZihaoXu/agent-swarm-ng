import type { Computer } from '@/components/computer-card';

/** What was asked for here and is still being done: the page shows it on the card at once and nobody waits for it. */
export type ComputerWork = 'start' | 'stop' | 'update' | 'rebuild' | 'delete';

const STATES: Record<ComputerWork, string> = {
  start: 'starting',
  stop: 'stopping',
  update: 'updating',
  rebuild: 'rebuilding',
  delete: 'deleting',
};

/** A computer something is being done to: its card says what, and it takes nothing else meanwhile. */
const WORDS: Record<string, string> = {
  creating: 'Creating',
  starting: 'Powering on',
  stopping: 'Powering off',
  updating: 'Updating',
  rebuilding: 'Applying changes',
  deleting: 'Deleting',
};

/** "Powering off" while that goes on; null when nothing does. A deletion that stopped is not going on. */
export function workOf(computer: Pick<Computer, 'state' | 'removal'>) {
  if (computer.state === 'deleting' && computer.removal?.message) return null;
  return WORDS[computer.state] ?? null;
}

/** A computer as the page shows it while `work`, asked for here, is not done. What the server says goes first. */
export function withLocalWork(computer: Computer, work: ComputerWork | undefined): Computer {
  if (!work || computer.state === 'restarting' || (computer.state === 'deleting' && work !== 'delete')) return computer;
  return { ...computer, state: STATES[work], removal: null, cpuPercent: null, memoryBytes: null };
}

/** How often the list is asked for: often while something changes. Observing costs the host, so less for a long one. */
export function listInterval(computers: Pick<Computer, 'state' | 'removal'>[]) {
  if (computers.some(computer => computer.state === 'restarting' || computer.state === 'creating')) return 1000;
  return computers.some(computer => workOf(computer)) ? 2000 : 5000;
}
