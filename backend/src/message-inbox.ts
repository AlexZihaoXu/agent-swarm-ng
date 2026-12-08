import type { ChannelMessage } from './chat-runtime';
export type TriageDecision = { action: 'interrupt' | 'queue' | 'uncertain'; reason: string };
export type EvaluateMessages = (messages: ChannelMessage[], signal: AbortSignal) => Promise<TriageDecision>;
/**
 * How messages arriving during work are handled (docs/message-interruption.md). `triage`: a parallel fork decides
 * whether they interrupt. `queue` (parallel triage off): nothing runs beside the work; the runner takes them with
 * `drain` when the current step ends. In both, a message `urgent` picks (an @mention) interrupts at once, and
 * `mentioned` returns the note the continuation starts with.
 */
export type DuringOptions = {
  /** Read at every arrival, so switching parallel triage applies mid-work. */
  mode?: () => 'triage' | 'queue';
  urgent?: (message: ChannelMessage) => boolean;
  mentioned?: (message: ChannelMessage) => Promise<string>;
};

/** Backend-owned admission, debounce and revision guard; no model or publication authority. */
export class MessageInbox {
  private pending: ChannelMessage[] = [];
  private revision = 0;
  private receivedAt = 0;
  private closed = false;
  private wake?: () => void;
  private changed?: () => void;
  private triage?: AbortController;
  private note?: string;
  /** Told when a message arrives (a heartbeat becomes a real turn). */
  onAdd?: () => void;
  constructor(private debounceMs = 1500) {}
  add(message: ChannelMessage) {
    if (this.closed) return false;
    this.pending.push(message);
    // A Discord batch already waited out its channel's quiet period: it does not restart the pause.
    if (!message.source?.discord) this.receivedAt = Date.now();
    this.revision++;
    this.wake?.();
    this.triage?.abort();
    this.changed?.();
    this.onAdd?.();
    return true;
  }
  prepend(message: ChannelMessage) {
    if (!this.pending.length) return this.add(message);
    if (this.closed) return false;
    this.pending.unshift(message);
    this.revision++;
    this.wake?.();
    return true;
  }
  /** Every pending message at once, without the quiet period: queued messages joining work already under way. */
  drain() {
    return this.pending.splice(0);
  }
  hasPending() {
    return this.pending.length > 0;
  }
  pendingIds() {
    return this.pending.map(message => message.id).filter((id): id is string => Boolean(id));
  }
  close() {
    this.closed = true;
    this.triage?.abort();
    this.wake?.();
  }
  async take(signal: AbortSignal) {
    while (!this.closed && Date.now() - this.receivedAt < this.debounceMs) {
      signal.throwIfAborted();
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          this.wake = undefined;
          resolve();
        };
        const timer = setTimeout(done, Math.max(0, this.debounceMs - (Date.now() - this.receivedAt)));
        this.wake = done;
        signal.addEventListener('abort', done, { once: true });
      });
    }
    signal.throwIfAborted();
    const messages = this.pending.splice(0),
      note = this.note;
    this.note = undefined;
    return { messages, note };
  }
  async during(
    work: () => Promise<void>,
    evaluate: EvaluateMessages,
    interrupt: () => Promise<void>,
    signal: AbortSignal,
    { mode = () => 'triage', urgent, mentioned }: DuringOptions = {},
  ) {
    let running = true,
      interrupted = false,
      evaluated = -1;
    let pump: Promise<void> | undefined;
    let mention: Promise<void> | undefined;
    const start = () => {
      if (!running || interrupted || signal.aborted || !this.pending.length) return;
      // An @mention interrupts at once, in either mode, without asking a fork (one running is cancelled).
      const called = urgent && this.pending.find(urgent);
      if (called) {
        interrupted = true;
        this.triage?.abort();
        mention = (async () => {
          this.note = mentioned ? await mentioned(called) : undefined;
          await interrupt();
        })().catch(() => {});
        return;
      }
      if (mode() === 'queue' || pump) return;
      pump = (async () => {
        while (
          running &&
          !interrupted &&
          !signal.aborted &&
          mode() === 'triage' &&
          this.pending.length &&
          evaluated !== this.revision
        ) {
          const revision = this.revision;
          evaluated = revision;
          const controller = new AbortController();
          this.triage = controller;
          const abort = () => controller.abort();
          signal.addEventListener('abort', abort, { once: true });
          let decision: TriageDecision;
          try {
            decision = await evaluate([...this.pending], controller.signal);
          } catch {
            // Failing open to an interrupt: new messages must not wait behind long work because triage broke.
            decision = {
              action: 'interrupt',
              reason: 'Triage unavailable; interrupting so the new messages are not missed.',
            };
          } finally {
            signal.removeEventListener('abort', abort);
          }
          if (interrupted || !running || signal.aborted || controller.signal.aborted || revision !== this.revision)
            continue;
          if (decision.action === 'interrupt') {
            interrupted = true;
            this.note = `Interruption triage: interrupt. ${decision.reason.slice(0, 500)}\nRe-evaluate the request using the new messages. Preserve completed work; cancellation does not undo effects. Do not blindly repeat unfinished side-effecting operations.`;
            await interrupt();
          }
        }
      })()
        .catch(() => {
          if (mention) return;
          this.note = undefined;
          interrupted = false;
        })
        .finally(() => {
          pump = undefined;
          // An arrival between the loop's last check and promise settlement must not be lost.
          if (evaluated !== this.revision) start();
        });
    };
    this.changed = start;
    try {
      const result = work();
      start();
      await result;
    } finally {
      running = false;
      this.changed = undefined;
      this.triage?.abort();
      await pump;
      await mention;
      this.triage = undefined;
    }
    return interrupted;
  }
}
