import { expect, it } from 'vitest';
import { inLane } from './computer-file-lane';

const settle = () => new Promise(resolve => setTimeout(resolve));

it('runs one job at a time per computer, what a person waits for first, and drops aborted ones', async () => {
  const log: string[] = [];
  const ends = new Map<string, () => void>();
  const signal = new AbortController().signal;
  const add = (name: string, urgent: boolean, id = 'one', own = signal) =>
    inLane(id, urgent, own, () => {
      log.push(name);
      return new Promise<string>(resolve => ends.set(name, () => resolve(name)));
    });
  const first = add('refresh a', false);
  void add('refresh b', false);
  const stop = new AbortController();
  const dropped = add('refresh c', false, 'one', stop.signal);
  void add('open', true);
  void add('elsewhere', false, 'two');
  expect(log).toEqual(['refresh a', 'elsewhere']);
  stop.abort(new Error('left'));
  await expect(dropped).rejects.toThrow('left');
  for (const name of ['refresh a', 'open', 'refresh b']) {
    ends.get(name)!();
    await settle();
  }
  await expect(first).resolves.toBe('refresh a');
  expect(log).toEqual(['refresh a', 'elsewhere', 'open', 'refresh b']);
});

it('goes on after a job that fails', async () => {
  const signal = new AbortController().signal;
  await expect(inLane('x', true, signal, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  await expect(inLane('x', true, signal, async () => 'yes')).resolves.toBe('yes');
});
