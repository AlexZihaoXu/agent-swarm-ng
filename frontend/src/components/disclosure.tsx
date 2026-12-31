import { useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { surface } from '@/lib/motion';
import { cn } from '@/lib/utils';

/** Animated disclosure (the AI Elements collapsible pattern) without a Radix Collapsible dependency. */
export function Disclosure({
  summary,
  defaultOpen = false,
  children,
  className,
  kind,
}: {
  summary: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
  kind?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div data-activity-kind={kind} data-open={open ? '' : undefined} className={className}>
      <button
        type="button"
        data-disclosure
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="group flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">{summary}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        >
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={surface}
            className="overflow-hidden"
          >
            <div className="pt-2">{children}</div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
