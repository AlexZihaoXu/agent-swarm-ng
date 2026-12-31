import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppearance } from '@/lib/appearance';
import { useAppSidebar } from '@/lib/app-sidebar';
import { AccountMenu } from '@/components/account-menu';
import { PanelResizeHandle } from '@/components/panel-resize';
import { SidebarIcon } from '@/components/ui/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { computersQuery } from '@/lib/computers-query';
import * as Tabs from '@radix-ui/react-tabs';
import { useLocation, useNavigate } from 'react-router';
import { useAppUpdate } from '@/lib/pwa';
import { useStickToBottom } from '@/lib/use-stick-to-bottom';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ChatSkeleton, EdgeSkeleton } from '@/components/ui/skeleton';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import {
  AgentAddIcon,
  ChatIcon,
  ComputerIcon,
  DashboardIcon,
  OrganizationIcon,
  PlusIcon,
  TicketsIcon,
} from '@/components/ui/icons';
import { JumpToLatest } from '@/components/jump-to-latest';
import { useMessageWindow } from '@/lib/use-message-window';
import { AgentFormDialogs, AgentSettingsDialog } from '@/components/agent-dialogs';
import { MessageToasts } from '@/components/message-toasts';
import { AgentAvatar, AgentName, CompactionCue } from '@/components/chat-identity';
import { phoneTopBar } from '@/lib/styles';
import { cn } from '@/lib/utils';
import { useChat, type ChatAgent } from '@/use-chat';
import type { ChatMessage } from '@/chat-types';
import { replyExcerpt } from '@/lib/reply-preview';
import { useDmConversations } from '@/use-dm-conversations';
import { useDmInbox } from '@/use-dm-inbox';
import { AgentExchangeIcon } from '@/components/agent-exchange-icon';
import { AgentDmTranscript } from '@/components/agent-dm-transcript';
import { DiscordPlaceIcon, DiscordTranscript, useDiscordPlaces } from '@/components/discord-transcript';
import { Select } from '@/components/ui/select';
import { ConversationMessages } from '@/components/conversation-messages';
import { isTypingInConversation } from '@/lib/conversation-typing';
import { conversationTimeline } from '@/lib/conversation-timeline';
import { AgentTypingStatus } from '@/components/agent-typing-status';
import { AvatarFace, PresenceIndicator } from '@/components/typing-indicator';
import { AgentActivityPanel } from '@/components/agent-activity-panel';
import { onNotificationOpen, reportPresence } from '@/lib/push';
import { useAvatarPngSync } from '@/lib/avatar-png';
import { AgentAvatarArt } from '@/components/agent-avatar-art';
import { defaultAvatar, type AvatarAppearance } from '@/lib/agent-avatar';
import { ChatPanel } from '@/components/chat-panel';
import { GroupConversation } from '@/components/group-conversation';
import { ChatComposer } from '@/components/chat-composer';
import { ChatFilesDialog } from '@/components/chat-files-dialog';
import { chatFilesKey, dmFilesKey, messagePreview } from '@/lib/chat-files';
import { useAttachments } from '@/lib/use-attachments';
import { useFileDrop } from '@/components/file-drop-zone';
import { groupQuery, useGroupEvents } from '@/use-groups';
import {
  ConversationMoreMenu,
  MessageSearchButton,
  MessageSearchPanel,
  type SearchResult,
} from '@/components/message-search';
import { requestJump, useMessageJump } from '@/lib/message-jump';
import { TicketScope } from '@/components/ticket-refs';
import { ConfirmDialog } from '@/components/confirm-dialog';
// Portal's buttons are hidden at the owner's request (2026-10-17); Ctrl/⌘+K still opens it.
import { Portal, usePortalShortcut } from '@/components/portal';
import { SettingsButton } from '@/components/settings-button';
import { OrganizationSwitcher } from '@/components/organization-switcher';
import { useOrganizations } from '@/lib/organizations';
import { PortalWindows } from '@/components/portal-windows';
import type { ComputerAgentState } from '@/components/computer-control';
import {
  agentDmPath,
  agentPath,
  chatAgentDiscordPath,
  chatAgentDmPath,
  chatAgentPath,
  chatGroupPath,
  computerPath,
  parseDashboardPath,
} from '@/lib/dashboard-location';

// Tabs the operator opens less often load on demand, keeping the first download small.
// They are fetched quietly once the dashboard is idle, so the first visit does not wait on the network.
const NO_TODOS: never[] = []; // None yet, or Legacy, which has them under the header.
const loadSettings = () => import('@/components/settings');
const loadKnowledge = () => import('@/components/knowledge-browser');
const loadComputers = () => import('@/components/computers-panel');
const Settings = lazy(() => loadSettings().then(module => ({ default: module.Settings })));
const loadOrganization = () => import('@/components/organization-page');
const OrganizationPage = lazy(() => loadOrganization().then(module => ({ default: module.OrganizationPage })));
const Dashboard = lazy(() => import('@/components/dashboard').then(module => ({ default: module.Dashboard })));
import { AlertBanner } from '@/components/alert-banner';
import { AgentTodos } from '@/components/agent-todos';
import { ComposerStrips } from '@/components/composer-strips';
import { WaitingWork } from '@/components/waiting-work';
import { useTabEntrance } from '@/lib/tab-entrance';
const ComputersPanel = lazy(() => loadComputers().then(module => ({ default: module.ComputersPanel })));
const loadTickets = () => import('@/components/tickets-panel');
const TicketsPanel = lazy(() => loadTickets().then(module => ({ default: module.TicketsPanel })));
const whenIdle = (task: () => void) => {
  if ('requestIdleCallback' in window) {
    const id = window.requestIdleCallback(task, { timeout: 3000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(task, 1200);
  return () => clearTimeout(id);
};
const loading = (
  <p role="status" className="p-6 text-sm text-muted-foreground">
    Loading…
  </p>
);

function Avatar({
  initials,
  avatar,
  typing = false,
  ready = false,
  working = false,
  compaction = null,
}: {
  initials: string;
  avatar?: AvatarAppearance;
  typing?: boolean;
  ready?: boolean;
  working?: boolean;
  compaction?: 'running' | 'sleeping' | null;
}) {
  return (
    <span aria-hidden="true" className="relative size-8 shrink-0 text-xs font-medium text-foreground/75">
      <AvatarFace avatarSize={32} ready={ready} typing={typing} working={working} size="md">
        {avatar ? (
          <AgentAvatarArt
            {...avatar}
            size={32}
            state={compaction === 'sleeping' ? 'sleeping' : typing ? 'typing' : working ? 'working' : 'idle'}
            animated
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-foreground/10">
            {initials}
          </span>
        )}
      </AvatarFace>
      <PresenceIndicator ready={ready} typing={typing} working={working} size="md" />
      <CompactionCue state={compaction} />
    </span>
  );
}

const emptyAgent: ChatAgent = { id: '', name: '', initials: '', time: '', channelId: '' };

export function App() {
  const {
    agents: allAgents,
    conversations,
    drafts,
    busy,
    peerBusy,
    typing,
    typingTargets,
    activity,
    errors,
    addAgent,
    applyAgent,
    runOf,
    deleteAgent,
    editAvatar,
    send,
    choose,
    stop,
    setDraft,
    eventsConnected,
    agentsLoading,
    agentsFailed,
    agentsCursor,
    loadAgents,
    historyReady,
    historyLoading,
    historyFailed,
    historyCursor,
    loadHistory,
    loadAround,
    recordError,
    loadActivity,
    loadHelper,
    expandActivity,
    retryActivity,
    activityHistory,
    compactions,
  } = useChat();
  // Organizations: the dashboard shows the chosen one's agents (docs/organizations.md).
  const { inScope, setCurrent, current: organization, organizations, target } = useOrganizations();
  // Tickets (docs/tickets.md): a tab of its own while the organization in view (or the only one) has them on.
  const ticketOrganization = organizations.find(org => org.id === target);
  const ticketsOn = Boolean(ticketOrganization?.tickets?.enabled);
  // Switching organization swaps the lists below the header: a short fade marks it (nothing remounts, so drafts and
  // scroll positions stay). Skipped on the first render and with reduced motion.
  const tabsRoot = useRef<HTMLDivElement>(null);
  const shownOrganization = useRef(organization);
  useEffect(() => {
    if (shownOrganization.current === organization) return;
    shownOrganization.current = organization;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // The chats are in the sidebar, outside the pages (Legacy and phones: in the Chat page).
    tabsRoot.current
      ?.querySelectorAll<HTMLElement>('.tab-enter, [data-slot="sidebar-chats"]')
      .forEach(part => part.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }));
  }, [organization]);
  const agents = useMemo(() => allAgents.filter(item => inScope(item.real?.organizationId)), [allAgents, inScope]);
  const location = useLocation();
  const navigate = useNavigate();
  const route = parseDashboardPath(location.pathname);
  const activeTab = route.tab;
  useTabEntrance(tabsRoot, activeTab);
  const selectedGroup = route.groupId ?? '';
  const selectedId = route.agentId ?? agents[0]?.id ?? '';
  const mobileConversation = Boolean(route.agentId || route.groupId);
  const computerViewerOpen = route.kind === 'computer';
  // What floating chats need (the computer viewer's and Portal's).
  const agentState: ComputerAgentState & { chat: NonNullable<ComputerAgentState['chat']> } = {
    agents,
    busy,
    peerBusy,
    typing,
    connected: eventsConnected,
    chat: {
      conversations,
      drafts,
      historyReady,
      historyLoading,
      setDraft,
      send: (target, text, fileIds) => send(target, text, undefined, fileIds),
      choose,
      stop,
      historyCursor,
      historyFailed,
      loadHistory: (target, older) => void loadHistory(target, older),
      openConversation: target => navigate(chatAgentPath(target.id)),
    },
  };
  const [portalOpen, setPortalOpen] = useState(false);
  usePortalShortcut(() => setPortalOpen(value => !value));
  const [isPhone, setIsPhone] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  // Unsaved agent-settings changes: warn before leaving the page by any in-app route, or by closing the tab.
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const leave = (action: () => void) => {
    if (unsaved.length) setPendingLeave(() => action);
    else action();
  };
  useEffect(() => {
    if (!unsaved.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved.length]);
  const [settingsSeen, setSettingsSeen] = useState(false);
  useEffect(() => {
    if (activeTab === 'settings') setSettingsSeen(true);
  }, [activeTab]);
  // Tab content enters from the side its tab sits on (see .tab-enter); global Settings, opened by the gear at the top
  // right, comes from the right.
  const tabOrder = ['dashboard', 'chat', 'computers', 'tickets', 'organization', 'settings'];
  const previousTab = useRef(activeTab);
  const tabShift = useRef(0);
  if (previousTab.current !== activeTab) {
    tabShift.current = Math.sign(tabOrder.indexOf(activeTab) - tabOrder.indexOf(previousTab.current)) * 10;
    previousTab.current = activeTab;
  }
  const pendingTabPath = useRef('');
  // After deleting an agent, focus goes to the chat list (its row is gone, and the list remounts on the way).
  const focusChatsAfterDelete = useRef(false);
  useEffect(() => {
    if (!focusChatsAfterDelete.current || route.kind === 'not-found' || route.kind === 'agent-delete') return;
    let frame = requestAnimationFrame(function focus() {
      const panel = document.querySelector<HTMLElement>('aside[aria-label="Chats"]');
      if (panel && !document.querySelector('[role="dialog"]')) {
        panel.focus();
        focusChatsAfterDelete.current = false;
      } else frame = requestAnimationFrame(focus);
    });
    return () => cancelAnimationFrame(frame);
  }, [route.kind, agents.length]);
  const changeTab = (value: string) => {
    const target =
      value === 'chat'
        ? !isPhone && selectedId
          ? chatAgentPath(selectedId)
          : '/chat'
        : value === 'computers'
          ? '/computers'
          : value === 'tickets'
            ? '/tickets'
            : value === 'dashboard'
              ? '/dashboard'
              : value === 'organization'
                ? '/organization'
                : '/settings';
    // Compare with the address itself: navigation renders as a transition, so during a quick second click the
    // rendered tab can still be the old one and would swallow the click.
    const current = parseDashboardPath(window.location.pathname).tab;
    if (value === current || window.location.pathname === target || pendingTabPath.current === target) return;
    pendingTabPath.current = target;
    leave(() => {
      navigate(target);
    });
  };
  useEffect(() => {
    pendingTabPath.current = '';
  }, [location.pathname]);
  // The chat opened by itself (the first one), not by a link or a click.
  const autoOpened = useRef('');
  useEffect(() => {
    // Agents have no page of their own (their settings open over Chat): the start and `/agents` go to Chat, which
    // opens the first agent's chat on wider screens and lists the chats on phones. Navigation renders as a transition:
    // a click made while the page loads (Settings, another tab) has already moved the address, and must win.
    if (parseDashboardPath(window.location.pathname).kind !== route.kind) return;
    if (route.kind === 'root' || route.kind === 'agents-list') navigate('/chat', { replace: true });
    else if (!agentsLoading && agents[0] && !isPhone && route.kind === 'chat-list') {
      autoOpened.current = agents[0].id;
      navigate(chatAgentPath(agents[0].id), { replace: true });
    }
  }, [route.kind, isPhone, agentsLoading, agents, navigate]);
  useEffect(() => {
    if (
      !route.agentId ||
      allAgents.some(item => item.id === route.agentId) ||
      agentsLoading ||
      agentsFailed ||
      agentsCursor === null
    )
      return;
    void loadAgents(agentsCursor);
  }, [route.agentId, allAgents, agentsLoading, agentsFailed, agentsCursor]);
  // A link to an agent of another organization (a bookmark, a floating chat) switches to its organization, once per
  // route; switching organization leaves an agent of another one (back to the list).
  const followed = useRef('');
  useEffect(() => {
    const target = route.agentId ? allAgents.find(item => item.id === route.agentId) : undefined;
    if (!target?.real || followed.current === target.id) return;
    followed.current = target.id;
    const byItself = autoOpened.current === target.id;
    autoOpened.current = '';
    if (inScope(target.real.organizationId)) return;
    // An organization picked while the first chat was still opening wins over that chat.
    if (byItself) navigate('/chat', { replace: true });
    else setCurrent(target.real.organizationId);
  }, [route.agentId, allAgents]);
  useEffect(() => {
    if (!route.agentId || agents.some(item => item.id === route.agentId)) return;
    if (allAgents.some(item => item.id === route.agentId)) navigate('/chat', { replace: true });
  }, [organization]);
  // Old Agents peer bookmarks now open their conversation in Chat.
  useEffect(() => {
    if (route.kind === 'agent-dm' && route.agentId && route.peerId)
      navigate(chatAgentDmPath(route.agentId, route.peerId), { replace: true });
  }, [route.kind, route.agentId, route.peerId, navigate]);
  useGroupEvents();
  // Push notifications (docs/notifications.md): tell the backend while this tab is in front of the person (nothing is
  // pushed then), follow taps on notifications, and keep the agents' notification icons drawn.
  useEffect(() => reportPresence(), []);
  useEffect(() => onNotificationOpen(path => navigate(path)), [navigate]);
  useAvatarPngSync(allAgents);
  const deletedGroup = useRef('');
  useEffect(() => {
    const deleted = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      deletedGroup.current = id;
      if (parseDashboardPath(window.location.pathname).groupId === id) navigate('/chat', { replace: true });
    };
    window.addEventListener('swarm-group-deleted', deleted);
    return () => window.removeEventListener('swarm-group-deleted', deleted);
  }, [navigate]);
  useEffect(() => {
    if (selectedGroup && deletedGroup.current === selectedGroup) navigate('/chat', { replace: true });
  }, [selectedGroup, navigate]);
  const [activityOpen, setActivityOpen] = useState(false);
  // Message search (docs/chat-and-groups.md#search): one panel for the Chat tab, docked where Activity docks; the
  // two take turns.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const searchOpener = useRef<HTMLElement | null>(null);
  // Chat files, opened by its own header button or (phones) the More menu.
  const [filesOpen, setFilesOpen] = useState(false);
  // The phone's ⋯ button, while what the agent waits for is open under it.
  const [waitingOpener, setWaitingOpener] = useState<HTMLElement | null>(null);
  const filesOpener = useRef<HTMLElement | null>(null);
  const openSearch = (opener?: HTMLElement | null) => {
    searchOpener.current = opener ?? (document.activeElement as HTMLElement | null);
    setActivityOpen(false);
    setSearchOpen(true);
    setSearchFocus(count => count + 1);
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingSend = useRef<string | null>(null);
  const [replyTargets, setReplyTargets] = useState<Record<string, ChatMessage>>({});
  const pendingReplyAcks = useRef(new Map<string, { channelId: string; targetId: string }>());
  const agent = route.agentId
    ? (agents.find(item => item.id === route.agentId) ?? emptyAgent)
    : (agents[0] ?? emptyAgent);
  const narrowDetail = activeTab === 'chat' && mobileConversation && Boolean(selectedGroup || agent.id);
  const inbox = useDmInbox(agent.id);
  const dmConversations = useDmConversations(agent.id);
  const [conversation, setConversation] = useState<{
    owner: string;
    peer: string;
    selected?: { id: string; name: string; avatar?: AvatarAppearance | null; channelId?: string };
  }>({ owner: '', peer: 'you' });
  // A Discord channel the agent's bot saw is a read-only conversation too ("discord:<channelId>").
  const discordPlaces = useDiscordPlaces(agent.id, Boolean(agent.real) && activeTab === 'chat');
  const discordChannel = route.kind === 'chat-agent-discord' ? route.discordChannelId : undefined;
  const discordPlace = discordPlaces.find(place => place.id === discordChannel);
  const conversationPeer = discordChannel
    ? `discord:${discordChannel}`
    : route.kind === 'agent-dm' || route.kind === 'chat-agent-dm'
      ? (route.peerId ?? 'you')
      : 'you';
  const chooseConversation = (nextPeer: string) => {
    if (nextPeer.startsWith('discord:'))
      return navigate(chatAgentDiscordPath(agent.id, nextPeer.slice('discord:'.length)));
    setConversation({ owner: agent.id, peer: nextPeer, selected: peers.find(item => item.id === nextPeer) });
    navigate(
      activeTab === 'chat'
        ? nextPeer === 'you'
          ? chatAgentPath(agent.id)
          : chatAgentDmPath(agent.id, nextPeer)
        : nextPeer === 'you'
          ? agentPath(agent.id)
          : agentDmPath(agent.id, nextPeer),
    );
  };
  // Keep an already-open peer visible when the refreshed sidebar is paginated.
  const selectedPeer =
    conversation.owner === agent.id && conversation.peer === conversationPeer ? conversation.selected : undefined;
  const peers = [
    ...new Map(
      [
        ...(selectedPeer ? [selectedPeer] : []),
        ...inbox.messages.map(message => ({
          id: message.senderId,
          name: message.senderName,
          avatar: message.senderAvatar,
          channelId: undefined as string | undefined,
        })),
        ...dmConversations.peers,
      ]
        .filter(peer => peer.id !== agent.id)
        .map(peer => [peer.id, peer]),
    ).values(),
  ].map(peer => agents.find(item => item.id === peer.id) ?? peer);
  const peer = peers.find(item => item.id === conversationPeer) ?? agents.find(item => item.id === conversationPeer);
  const peerRecord = agents.find(item => item.id === conversationPeer);
  const peerChannel = peerRecord?.channelId ?? peer?.channelId ?? '';
  const conversationTitle = discordChannel
    ? `${agent.name} on ${discordPlace?.place ?? 'Discord'}`
    : peer
      ? `${agent.name} and ${peer.name}`
      : agent.name;
  useEffect(() => {
    if (
      conversationPeer === 'you' ||
      discordChannel ||
      peer ||
      dmConversations.busy ||
      dmConversations.failed ||
      agentsLoading
    )
      return;
    if (dmConversations.cursor !== null) void dmConversations.load(dmConversations.cursor);
  }, [
    agent.id,
    conversationPeer,
    peer,
    dmConversations.busy,
    dmConversations.failed,
    dmConversations.cursor,
    agentsLoading,
  ]);
  const typingIn = (channelId: string, destination: string) =>
    isTypingInConversation(typing[channelId], typingTargets[channelId], destination, eventsConnected);
  const visibleChannel =
    conversationPeer === 'you' ? agent.channelId : `dm:${[agent.id, conversationPeer].sort().join(':')}`;
  const selfTyping = typingIn(agent.channelId, visibleChannel);
  const peerTyping = typingIn(peerChannel, visibleChannel);
  const appUpdate = useAppUpdate();
  const draft = drafts[agent.channelId] ?? '';
  const attachments = useAttachments(agent.real ? chatFilesKey(agent.channelId) : undefined);
  // Files dropped anywhere on the conversation (not only the input bar), when it has one for the human.
  const fileDrop = useFileDrop(agent.real && conversationPeer === 'you' ? attachments : undefined);
  // Sent files leave the composer once the server confirms their message; a failed send keeps them to retry.
  const confirmed = conversations[agent.channelId];
  useEffect(() => {
    attachments.settle((confirmed ?? []).flatMap(message => (message.sequence === undefined ? [] : [message.id])));
  }, [confirmed]);
  const messages = conversations[agent.channelId] ?? [];
  const timeline = conversationTimeline(messages, inbox.messages);
  // Long histories render a bounded window that follows the reader; older pages load near the top.
  const history = useMessageWindow({
    items: messages,
    idOf: (message: ChatMessage) => message.id,
    viewport: scrollRef,
    canLoadOlder:
      historyCursor[agent.channelId] != null &&
      !historyLoading[agent.channelId] &&
      Boolean(historyReady[agent.channelId]),
    loadOlder: () => void loadHistory(agent, true),
    reset: `${agent.id}:${conversationPeer}`,
  });
  // A search result's Jump into this private chat: load back to the message, then show it.
  useMessageJump(
    `chat:${agent.channelId}`,
    activeTab === 'chat' && !selectedGroup && conversationPeer === 'you' && Boolean(historyReady[agent.channelId]),
    messageId =>
      void loadAround(agent, messageId).then(found => {
        if (found) history.reveal(messageId);
        else recordError(agent, 'Couldn’t open that message: it may have been deleted, or it is too far back to load.');
      }),
  );
  // What the search panel searches by default: the conversation shown (a Discord view has none of its own).
  const openGroup = useQuery({ ...groupQuery(selectedGroup), enabled: Boolean(selectedGroup) });
  const searchConversation =
    activeTab !== 'chat'
      ? null
      : selectedGroup
        ? { key: `group:${selectedGroup}`, name: openGroup.data?.name ?? 'this group' }
        : !agent.real || discordChannel
          ? null
          : conversationPeer === 'you'
            ? { key: `chat:${agent.channelId}`, name: agent.name }
            : peer
              ? { key: dmFilesKey(agent.id, peer.id), name: `${agent.name} and ${peer.name}` }
              : null;
  const person = (item: { id: string; name: string; avatar?: AvatarAppearance | null }) => ({
    id: item.id,
    name: item.name,
    avatar: item.avatar ?? defaultAvatar(item.id),
  });
  const searchPeople = selectedGroup
    ? (openGroup.data?.members ?? []).map(person)
    : [agent, ...(conversationPeer !== 'you' && peer ? [peer] : [])].filter(item => item.id).map(person);
  const jumpTo = (result: SearchResult) => {
    const target = result.conversation;
    requestJump(target.key, result.id);
    if (target.key !== searchConversation?.key)
      navigate(
        result.kind === 'group'
          ? chatGroupPath(target.groupId!)
          : result.kind === 'dm'
            ? chatAgentDmPath(target.agentId!, target.peerId!)
            : chatAgentPath(target.agentId!),
      );
    // Narrow screens show the panel over the chat: get it out of the way.
    if (!window.matchMedia('(min-width: 1024px)').matches) setSearchOpen(false);
  };
  // Ctrl/⌘+F in Chat searches its messages (the browser's own find stays everywhere else).
  const canSearch = activeTab === 'chat' && Boolean(selectedGroup || agent.real);
  useEffect(() => {
    if (!canSearch) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || !(mac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey)
        return;
      if ((event.target as Element | null)?.closest?.('[data-keys-to-computer]')) return;
      event.preventDefault();
      openSearch();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [canSearch]);
  const previousConversation = useRef({
    id: agent.id,
    viewport: null as HTMLDivElement | null,
    /** Its history had loaded: a message added then is new, not the first page arriving. */
    ready: false,
    count: timeline.length,
    first: timeline[0]?.id,
    last: timeline.at(-1)?.id,
    height: 0,
  });

  useEffect(() => {
    void loadHistory(agent);
  }, [agent.id]);
  // The sidebar (docs/appearance.md#layout). Legacy has the header across the top instead; phones the bar at the bottom.
  const { legacy } = useAppearance();
  const sidebar = useAppSidebar();
  const [sidebarSlot, setSidebarSlot] = useState<HTMLElement | null>(null);
  const beside = !legacy && !isPhone;
  const tabList = useRef<HTMLDivElement>(null);
  // What the folded sidebar has no room for fades while the sidebar changes its width.
  const foldingAway = cn(
    'transition-[opacity,visibility] duration-150 motion-reduce:transition-none',
    sidebar.collapsed && 'invisible opacity-0',
  );
  // Its foot changes from a row to a column: the new arrangement fades in.
  const sidebarFoot = useRef<HTMLDivElement>(null);
  const folded = useRef(sidebar.collapsed);
  useLayoutEffect(() => {
    if (folded.current === sidebar.collapsed) return;
    folded.current = sidebar.collapsed;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    sidebarFoot.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }, [sidebar.collapsed]);
  const [indicator, setIndicator] = useState({ left: 0, top: 0, width: 0, height: 0, shown: true, back: false });
  useLayoutEffect(() => {
    const list = tabList.current;
    if (!list) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      // Global Settings has no tab: the indicator fades out where it was.
      setIndicator(current =>
        active
          ? {
              left: active.offsetLeft,
              top: active.offsetTop,
              width: active.offsetWidth,
              height: active.offsetHeight,
              shown: true,
              // Coming back from Settings it fades in where it belongs, instead of travelling there half visible.
              back: !current.shown,
            }
          : { ...current, shown: false, back: false },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeTab, computerViewerOpen, ticketsOn, beside]);
  // Typing while focus rests elsewhere in a chat (a message, the list, the page) goes straight to the composer,
  // as in chat apps. Shortcuts, fields, dialogs and the space/enter that activate a focused control are left alone.
  useEffect(() => {
    if (activeTab !== 'chat') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key.length !== 1) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [data-terminal-emulator]',
        )
      )
        return;
      if (event.key === ' ' && target?.closest('button, a[href], [role="button"], [role="tab"], [role="menuitem"]'))
        return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const composer = [
        ...document.querySelectorAll<HTMLTextAreaElement>('form[aria-label="Message composer"] textarea'),
      ].find(element => element.offsetParent !== null && !element.disabled);
      // Focusing during keydown lets the browser deliver this very keystroke to the composer.
      composer?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);
  // Warm what the operator is likely to open next: the lazy tabs, the computers list and recent conversations.
  // History loads are idempotent and bounded (one section per channel), so warming a few is cheap.
  const client = useQueryClient();
  useEffect(
    () =>
      whenIdle(() => {
        void loadSettings();
        void loadOrganization();
        void loadComputers();
        void loadKnowledge();
        void client.prefetchQuery({ ...computersQuery, staleTime: 5000 });
      }),
    [],
  );
  const warmed = agentsLoading
    ? ''
    : agents
        .slice(0, 6)
        .map(item => item.id)
        .join();
  useEffect(() => {
    if (!warmed) return;
    return whenIdle(() => {
      for (const item of agents.slice(0, 6)) void loadHistory(item);
    });
  }, [warmed]);
  // The URL owns list/detail state across refresh and viewport changes.
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const onChange = (event: MediaQueryListEvent) => setIsPhone(event.matches);
    setIsPhone(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    for (const [id, pending] of pendingReplyAcks.current) {
      if (!conversations[pending.channelId]?.some(message => message.id === id && message.sequence !== undefined))
        continue;
      pendingReplyAcks.current.delete(id);
      setReplyTargets(current => {
        if (current[pending.channelId]?.id !== pending.targetId) return current;
        const next = { ...current };
        delete next[pending.channelId];
        return next;
      });
    }
  }, [conversations]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
  }, [draft, agent.id, activeTab, mobileConversation, activityOpen, conversationPeer]);

  // Images, files and ticket chips finish loading after the chat opens, and new messages arrive: while the reader
  // is at the bottom, keep the latest message in view.
  const { follow: smoothFollow, following } = useStickToBottom(
    scrollRef,
    `${agent.id}:${conversationPeer}:${mobileConversation}`,
  );

  useLayoutEffect(() => {
    if (conversationPeer !== 'you') return;
    const scroller = scrollRef.current;
    // A hidden phone pane has no usable scroll position. Wait until it opens.
    if (!scroller?.clientHeight) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const previous = previousConversation.current;
    const newViewport = previous.viewport !== scroller;
    const addedMessage = previous.id === agent.id && timeline.length > previous.count;
    const prepended =
      !newViewport &&
      addedMessage &&
      previous.first &&
      previous.first !== timeline[0]?.id &&
      previous.last === timeline.at(-1)?.id;
    const sentId = pendingSend.current;
    // Older pages keep the reader's place through useMessageWindow's anchor, not a height delta here.
    if (prepended) {
      /* anchored by useMessageWindow */
    } else if (
      newViewport ||
      (addedMessage &&
        (Boolean(sentId) || following() || previous.height - scroller.scrollTop - scroller.clientHeight < 80))
    ) {
      // The history's first page arriving is opening the chat, not a new message: straight to the latest.
      const smooth = addedMessage && previous.ready && !newViewport && !reducedMotion;
      if (smooth) smoothFollow();
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
    }
    previousConversation.current = {
      id: agent.id,
      viewport: scroller,
      ready: Boolean(historyReady[agent.channelId]),
      count: timeline.length,
      first: timeline[0]?.id,
      last: timeline.at(-1)?.id,
      height: scroller.scrollHeight,
    };

    pendingSend.current = null;
    if (!sentId || reducedMotion) return;
    const bubble = scroller.querySelector<HTMLElement>(`[data-message-id="${sentId}"]`);
    const input = inputRef.current;
    if (!bubble || !input) return;
    const rise = Math.max(12, input.getBoundingClientRect().top - bubble.getBoundingClientRect().top);
    bubble.animate(
      [
        { opacity: 0, transform: `translateY(${rise}px) scale(0.45)` },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ],
      { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [agent.id, timeline.length, activeTab, mobileConversation, conversationPeer]);

  function sendMessage() {
    if (conversationPeer !== 'you') return;
    const target = replyTargets[agent.channelId];
    const messageId = send(
      agent,
      draft,
      target
        ? {
            id: target.id,
            role: target.author === 'user' ? 'user' : 'assistant',
            text: replyExcerpt(messagePreview(target.text, target.files)),
          }
        : undefined,
      attachments.ids,
    );
    if (!messageId) return;
    if (attachments.items.length) attachments.hold(messageId);
    if (target) pendingReplyAcks.current.set(messageId, { channelId: agent.channelId, targetId: target.id });
    pendingSend.current = messageId;
    // Your own message always shows, even when you had scrolled back (newer pages offloaded included).
    history.toLatest();
    smoothFollow();
    inputRef.current?.focus();
  }

  if (
    route.kind === 'not-found' ||
    (route.agentId &&
      !agentsLoading &&
      !agentsFailed &&
      agentsCursor === null &&
      !agents.some(item => item.id === route.agentId))
  )
    return (
      <main className="p-8">
        Page not found.{' '}
        <a
          href="/chat"
          className="underline"
          onClick={event => {
            event.preventDefault();
            navigate('/chat');
          }}
        >
          Return to chat
        </a>
      </main>
    );

  // The chats: in the sidebar on every page, so any agent and its live state is one click away; in Legacy and on phones
  // beside the conversation, in Chat only.
  const open = (path: string, options?: { state?: unknown }) => leave(() => void navigate(path, options));
  const chatList = (
    <ChatPanel
      route={route}
      onRenamed={applyAgent}
      onNavigate={open}
      agents={agents}
      conversations={conversations}
      busy={busy}
      compactions={compactions}
      typingIn={typingIn}
      selectedAgent={activeTab === 'chat' ? agent.id : ''}
      selectedGroup={selectedGroup}
      mobile={mobileConversation}
      agentsLoading={agentsLoading}
      agentsFailed={agentsFailed}
      agentsCursor={agentsCursor}
      loadAgents={loadAgents}
      onPrefetchAgent={item => void loadHistory(item)}
      onAgent={(id, real) => {
        if (real && !agents.some(agent => agent.id === id)) addAgent(real, false);
        open(chatAgentPath(id));
      }}
      onImported={real => {
        addAgent(real, false);
        open(agentPath(real.id));
      }}
      onAgentSettings={(id, real) => {
        if (real && !agents.some(agent => agent.id === id)) addAgent(real, false);
        open(agentPath(id));
      }}
      onGroup={group => {
        open(chatGroupPath(group.id));
        setActivityOpen(false);
      }}
    />
  );

  return (
    <main className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
      <h1 className="sr-only">Agent Swarm NG</h1>
      <Tabs.Root
        ref={tabsRoot}
        value={activeTab}
        onValueChange={changeTab}
        className="flex min-h-0 flex-1 flex-col md:flex-row legacy:md:flex-col"
        style={{ '--tab-shift': `${beside ? 0 : tabShift.current}px` } as React.CSSProperties}
      >
        {/* First in the page in every look: the sidebar, Legacy's header row, or on phones a floating capsule over the
            page (content scrolls beneath it), icons only. */}
        {!computerViewerOpen && (
          <header
            style={beside ? sidebar.style : undefined}
            data-collapsed={sidebar.collapsed}
            className={cn(
              'app-header max-md:fixed max-md:inset-x-4 max-md:bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] max-md:z-40 max-md:rounded-full max-md:border max-md:border-border max-md:bg-popover/80 max-md:shadow-[0_4px_16px_rgb(0_0_0/0.1)] max-md:backdrop-blur-xl max-md:backdrop-saturate-150 max-md:ao-raised max-md:legacy:border-white/10 max-md:legacy:bg-sidebar/40',
              'relative md:flex md:shrink-0 md:bg-sidebar',
              beside
                ? 'app-sidebar min-h-0 flex-col border-r border-border'
                : 'md:h-14 md:min-h-14 md:items-center md:justify-center md:border-b md:border-border md:px-4',
              narrowDetail && 'max-md:hidden',
            )}
          >
            <div className={cn('hidden md:flex', beside ? 'h-14 shrink-0 items-center gap-1 px-2' : 'absolute left-4')}>
              {beside && (
                <button
                  type="button"
                  aria-label={sidebar.collapsed ? 'Open sidebar' : 'Close sidebar'}
                  title={sidebar.collapsed ? 'Open sidebar' : 'Close sidebar'}
                  aria-expanded={!sidebar.collapsed}
                  onClick={sidebar.toggle}
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg text-foreground/80 outline-none transition-colors hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <SidebarIcon className="size-[18px]" />
                </button>
              )}
              <div className={beside ? cn('flex min-w-0 flex-1', foldingAway) : 'contents'}>
                <OrganizationSwitcher sidebar={beside} />
              </div>
            </div>
            {/* Basic Tabs composition: Kibo tabs/standard/tabs-standard-1 (on phones a bottom navigation bar). */}
            <Tabs.List
              aria-label="Main navigation"
              ref={tabList}
              className={cn(
                'relative isolate grid h-14 w-full items-center px-1.5 md:flex',
                beside
                  ? 'md:h-auto md:shrink-0 md:flex-col md:items-stretch md:px-2 md:pb-2'
                  : 'md:h-9 md:w-auto md:gap-0.5 md:rounded-lg md:bg-muted md:p-1',
                ticketsOn ? 'grid-cols-5' : 'grid-cols-4',
              )}
            >
              {/* In the sidebar each tab colours itself, as its other rows do: under the pointer it is lit already, and a
                  highlight sliding there would trail behind. */}
              {!beside && (
                <span
                  aria-hidden="true"
                  data-testid="tab-indicator"
                  className={cn(
                    'pointer-events-none absolute left-0 top-0 ao-raised rounded-full bg-accent duration-200 ease-out motion-reduce:transition-none md:rounded-md legacy:bg-muted legacy:md:bg-background',
                    indicator.back ? 'transition-opacity' : 'transition-[transform,width,height,opacity]',
                  )}
                  // Measured from the active tab, so tabs can be as wide as their labels (even gaps between them).
                  style={{
                    transform: `translate(${indicator.left}px, ${indicator.top}px)`,
                    width: indicator.width,
                    height: indicator.height,
                    opacity: indicator.shown ? 1 : 0,
                  }}
                />
              )}
              {(
                [
                  ['Dashboard', DashboardIcon],
                  ['Chat', ChatIcon],
                  ['Computers', ComputerIcon],
                  ...(ticketsOn ? ([['Tickets', TicketsIcon]] as const) : []),
                  // The organization in view's settings; global Settings is the gear at the top right.
                  ['Organization', OrganizationIcon],
                ] as const
              ).map(([label, TabIcon]) => (
                <Tabs.Trigger
                  key={label}
                  value={label.toLowerCase()}
                  // Radix skips a tab it still renders as selected; while the previous switch is rendering that can be
                  // the stale one, so the press goes to changeTab directly (it ignores repeats).
                  onMouseDown={event => {
                    if (event.button === 0 && !event.ctrlKey) changeTab(label.toLowerCase());
                  }}
                  title={beside && sidebar.collapsed ? label : undefined}
                  className={cn(
                    'relative z-10 min-h-11 min-w-0 rounded-full px-0.5 py-1 text-[11px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:text-foreground md:text-sm',
                    beside
                      ? 'md:h-9 md:min-h-0 md:overflow-hidden md:rounded-lg md:px-2.5 md:font-normal md:text-foreground md:transition-colors md:data-[state=active]:bg-sidebar-active md:data-[state=inactive]:hover:bg-sidebar-hover'
                      : 'md:min-h-0 md:rounded-md md:px-3.5',
                  )}
                >
                  {/* Kibo tabs-standard-2 (Tabs with Icons): stacked on the phone bar, inline on desktop. */}
                  <span
                    className={cn(
                      'flex flex-col items-center gap-0.5 md:flex-row',
                      beside ? 'md:gap-2.5' : 'md:gap-1.5',
                    )}
                  >
                    <TabIcon className="size-6 shrink-0 md:size-4" />
                    <span
                      className={cn(
                        'max-w-full truncate max-md:sr-only',
                        beside && 'transition-opacity duration-150 motion-reduce:transition-none',
                        // Only out of sight: it stays the tab's name.
                        beside && sidebar.collapsed && 'opacity-0',
                      )}
                    >
                      {label}
                    </span>
                  </span>
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            {beside && (
              <>
                {/* The chats, under the navigation. */}
                <p className={cn('whitespace-nowrap px-4 pb-1 pt-2 text-xs text-muted-foreground', foldingAway)}>
                  Chats
                </p>
                {/* As wide as the open sidebar while it folds, so the rows are covered instead of squeezed. */}
                <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', foldingAway)}>
                  <div
                    ref={setSidebarSlot}
                    data-slot="sidebar-chats"
                    className="flex min-h-0 w-[calc(min(var(--panel-width),40vw)-1px)] flex-1 flex-col"
                  />
                </div>
                <div
                  ref={sidebarFoot}
                  className={cn(
                    'flex shrink-0 items-center gap-1 px-2 pb-2 pt-1',
                    sidebar.collapsed && 'flex-col-reverse',
                  )}
                >
                  <AccountMenu compact={sidebar.collapsed} onSettings={() => changeTab('settings')} />
                  <SettingsButton active={activeTab === 'settings'} onOpen={() => changeTab('settings')} />
                </div>
                {!sidebar.collapsed && (
                  <PanelResizeHandle panel={sidebar.panel} side="right" label="Resize the sidebar" />
                )}
              </>
            )}
            {/* Portal hidden (2026-10-17):
            <PortalButton
              onClick={() => setPortalOpen(true)}
              className="hidden md:absolute md:right-4 md:flex md:h-9"
            /> */}
            {!beside && (
              <SettingsButton
                active={activeTab === 'settings'}
                onOpen={() => changeTab('settings')}
                className="hidden md:absolute md:right-4 md:flex"
              />
            )}
          </header>
        )}
        {/* Phones: a slim top bar (organization, Settings) and a full-width bottom bar with every tab; detail views
            and the desktop viewer hide both. Wider screens: one header row (organization, tabs, Settings). */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!computerViewerOpen && !narrowDetail && (
            <div
              data-phone-top
              className={cn(
                phoneTopBar,
                'flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-center justify-between gap-2 px-3 pt-[env(safe-area-inset-top)] md:hidden legacy:border-b legacy:border-border max-md:legacy:bg-sidebar',
              )}
            >
              <OrganizationSwitcher bar />
              {/* Portal hidden (2026-10-17): <PortalButton onClick={() => setPortalOpen(true)} className="h-9 w-9 justify-center px-0" /> */}
              <SettingsButton active={activeTab === 'settings'} onOpen={() => changeTab('settings')} />
            </div>
          )}
          {/* Under the phone's top bar (which keeps the notch clear); when that bar is hidden, it clears the notch itself. */}
          <AlertBanner onNavigate={navigate} insetTop={computerViewerOpen || narrowDetail} />
          <Tabs.Content value="chat" className="tab-enter min-h-0 flex-1 outline-none data-[state=active]:flex">
            {!beside && chatList}

            {selectedGroup ? (
              <GroupConversation
                key={selectedGroup}
                groupId={selectedGroup}
                modal={route.kind === 'group-edit' ? 'edit' : route.kind === 'group-delete' ? 'delete' : null}
                returnTo={location.state?.returnTo === '/chat' ? '/chat' : chatGroupPath(selectedGroup)}
                onNavigate={navigate}
                mobile={mobileConversation}
                onBack={() => navigate('/chat')}
                draft={drafts[`group:${selectedGroup}`] ?? ''}
                onDraft={text => setDraft(`group:${selectedGroup}`, text)}
                typingIn={typingIn}
                busy={busy}
                runOf={runOf}
                onStop={stop}
                searchOpen={searchOpen}
                onSearch={openSearch}
              />
            ) : agents.length > 0 ? (
              <section
                aria-label={`Conversation with ${agent.name}`}
                {...fileDrop.handlers}
                className={cn(
                  'phone-detail-enter relative min-h-0 min-w-0 flex-1 flex-col panel-room md:flex',
                  // Room for the activity panel at its (resizable) width, or the search panel.
                  activityOpen
                    ? 'lg:mr-[min(var(--activity-width,24rem),calc(100vw-24rem))]'
                    : searchOpen && 'lg:mr-96',
                  mobileConversation ? 'flex' : 'hidden',
                )}
              >
                <header
                  data-phone-top
                  className={cn(
                    phoneTopBar,
                    'flex min-h-11 shrink-0 flex-nowrap items-center gap-x-1 border-border px-4 pb-1.5 pt-[calc(0.375rem+env(safe-area-inset-top))] legacy:border-b md:flex-wrap md:min-h-14 legacy:md:min-h-11 md:gap-x-2 md:gap-y-1.5',
                  )}
                >
                  {isPhone ? (
                    <button
                      type="button"
                      aria-label="Back to chats"
                      title="Back to chats"
                      onClick={() => navigate('/chat')}
                      className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-1 overflow-hidden text-left outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <AgentAvatar
                        initials={agent.initials}
                        avatar={agent.avatar}
                        ready={Boolean(agent.real)}
                        typing={selfTyping}
                        working={busy[agent.channelId]}
                        compaction={compactions[agent.id]}
                      />
                      <span
                        role="heading"
                        aria-level={2}
                        className="min-w-0 truncate text-sm font-semibold"
                        title={agent.name}
                      >
                        {agent.name}
                      </span>
                    </button>
                  ) : (
                    <>
                      <AgentAvatar
                        initials={agent.initials}
                        avatar={agent.avatar}
                        ready={Boolean(agent.real)}
                        typing={selfTyping}
                        working={busy[agent.channelId]}
                        compaction={compactions[agent.id]}
                      />
                      <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-[1_1_9rem]">
                        {discordChannel ? (
                          <>
                            <AgentName name={agent.name} />
                            <AgentExchangeIcon />
                            <DiscordPlaceIcon kind={discordPlace?.kind ?? 'text'} />
                            <span
                              className="min-w-0 truncate text-sm font-semibold"
                              title={discordPlace?.place ?? 'Discord'}
                            >
                              {discordPlace?.place ?? 'Discord'}
                            </span>
                          </>
                        ) : conversationPeer !== 'you' && peer ? (
                          <>
                            <AgentName name={agent.name} />
                            <AgentExchangeIcon />
                            <AgentAvatar
                              initials={peer.name.slice(0, 2).toUpperCase()}
                              avatar={peer.avatar ?? defaultAvatar(peer.id)}
                              ready={Boolean(peer)}
                              working={busy[peerChannel]}
                              typing={peerTyping}
                              compaction={compactions[peer.id]}
                            />
                            <span className="min-w-0 truncate text-sm font-semibold" title={peer.name}>
                              {peer.name}
                            </span>
                          </>
                        ) : (
                          <AgentName name={agent.name} />
                        )}
                      </div>
                    </>
                  )}
                  {isPhone && <AgentExchangeIcon />}
                  <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">
                    {agent.real && (
                      <WaitingWork
                        key={`${agent.id}:waiting`}
                        agentId={agent.id}
                        working={Boolean(busy[agent.channelId])}
                        opener={waitingOpener}
                        onClose={() => setWaitingOpener(null)}
                      />
                    )}
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="agent-dm-conversation"
                        className="hidden whitespace-nowrap text-xs text-muted-foreground md:inline"
                      >
                        Chat with
                      </label>
                      <div className="w-[clamp(5.5rem,34vw,8rem)] md:w-36">
                        <Select
                          id="agent-dm-conversation"
                          ariaLabel="Chat with"
                          value={conversationPeer}
                          onValueChange={value => {
                            if (value === 'load-more')
                              void dmConversations.load(
                                dmConversations.failed ? undefined : (dmConversations.cursor ?? undefined),
                              );
                            else chooseConversation(value);
                          }}
                          options={[
                            { value: 'you', label: 'You' },
                            ...peers.map(peer => ({
                              value: peer.id,
                              label: peer.name === 'You' ? 'You (agent)' : peer.name,
                              icon: <AgentAvatarArt {...(peer.avatar ?? defaultAvatar(peer.id))} size={20} />,
                            })),
                            ...discordPlaces.map(place => ({
                              value: `discord:${place.id}`,
                              label: place.label,
                              icon: <DiscordPlaceIcon kind={place.kind} />,
                            })),
                            ...(discordChannel && !discordPlace
                              ? [{ value: conversationPeer, label: 'Discord', icon: <DiscordPlaceIcon kind="text" /> }]
                              : []),
                            ...(dmConversations.cursor !== null || dmConversations.failed
                              ? [
                                  {
                                    value: 'load-more',
                                    label: dmConversations.busy
                                      ? 'Loading conversations…'
                                      : dmConversations.failed
                                        ? 'Retry conversations'
                                        : 'More conversations…',
                                  },
                                ]
                              : []),
                          ]}
                          triggerClassName="border-transparent bg-foreground/5 enabled:hover:bg-accent legacy:border-input legacy:bg-field legacy:enabled:hover:bg-muted !h-11 !w-full !justify-between !px-3 !text-sm md:!h-7 md:!min-h-0 md:!px-2 md:!text-xs"
                          contentClassName="min-w-52 md:min-w-0"
                          triggerContent={
                            isPhone ? (
                              <>
                                <span className="min-w-0 flex-1 truncate">
                                  {discordChannel ? (discordPlace?.short ?? 'Discord') : (peer?.name ?? 'You')}
                                </span>
                                <svg
                                  aria-hidden="true"
                                  viewBox="0 0 12 12"
                                  className="size-3 shrink-0 text-muted-foreground"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.5"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="m2 4 4 4 4-4" />
                                </svg>
                              </>
                            ) : (
                              <>
                                <span className="flex min-w-0 items-center gap-1">
                                  {discordChannel ? (
                                    <DiscordPlaceIcon kind={discordPlace?.kind ?? 'text'} />
                                  ) : (
                                    peer && <AgentAvatarArt {...(peer.avatar ?? defaultAvatar(peer.id))} size={20} />
                                  )}
                                  <span className="min-w-0 truncate">
                                    {discordChannel ? (discordPlace?.short ?? 'Discord') : (peer?.name ?? 'You')}
                                  </span>
                                </span>
                                <svg
                                  aria-hidden="true"
                                  viewBox="0 0 24 24"
                                  className="size-4 shrink-0 text-muted-foreground"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.7"
                                >
                                  <path d="m6 9 6 6 6-6" />
                                </svg>
                              </>
                            )
                          }
                        />
                      </div>
                    </div>
                    {agent.real && (
                      <MessageSearchButton open={searchOpen} onOpen={openSearch} className="hidden md:inline-flex" />
                    )}
                    {agent.real && (
                      <ChatFilesDialog
                        channelKey={
                          discordChannel
                            ? `discord:${discordChannel}`
                            : peer
                              ? dmFilesKey(agent.id, peer.id)
                              : chatFilesKey(agent.channelId)
                        }
                        title={conversationTitle}
                        className="hidden md:inline-flex"
                        open={filesOpen}
                        onOpenChange={setFilesOpen}
                        returnFocus={() => filesOpener.current}
                      />
                    )}
                    {agent.real && (
                      <ConversationMoreMenu
                        conversation={conversationTitle}
                        onSearch={openSearch}
                        onFiles={opener => {
                          filesOpener.current = opener;
                          setFilesOpen(true);
                        }}
                        agentId={agent.id}
                        working={Boolean(busy[agent.channelId])}
                        onWaiting={setWaitingOpener}
                        className="border-0 md:hidden"
                      />
                    )}
                    <AgentActivityPanel
                      agent={agent}
                      entries={activity[agent.id] ?? []}
                      open={activityOpen}
                      onOpenChange={open => {
                        if (open) setSearchOpen(false);
                        setActivityOpen(open);
                      }}
                      history={activityHistory}
                      loadActivity={loadActivity}
                      loadHelper={loadHelper}
                      expandActivity={expandActivity}
                      retryActivity={retryActivity}
                      requestError={errors[agent.channelId]}
                      compaction={compactions[agent.id]}
                    />
                  </div>
                </header>
                {legacy && <AgentTodos key={agent.id} todos={agent.real?.todos ?? []} />}

                <ScrollArea
                  key={`${agent.id}:${conversationPeer}`}
                  viewportRef={scrollRef}
                  label="Chat history"
                  onScroll={conversationPeer === 'you' ? history.onScroll : undefined}
                  overlay={
                    conversationPeer === 'you' && (
                      <JumpToLatest viewport={scrollRef} newest={timeline.at(-1)?.id} onJump={history.toLatest} />
                    )
                  }
                  // Keyed per conversation: switching settles the new one in.
                  className="chat-fade min-h-0 flex-1"
                >
                  {conversationPeer === 'you' ? (
                    <>
                      {!historyReady[agent.channelId] && !historyFailed[agent.channelId] && <ChatSkeleton />}
                      {historyFailed[agent.channelId] ? (
                        <div className="px-5 pt-3 text-center">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={historyLoading[agent.channelId]}
                            onClick={() => void loadHistory(agent, Boolean(historyReady[agent.channelId]))}
                          >
                            Retry loading messages
                          </Button>
                        </div>
                      ) : (
                        historyReady[agent.channelId] && (
                          <>
                            {/* Older messages load as the reader nears the top; this stays for keyboard users. */}
                            {historyCursor[agent.channelId] != null && (
                              <button
                                type="button"
                                disabled={historyLoading[agent.channelId]}
                                onClick={history.loadOlder}
                                className="sr-only focus:not-sr-only focus:mx-auto focus:mt-3 focus:block focus:rounded-md focus:px-3 focus:py-1 focus:text-xs focus:ring-2 focus:ring-ring"
                              >
                                Load earlier messages
                              </button>
                            )}
                            {/* Always present while more exists above, so starting a load never shifts the view. */}
                            {(historyCursor[agent.channelId] != null ||
                              historyLoading[agent.channelId] ||
                              history.olderHidden) && <EdgeSkeleton label="Loading earlier messages…" />}
                          </>
                        )
                      )}
                      {(inbox.failed || inbox.cursor !== null) && (
                        <div className="px-5 pt-3 text-center">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={inbox.busy}
                            onClick={() => void inbox.load(inbox.failed ? undefined : (inbox.cursor ?? undefined))}
                          >
                            {inbox.failed ? 'Retry agent messages' : 'Earlier agent messages'}
                          </Button>
                        </div>
                      )}
                      {historyReady[agent.channelId] && (
                        <TicketScope organization={organizations.find(org => org.id === agent.real?.organizationId)}>
                          <ConversationMessages
                            reactionChannel={agent.channelId}
                            messages={history.visible}
                            time={agent.time}
                            agentName={agent.name}
                            notices={inbox.messages.filter(
                              notice =>
                                (!history.olderHidden || notice.timestamp >= (history.visible[0]?.timestamp ?? 0)) &&
                                (!history.newerHidden ||
                                  notice.timestamp <= (history.visible.at(-1)?.timestamp ?? Infinity)),
                            )}
                            onViewDm={notice => chooseConversation(notice.senderId)}
                            conversation={messages}
                            onChoose={
                              agent.real?.paused
                                ? undefined
                                : (question, choice) => {
                                    history.toLatest();
                                    smoothFollow();
                                    return choose(agent, question, choice);
                                  }
                            }
                            onReply={message => {
                              setReplyTargets(current => ({ ...current, [agent.channelId]: message }));
                              requestAnimationFrame(() => inputRef.current?.focus());
                            }}
                          />
                        </TicketScope>
                      )}
                      {history.newerHidden && <EdgeSkeleton label="Loading newer messages…" />}
                    </>
                  ) : discordChannel && agent.real ? (
                    <DiscordTranscript
                      key={`${agent.id}:${discordChannel}`}
                      agentId={agent.id}
                      channelId={discordChannel}
                      agentName={agent.name}
                      agentAvatar={agent.avatar ?? defaultAvatar(agent.id)}
                      avatarOf={id => agents.find(item => item.id === id)?.avatar}
                      ownerName={organizations.find(org => org.id === agent.real?.organizationId)?.ownerName}
                      viewport={scrollRef}
                    />
                  ) : peer ? (
                    <AgentDmTranscript
                      key={`${agent.id}:${peer.id}`}
                      agentId={agent.id}
                      peerId={peer.id}
                      bubbleView={{
                        agentName: agent.name,
                        peerName: peer.name,
                        agentAvatar: agent.avatar ?? defaultAvatar(agent.id),
                        peerAvatar: peer.avatar ?? defaultAvatar(peer.id),
                        viewport: scrollRef,
                      }}
                    />
                  ) : (
                    <p className="p-5 text-sm text-muted-foreground">This agent is no longer available.</p>
                  )}
                </ScrollArea>

                {conversationPeer === 'you' && agent.real?.paused ? (
                  // Imported and not yet reviewed (docs/agent-export.md): nothing can be sent until it is resumed.
                  <div
                    role="status"
                    className="mx-auto flex w-full max-w-4xl shrink-0 flex-wrap items-center justify-center gap-3 border-border px-5 legacy:border-t pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 text-sm text-muted-foreground sm:py-3"
                  >
                    <span>{agent.name} is paused until you review its settings and resume it.</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => navigate(agentPath(agent.id))}>
                      Review settings
                    </Button>
                  </div>
                ) : conversationPeer === 'you' ? (
                  <div className="mx-auto w-full max-w-4xl shrink-0 pl-[calc(1.5rem+env(safe-area-inset-left))] pr-[calc(1.5rem+env(safe-area-inset-right))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 sm:px-5 sm:pb-3">
                    <div className="w-full">
                      <div className="mb-1 flex h-5 min-w-0 items-center px-2">
                        <AgentTypingStatus
                          name={agent.name}
                          agentId={agent.id}
                          typing={selfTyping}
                          working={busy[agent.channelId]}
                          compaction={compactions[agent.id]}
                          connected={eventsConnected}
                          activity={activity[agent.id]}
                        />
                      </div>
                      {agent.real && (
                        <ComposerStrips
                          key={`${agent.id}:strips`}
                          agentId={agent.id}
                          todos={(!legacy && agent.real.todos) || NO_TODOS}
                          activity={activity[agent.id]}
                          working={Boolean(busy[agent.channelId])}
                        />
                      )}
                      <ChatComposer
                        key={agent.id}
                        name={agent.name}
                        draft={draft}
                        onChange={text => setDraft(agent.channelId, text)}
                        onSend={sendMessage}
                        busy={busy[agent.channelId]}
                        onStop={() => stop(agent.channelId)}
                        disabled={
                          historyLoading[agent.channelId] || (Boolean(agent.real) && !historyReady[agent.channelId])
                        }
                        inputRef={inputRef}
                        attachments={agent.real ? attachments : undefined}
                        reply={
                          replyTargets[agent.channelId]
                            ? {
                                author: replyTargets[agent.channelId].author === 'user' ? 'You' : agent.name,
                                text: replyExcerpt(
                                  messagePreview(
                                    replyTargets[agent.channelId].text,
                                    replyTargets[agent.channelId].files,
                                  ),
                                ),
                              }
                            : undefined
                        }
                        onCancelReply={() => {
                          setReplyTargets(current => {
                            const next = { ...current };
                            delete next[agent.channelId];
                            return next;
                          });
                          inputRef.current?.focus();
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div
                    aria-label="Agent conversation status"
                    className="shrink-0 border-border px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:py-3 legacy:border-t"
                  >
                    {discordChannel ? (
                      <p className="text-center text-xs text-muted-foreground">
                        Discord · read-only here; {agent.name} posts through its bot
                      </p>
                    ) : selfTyping || peerTyping ? (
                      <div className="flex min-h-5 items-center gap-3">
                        <div className="flex min-w-0 flex-1">
                          <AgentTypingStatus name={agent.name} typing={selfTyping} />
                        </div>
                        <div className="flex min-w-0 flex-1 justify-end">
                          <AgentTypingStatus name={peer?.name ?? 'Agent'} typing={peerTyping} />
                        </div>
                      </div>
                    ) : (
                      <p className="text-center text-xs text-muted-foreground">
                        Agent-to-agent conversation · messages are sent by the agents
                      </p>
                    )}
                  </div>
                )}
                {fileDrop.overlay}
              </section>
            ) : (
              <section aria-label="No agent selected" className="hidden min-w-0 flex-1 md:flex">
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia>
                      <ChatIcon />
                    </EmptyMedia>
                    <EmptyTitle>No conversation open</EmptyTitle>
                    <EmptyDescription>Select or create an agent to start chatting.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </section>
            )}
          </Tabs.Content>

          <Tabs.Content value="dashboard" className="tab-enter min-h-0 flex-1 outline-none data-[state=active]:flex">
            {activeTab === 'dashboard' && (
              <Suspense fallback={loading}>
                <Dashboard />
              </Suspense>
            )}
          </Tabs.Content>

          <Tabs.Content value="computers" className="tab-enter min-h-0 flex-1 outline-none data-[state=active]:flex">
            {activeTab === 'computers' && (
              <Suspense fallback={loading}>
                <ComputersPanel
                  agentState={agentState}
                  viewingId={route.kind === 'computer' ? (route.computerId ?? null) : null}
                  viewerView={route.computerView ?? 'desktop'}
                  terminalId={route.terminalId ?? null}
                  dialog={
                    route.kind === 'computer-new'
                      ? 'new'
                      : route.kind === 'computer-delete'
                        ? 'delete'
                        : route.kind === 'computer-settings'
                          ? 'settings'
                          : null
                  }
                  deleteId={route.kind === 'computer-delete' ? (route.computerId ?? null) : null}
                  settingsId={route.kind === 'computer-settings' ? (route.computerId ?? null) : null}
                  onOpen={id => navigate(computerPath(id))}
                  onNavigate={navigate}
                  onBack={() => navigate('/computers')}
                />
              </Suspense>
            )}
          </Tabs.Content>
          <Tabs.Content value="tickets" className="tab-enter min-h-0 flex-1 outline-none data-[state=active]:flex">
            {activeTab === 'tickets' && (
              <Suspense fallback={loading}>
                <TicketsPanel
                  route={route}
                  organization={ticketOrganization}
                  agents={agents.filter(item => item.real?.organizationId === ticketOrganization?.id)}
                  working={new Set(agents.filter(item => busy[item.channelId]).map(item => item.id))}
                  onNavigate={path => leave(() => navigate(path))}
                />
              </Suspense>
            )}
          </Tabs.Content>
          <Tabs.Content
            value="organization"
            className="tab-enter min-h-0 flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none md:pb-0"
          >
            {activeTab === 'organization' && (
              <Suspense fallback={loading}>
                <OrganizationPage onNavigate={path => leave(() => navigate(path))} />
              </Suspense>
            )}
          </Tabs.Content>
          {/* Global settings: opened from the gear at the top right, so no tab names this panel. */}
          <Tabs.Content
            value="settings"
            forceMount
            role="region"
            aria-labelledby={undefined}
            aria-label="Settings"
            className="tab-enter min-h-0 flex-1 overflow-hidden outline-none data-[state=active]:flex data-[state=active]:flex-col data-[state=inactive]:hidden"
          >
            {/* Settings stays mounted after its first visit so endpoint edits survive switching tabs. */}
            <Suspense fallback={loading}>
              {(settingsSeen || activeTab === 'settings') && <Settings route={route} onNavigate={navigate} />}
            </Suspense>
          </Tabs.Content>
        </div>
        {beside && sidebarSlot && createPortal(chatList, sidebarSlot)}
      </Tabs.Root>

      {/* New messages elsewhere: a toast at the top that opens them (docs/notifications.md#toasts). */}
      <MessageToasts agents={allAgents} onNavigate={path => navigate(path)} />
      {/* Agents' settings, creation and deletion open over Chat (docs/chat-and-groups.md). */}
      <AgentSettingsDialog
        agent={route.agentId ? agents.find(item => item.id === route.agentId) : undefined}
        route={route}
        wide={!isPhone}
        onClose={() => leave(() => navigate(route.agentId ? chatAgentPath(route.agentId) : '/chat'))}
        editor={{ onNavigate: navigate, onSave: editAvatar, onModelSaved: applyAgent, onUnsavedChange: setUnsaved }}
      />
      <AgentFormDialogs
        agents={agents}
        route={route}
        // Back where it was opened from: the chat list, or the agent's settings (its Delete button).
        onClose={() =>
          navigate(
            typeof location.state?.returnTo === 'string' && location.state.returnTo.startsWith('/')
              ? location.state.returnTo
              : route.agentId
                ? agentPath(route.agentId)
                : '/chat',
          )
        }
        onCreated={real => {
          addAgent(real);
          navigate(chatAgentPath(real.id));
        }}
        onDelete={async (target, confirmation) => {
          await deleteAgent(target, confirmation);
          setReplyTargets(current => {
            const next = { ...current };
            delete next[target.channelId];
            return next;
          });
          setActivityOpen(false);
        }}
        onDeleted={() => {
          focusChatsAfterDelete.current = true;
          navigate('/chat');
        }}
      />
      <Portal
        open={portalOpen}
        onOpenChange={setPortalOpen}
        agents={agents}
        busy={busy}
        onNavigate={path => navigate(path)}
        onStop={stop}
      />
      <PortalWindows agentState={agentState} onNavigate={path => navigate(path)} />
      <MessageSearchPanel
        open={searchOpen && canSearch}
        onOpenChange={setSearchOpen}
        conversation={searchConversation}
        people={searchPeople}
        everyone={agents.filter(item => item.real).map(person)}
        focusRequest={searchFocus}
        returnFocus={() => searchOpener.current}
        onJump={jumpTo}
      />
      <ConfirmDialog
        open={pendingLeave !== null}
        onOpenChange={open => {
          if (!open) {
            setPendingLeave(null);
            pendingTabPath.current = '';
          }
        }}
        title="Discard unsaved changes?"
        confirmLabel="Discard and leave"
        busyLabel="Leaving…"
        onConfirm={async () => {
          pendingLeave?.();
        }}
        description={
          <>
            You have not saved your changes to <strong className="text-foreground">{unsaved.join(', ')}</strong>.
            Leaving this page discards them.
          </>
        }
      />
      {appUpdate.needRefresh && (
        <aside
          aria-label="Application update"
          className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border px-5 py-3 text-sm max-md:pb-[calc(5rem+env(safe-area-inset-bottom))]"
        >
          <p className="mr-auto">An update is ready.</p>
          <Button size="sm" onClick={() => void appUpdate.update()}>
            Reload
          </Button>
          <Button variant="outline" size="sm" onClick={appUpdate.dismiss}>
            Later
          </Button>
        </aside>
      )}
    </main>
  );
}
