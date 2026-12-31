import { expect, it, vi } from 'vitest';
import { ControllerError } from './computer-controller-client';
import { ComputerRemovals } from './computer-removals';

it('tries again after an outage or a slow disk, and gives up on a refusal', async () => {
  const removals = new ComputerRemovals(1);
  const finish = vi.fn(async () => {});
  const failed = vi.fn();
  const slow = vi.fn(async () => {
    if (slow.mock.calls.length < 3) throw new ControllerError(503, 'The helper took too long.');
  });
  removals.begin('slow', slow, finish, failed);
  removals.begin('slow', slow, finish, failed); // already running
  expect(removals.view('slow')).toMatchObject({ message: null });
  await vi.waitFor(() => expect(removals.view('slow')).toBe(null));
  expect(slow).toHaveBeenCalledTimes(3);
  expect(finish).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();

  const down = vi.fn(async () => Promise.reject(new Error('socket closed')));
  removals.begin('down', down, finish, failed);
  await vi.waitFor(() => expect(removals.view('down')?.message).toBe('Deleting it did not finish.'));
  expect(down).toHaveBeenCalledTimes(3);

  const refused = vi.fn(async () => Promise.reject(new ControllerError(409, 'Not mounted.')));
  removals.begin('refused', refused, finish, failed);
  await vi.waitFor(() => expect(removals.view('refused')?.message).toBe('Not mounted.'));
  expect(refused).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledTimes(1);
  expect(failed.mock.calls).toEqual([['Deleting it did not finish.'], ['Not mounted.']]);
});

it('leaves the record for the next start when the backend stops first', async () => {
  const removals = new ComputerRemovals(1);
  let end = () => {};
  const finish = vi.fn(async () => {});
  removals.begin('a', () => new Promise<void>(resolve => (end = resolve)), finish);
  removals.close();
  end();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(finish).not.toHaveBeenCalled();
});
