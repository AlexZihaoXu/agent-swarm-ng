import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/** The Copy button of a block in a message. */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copyText() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
    timer.current = setTimeout(() => setCopy('idle'), 2000);
  }
  return (
    <Button
      type="button"
      variant="tool"
      size="sm"
      className="h-7 shrink-0 border-0 px-2 text-xs text-muted-foreground legacy:text-foreground"
      aria-label={copy === 'copied' ? `Copied ${what}` : `Copy ${what}`}
      onClick={() => void copyText()}
    >
      {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Copy failed' : 'Copy'}
    </Button>
  );
}
