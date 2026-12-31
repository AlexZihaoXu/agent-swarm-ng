import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useNavigate } from 'react-router';
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from '@/components/ui/icons';
import { useSignedIn } from '@/lib/auth';
import { initialsOf, useOrganizations, type Organization } from '@/lib/organizations';
import { cn } from '@/lib/utils';

const counts = (org: Pick<Organization, 'agents' | 'computers'>) =>
  `${org.agents} agent${org.agents === 1 ? '' : 's'} · ${org.computers} computer${org.computers === 1 ? '' : 's'}`;

function Badge({ text, className }: { text: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-[10px] font-semibold text-foreground',
        className,
      )}
    >
      {text}
    </span>
  );
}

const sectionTitle = (owner: string, me: string) => (owner === me ? 'Your organizations' : `${owner}'s organizations`);

const itemClass =
  'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 outline-none focus:bg-accent focus:text-foreground md:min-h-9';

/**
 * Which organization the dashboard shows (docs/organizations.md). Composition: Kibo dropdown-menu-profile-4
 * (Multi-Account Switcher): the current organization with its counts, a list to switch, then New organization
 * (global Settings → Organizations, where they are also renamed and deleted; the one in view has its own
 * Organization tab). On a phone it sits, with its name, in the slim top bar beside the Settings gear (`bar`). Admin sees everyone's organizations
 * (docs/users.md), in sections: yours first, then each person's under their name.
 */
export function OrganizationSwitcher({
  className,
  bar,
  sidebar,
}: {
  className?: string;
  /** The phone's top bar: badge and name, the menu opening below. */
  bar?: boolean;
  /** At the top of the sidebar: the name, as the sidebar's title, over its counts. */
  sidebar?: boolean;
}) {
  const { organizations, current, setCurrent, refresh } = useOrganizations();
  const { name: me } = useSignedIn();
  const navigate = useNavigate();
  // Yours first, then each other person's, in the order their organizations come.
  // Without an owner (older answers) it is yours.
  const ownerOf = (org: Organization) => org.ownerName ?? me;
  const sections = [...new Set([me, ...organizations.map(ownerOf)])]
    .map(owner => ({ owner, items: organizations.filter(org => ownerOf(org) === owner) }))
    .filter(section => section.items.length);
  const others = sections.some(section => section.owner !== me);
  const shown = organizations.find(org => org.id === current);
  const all = {
    name: 'All organizations',
    agents: organizations.reduce((sum, org) => sum + org.agents, 0),
    computers: organizations.reduce((sum, org) => sum + org.computers, 0),
  };
  const label = shown?.name ?? (organizations.length === 1 ? organizations[0].name : all.name);
  const summary = shown ?? (organizations.length === 1 ? organizations[0] : all);
  return (
    // Counts change as things are created and moved: look again whenever it opens.
    <DropdownMenu.Root onOpenChange={open => open && void refresh()}>
      <DropdownMenu.Trigger
        aria-label={`Organization: ${label}`}
        className={cn(
          'ao-raised flex min-w-0 cursor-pointer items-center gap-2 rounded-lg text-left outline-none transition-colors hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-ring legacy:border legacy:border-border legacy:bg-background legacy:hover:bg-muted',
          // Beside the centred tabs only the badge fits until wide screens.
          sidebar
            ? 'h-11 flex-1 justify-between px-1.5'
            : bar
              ? 'h-9 min-w-0 max-w-[60vw] px-1.5 pr-2.5'
              : 'h-10 justify-between px-2 lg:w-56',
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {sidebar && (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-serif text-lg font-medium leading-6">{label}</span>
              <span className="truncate text-[11px] leading-[14px] text-muted-foreground">{counts(summary)}</span>
            </span>
          )}
          {!sidebar && (
            <Badge
              text={shown || organizations.length === 1 ? initialsOf(label) : '∗'}
              className={bar ? 'size-7 text-xs' : ''}
            />
          )}
          {bar && <span className="truncate text-sm font-medium">{label}</span>}
          {!bar && !sidebar && (
            <span className="hidden min-w-0 flex-col lg:flex">
              <span className="truncate text-sm font-medium leading-tight">{label}</span>
              <span className="truncate text-[11px] leading-tight text-muted-foreground">{counts(summary)}</span>
            </span>
          )}
        </span>
        {bar && <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />}
        {!bar && <ChevronsUpDownIcon className={cn('size-4 shrink-0 opacity-50', !sidebar && 'hidden lg:block')} />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 w-64 rounded-2xl border border-border bg-popover p-1.5 legacy:rounded-lg legacy:p-1 text-sm ao-top shadow-lg motion-safe:data-[state=open]:animate-[dialog-in_200ms_cubic-bezier(0.22,1,0.36,1)] motion-safe:data-[state=closed]:animate-[dialog-out_130ms_ease-in]"
        >
          {!others && (
            <>
              <DropdownMenu.Label className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                Organizations
              </DropdownMenu.Label>
              <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />
            </>
          )}
          {organizations.length > 1 && (
            <DropdownMenu.Item className={itemClass} onSelect={() => setCurrent('all')}>
              <Badge text="∗" className="size-8" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{all.name}</span>
                <span className="truncate text-xs text-muted-foreground">{counts(all)}</span>
              </span>
              {current === 'all' && <CheckIcon className="size-4" />}
            </DropdownMenu.Item>
          )}
          {sections.map(section => (
            <DropdownMenu.Group key={section.owner} aria-label={others ? sectionTitle(section.owner, me) : undefined}>
              {others && (
                <>
                  <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />
                  <DropdownMenu.Label className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                    {sectionTitle(section.owner, me)}
                  </DropdownMenu.Label>
                </>
              )}
              {section.items.map(org => (
                <DropdownMenu.Item key={org.id} className={itemClass} onSelect={() => setCurrent(org.id)}>
                  <Badge text={initialsOf(org.name)} className="size-8" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{org.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{counts(org)}</span>
                  </span>
                  {(current === org.id || (organizations.length === 1 && current === 'all')) && (
                    <CheckIcon className="size-4" />
                  )}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Group>
          ))}
          <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />
          <DropdownMenu.Item className={itemClass} onSelect={() => navigate('/settings/organizations#new')}>
            <PlusIcon className="text-muted-foreground" />
            New organization
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
