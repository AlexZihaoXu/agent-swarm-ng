import { PanelResizeHandle, SIDEBAR_WIDTH, usePanelWidth } from '@/components/panel-resize';
import { RenameDialog } from '@/components/rename-dialog';
import { AgentAddIcon, DownloadIcon, PencilIcon, SettingsIcon, TrashIcon, UploadIcon } from '@/components/ui/icons';
import { ExportAgentDialog, ImportAgentDialog } from '@/components/agent-transfer-dialogs';
import { renameAgent, renameGroup } from '@/lib/rename';
import { GroupAddIcon } from '@/components/ui/icons';
import { useOrganizations } from '@/lib/organizations';
import { useEffect, useRef, useState } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { type ChatAgent, type RealAgent } from '@/use-chat';
import { useAgentSearch } from '@/use-agent-search';
import { listTime } from '@/lib/format-time';
import { SidebarSearch } from '@/components/sidebar-search';
import { ConversationRow } from '@/components/conversation-row';
import type { ChatMessage } from '@/chat-types';
import { groupMessagesOptions, useGroups, type GroupChat } from '@/use-groups';
import { useQueryClient } from '@tanstack/react-query';
import { AgentAvatar } from '@/components/chat-identity';
import { AgentAvatarArt } from '@/components/agent-avatar-art';
import { defaultAvatar } from '@/lib/agent-avatar';
import { Button } from '@/components/ui/button';
import { GroupEditor } from '@/components/group-editor';
import { cn } from '@/lib/utils';
import { useAppearance } from '@/lib/appearance';
import { agentPath, chatGroupPath, type DashboardRoute } from '@/lib/dashboard-location';
import { messagePreview } from '@/lib/chat-files';
import { useSignedIn } from '@/lib/auth';
import { useTouchHold } from '@/lib/use-touch-hold';
import { humanName } from '@/lib/people';

function GroupAvatar({ group }: { group: GroupChat }) {
  return (
    <span aria-hidden="true" className="relative size-8 shrink-0">
      {group.members.slice(0, 3).map((member, index) => (
        <span
          key={member.id}
          className="absolute"
          style={{ left: index === 1 ? 13 : index === 2 ? 6 : 0, top: index === 2 ? 13 : 0 }}
        >
          <AgentAvatarArt {...(member.avatar ?? defaultAvatar(member.id))} size={20} />
        </span>
      ))}
      {!group.members.length && (
        <span className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground">#</span>
      )}
    </span>
  );
}
export function ChatPanel({
  route,
  onNavigate,
  agents,
  conversations,
  busy,
  compactions,
  typingIn,
  selectedAgent,
  selectedGroup,
  onAgent,
  onAgentSettings,
  onImported,
  onGroup,
  onRenamed,
  mobile,
  agentsLoading,
  agentsFailed,
  agentsCursor,
  loadAgents,
  onPrefetchAgent,
}: {
  route: DashboardRoute;
  onNavigate: (path: string, options?: { state?: unknown }) => void;
  agents: ChatAgent[];
  conversations: Record<string, ChatMessage[]>;
  busy: Record<string, boolean>;
  /** Agents compacting their memory, or asleep until that is done. */
  compactions: Record<string, 'running' | 'sleeping'>;
  typingIn: (channel: string, destination: string) => boolean;
  selectedAgent: string;
  selectedGroup: string;
  onAgent: (id: string, real?: RealAgent) => void;
  onAgentSettings: (id: string, real?: RealAgent) => void;
  /** An agent file was imported (docs/agent-export.md): the new agent, paused. */
  onImported: (agent: RealAgent, skipped: { dms: number; links: number }) => void;
  onGroup: (group: GroupChat) => void;
  onRenamed: (agent: RealAgent) => void;
  mobile: boolean;
  agentsLoading: boolean;
  agentsFailed: boolean;
  agentsCursor: number | null;
  loadAgents: (after?: number) => Promise<void>;
  onPrefetchAgent: (agent: ChatAgent) => void;
}) {
  const { name: me } = useSignedIn();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const sidebar = usePanelWidth('sidebar', SIDEBAR_WIDTH);
  // Inside the app's sidebar this list has no edge of its own (docs/appearance.md#layout).
  const { legacy } = useAppearance();
  const [renaming, setRenaming] = useState<
    { kind: 'dm'; agent: ChatAgent } | { kind: 'group'; group: GroupChat } | null
  >(null);
  const [context, setContext] = useState<{ kind: 'dm'; agent: ChatAgent } | { kind: 'group'; group: GroupChat } | null>(
    null,
  );
  const panelRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const fromContext = useRef(false);
  const [exporting, setExporting] = useState<ChatAgent | null>(null);
  const [importing, setImporting] = useState(false);
  const touchHold = useTouchHold();
  useEffect(() => {
    // Back to the row once the dialog the menu opened (a group's, or an agent's settings, creation or deletion) closes.
    const dialogs = ['group-new', 'group-edit', 'group-delete', 'agent', 'agent-edit', 'agent-new', 'agent-delete'];
    if (dialogs.includes(route.kind) || !fromContext.current) return;
    // A closing dialog keeps its focus trap until its animation ends: wait for it to go (at most half a second).
    let frame = 0,
      waited = 0;
    const restore = () => {
      if (document.querySelector('[role="dialog"]') && waited++ < 30) {
        frame = requestAnimationFrame(restore);
        return;
      }
      // Done only once focus moves: a redirect meanwhile (/chat → the first agent) runs this again.
      fromContext.current = false;
      const target = returnFocus.current;
      if (target?.isConnected && target.getClientRects().length) target.focus();
      else panelRef.current?.focus();
    };
    frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [route.kind]);
  const groups = useGroups(search.trim());
  const { query: matches, agents: searched } = useAgentSearch(search, agents);
  // The organization shown (docs/organizations.md).
  const { inScope } = useOrganizations();
  const people = searched.filter(agent => inScope(agent.real?.organizationId));
  const items = [
    ...people.map(agent => ({
      kind: 'dm' as const,
      id: agent.id,
      name: agent.name,
      timestamp:
        conversations[agent.channelId]?.at(-1)?.timestamp ??
        agent.real?.lastMessage?.timestamp ??
        agent.real?.createdAt ??
        0,
      agent,
    })),
    ...(groups.data?.pages.flatMap(page => page.groups) ?? [])
      .filter(group => inScope(group.organizationId))
      .map(group => ({
        kind: 'group' as const,
        id: group.id,
        name: group.name,
        timestamp: group.lastMessage?.timestamp ?? group.createdAt,
        group,
      })),
  ]
    .filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.timestamp - a.timestamp || a.name.localeCompare(b.name));
  const loading = groups.isFetching || (search.trim() ? matches.isFetching : agentsLoading);
  const failed = groups.isError || (search.trim() ? matches.isError : agentsFailed);
  const more = groups.hasNextPage || (search.trim() ? matches.hasNextPage : agentsCursor !== null);
  const load = () => {
    if (groups.isError) void groups.refetch();
    else if (groups.hasNextPage) void groups.fetchNextPage();
    if (search.trim()) {
      if (matches.isError) void matches.refetch();
      else if (matches.hasNextPage) void matches.fetchNextPage();
    } else if (agentsFailed || agentsCursor !== null) void loadAgents(agentsCursor ?? undefined);
  };
  // Kibo context-menu-standard-1 composition.
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <aside
            ref={panelRef}
            aria-label="Chats"
            tabIndex={0}
            style={sidebar.style}
            className={cn(
              'phone-list-enter min-h-0 w-full shrink-0 flex-col border-border bg-background pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:relative md:flex md:flex-1 md:bg-sidebar md:pb-0 legacy:bg-sidebar legacy:md:w-[min(var(--panel-width),40vw)] legacy:md:flex-none legacy:md:border-r',
              mobile ? 'hidden' : 'flex',
            )}
            // A long press on a phone opens the same menu as a right-click.
            {...touchHold}
            onContextMenuCapture={event => {
              const row = (event.target as HTMLElement).closest<HTMLElement>('[data-chat-kind][data-chat-id]');
              const item = items.find(item => item.kind === row?.dataset.chatKind && item.id === row?.dataset.chatId);
              setContext(
                item?.kind === 'dm'
                  ? { kind: 'dm', agent: item.agent }
                  : item?.kind === 'group'
                    ? { kind: 'group', group: item.group }
                    : null,
              );
              returnFocus.current = row ?? panelRef.current;
            }}
            onKeyDown={event => {
              if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
              event.preventDefault();
              const target = event.target as HTMLElement;
              const bounds = target.getBoundingClientRect();
              target.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  cancelable: true,
                  button: 2,
                  clientX: bounds.left + 16,
                  clientY: bounds.top + 16,
                }),
              );
            }}
          >
            <SidebarSearch
              label="Search chats"
              placeholder="Search chats"
              maxLength={80}
              value={search}
              onChange={setSearch}
              action={
                <GroupEditor
                  open={route.kind === 'group-new'}
                  onOpenChange={open => onNavigate(open ? '/chat/groups/new' : '/chat')}
                  onSaved={onGroup}
                >
                  <Button
                    variant="tool"
                    size="sm"
                    className="size-11 shrink-0 p-0 text-lg sm:size-8"
                    aria-label="Create group chat"
                    title="Create group chat"
                  >
                    <GroupAddIcon className="size-5" />
                  </Button>
                </GroupEditor>
              }
            />
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 max-md:px-4 legacy:px-4">
              {!items.length && !loading && !failed && (
                <div className="space-y-3 px-2 py-4">
                  <p role="status" className="text-xs text-muted-foreground">
                    {search
                      ? 'No chats found.'
                      : 'No agents yet. Create one here, or right-click the list for agents and group chats.'}
                  </p>
                  {!search && !agents.length && (
                    <Button type="button" size="sm" className="gap-1.5" onClick={() => onNavigate('/agents/new')}>
                      <AgentAddIcon className="size-4" />
                      Create agent
                    </Button>
                  )}
                </div>
              )}
              <ul className="space-y-0.5">
                {items.map(item => {
                  const selected =
                    item.kind === 'group' ? item.id === selectedGroup : !selectedGroup && item.id === selectedAgent;
                  const latest = item.kind === 'dm' ? conversations[item.agent.channelId]?.at(-1) : undefined;
                  const paused = item.kind === 'dm' && item.agent.real?.paused === true;
                  const preview = paused
                    ? 'Paused · review its settings to resume it'
                    : item.kind === 'group'
                      ? `${item.group.lastMessage ? `${item.group.lastMessage.role === 'user' ? humanName(item.group.lastMessage.authorName, me) : item.group.lastMessage.authorName}: ${messagePreview(item.group.lastMessage.text, item.group.lastMessage.files)}` : ''}`
                      : latest
                        ? messagePreview(latest.text, latest.files)
                        : messagePreview(item.agent.real?.lastMessage?.text ?? '', item.agent.real?.lastMessage?.files);
                  return (
                    <ConversationRow
                      key={`${item.kind}:${item.id}`}
                      data={{ 'data-chat-kind': item.kind, 'data-chat-id': item.id }}
                      label={`Open ${item.kind === 'group' ? 'group chat' : 'conversation with'} ${item.name}`}
                      selected={selected}
                      selectionGroup="chat"
                      onPrefetch={() =>
                        item.kind === 'group'
                          ? void client.prefetchQuery({ ...groupMessagesOptions(client, item.id), staleTime: 10_000 })
                          : onPrefetchAgent(item.agent)
                      }
                      onClick={() => (item.kind === 'group' ? onGroup(item.group) : onAgent(item.id, item.agent.real))}
                      avatar={
                        item.kind === 'group' ? (
                          <GroupAvatar group={item.group} />
                        ) : (
                          <AgentAvatar
                            initials={item.agent.initials}
                            avatar={item.agent.avatar}
                            size="md"
                            ready={Boolean(item.agent.real) && !paused}
                            working={busy[item.agent.channelId]}
                            typing={typingIn(item.agent.channelId, item.agent.channelId)}
                            compaction={compactions[item.agent.id]}
                          />
                        )
                      }
                      name={item.name}
                      time={listTime(item.timestamp)}
                      previewPrefix={item.kind === 'dm' && latest?.author === 'user' && !paused ? 'You: ' : ''}
                      dimmed={paused}
                      preview={preview}
                    />
                  );
                })}
              </ul>
              {(loading || failed || more) && (
                <Button variant="outline" size="sm" className="mt-3 w-full" disabled={loading} onClick={load}>
                  {loading ? 'Loading chats…' : failed ? 'Retry loading chats' : 'Load more chats'}
                </Button>
              )}
            </div>
            {legacy && <PanelResizeHandle panel={sidebar} side="right" label="Resize the chat list" />}
          </aside>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="context-menu-content phone-menu-targets z-50 min-w-48 rounded-2xl border border-border bg-popover p-1.5 ao-top legacy:rounded-lg legacy:p-1 shadow-lg"
            onCloseAutoFocus={event => {
              if (fromContext.current || renaming) event.preventDefault();
            }}
          >
            <ContextMenu.Item
              onSelect={() => {
                fromContext.current = true;
                onNavigate('/agents/new', { state: { returnTo: window.location.pathname } });
              }}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
            >
              <AgentAddIcon className="size-4 shrink-0 text-muted-foreground" />
              Create new agent
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => {
                fromContext.current = true;
                onNavigate('/chat/groups/new');
              }}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
            >
              <span
                aria-hidden="true"
                className="flex size-4 shrink-0 items-center justify-center text-lg leading-none text-muted-foreground"
              >
                +
              </span>
              Create group chat
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => setImporting(true)}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
            >
              <UploadIcon className="size-4 shrink-0 text-muted-foreground" />
              Import agent…
            </ContextMenu.Item>
            {context && (
              <ContextMenu.Item
                onSelect={() =>
                  context.kind === 'group' ? onGroup(context.group) : onAgent(context.agent.id, context.agent.real)
                }
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  className="size-4 shrink-0"
                >
                  <path d="M4 5h16v12H8l-4 3V5z" />
                </svg>
                Open chat
              </ContextMenu.Item>
            )}
            {context?.kind === 'dm' && (
              <ContextMenu.Item
                onSelect={() => {
                  fromContext.current = true;
                  onAgentSettings(context.agent.id, context.agent.real);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
              >
                <SettingsIcon className="size-4 shrink-0" />
                Agent settings
              </ContextMenu.Item>
            )}
            {context && (
              <ContextMenu.Item
                onSelect={() => setRenaming(context)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
              >
                <PencilIcon />
                {context.kind === 'group' ? 'Rename group chat' : 'Rename agent'}
              </ContextMenu.Item>
            )}
            {context?.kind === 'dm' && context.agent.real && (
              <ContextMenu.Item
                onSelect={() => setExporting(context.agent)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
              >
                <DownloadIcon className="size-4 shrink-0" />
                Export agent…
              </ContextMenu.Item>
            )}
            {context?.kind === 'group' && (
              <>
                <ContextMenu.Item
                  onSelect={() => {
                    fromContext.current = true;
                    onNavigate(`${chatGroupPath(context.group.id)}/edit`, { state: { returnTo: '/chat' } });
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md outline-none data-[highlighted]:bg-accent"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    className="size-4 shrink-0"
                  >
                    <path
                      d="m15 5 4 4M5 15 16 4a2.8 2.8 0 0 1 4 4L9 19l-5 1z"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Edit group chat
                </ContextMenu.Item>
                <ContextMenu.Item
                  onSelect={() => {
                    fromContext.current = true;
                    onNavigate(`${chatGroupPath(context.group.id)}/delete`, { state: { returnTo: '/chat' } });
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md text-destructive outline-none data-[highlighted]:bg-destructive/10"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-4 shrink-0"
                  >
                    <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
                  </svg>
                  Delete group chat
                </ContextMenu.Item>
              </>
            )}
            {context?.kind === 'dm' && (
              <ContextMenu.Item
                onSelect={() => {
                  fromContext.current = true;
                  onNavigate(`${agentPath(context.agent.id)}/delete`, {
                    state: { returnTo: window.location.pathname },
                  });
                }}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm legacy:rounded-md text-destructive outline-none data-[highlighted]:bg-destructive/10"
              >
                <TrashIcon className="size-4 shrink-0" />
                Delete agent
              </ContextMenu.Item>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {exporting && (
        <ExportAgentDialog
          key={exporting.id}
          agent={exporting}
          open
          onOpenChange={open => {
            if (!open) setExporting(null);
          }}
        />
      )}
      <ImportAgentDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={(agent, skipped) => {
          setImporting(false);
          onImported(agent, skipped);
        }}
      />
      <RenameDialog
        open={renaming !== null}
        onOpenChange={open => {
          if (!open) setRenaming(null);
        }}
        title={renaming?.kind === 'group' ? 'Rename group chat' : 'Rename agent'}
        label={renaming?.kind === 'group' ? 'Group name' : 'Agent name'}
        current={renaming?.kind === 'group' ? renaming.group.name : (renaming?.agent.name ?? '')}
        description={
          renaming?.kind === 'group'
            ? 'Its members and messages stay.'
            : 'Its history, memory and settings stay. It is told its new name from its next turn.'
        }
        onRename={async name => {
          if (renaming?.kind === 'group')
            await renameGroup(
              renaming.group.id,
              name,
              renaming.group.members.map(member => member.id),
            );
          else if (renaming) onRenamed(await renameAgent(renaming.agent.id, name));
        }}
      />
    </>
  );
}
