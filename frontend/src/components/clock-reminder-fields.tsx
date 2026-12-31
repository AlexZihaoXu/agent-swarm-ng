import { cn } from '@/lib/utils';
import type { paths } from '@/api/schema';

export type Timer =
  paths['/api/agents/{id}/timers']['get']['responses'][200]['content']['application/json']['timers'][number];
export type Day = NonNullable<Timer['days']>[number];
type Outcome = NonNullable<Timer['outcomes']>[number];

const DAYS: [Day, string][] = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
];

/** "Toronto time" for America/Toronto. */
export const zoneName = (zone: string) =>
  zone.includes('/') ? `${zone.split('/').at(-1)!.replaceAll('_', ' ')} time` : zone;

/** The days a reminder fires on, as round chips; one always stays. */
export function DayChips({ value, onChange }: { value: Day[]; onChange: (days: Day[]) => void }) {
  return (
    <div role="group" aria-label="Days" className="flex h-11 items-center gap-1.5 sm:h-10">
      {DAYS.map(([day, name]) => {
        const on = value.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-label={name}
            aria-pressed={on}
            disabled={on && value.length === 1}
            onClick={() => onChange(DAYS.map(([each]) => each).filter(each => (each === day) !== value.includes(each)))}
            className={cn(
              'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:size-8',
              on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground',
            )}
          >
            {name[0]}
          </button>
        );
      })}
    </div>
  );
}

const said = ({ result, text }: Outcome) =>
  ({
    nothing: 'Nothing new',
    told: text ? `Told you: ${text}` : 'Told you',
    acted: 'Took action',
    joined: 'Became part of a chat',
    failed: 'Could not finish',
  })[result];

/** How a quiet reminder's last few checks ended, newest first; each is in Activity in full. */
export function QuietOutcomes({ outcomes, when }: { outcomes: Outcome[]; when: (iso: string) => string }) {
  if (!outcomes.length) return <p className="text-[13px] text-muted-foreground">No checks yet.</p>;
  return (
    <ul aria-label="Last checks" className="space-y-1.5 text-[13px]">
      {outcomes.map(outcome => (
        <li key={outcome.at} className="flex gap-3">
          <span className="w-28 shrink-0 text-muted-foreground tabular-nums">{when(outcome.at)}</span>
          <span className={cn('min-w-0 break-words', outcome.result === 'nothing' && 'text-muted-foreground')}>
            {said(outcome)}
          </span>
        </li>
      ))}
    </ul>
  );
}
