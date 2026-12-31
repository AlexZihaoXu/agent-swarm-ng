import type { ReactNode } from 'react';
import * as RadioGroup from '@radix-ui/react-radio-group';
import { cn } from '@/lib/utils';

/**
 * One choice from a short list, as a segmented control (Legacy: a row of chips, Kibo toggle-group-standard), built on a
 * radio group so arrow keys move between choices. Its corners fit one row and a wrapped list alike.
 */
export function ChoiceChips<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      disabled={disabled}
      orientation="horizontal"
      onValueChange={next => onChange(next as T)}
      className={cn(
        'flex w-fit max-w-full flex-wrap gap-0.5 rounded-[1.25rem] bg-muted p-[3px] legacy:w-auto legacy:gap-1.5 legacy:rounded-none legacy:bg-transparent legacy:p-0',
        className,
      )}
    >
      {options.map(option => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          aria-label={option.label}
          className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-control border border-transparent px-3 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground legacy:border-border legacy:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-card data-[state=checked]:text-foreground dark:data-[state=checked]:bg-background legacy:data-[state=checked]:border-ring legacy:data-[state=checked]:bg-muted sm:min-h-7"
        >
          {option.icon}
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
