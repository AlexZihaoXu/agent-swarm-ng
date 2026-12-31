/** Agent settings: plain sections with a hairline between them; in Legacy each section's controls sit in a card. */
export const sectionTitle = 'text-[15px] font-semibold leading-6 legacy:text-lg legacy:leading-7';
export const sectionText =
  'mt-0.5 text-[13px] leading-[1.45] text-muted-foreground legacy:mt-1 legacy:text-sm legacy:leading-5';
export const sectionBody = 'ao-card legacy:rounded-lg legacy:border legacy:border-border legacy:bg-card legacy:p-4';
/** A section with one button: beside the words where there is room (Legacy: under them). */
export const sectionRow =
  'space-y-4 sm:flex sm:items-center sm:justify-between sm:gap-6 sm:space-y-0 sm:legacy:block sm:legacy:space-y-4';
/** Text fields without their height. */
export const fieldBase =
  'w-full min-w-0 rounded-lg border border-input bg-field px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 legacy:rounded-lg legacy:placeholder:text-foreground/50';
export const field = `${fieldBase} h-11 sm:h-10`;

/** The panel of a dialog: lies flat on the dimmed page. */
export const dialogPanel =
  'rounded-2xl border border-border bg-dialog ao-card shadow-2xl outline-none legacy:rounded-xl legacy:shadow-xl';
export const dialogTitle = 'text-base font-semibold legacy:text-lg';
/** variant="destructive" outside Legacy; there, the outline button with red text it always was. */
export const destructiveButton =
  'ao-raised legacy:border legacy:border-destructive/50 legacy:bg-background legacy:text-destructive legacy:hover:bg-destructive/10';
/** A list of files or memories: a frame whose rows light up (Legacy: hairlines between plain rows). */
export const fileList =
  'min-w-0 rounded-card border border-border bg-card p-1 legacy:divide-y legacy:divide-border legacy:rounded-none legacy:border-0 legacy:bg-transparent legacy:p-0';
/** A quiet frame around something to read. */
export const noteFrame = 'rounded-xl border border-border px-4 py-3 legacy:rounded-md legacy:p-3';
