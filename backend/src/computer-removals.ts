import { ControllerError } from './computer-controller-client';

/** What the dashboard shows of a deletion: running since `at`, or why it stopped (`message`). */
export type RemovalView = { at: number; message: string | null };

/** Tries before a deletion is shown as failed: a slow disk or a restarting controller is not the end of it. */
const TRIES = 3;

/** Refused for a reason that trying again does not change. */
const refused = (error: unknown) => error instanceof ControllerError && error.status < 500;

/**
 * Deletions running in the background, so nobody waits for one: a computer's files can take minutes to go. The
 * database keeps the record as 'deleting' until everything is gone, so one cut off by a restart of the backend is
 * taken up again when it starts.
 */
export class ComputerRemovals {
  private readonly shown = new Map<string, RemovalView>();
  private closed = false;

  constructor(private readonly retryMs = 15_000) {}

  view(id: string): RemovalView | null {
    return this.shown.get(id) ?? null;
  }

  /** Every deletion as it is now. */
  all() {
    return new Map(this.shown);
  }

  /** Starts deleting unless that is already running. `remove` deletes the files, `finish` then the record. */
  begin(
    id: string,
    remove: () => Promise<void>,
    finish: () => Promise<unknown>,
    failed: (message: string) => void = () => {},
  ) {
    const current = this.shown.get(id);
    if (current && current.message === null) return;
    this.shown.set(id, { at: Date.now(), message: null });
    void this.run(remove, finish).then(
      () => void this.shown.delete(id),
      (error: unknown) => {
        if (this.closed) return;
        const message = error instanceof ControllerError ? error.message : 'Deleting it did not finish.';
        this.shown.set(id, { at: Date.now(), message });
        failed(message);
      },
    );
  }

  private async run(remove: () => Promise<void>, finish: () => Promise<unknown>) {
    for (let attempt = 1; ; attempt++) {
      try {
        await remove();
        break;
      } catch (error) {
        if (this.closed || refused(error) || attempt === TRIES) throw error;
        await new Promise<void>(resolve => void setTimeout(resolve, this.retryMs).unref());
        if (this.closed) throw error;
      }
    }
    // Shutting down: the record stays 'deleting', and the next start finishes it.
    if (!this.closed) await finish();
  }

  /** The backend stops: what is still running is taken up again at the next start. */
  close() {
    this.closed = true;
  }
}
