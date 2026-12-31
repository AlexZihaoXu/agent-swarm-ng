import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The header every top-level page shares, a thin title bar: same height, gutters, title scale and rule, so moving
 * between Agents, Computers and Settings never changes where the title sits. In Legacy it is taller and `width`
 * matches the page's content column.
 */
export function PageHeader({
  title,
  description,
  leading,
  action,
  width = 'max-w-none',
  sticky = false,
}: {
  title: string;
  description?: ReactNode;
  leading?: ReactNode;
  action?: ReactNode;
  width?: string;
  /** Keeps the header in view when the page itself is the scroll container. */
  sticky?: boolean;
}) {
  return (
    <header className={cn('shrink-0 border-b border-border', sticky && 'sticky top-0 z-10 bg-background')}>
      <div
        className={cn(
          'mx-auto flex min-h-12 w-full items-center gap-3 px-4 py-1.5 md:px-6 legacy:min-h-14 legacy:py-2.5 legacy:md:py-3',
          width,
          '[[data-look=modern]_&]:max-w-none',
        )}
      >
        {leading}
        <div className="min-w-0 flex-1 md:flex md:flex-wrap md:items-baseline md:gap-x-3 legacy:md:block">
          <h2 className="truncate text-base font-semibold legacy:text-lg">{title}</h2>
          {description && (
            <div
              className={cn('text-xs text-muted-foreground', sticky && 'max-md:line-clamp-1 legacy:line-clamp-none')}
            >
              {description}
            </div>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </header>
  );
}
