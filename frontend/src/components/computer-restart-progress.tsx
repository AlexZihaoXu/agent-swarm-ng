import { RESTART_STEPS, restartLabel, type ComputerRestart } from '@/lib/computer-restart';
import { cn } from '@/lib/utils';

/** Where a restart is: its step in words over a three-part bar. `done` fills the bar while it fades away. */
export function ComputerRestartProgress({
  restart,
  done = false,
  className,
}: {
  restart: ComputerRestart;
  done?: boolean;
  className?: string;
}) {
  const index = done ? RESTART_STEPS.length : RESTART_STEPS.findIndex(step => step === restart.step);
  const label = done ? 'Ready' : restartLabel(restart);
  return (
    <span className={cn('flex w-full max-w-56 flex-col items-center gap-2.5', className)}>
      <span role="status" key={label} className="restart-step text-xs font-medium text-white">
        {label}
      </span>
      <span
        role="progressbar"
        aria-label={restart.update ? 'Restart and update' : 'Restart'}
        aria-valuemin={0}
        aria-valuemax={RESTART_STEPS.length}
        aria-valuenow={Math.max(0, index)}
        aria-valuetext={label}
        className="flex w-full gap-1"
      >
        {RESTART_STEPS.map((step, position) => (
          <span key={step} className="relative h-1 flex-1 overflow-hidden rounded-full bg-white/15">
            <span
              data-state={position < index ? 'done' : position === index ? 'active' : 'waiting'}
              className="restart-segment absolute inset-0 rounded-full"
            />
          </span>
        ))}
      </span>
    </span>
  );
}

/** Work of unknown length (powering off, deleting): what it is over one bar, which fills when it is `done`. */
export function ComputerWorkProgress({ label, done = false }: { label: string; done?: boolean }) {
  return (
    <span className="flex w-full max-w-56 flex-col items-center gap-2.5">
      <span role="status" key={label} className="restart-step text-xs font-medium text-white">
        {label}…
      </span>
      <span
        role="progressbar"
        aria-label={label}
        className="relative h-1 w-full overflow-hidden rounded-full bg-white/15"
      >
        <span data-state={done ? 'done' : 'active'} className="restart-segment absolute inset-0 rounded-full" />
      </span>
    </span>
  );
}
