/** The bordered panel every settings section puts its controls in (Agent settings and Settings share it). */
export const settingsCard = 'ao-card rounded-card border border-border bg-card p-4';
/** Settings on the page itself, under a hairline: frames are for lists of things one has (Legacy: the panel). */
export const settingsFlat =
  'ao-card border-t border-border pt-4 legacy:rounded-card legacy:border legacy:bg-card legacy:p-4';
/** Rows of settings with hairlines between: the name and a line about it on the left, the control on the right. */
export const settingsRows =
  'flex flex-col divide-y divide-border border-t border-border legacy:rounded-lg legacy:border legacy:bg-background';
export const settingsRow = 'flex items-center justify-between gap-4 py-3.5 legacy:p-3';
/** A section's title and line about it, with its actions at the right as long as there is room. */
export const settingsHead = 'flex flex-wrap items-center justify-between gap-x-6 gap-y-3 legacy:items-end legacy:gap-3';
export const settingsHeadText = 'min-w-56 flex-1 legacy:min-w-auto legacy:flex-initial';
/** The line under a section's title, and the smaller one under a setting's name. */
export const settingsAbout = 'mt-1 text-[13px] leading-[18px] text-muted-foreground legacy:text-sm legacy:leading-5';
export const settingsHint = 'text-[13px] leading-[18px] text-muted-foreground legacy:text-xs legacy:leading-4';
/** The frame of a table; a wide one scrolls sideways in it. */
export const tableFrame =
  'relative w-full overflow-x-auto rounded-card border border-border bg-card legacy:rounded-md legacy:bg-background';
/** Pages below Settings (Knowledge, the logs): a thin title bar over the page's width (Legacy: over its column). */
export const subpage = 'flex min-h-0 w-full flex-1 flex-col legacy:mx-auto legacy:max-w-6xl legacy:md:px-6';
export const subpageHeader =
  'flex min-h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-1.5 md:px-6 legacy:py-3 legacy:md:px-0';
export const subpageTitle =
  'min-w-0 md:flex md:flex-wrap md:items-baseline md:gap-x-3 legacy:md:block [&>p]:max-md:line-clamp-1 legacy:[&>p]:line-clamp-none';
/** Text fields on the Settings page. */
export const settingsInput =
  'ao-inset h-11 w-full rounded-lg border border-input bg-field px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 sm:h-10';

/** A phone's top bar. Sticky, full width and solid: from such a bar iOS takes the colour behind the clock; without one it
    blurs the top of the installed app (docs/development.md#progressive-web-app). */
export const phoneTopBar = 'max-md:sticky max-md:top-0 max-md:z-[11] max-md:bg-background';

/** Every modal shares one backdrop: dimmed, lightly blurred, fading with the dialog. */
export const dialogOverlay = 'fixed inset-0 z-50 bg-black/50 legacy:backdrop-blur-[2px] overlay-motion';

/** Centered dialogs rise a little and fade in; closing is quicker than opening (styles.css). */
export const dialogMotion = 'dialog-motion';

/** Phone back links (agent settings, Knowledge): a clear 20px chevron plus the destination, 44px tall. */
export const backLink =
  '-ml-2 flex min-h-11 shrink-0 items-center gap-0.5 rounded-md pl-1 pr-2 text-sm text-muted-foreground outline-none transition-[color,scale] duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:active:scale-100 [&_svg]:size-5';

/** The frame of a list or table in a ScrollList. */
export const listFrame = 'rounded-card border border-border bg-card legacy:rounded-md legacy:bg-background';
/** A field in a table's row: plain text until the pointer or the keyboard is on it. */
export const quietField =
  'h-8 min-w-0 rounded-md border border-transparent bg-transparent px-2 text-sm outline-none hover:border-border focus-visible:border-border focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 max-sm:h-11';
/**
 * Save and Discard under a long page of settings: while there is something to save (`data-dirty`) they stay in view at
 * the page's end, above a phone's tab bar.
 */
export const settingsSaveBar =
  'flex flex-wrap items-center justify-end gap-2 [[data-look=modern]_&]:data-[dirty=true]:sticky [[data-look=modern]_&]:data-[dirty=true]:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] [[data-look=modern]_&]:data-[dirty=true]:md:bottom-0 [[data-look=modern]_&]:data-[dirty=true]:z-[3] [[data-look=modern]_&]:data-[dirty=true]:-mx-4 [[data-look=modern]_&]:data-[dirty=true]:border-t [[data-look=modern]_&]:data-[dirty=true]:border-border [[data-look=modern]_&]:data-[dirty=true]:bg-background [[data-look=modern]_&]:data-[dirty=true]:px-4 [[data-look=modern]_&]:data-[dirty=true]:py-3';
/** Another page of Settings (or topic) comes in with a short fade; Legacy keeps its rise. */
export const pageFade =
  'motion-safe:animate-[fade-in_120ms_ease-out] legacy:motion-safe:animate-[view-in_260ms_cubic-bezier(0.22,1,0.36,1)]';
/** The same for a list of cards: rows of one frame (Legacy: the cards themselves). */
export const cardFrame =
  'rounded-card border border-border bg-card legacy:rounded-none legacy:border-0 legacy:bg-transparent';
