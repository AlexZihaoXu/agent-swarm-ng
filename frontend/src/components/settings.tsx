import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { AccountSettings } from '@/components/account-settings';
import { AppearanceSettings } from '@/components/appearance-settings';
import { CodexConnection } from '@/components/codex-connection';
import { ComputerStorageSettings } from '@/components/computer-storage-settings';
import { DiscordOwnerSettings } from '@/components/discord-owner-settings';
import { EndpointSettings } from '@/components/endpoint-settings';
import { OrganizationSettings } from '@/components/organization-settings';
import { PageHeader } from '@/components/page-header';
import { SecuritySettings } from '@/components/security-settings';
import { SettingsMenu } from '@/components/settings-menu';
import { SwarmSettings } from '@/components/swarm-settings';
import { Button } from '@/components/ui/button';
import { BookIcon, ChannelsIcon, ChevronLeftIcon, ModelIcon, OrganizationIcon } from '@/components/ui/icons';
import { UserSettings } from '@/components/user-settings';
import { useAppearance } from '@/lib/appearance';
import { useSignedIn } from '@/lib/auth';
import { SETTINGS_PAGES, settingsPath, type DashboardRoute, type SettingsPage } from '@/lib/dashboard-location';
import { UnsavedPages } from '@/lib/settings-sections';
import { backLink, pageFade, settingsAbout, settingsCard, settingsFlat } from '@/lib/styles';
import { cn } from '@/lib/utils';

const KnowledgeBrowser = lazy(() =>
  import('@/components/knowledge-browser').then(module => ({ default: module.KnowledgeBrowser })),
);
const AuditLog = lazy(() => import('@/components/audit-log').then(module => ({ default: module.AuditLog })));
const AccessLog = lazy(() => import('@/components/access-log').then(module => ({ default: module.AccessLog })));

/** The pages as the menu groups them. */
const GROUPS: { title: string; pages: SettingsPage[] }[] = [
  { title: 'You', pages: ['account', 'appearance'] },
  { title: 'Connections', pages: ['codex', 'endpoints', 'discord'] },
  { title: 'Swarm', pages: ['organizations', 'users', 'knowledge', 'swarm', 'computer-storage'] },
  { title: 'Access and logs', pages: ['security', 'audit', 'access'] },
];
const LABELS: Record<SettingsPage, string> = {
  account: 'Account',
  appearance: 'Appearance',
  codex: 'OpenAI Codex',
  endpoints: 'API endpoints',
  discord: 'Discord',
  organizations: 'Organizations',
  users: 'Users',
  knowledge: 'Swarm Knowledge',
  swarm: 'Swarm',
  'computer-storage': 'Computer storage',
  security: 'Security',
  audit: 'Audit log',
  access: 'Access log',
};
/** Pages without settings, which fill the whole space and are there only while they show; the search knows these words. */
const FULL: Partial<Record<SettingsPage, string>> = {
  knowledge: 'docs guide topics reference concepts practices',
  audit: 'sign-in login history changes events deleted created who',
  access: 'requests traffic ip address country attack routes errors',
};
const ADMIN: SettingsPage[] = ['users', 'swarm', 'computer-storage', 'security', 'audit', 'access'];
/** Legacy: all in one column, in this order, with a button to each page of FULL. */
const COLUMN: SettingsPage[] = [
  ...(['account', 'appearance', 'users', 'security', 'codex', 'organizations'] as const),
  ...(['knowledge', 'audit', 'endpoints', 'discord', 'swarm', 'computer-storage'] as const),
];
/** Narrower than this, the menu is a page of its own. */
const MENU_BESIDE = 720;

/** A line icon (Lucide geometry, ISC) that only the section list uses. */
const glyph = (path: string) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="size-4"
  >
    <path d={path} />
  </svg>
);
const icons: Record<SettingsPage, ReactNode> = {
  account: glyph('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0'),
  appearance: glyph(
    'M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8zM13.5 6.5h.01M17.5 10.5h.01M6.5 12.5h.01M8.5 7.5h.01',
  ),
  codex: <ModelIcon />,
  endpoints: glyph('M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'),
  discord: <ChannelsIcon />,
  organizations: <OrganizationIcon />,
  users: glyph(
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  ),
  security: glyph(
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
  ),
  knowledge: <BookIcon />,
  access: glyph(
    'M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2',
  ),
  audit: glyph('M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13'),
  swarm: glyph('M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4'),
  'computer-storage': glyph(
    'M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01',
  ),
};
/** Scrolls to a section, again as those above it load and grow, until the reader does something (or 3 s). */
function stayAt(section: Element, scroller: HTMLElement) {
  const go = () => section.scrollIntoView({ block: 'start' });
  go();
  const grown = new ResizeObserver(go);
  if (scroller.firstElementChild) grown.observe(scroller.firstElementChild);
  const stop = () => {
    grown.disconnect();
    clearTimeout(timer);
    for (const event of ['wheel', 'pointerdown', 'keydown']) window.removeEventListener(event, stop);
  };
  const timer = setTimeout(stop, 3000);
  for (const event of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(event, stop, { passive: true });
  return stop;
}
/** Legacy: a section that is only a way to another page. */
const linkSection = 'space-y-4';

/**
 * Global settings (the gear, docs/appearance.md#settings): a menu of pages beside the page itself, each with its own
 * address; on a phone first the menu, then the page. Every page with settings stays mounted, so edits survive going
 * to another one. Legacy: one long column, its addresses scrolling to the section. One organization's own settings are
 * in the Organization tab. Users see their own account, connections, organizations and Knowledge; the rest is admin's
 * (docs/users.md).
 */
export function Settings({
  route: current,
  onNavigate,
}: {
  route: DashboardRoute;
  onNavigate: (path: string, options?: { replace?: boolean; state?: unknown }) => void;
}) {
  const { admin } = useSignedIn();
  const { legacy } = useAppearance();
  const location = useLocation();
  const arrived = useNavigationType();
  // Mounted while another tab shows: it rests as it was left.
  const active = current.tab === 'settings';
  const last = useRef(current);
  if (active) last.current = current;
  const route = last.current;

  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const width = root.current?.clientWidth;
      if (width) setNarrow(width < MENU_BESIDE);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  const allowed = (page: SettingsPage) => admin || !ADMIN.includes(page);
  const asked = route.settingsPage && allowed(route.settingsPage) ? route.settingsPage : null;
  // Beside the menu there is always a page; the first one if the address names none.
  const page = asked ?? (narrow || legacy ? null : 'account');
  const full = page !== null && page in FULL;

  // Old addresses (/settings#security), and pages that are not this person's.
  const hash = location.hash.slice(1);
  const old = !route.settingsPage && SETTINGS_PAGES.find(item => item === hash);
  useEffect(() => {
    if (!active) return;
    if (old) onNavigate(`${settingsPath(old)}${old === 'organizations' ? '#new' : ''}`, { replace: true });
    else if (route.settingsPage && !asked) onNavigate('/settings', { replace: true });
  }, [active, old, route.settingsPage, asked, onNavigate]);

  // A page starts at its top, and where it was left when gone back to. Legacy scrolls to the section.
  const places = useRef(new Map<string, number>());
  const before = useRef({ page, key: location.key });
  const sought = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !active) return;
    if (legacy) {
      const section = route.kind === 'settings' && element.querySelector(`[data-settings-page="${asked}"]`);
      if (section) return stayAt(section, element);
    } else if (before.current.page !== page && before.current.key !== location.key) {
      element.scrollTop = arrived === 'POP' ? (places.current.get(location.key) ?? 0) : 0;
      // On a phone what was pressed is gone: go on from the page, or from its entry in the menu.
      if (narrow)
        (page
          ? element
          : root.current?.querySelector<HTMLElement>(`nav a[href="${settingsPath(before.current.page ?? undefined)}"]`)
        )?.focus({ preventScroll: Boolean(page) });
    }
    before.current = { page, key: location.key };
    // The setting that was searched for lights up for a moment.
    const setting = sought.current;
    sought.current = null;
    if (!setting?.isConnected) return;
    setting.scrollIntoView({ block: 'center' });
    const light = 'color-mix(in srgb, var(--primary) 30%, transparent)';
    setting.animate({ backgroundColor: [light, light, 'transparent'] }, 1800);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, legacy, page, location.key]);

  const open = (next: SettingsPage, setting?: HTMLElement) => {
    sought.current = setting ?? null;
    // From the list, the way back is one step in the history.
    const again = next === route.settingsPage;
    onNavigate(settingsPath(next), { replace: again, state: again ? location.state : { fromList: page === null } });
  };
  // One level up: from a Knowledge topic to the one above it, from a page to the menu.
  const [topicAbove, setTopicAbove] = useState<{ label: string; path: string } | null>(null);
  const up =
    route.kind === 'knowledge' && route.knowledgeId
      ? (topicAbove ?? { label: LABELS.knowledge, path: settingsPath('knowledge') })
      : null;

  const [unsaved, setUnsaved] = useState<Record<string, SettingsPage>>({});
  const tellUnsaved = useMemo(
    () => (key: string, dirty: SettingsPage | null) =>
      setUnsaved(({ [key]: _, ...rest }) => (dirty ? { ...rest, [key]: dirty } : rest)),
    [],
  );

  const sections: Partial<Record<SettingsPage, ReactNode>> = {
    account: <AccountSettings />,
    appearance: <AppearanceSettings />,
    codex: <CodexConnection />,
    endpoints: <EndpointSettings route={route} onNavigate={onNavigate} />,
    discord: <DiscordOwnerSettings card={settingsFlat} />,
    organizations: <OrganizationSettings card={settingsCard} />,
    knowledge: legacy && (
      <section id="knowledge" aria-labelledby="knowledge-title" className={linkSection}>
        <div className="min-w-56 flex-1">
          <h3 id="knowledge-title" className="text-lg font-semibold">
            Swarm Knowledge
          </h3>
          <p className={settingsAbout}>
            Review the operator-curated, read-only topic hierarchy. Anyone with dashboard access can read these entries.
          </p>
        </div>
        <div className="ao-card legacy:rounded-card legacy:border legacy:border-border legacy:bg-card legacy:p-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-0"
            onClick={() => onNavigate('/settings/knowledge')}
          >
            Browse Swarm Knowledge
          </Button>
        </div>
      </section>
    ),
    ...(admin && {
      users: <UserSettings />,
      security: <SecuritySettings onNavigate={onNavigate} />,
      audit: legacy && (
        <section id="audit" aria-labelledby="audit-title" className={linkSection}>
          <div className="min-w-56 flex-1">
            <h3 id="audit-title" className="text-lg font-semibold">
              Audit log
            </h3>
            <p className={settingsAbout}>
              Sign-in attempts (name, address, time to the millisecond), agents, computers and organizations created,
              edited or deleted, and the platform starting and stopping.
            </p>
          </div>
          <div className="ao-card legacy:rounded-card legacy:border legacy:border-border legacy:bg-card legacy:p-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-0"
              onClick={() => onNavigate('/settings/audit')}
            >
              Open the audit log
            </Button>
          </div>
        </section>
      ),
      swarm: <SwarmSettings card={settingsFlat} />,
      'computer-storage': <ComputerStorageSettings card={settingsFlat} />,
    }),
  };

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      {legacy ? (
        !full && (
          <PageHeader
            title="Settings"
            description={
              admin
                ? 'For you and the whole swarm: your account, users, security, model connections, organizations, Knowledge, the logs and swarm limits.'
                : 'For you: your account, model connections, organizations and Knowledge.'
            }
            width="max-w-3xl"
          />
        )
      ) : narrow && page ? (
        <header className="flex min-h-12 shrink-0 items-center border-b border-border px-4">
          <h2 className="sr-only">Settings</h2>
          <button
            type="button"
            aria-label={`Back to ${up?.label ?? 'settings'}`}
            onClick={() => {
              if (up) onNavigate(up.path);
              else if ((location.state as { fromList?: boolean } | null)?.fromList) window.history.back();
              else onNavigate('/settings');
            }}
            className={cn(backLink, 'min-w-0 shrink')}
          >
            <ChevronLeftIcon />
            <span className="truncate">{up?.label ?? 'Settings'}</span>
          </button>
        </header>
      ) : (
        <PageHeader title="Settings" />
      )}
      <div className="flex min-h-0 flex-1">
        {!legacy && !(narrow && page) && (
          <SettingsMenu
            groups={GROUPS.map(({ title, pages }) => ({
              title,
              entries: pages.filter(allowed).map(id => ({ id, label: LABELS[id], icon: icons[id], words: FULL[id] })),
            }))}
            current={page}
            unsaved={Object.values(unsaved)}
            pages={scroller}
            alone={narrow}
            onOpen={open}
          />
        )}
        <div
          ref={scroller}
          tabIndex={0}
          role="group"
          aria-label="Settings page"
          hidden={!legacy && !page}
          onScroll={event => places.current.set(location.key, event.currentTarget.scrollTop)}
          // relative: hidden labels (sr-only) must not make the boxes around it scrollable.
          className="relative min-h-0 min-w-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <UnsavedPages.Provider value={tellUnsaved}>
            <div
              hidden={full}
              className="w-full max-w-[50.5rem] px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 md:px-8 md:pb-10 legacy:mx-auto legacy:max-w-3xl legacy:space-y-8 legacy:pb-[calc(7rem+env(safe-area-inset-bottom))] legacy:pt-6 legacy:md:px-6 legacy:md:pb-10"
            >
              {COLUMN.map(
                id =>
                  sections[id] && (
                    <div
                      key={id}
                      data-settings-page={id}
                      hidden={!legacy && id !== page}
                      className={cn('scroll-mt-6', !legacy && pageFade)}
                    >
                      {sections[id]}
                    </div>
                  ),
              )}
            </div>
          </UnsavedPages.Provider>
          {active && full && (
            <div
              key={page}
              className={cn(
                'flex min-h-full flex-col',
                page === 'knowledge' && 'h-full',
                page === 'audit' && 'md:h-full',
                pageFade,
              )}
            >
              <Suspense
                fallback={
                  <p role="status" className="p-6 text-sm text-muted-foreground">
                    Loading…
                  </p>
                }
              >
                {page === 'knowledge' && (
                  <KnowledgeBrowser
                    id={route.knowledgeId}
                    onNavigate={onNavigate}
                    onAbove={setTopicAbove}
                    alone={narrow}
                  />
                )}
                {page === 'audit' && <AuditLog onNavigate={onNavigate} />}
                {page === 'access' && <AccessLog onNavigate={onNavigate} />}
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
