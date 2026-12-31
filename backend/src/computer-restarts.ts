export type RestartStep = 'stopping' | 'rebuilding' | 'starting';
/** What the dashboard shows of a restart: where it is, or why the last one failed. */
export type RestartView = { step: RestartStep | 'failed'; update: boolean; at: number; message: string | null };

/** A failed restart stays on its card this long, or until the next action on the computer. */
const FAILURE_SHOWN_MS = 60 * 60_000;

/**
 * Restarts running in the background (Restart and update), so the page that asked is not held up. Only this process
 * knows them: after a backend restart an unfinished one is gone, and its computer shows as it is (off).
 */
export class ComputerRestarts {
  private readonly shown = new Map<string, RestartView>();
  private readonly jobs = new Set<Promise<void>>();

  active(id: string) {
    const item = this.shown.get(id);
    return Boolean(item && item.step !== 'failed');
  }

  view(id: string): RestartView | null {
    const item = this.shown.get(id);
    if (item?.step === 'failed' && Date.now() - item.at > FAILURE_SHOWN_MS) {
      this.shown.delete(id);
      return null;
    }
    return item ?? null;
  }

  /** Forgets a failure, once something else is done with the computer. */
  clearFailure(id: string) {
    if (!this.active(id)) this.shown.delete(id);
  }

  /** Starts `job` unless one is already running for this computer (false). */
  begin(
    id: string,
    update: boolean,
    job: (step: (step: RestartStep) => void) => Promise<void>,
    failed: (message: string) => void = () => {},
  ) {
    if (this.active(id)) return false;
    const at = Date.now();
    const step = (next: RestartStep) => void this.shown.set(id, { step: next, update, at, message: null });
    step('stopping');
    const running = job(step)
      .then(
        () => void this.shown.delete(id),
        (error: unknown) => {
          const message = error instanceof Error && error.message ? error.message : 'The restart failed.';
          this.shown.set(id, { step: 'failed', update, at: Date.now(), message });
          failed(message);
        },
      )
      .finally(() => this.jobs.delete(running));
    this.jobs.add(running);
    return true;
  }

  /** Resolves when no restart is running: a shutdown waits for them, so none is cut off with its computer off. */
  async settled() {
    while (this.jobs.size) await Promise.allSettled([...this.jobs]);
  }
}
