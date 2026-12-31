import { useId } from 'react';
import { noAutofill } from '@/lib/no-autofill';
import { NumberField } from '@/components/number-field';
import { dialogField } from './computer-styles';
import type { ComputerLimits, ComputerSettingsDraft } from '@/lib/computer-settings';

const zones = [
  'America/Toronto',
  'Etc/UTC',
  ...((typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []) as string[]),
];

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
