import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { GearIcon, SignOutIcon } from '@/components/ui/icons';
import { useSignedIn } from '@/lib/auth';
import { initialsOf } from '@/lib/organizations';
import { cn } from '@/lib/utils';

const item =
  'flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none select-none focus:bg-accent [&_svg]:size-4';

/** Who is signed in, at the foot of the sidebar: a menu with Settings and signing out. `compact`: the initials alone. */
export function AccountMenu({ compact, onSettings }: { compact: boolean; onSettings: () => void }) {
  const { name, signOut } = useSignedIn();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Account: ${name}`}
        className={cn(
          'flex h-11 min-w-0 items-center gap-2.5 rounded-xl text-left text-sm outline-none transition-colors hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-sidebar-active',
          compact ? 'px-1' : 'flex-1 px-2',
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
          {initialsOf(name)}
        </span>
        {!compact && <span className="truncate">{name}</span>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 min-w-52 rounded-2xl border border-border bg-popover p-1.5 shadow-lg motion-safe:data-[state=closed]:animate-[dialog-out_130ms_ease-in] motion-safe:data-[state=open]:animate-[dialog-in_200ms_cubic-bezier(0.22,1,0.36,1)]"
        >
          <DropdownMenu.Item className={item} onSelect={onSettings}>
            <GearIcon />
            Settings
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="-mx-1.5 my-1.5 h-px bg-border" />
          <DropdownMenu.Item className={item} onSelect={() => void signOut()}>
            <SignOutIcon />
            Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
