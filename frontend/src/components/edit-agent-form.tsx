import { AgentScratchpad } from '@/components/agent-scratchpad';
import { sectionBody, sectionRow, sectionText, sectionTitle } from '@/lib/agent-settings-styles';
import { AgentMemory } from '@/components/agent-memory';
import { MoveToOrganization } from '@/components/organization-fields';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { createPortal } from 'react-dom';
import { surface } from '@/lib/motion';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { ExportAgentDialog } from '@/components/agent-transfer-dialogs';
import { AgentReviewBanner } from '@/components/agent-review-banner';
import { ScrollArea } from '@/components/ui/scroll-area';
import { AgentAvatarPreview } from '@/components/agent-avatar-preview';
import { AgentChannelSettings } from '@/components/agent-channel-settings';
import { AgentDiscordSettings } from '@/components/agent-discord-settings';
import { AgentComputerSettings } from '@/components/agent-computer-settings';
import { AgentModelSettings } from '@/components/agent-model-settings';
import { AgentInstructionsSettings } from '@/components/agent-instructions-settings';
import { AgentHeartbeatSettings } from '@/components/agent-heartbeat-settings';
import { AgentTimeNoteSettings } from '@/components/agent-time-note-settings';
import { AgentTimerSettings } from '@/components/agent-timer-settings';
import { AgentTicketSettings } from '@/components/agent-ticket-settings';
import { AgentHelperSettings } from '@/components/agent-helper-settings';
import { defaultAvatar, sameAvatar, type AvatarAppearance } from '@/lib/agent-avatar';
import type { ChatAgent, RealAgent } from '@/use-chat';
import { agentPath, type DashboardRoute } from '@/lib/dashboard-location';
import { cn } from '@/lib/utils';
import { SectionNav } from '@/components/section-nav';
import { renderAvatarPng, renderAvatarSvg, saveFile } from '@/lib/avatar-png';
import {
  ChannelsIcon,
  ClockIcon,
  AlarmIcon,
  ComputerIcon,
  DownloadIcon,
  HeartbeatIcon,
  HelpersIcon,
  InstructionsIcon,
  MemoryIcon,
  ModelIcon,
  NotepadIcon,
  OrganizationIcon,
  SmileIcon,
  TicketsIcon,
  TrashIcon,
} from '@/components/ui/icons';

/** The panel's section list shows each section with its icon (keyed by the section's aria-label). */
const sectionIcons = {
  Channels: <ChannelsIcon />,
  Model: <ModelIcon />,
  Instructions: <InstructionsIcon />,
  Heartbeat: <HeartbeatIcon />,
  'Time notes': <ClockIcon />,
  Timers: <AlarmIcon />,
  Tickets: <TicketsIcon />,
  Helpers: <HelpersIcon />,
  Computers: <ComputerIcon />,
  Scratchpad: <NotepadIcon />,
  Memory: <MemoryIcon />,
  Avatar: <SmileIcon />,
  Organization: <OrganizationIcon />,
  Export: <DownloadIcon />,
  'Danger zone': <TrashIcon />,
};
import type { SettingsSection } from '@/lib/settings-sections';

// Kibo's spacious section-form layout adapted to a left-aligned, scrollable
// detail pane. Channel permissions and avatar appearance save together.
export function EditAgentForm({
  agent,
  route,
  sectionSlot,
  onNavigate,
  onSave,
  onModelSaved,
  onUnsavedChange,
}: {
  agent: ChatAgent;
  onModelSaved: (agent: RealAgent) => void;
  onUnsavedChange: (labels: string[]) => void;
  route: DashboardRoute;
  /** On wide screens, the settings dialog's place for the section list. */
  sectionSlot?: HTMLElement | null;
  onNavigate: (path: string) => void;
  onSave: (agent: ChatAgent, avatar: AvatarAppearance, allowedDmAgentIds: string[]) => Promise<void>;
}) {
  const [avatar, setAvatar] = useState(() => agent.avatar ?? defaultAvatar(agent.id));
  const [savedAvatar, setSavedAvatar] = useState(() => agent.avatar ?? defaultAvatar(agent.id));
  const [allowed, setAllowed] = useState<string[]>([]),
    [savedAllowed, setSavedAllowed] = useState<string[]>([]);
  const [known, setKnown] = useState<{ id: string; name: string }[]>([]);
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(false),
    [attempt, setAttempt] = useState(0);
  const channels = `${agentPath(agent.id)}/edit/settings/channels`;
  const avatarSection = useRef<HTMLElement>(null);
  const sectionList = useRef<HTMLDivElement>(null);
  // Existing Avatar bookmarks remain useful without recreating a section tab.
  useLayoutEffect(() => {
    if (route.editorTab === 'avatar') avatarSection.current?.scrollIntoView({ block: 'start' });
  }, [agent.id, route.editorTab, loaded]);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    void (async () => {
      try {
        const { data, error } = await api.GET('/api/agents/{id}/settings', {
          params: { path: { id: agent.id } },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!data || error) throw new Error('Settings unavailable');
        const ids = data.allowedDmAgents.map(peer => peer.id);
        setKnown(data.allowedDmAgents);
        setAllowed(ids);
        setSavedAllowed(ids);
        setLoaded(true);
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    })();
    return () => controller.abort();
  }, [agent.id, attempt, agent.real?.organizationId]);
  const dirty =
    !sameAvatar(avatar, savedAvatar) ||
    allowed.length !== savedAllowed.length ||
    allowed.some(id => !savedAllowed.includes(id));
  async function save() {
    if (busy || !loaded || !dirty) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await onSave(agent, avatar, allowed);
      setSavedAvatar(avatar);
      setSavedAllowed([...allowed]);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save agent settings.');
      throw failure;
    } finally {
      setBusy(false);
    }
  }
  const discardOwn = () => {
    setAvatar(savedAvatar);
    setAllowed(savedAllowed);
    setError('');
    setSaved(false);
  };
  // Every part of the page (this form, Model, Computers) registers here, so there is one Save, one Discard and one leave warning.
  const sections = useRef(new Map<string, SettingsSection>());
  const [sectionTick, setSectionTick] = useState(0);
  const register = useCallback((name: string, section?: SettingsSection) => {
    if (section) sections.current.set(name, section);
    else sections.current.delete(name);
    setSectionTick(value => value + 1);
  }, []);
  const latestOwn = useRef({ save, discard: discardOwn });
  latestOwn.current = { save, discard: discardOwn };
  useEffect(() => {
    register('own', {
      label: 'Channels and avatar',
      dirty,
      save: () => latestOwn.current.save(),
      discard: () => latestOwn.current.discard(),
    });
    return () => register('own');
  }, [dirty, register]);
  const order = ['own', 'discord', 'model', 'computers']; // fixed order, so the summary does not depend on which section mounted first
  const unsaved = [...sections.current.entries()]
    .filter(([, section]) => section.dirty)
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([, section]) => section);
  const unsavedKey = unsaved.map(section => section.label).join('|');
  useEffect(() => {
    onUnsavedChange(unsavedKey ? unsavedKey.split('|') : []);
    return () => onUnsavedChange([]);
  }, [unsavedKey]);
  const [savingAll, setSavingAll] = useState(false),
    [allError, setAllError] = useState('');
  async function saveAll() {
    if (savingAll) return;
    setSavingAll(true);
    setAllError('');
    try {
      for (const section of unsaved) await section.save();
    } catch (failure) {
      setAllError(failure instanceof Error ? failure.message : 'Could not save every change.');
    } finally {
      setSavingAll(false);
    }
  }
  const discard = () => {
    for (const section of unsaved) section.discard();
    setAllError('');
  };
  void sectionTick;
  return (
    <section aria-label={`Settings for ${agent.name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <form
        aria-label="Agent settings"
        onSubmit={event => {
          event.preventDefault();
          void saveAll();
        }}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {/* The settings dialog (agent-dialogs.tsx) names the agent in its own header. */}
        {saved && (
          <p role="status" className="sr-only">
            Saved.
          </p>
        )}
        {/* Wider screens list the sections beside the settings; phones scroll the page alone. */}
        {sectionSlot && createPortal(<SectionNav container={sectionList} icons={sectionIcons} />, sectionSlot)}
        <ScrollArea label="Agent editor" viewportTabIndex={-1} className="min-h-0 flex-1">
          {/* Phones: the settings scroll on under the floating navigation (glass), the last one clearing it. */}
          <div
            ref={sectionList}
            className="agent-sections settings-enter mx-auto w-full max-w-[50.5rem] space-y-8 px-4 legacy:max-w-5xl pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 md:px-6 md:pb-8"
          >
            {agent.real && <AgentReviewBanner agent={agent.real} onResumed={onModelSaved} />}
            <section aria-label="Channels" className="space-y-4">
              <div>
                <h3 className={sectionTitle}>Channels</h3>
                <p className={sectionText}>Manage this agent's communication permissions.</p>
              </div>
              <div className={sectionBody}>
                <AgentChannelSettings
                  agentId={agent.id}
                  screen={route.channelScreen ?? 'channels'}
                  peerId={route.peerId}
                  onNavigate={next =>
                    onNavigate(
                      next === 'channels'
                        ? channels
                        : next === 'swarm'
                          ? `${channels}/swarm`
                          : `${channels}/swarm/dm/${encodeURIComponent(next.id)}`,
                    )
                  }
                  selected={allowed}
                  known={known}
                  organizationId={agent.real?.organizationId}
                  onChange={ids => {
                    setAllowed(ids);
                    setSaved(false);
                    setError('');
                  }}
                  disabled={busy || !loaded}
                />
                {agent.real && (
                  <div className="mt-6 border-t border-border pt-5">
                    <AgentDiscordSettings
                      key={`discord:${agent.id}`}
                      agentId={agent.id}
                      agentName={agent.name}
                      register={register}
                    />
                  </div>
                )}
              </div>
            </section>
            {agent.real && (
              <AgentModelSettings
                key={`model:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentInstructionsSettings
                key={`instructions:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentHeartbeatSettings
                key={`heartbeat:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentTimeNoteSettings
                key={`time-notes:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentTimerSettings
                key={`timers:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentTicketSettings
                key={`tickets:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            {agent.real && (
              <AgentHelperSettings
                key={`helpers:${agent.id}`}
                agent={{ ...agent, real: agent.real }}
                onSaved={onModelSaved}
                register={register}
              />
            )}
            <AgentComputerSettings
              key={`${agent.id}:${agent.real?.organizationId}`}
              agentId={agent.id}
              organizationId={agent.real?.organizationId}
              register={register}
            />
            {agent.real && <AgentScratchpad agentId={agent.id} agentName={agent.name} />}
            {agent.real && (
              <AgentMemory key={`memory:${agent.id}`} agentId={agent.id} agentName={agent.name} register={register} />
            )}
            <section ref={avatarSection} aria-label="Avatar" className="space-y-4">
              <div>
                <h3 className={sectionTitle}>Avatar</h3>
                <p className={sectionText}>Customize how {agent.name} appears in chats and the sidebar.</p>
              </div>
              {/* Downloads what the preview shows now (unsaved changes included). */}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={async () => {
                    const png = await renderAvatarPng(avatar, 1024);
                    saveFile(png, `${fileStem(agent.name)}-avatar.png`);
                  }}
                >
                  <DownloadIcon />
                  Download PNG
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() =>
                    saveFile(
                      new Blob([renderAvatarSvg(avatar, 512)], { type: 'image/svg+xml' }),
                      `${fileStem(agent.name)}-avatar.svg`,
                    )
                  }
                >
                  <DownloadIcon />
                  Download SVG
                </Button>
              </div>
              <AgentAvatarPreview
                name={agent.name}
                value={avatar}
                onChange={next => {
                  setAvatar(next);
                  setSaved(false);
                  setError('');
                }}
                disabled={busy}
                collapsible={false}
              />
            </section>
            {agent.real && (
              <section aria-label="Organization" className="space-y-4">
                <div>
                  <h3 className={sectionTitle}>Organization</h3>
                  <p className={sectionText}>
                    Agents, computers and group chats in different organizations are kept apart.
                  </p>
                </div>
                <div className={sectionBody}>
                  <MoveToOrganization
                    kind="agent"
                    id={agent.id}
                    name={agent.name}
                    organizationId={agent.real.organizationId}
                    onMoved={organizationId => onModelSaved({ ...agent.real!, organizationId })}
                  />
                </div>
              </section>
            )}
            {agent.real && (
              <section aria-label="Export" className={sectionRow}>
                <div>
                  <h3 className={sectionTitle}>Export</h3>
                  <p className={sectionText}>
                    Save {agent.name} as one file, with everything inside it, to import on this or another Agent Swarm.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 shrink-0 gap-1.5 sm:min-h-0"
                  onClick={() => setExporting(true)}
                >
                  <DownloadIcon className="size-4" />
                  Export {agent.name}…
                </Button>
                <ExportAgentDialog agent={agent} open={exporting} onOpenChange={setExporting} />
              </section>
            )}
            <section aria-label="Danger zone" className={sectionRow}>
              <div>
                <h3 className={sectionTitle}>Delete agent</h3>
                <p className={sectionText}>
                  Permanently removes this agent, its chats and its permissions. You will be asked to type its name.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 shrink-0 text-destructive legacy:border-destructive/50 legacy:hover:bg-destructive/10 sm:min-h-0"
                onClick={() => onNavigate(`${agentPath(agent.id)}/delete`)}
              >
                Delete {agent.name}…
              </Button>
            </section>
          </div>
        </ScrollArea>
        {/* The action bar rises from the bottom edge when there is something to save, and settles away after. */}
        <AnimatePresence initial={false}>
          {(unsaved.length > 0 || loadError || !loaded || error || allError) && (
            <m.div
              key="action-bar"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={surface}
              className="shrink-0 overflow-hidden border-t border-border max-md:pb-[env(safe-area-inset-bottom)]"
            >
              <div className="mx-auto w-full max-w-[50.5rem] px-4 py-3 md:px-6 legacy:max-w-5xl md:legacy:py-4">
                {loadError ? (
                  <p role="alert" className="mb-3 text-sm">
                    Could not load permissions.{' '}
                    <button
                      type="button"
                      onClick={() => setAttempt(value => value + 1)}
                      className="inline-flex min-h-11 items-center underline sm:min-h-0"
                    >
                      Retry settings
                    </button>
                  </p>
                ) : (
                  !loaded && (
                    <p role="status" className="mb-3 text-xs text-muted-foreground">
                      Loading settings…
                    </p>
                  )
                )}
                {error && (
                  <p role="alert" className="mb-3 text-sm">
                    {error}
                  </p>
                )}
                {allError && allError !== error && (
                  <p role="alert" className="mb-3 text-sm">
                    {allError}
                  </p>
                )}
                {unsaved.length > 0 && (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {unsaved.length > 1 || unsaved[0].label !== 'Channels and avatar' ? (
                      <p role="status" className="mr-auto text-[13px] text-muted-foreground legacy:text-xs">
                        Unsaved: {unsaved.map(section => section.label).join(', ')}
                      </p>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 sm:min-h-0"
                      disabled={busy || savingAll || !loaded}
                      onClick={discard}
                    >
                      Discard changes
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="min-h-11 sm:min-h-0"
                      disabled={busy || savingAll || !loaded}
                    >
                      {busy || savingAll ? 'Saving…' : 'Save changes'}
                    </Button>
                  </div>
                )}
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </form>
    </section>
  );
}

/** A safe file name from an agent's name ("Lobbify CTO" → "Lobbify-CTO"). */
function fileStem(name: string) {
  return (
    name
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'agent'
  );
}
