import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import './scroll-list.css';

const NONE = { below: false, right: false, scrolls: false };

/**
 * A list or table that can grow without pushing what follows it off the page: past a height it scrolls inside, with
 * its table header kept in place, a fade where there is more, and the keyboard able to scroll it. A short one is just
 * itself. On phones (and in Legacy) the page scrolls instead. Keep "add" rows and Save outside it. A row that opens
 * into a form can carry `scroll-list-open`: the list then takes all the room it needs.
 */
export function ScrollList({
  label,
  children,
  cap,
  fill = false,
  className,
}: {
  /** What the scrolling area is called, for the keyboard and screen readers. */
  label: string;
  children: ReactNode;
  /** The height it scrolls from (CSS); about ten rows if not given. */
  cap?: string;
  /** Takes the rest of a page's height instead (the logs). */
  fill?: boolean;
  /** The frame; a frameless list sets `--scroll-list-surface` to what it lies on. */
  className?: string;
}) {
  const area = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(NONE);
  useLayoutEffect(() => {
    const element = area.current;
    if (!element || !content.current) return;
    const look = () => {
      const down = element.scrollHeight - element.clientHeight,
        across = element.scrollWidth - element.clientWidth;
      const next = {
        below: down - element.scrollTop > 1,
        right: across - element.scrollLeft > 1,
        scrolls: down > 1 || across > 1,
      };
      setMore(current =>
        current.below === next.below && current.right === next.right && current.scrolls === next.scrolls
          ? current
          : next,
      );
    };
    look();
    element.addEventListener('scroll', look, { passive: true });
    const resized = new ResizeObserver(look);
    resized.observe(element);
    resized.observe(content.current);
    return () => {
      element.removeEventListener('scroll', look);
      resized.disconnect();
    };
  }, []);
  return (
    <div
      className={cn('scroll-list', className)}
      style={cap ? ({ '--scroll-list-cap': cap } as CSSProperties) : undefined}
      data-cap={!fill}
      data-fill={fill}
      data-below={more.below}
      data-right={more.right}
    >
      <div
        ref={area}
        className="scroll-list-area"
        {...(more.scrolls && { role: 'group', 'aria-label': label, tabIndex: 0 })}
      >
        <div ref={content}>{children}</div>
      </div>
    </div>
  );
}
