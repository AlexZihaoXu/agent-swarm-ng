/** The computers' centered dialogs (create, settings, delete, terminals, files). */
export const dialogSurface =
  'rounded-2xl border border-border bg-dialog ao-card shadow-xl legacy:rounded-xl legacy:bg-background';

/** Text fields in them. */
export const dialogField =
  'ao-inset h-11 w-full rounded-lg border border-input bg-field px-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 legacy:rounded-lg sm:text-sm';

/** Context and dropdown menus, and their items. */
export const menuSurface =
  'rounded-2xl border border-border bg-popover p-1.5 text-sm ao-top shadow-lg legacy:rounded-lg legacy:p-1';
export const menuItem =
  'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-accent data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 legacy:rounded-md';

/** The frame of a floating window over the page: the focused one stands out by its edge and shadow. */
export const windowFrame = (focused: boolean) =>
  `rounded-xl border transition-[border-color,box-shadow] duration-200 ${
    focused
      ? 'border-foreground/20 shadow-2xl shadow-black/30 dark:shadow-black/60 legacy:border-white/15'
      : 'border-border ao-top shadow-lg shadow-black/15 dark:shadow-black/40 legacy:border-white/[0.08]'
  }`;
