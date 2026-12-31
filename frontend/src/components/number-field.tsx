import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The next round number up or down: 1024 in steps of 100 goes to 1100 or 1000. */
export const stepped = (value: number, by: number, min: number, max: number) => {
  const size = Math.abs(by);
  const next = by > 0 ? (Math.floor(value / size) + 1) * size : (Math.ceil(value / size) - 1) * size;
  return Math.min(max, Math.max(min, next));
};
/** A step that suits numbers around this one: 1 for 4 or 60, 10 for 500, 100 for 4000. */
export const stepFor = (usual: number) => 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, usual))) - 1);

const HOLD_MS = 400,
  REPEAT_MS = 70;
const sign = 'M5 12h14';

/**
 * A number with its unit between − and +, in one frame as wide as its numbers need, lit as a whole while it has the
 * focus. Hold − or + to keep going; ↑ and ↓ do the same from the keyboard. (Legacy: a wide field between two buttons.)
 */
function NumberControl({
  id,
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
  disabled,
  describedBy,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: string) => void;
  disabled: boolean;
  describedBy: string;
}) {
  const parsed = Number(value);
  const valid = value.trim() !== '' && Number.isInteger(parsed);
  // A held button goes on from the latest value, not from the one it was pressed at.
  const latest = useRef({ value: parsed, valid, disabled, onChange });
  latest.current = { value: parsed, valid, disabled, onChange };
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const repeated = useRef(false);
  const release = () => clearTimeout(timer.current);
  useEffect(() => release, []);
  const go = (by: number) => {
    const now = latest.current;
    if (now.disabled || !now.valid) return false;
    const next = stepped(now.value, by, min, max);
    if (next === now.value) return false;
    now.onChange(String(next));
    return true;
  };
  const hold = (by: number) => {
    repeated.current = false;
    release();
    const again = () => {
      repeated.current = true;
      if (go(by)) timer.current = setTimeout(again, REPEAT_MS);
    };
    timer.current = setTimeout(again, HOLD_MS);
  };
  const button = (by: number, name: string, glyph: ReactNode, off: boolean) => (
    <button
      type="button"
      // The keyboard has ↑ and ↓ in the field itself.
      tabIndex={-1}
      aria-label={name}
      aria-controls={id}
      disabled={disabled || !valid || off}
      onPointerDown={event => event.button === 0 && hold(by)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onContextMenu={event => event.preventDefault()}
      onClick={event => {
        // The click that ends a hold is not one more step (one without a pointer always is).
        if (!repeated.current || event.detail === 0) go(by);
        repeated.current = false;
      }}
      className="flex w-9 shrink-0 cursor-pointer touch-manipulation select-none items-center justify-center text-muted-foreground outline-none transition-colors hover:text-foreground active:bg-accent disabled:opacity-35 first:rounded-l-[inherit] last:rounded-r-[inherit] max-sm:w-11 legacy:ao-raised legacy:min-h-11 legacy:w-11 legacy:rounded-md legacy:border legacy:border-input legacy:bg-background legacy:text-foreground legacy:hover:bg-accent legacy:disabled:opacity-50"
    >
      {glyph}
    </button>
  );
  const line = (path: string) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d={path} strokeLinecap="round" />
    </svg>
  );
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    go(event.key === 'ArrowUp' ? step : -step);
  };
  return (
    <div
      className={cn(
        'flex h-9 w-fit shrink-0 rounded-lg border border-input bg-field transition-[border-color] hover:border-foreground/25 has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-ring max-sm:h-11',
        'legacy:h-auto legacy:w-auto legacy:gap-2 legacy:rounded-none legacy:border-0 legacy:bg-transparent legacy:ring-0',
        disabled && 'opacity-50 legacy:opacity-100',
      )}
    >
      {button(-step, `Decrease ${label}`, line(sign), parsed <= min)}
      <span
        className="flex min-w-0 cursor-text items-center justify-center gap-1 text-sm legacy:flex-1"
        onPointerDown={event => {
          if (event.target !== event.currentTarget && !(event.target as Element).hasAttribute('data-unit')) return;
          event.preventDefault();
          document.getElementById(id)?.focus();
        }}
      >
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={event => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          style={{ '--digits': Math.max(String(max).length, value.length) } as CSSProperties}
          className={cn(
            'h-full w-[calc(var(--digits)*1ch+0.25rem)] min-w-6 bg-transparent tabular-nums outline-none',
            unit ? 'text-right' : 'text-center',
            'legacy:h-11 legacy:w-full legacy:min-w-0 legacy:flex-1 legacy:rounded-lg legacy:border legacy:border-input legacy:bg-field legacy:px-3 legacy:text-center legacy:text-base legacy:focus-visible:ring-1 legacy:focus-visible:ring-ring legacy:disabled:opacity-50',
          )}
        />
        {unit && (
          <span data-unit aria-hidden="true" className="select-none text-[13px] text-muted-foreground legacy:hidden">
            {unit}
          </span>
        )}
      </span>
      {button(step, `Increase ${label}`, line(`${sign}M12 5v14`), parsed >= max)}
    </div>
  );
}

/**
 * A whole number as a row of settings: its name, what it is and its range at the left, the control at the right
 * (Legacy: one under the other). `stacked` puts the control under the name, for a form's columns.
 */
export function NumberField({
  label,
  unit,
  value,
  min,
  max,
  onChange,
  disabled,
  hint,
  step = 1,
  stacked = false,
}: {
  /** With the unit in brackets at its end, if it has one: "Largest chat file (MB)" shows it at the number instead. */
  label: string;
  unit: string;
  value: string;
  min: number;
  max: number;
  onChange: (value: string) => void;
  disabled: boolean;
  /** Replaces the default "min–max unit available for one computer" line. */
  hint?: string;
  /** How far − and + go. */
  step?: number;
  stacked?: boolean;
}) {
  const id = useId();
  const bracketed = unit && label.endsWith(` (${unit})`);
  return (
    <div
      className={cn(
        'legacy:block legacy:space-y-2',
        stacked ? 'space-y-2' : 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5',
      )}
    >
      <label htmlFor={id} className={cn('block text-sm font-medium', !stacked && 'self-end')}>
        {bracketed ? label.slice(0, -unit.length - 3) : label}
        {bracketed && <span className="sr-only legacy:not-sr-only"> ({unit})</span>}
      </label>
      <div className={cn(!stacked && 'row-span-2')}>
        <NumberControl {...{ id, label, unit, value, min, max, step, onChange, disabled }} describedBy={`${id}-hint`} />
      </div>
      <p id={`${id}-hint`} className={cn('text-xs text-muted-foreground', !stacked && 'self-start')}>
        {hint ?? `${min}–${max} ${unit} available for one computer`}
      </p>
    </div>
  );
}
