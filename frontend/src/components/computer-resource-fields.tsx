import { useId } from 'react';
import { noAutofill } from '@/lib/no-autofill';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { dialogField } from './computer-styles';
import type { ComputerLimits, ComputerSettingsDraft } from '@/lib/computer-settings';

const zones = [
  'America/Toronto',
  'Etc/UTC',
  ...((typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []) as string[]),
];

// The − and + sit inside the field (Legacy: beside it).
const stepButton =
  'min-h-11 min-w-11 cursor-pointer rounded-lg border-transparent bg-transparent px-2 legacy:rounded-md legacy:border-input legacy:bg-background';

export function NumberField({
  label,
  unit,
  value,
  min,
  max,
  onChange,
  disabled,
  hint,
  row = false,
}: {
  label: string;
  unit: string;
  value: string;
  min: number;
  max: number;
  onChange: (value: string) => void;
  disabled: boolean;
  /** Replaces the default "min–max unit available for one computer" line. */
  hint?: string;
  /** A row of settings: the name and hint left, the control right (Legacy: one under the other). */
  row?: boolean;
}) {
  const id = useId();
  const parsed = Number(value);
  const valid = value.trim() !== '' && Number.isInteger(parsed);
  return (
    <div
      className={cn(
        'legacy:block legacy:space-y-2',
        row ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5' : 'space-y-2',
      )}
    >
      <label htmlFor={id} className={cn('block text-sm font-medium', row && 'self-end')}>
        {label}
      </label>
      {/* Kibo's Number Input with Controls composition, using existing Button
        primitives and bounded values rather than its demo-only state. */}
      <div
        className={cn(
          'flex rounded-lg border border-input bg-field legacy:gap-2 legacy:rounded-none legacy:border-0 legacy:bg-transparent',
          row && 'row-span-2 w-40 legacy:w-auto',
        )}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Decrease ${label}`}
          disabled={disabled || !valid || parsed <= min}
          onClick={() => onChange(String(Math.max(min, parsed - 1)))}
          className={stepButton}
        >
          −
        </Button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          disabled={disabled}
          onChange={event => onChange(event.target.value)}
          className="h-11 min-w-0 flex-1 rounded-lg bg-transparent px-1 text-center text-base tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 legacy:border legacy:border-input legacy:bg-field legacy:px-3"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Increase ${label}`}
          disabled={disabled || !valid || parsed >= max}
          onClick={() => onChange(String(Math.min(max, parsed + 1)))}
          className={stepButton}
        >
          +
        </Button>
      </div>
      <p className={cn('text-xs text-muted-foreground', row && 'self-start')}>
        {hint ?? `${min}–${max} ${unit} available for one computer`}
      </p>
    </div>
  );
}

export function ComputerResourceFields({
  limits,
  value,
  onChange,
  disabled = false,
}: {
  limits: ComputerLimits;
  value: ComputerSettingsDraft;
  onChange: (value: ComputerSettingsDraft) => void;
  disabled?: boolean;
}) {
  const timezoneId = useId(),
    listId = useId();
  return (
    <div className="mt-3 divide-y divide-border *:py-4 *:last:pb-0 legacy:mt-5 legacy:space-y-5 legacy:divide-y-0 legacy:*:py-0">
      <NumberField
        row
        label="CPU cores"
        unit="cores"
        value={value.cpuCores}
        min={limits.cpuCores.min}
        max={limits.cpuCores.max}
        disabled={disabled}
        onChange={cpuCores => onChange({ ...value, cpuCores })}
      />
      <div className="space-y-3 legacy:space-y-5">
        <NumberField
          row
          label="Memory (GiB RAM)"
          unit="GiB RAM"
          value={value.memoryGiB}
          min={limits.memoryGiB.min}
          max={limits.memoryGiB.max}
          disabled={disabled}
          onChange={memoryGiB => onChange({ ...value, memoryGiB })}
        />
        <p className="text-xs text-muted-foreground">
          This computer may use up to the same amount of additional host swap. Swap is slower than RAM and does not live
          in its Keep or Cache folder. Several computers can reserve more than the host has available.
        </p>
      </div>
      <div className="space-y-2">
        <label htmlFor={timezoneId} className="block text-sm font-medium">
          Timezone
        </label>
        <input
          id={timezoneId}
          list={listId}
          type="text"
          maxLength={64}
          {...noAutofill}
          spellCheck={false}
          value={value.timezone}
          disabled={disabled}
          onChange={event => onChange({ ...value, timezone: event.target.value })}
          className={`${dialogField} legacy:sm:text-base`}
        />
        <datalist id={listId}>
          {[...new Set(zones)].map(zone => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </div>
    </div>
  );
}
