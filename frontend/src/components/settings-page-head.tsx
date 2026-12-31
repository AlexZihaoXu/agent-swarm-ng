import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useAppearance } from '@/lib/appearance';
import { settingsAbout, settingsHead, settingsHeadText, subpageHeader, subpageTitle } from '@/lib/styles';

/**
 * The head of a page that fills Settings (Knowledge, the logs): title and a line about it, its actions at the right.
 * Legacy has no menu beside it: there it is a title bar with the way back.
 */
export function SettingsPageHead({
  title,
  about,
  actions,
  onNavigate,
}: {
  title: ReactNode;
  about: string;
  actions?: ReactNode;
  onNavigate: (path: string) => void;
}) {
  const { legacy } = useAppearance();
  if (legacy)
    return (
      <header className={subpageHeader}>
        <div className={subpageTitle}>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{about}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {actions}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-0"
            onClick={() => onNavigate('/settings')}
          >
            Back to settings
          </Button>
        </div>
      </header>
    );
  return (
    <header className={`${settingsHead} shrink-0 px-4 pt-5 md:px-8`}>
      <div className={settingsHeadText}>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className={settingsAbout}>{about}</p>
      </div>
      {actions}
    </header>
  );
}
