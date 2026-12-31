// The computer answers one listing or preview at a time (docs/computers.md#operator-file-browser). A tree asks for
// many folders, so the browser takes turns itself, and what a person waits for goes before background refreshes.

interface Job {
  urgent: boolean;
  start: () => void;
}
interface Lane {
  busy: boolean;
  waiting: Job[];
}
const lanes = new Map<string, Lane>();

function next(id: string, lane: Lane) {
  const urgent = lane.waiting.findIndex(job => job.urgent);
  const [job] = lane.waiting.splice(Math.max(0, urgent), 1);
  lane.busy = !!job;
  if (job) job.start();
  else lanes.delete(id);
}

/** Runs `work` when it is this computer's turn; leaves the line when `signal` aborts first. */
export function inLane<T>(id: string, urgent: boolean, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    let lane = lanes.get(id);
    if (!lane) lanes.set(id, (lane = { busy: false, waiting: [] }));
    const own = lane;
    const leave = () => {
      own.waiting = own.waiting.filter(other => other !== job);
      reject(signal.reason);
    };
    const job: Job = {
      urgent,
      start: () => {
        signal.removeEventListener('abort', leave);
        work()
          .then(resolve, reject)
          .finally(() => next(id, own));
      },
    };
    signal.addEventListener('abort', leave, { once: true });
    own.waiting.push(job);
    if (!own.busy) next(id, own);
  });
}
