import { useState, type ReactNode } from 'react';
import { destructiveButton, dialogPanel, dialogTitle } from '@/lib/agent-settings-styles';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { dialogMotion, dialogOverlay } from '@/lib/styles';

/** Same shell as the computer dialogs. States what will happen, then runs the action only after an explicit click. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  busyLabel,
  onConfirm,
  tone = 'danger',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  onConfirm: () => Promise<void>;
  /** 'warning': it stops what is running but deletes nothing; 'caution': it costs something; 'info': the owner is told what happens next. */
  tone?: 'danger' | 'warning' | 'caution' | 'info';
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!busy) {
          setError('');
          onOpenChange(next);
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto ${dialogPanel} p-6 ${dialogMotion}`}
        >
          <form
            onSubmit={event => {
              event.preventDefault();
              void confirm();
            }}
          >
            <Dialog.Title className={dialogTitle}>{title}</Dialog.Title>
            <Dialog.Description asChild>
              <div className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</div>
            </Dialog.Description>
            {error && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-0" disabled={busy}>
                  Cancel
                </Button>
              </Dialog.Close>
              <Button
                type="submit"
                variant={tone === 'danger' ? 'destructive' : tone === 'warning' ? 'warning' : 'default'}
                size="sm"
                className={cn(
                  'min-h-11 sm:min-h-0',
                  tone === 'info' &&
                    'legacy:border legacy:border-border legacy:bg-background legacy:text-foreground legacy:hover:bg-muted',
                  (tone === 'danger' || tone === 'caution') && destructiveButton,
                )}
                disabled={busy}
              >
                {busy ? busyLabel : confirmLabel}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
