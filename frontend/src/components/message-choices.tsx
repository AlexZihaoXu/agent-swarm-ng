import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ChoiceState } from '@/lib/message-choices';
import { cn } from '@/lib/utils';

/**
 * The answers an agent offers under its question (docs/message-replies.md#questions-with-buttons). While it is open a
 * tap sends one; afterwards they stay, grey, with the chosen one marked. Long labels wrap inside their button.
 */
export function MessageChoices({
  choices,
  state,
  onChoose,
}: {
  choices: string[];
  state: ChoiceState;
  /** Sends the answer; resolves to what to tell the person when it was refused. Absent: nothing can be sent now. */
  onChoose?: (choice: string) => Promise<string | undefined>;
}) {
  const group = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState<string>();
  const [refused, setRefused] = useState<{ choice: string; message: string }>();
  const tapped = useRef(false);
  const { open, chosen } = state;
  // The tapped button goes grey and would drop the keyboard's place: it moves to the question itself.
  useEffect(() => {
    if (open || !tapped.current) return;
    tapped.current = false;
    if (document.activeElement === document.body || group.current?.contains(document.activeElement))
      group.current?.closest('li')?.querySelector<HTMLElement>('[data-message-id]')?.focus({ preventScroll: true });
  }, [open]);
  const choose = async (choice: string) => {
    if (sending || !onChoose) return;
    tapped.current = true;
    setSending(choice);
    setRefused(undefined);
    const message = await onChoose(choice);
    setSending(undefined);
    if (message) setRefused({ choice, message });
  };
  return (
    <div ref={group} className="mt-2">
      <div role="group" aria-label="Answers" className="flex flex-wrap gap-2">
        {choices.map(choice => (
          <Button
            key={choice}
            type="button"
            variant="outline"
            disabled={!open || !onChoose}
            // Not `disabled` while one is on its way: that would drop the focus.
            aria-disabled={sending ? true : undefined}
            onClick={() => void choose(choice)}
            className={cn(
              'h-auto min-h-11 max-w-full gap-1.5 rounded-2xl legacy:rounded-control whitespace-normal px-3.5 py-2 text-left leading-5 [overflow-wrap:anywhere] sm:min-h-9 sm:py-1.5',
              open && 'border-link/50 text-link hover:bg-link/10',
              sending && sending !== choice && 'opacity-50',
              chosen === choice && 'border-link bg-link/10 disabled:opacity-100',
            )}
          >
            {chosen === choice && (
              <>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="size-3.5 shrink-0 text-link"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="m3.5 8.5 3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="sr-only">Chosen: </span>
              </>
            )}
            {choice}
          </Button>
        ))}
      </div>
      {refused && refused.choice !== chosen && (
        <p role="alert" className="mt-1.5 text-xs text-muted-foreground">
          {refused.message}
        </p>
      )}
    </div>
  );
}
