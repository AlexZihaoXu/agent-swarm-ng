import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { JumpToLatest } from '@/components/jump-to-latest';
import { useMessageWindow } from '@/lib/use-message-window';
import { useStickToBottom } from '@/lib/use-stick-to-bottom';
import { useMessageJump } from '@/lib/message-jump';
import { ChatSkeleton, EdgeSkeleton } from '@/components/ui/skeleton';
import { ChatComposer } from '@/components/chat-composer';
import { GroupEditor } from '@/components/group-editor';
import { DeleteGroupForm } from '@/components/delete-group-form';
import { GroupMessages } from '@/components/group-messages';
import { MobileConversationBreadcrumb } from '@/components/mobile-conversation-breadcrumb';
import { AgentTypingStatus } from '@/components/agent-typing-status';
import {
  GroupNotFoundError,
  groupQuery,
  mergeGroupMessages,
  useGroupMessages,
  type GroupMessage,
  type GroupPage,
} from '@/use-groups';
import { phoneTopBar } from '@/lib/styles';
import { cn } from '@/lib/utils';
import { randomUuid } from '@/lib/random-uuid';
import { replyExcerpt } from '@/lib/reply-preview';
import { chatGroupPath } from '@/lib/dashboard-location';
import { ChatFilesDialog } from '@/components/chat-files-dialog';
import { ConversationMoreMenu, MessageSearchButton } from '@/components/message-search';
import { groupFilesKey, messagePreview } from '@/lib/chat-files';
import { useAttachments } from '@/lib/use-attachments';
import { useFileDrop } from '@/components/file-drop-zone';
import { useSignedIn } from '@/lib/auth';
import { humanName } from '@/lib/people';
import { useOrganizations } from '@/lib/organizations';
import { TicketScope } from '@/components/ticket-refs';

export function GroupConversation({
  groupId,
  modal,
  returnTo,
  onNavigate,
  mobile,
  onBack,
  draft,
  onDraft,
  typingIn,
  busy,
  runOf,
  onStop,
  searchOpen,
  onSearch,
}: {
  groupId: string;
  modal: 'edit' | 'delete' | null;
  returnTo: string;
  onNavigate: (path: string, options?: { replace?: boolean; state?: unknown }) => void;
  mobile: boolean;
  onBack: () => void;
  draft: string;
  onDraft: (text: string) => void;
  typingIn: (channelId: string, destination: string) => boolean;
  busy: Record<string, boolean>;
  runOf: (channelId: string) => { clientMessageId: string } | undefined;
  onStop: (channelId: string) => void;
  /** Message search (docs/chat-and-groups.md#search): its panel docks beside the conversation. */
  searchOpen: boolean;
  onSearch: (opener: HTMLElement) => void;
}) {
  const { name: me } = useSignedIn();
  const { organizations } = useOrganizations();
  const client = useQueryClient();
  const group = useQuery(groupQuery(groupId));
  // Said once: it clears the group's cached data, so while this is still on screen the group is asked for (and missing)
  // again, and saying so each time would loop and hold up the way out.
  const reportedMissing = useRef(false);
  useEffect(() => {
    if (!(group.error instanceof GroupNotFoundError) || reportedMissing.current) return;
    reportedMissing.current = true;
    window.dispatchEvent(new CustomEvent('swarm-group-deleted', { detail: groupId }));
  }, [group.error, groupId]);
  const history = useGroupMessages(groupId);
  const messages = history.data?.messages ?? [];
  const [sending, setSending] = useState(false),
    [loadingOlder, setLoadingOlder] = useState(false),
    [error, setError] = useState('');
  const [replyTo, setReplyTo] = useState<GroupMessage | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const filesOpener = useRef<HTMLElement | null>(null);
  const attachments = useAttachments(groupFilesKey(groupId));
  // Files dropped anywhere on the conversation attach, not only on the input bar.
  const fileDrop = useFileDrop(attachments);
  const viewport = useRef<HTMLDivElement>(null);
  const loadOlder = () => {
    setLoadingOlder(true);
    setError('');
    void history
      .older()
      .catch(() => setError('Could not load earlier messages.'))
      .finally(() => setLoadingOlder(false));
  };
  // Long histories render a bounded window that follows the reader; older pages load near the top.
  const window_ = useMessageWindow({
    items: messages,
    idOf: (message: GroupMessage) => message.id,
    viewport,
    canLoadOlder: history.data?.nextCursor != null && !loadingOlder && !history.isFetching,
    loadOlder,
    reset: groupId,
  });
  // A search result's Jump into this group.
  useMessageJump(`group:${groupId}`, history.isSuccess, messageId => {
    setError('');
    void history.around(messageId).then(found => {
      if (found) window_.reveal(messageId);
      else setError('Couldn’t open that message: it may have been deleted, or it is too far back to load.');
    });
  });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const previous = useRef({ first: '', last: '', height: 0 });
  // Images and previews that load late, and new messages, stay in view while the reader is at the bottom.
  const { follow } = useStickToBottom(viewport, groupId);
  const nearBottom = useRef(true);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const submission = useRef<{ id: string; text: string; replyToId?: string; files: string } | null>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const first = messages[0]?.id ?? '',
      last = messages.at(-1)?.id ?? '';
    const before = previous.current;
    // Older pages keep the reader's place through useMessageWindow's anchor, not a height delta here.
    if (before.first && before.first !== first && before.last === last) {
      /* anchored by useMessageWindow */
    } else if (!before.last || nearBottom.current) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
    previous.current = { first, last, height: element.scrollHeight };
  }, [messages.length, mobile]);
  const send = async () => {
    const text = draft.trim();
    const fileIds = attachments.ids;
    if (sending || (!text && !fileIds.length) || attachments.uploading) return;
    setSending(true);
    setError('');
    const replyToId = replyTo?.id;
    // A retry of the same message keeps its id, so the server does not post it twice.
    if (
      submission.current?.text !== text ||
      submission.current.replyToId !== replyToId ||
      submission.current.files !== fileIds.join()
    )
      submission.current = { id: randomUuid(), text, replyToId, files: fileIds.join() };
    try {
      const { data, error } = await api.POST('/api/groups/{id}/messages', {
        params: { path: { id: groupId } },
        body: {
          message: text,
          clientMessageId: submission.current!.id,
          replyToMessageId: replyToId,
          ...(fileIds.length ? { fileIds } : {}),
        },
      });
      if (!data || error)
        throw new Error(error?.message ?? 'Could not confirm delivery. Reload history before retrying.');
      client.setQueryData<GroupPage>(['group-messages', groupId], old => ({
        messages: mergeGroupMessages(old?.messages ?? [], [data.message]),
        nextCursor: old?.nextCursor ?? null,
      }));
      void client.invalidateQueries({ queryKey: ['groups'] });
      if (draftRef.current.trim() === text) onDraft('');
      attachments.clear();
      setReplyTo(current => (current?.id === replyToId ? null : current));
      submission.current = null;
      // Your own message always shows, even when you had scrolled back.
      nearBottom.current = true;
      follow(0);
      window_.toLatest();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not send the message.');
    } finally {
      setSending(false);
    }
  };
  const name = group.data?.name ?? 'group';
  // Members whose current run was started by a message in this group (not their private chat or another group).
  const messageIds = new Set(messages.map(message => message.id));
  const working = (group.data?.members ?? []).filter(
    member => busy[member.channelId] && messageIds.has(runOf(member.channelId)?.clientMessageId ?? ''),
  );
  return (
    <section
      aria-label={`Group conversation: ${name}`}
      {...fileDrop.handlers}
      className={cn(
        'phone-detail-enter relative min-h-0 min-w-0 flex-1 flex-col panel-room md:flex',
        searchOpen && 'lg:mr-96',
        mobile ? 'flex' : 'hidden',
      )}
    >
      <header
        data-phone-top
        className={cn(
          phoneTopBar,
          'flex min-h-11 shrink-0 items-center gap-2 border-border px-4 pb-1.5 pt-[calc(0.375rem+env(safe-area-inset-top))] md:gap-1 md:pt-1.5 md:min-h-14 legacy:md:min-h-11 legacy:border-b legacy:md:gap-3',
        )}
      >
        <div className="min-w-0 flex-1 md:hidden">
          <MobileConversationBreadcrumb parent="Chats" current={name} onBack={onBack} />
          <p className="truncate px-2 text-[11px] text-muted-foreground">
            You{group.data?.members.map(member => `, ${member.name}`).join('')}
          </p>
        </div>
        <span aria-hidden="true" className="hidden text-xl text-muted-foreground md:mr-1.5 md:inline legacy:md:mr-0">
          #
        </span>
        <div className="hidden min-w-0 flex-1 md:block">
          <h2 className="truncate text-sm font-semibold">{name}</h2>
          <p className="truncate text-[11px] text-muted-foreground">
            You{group.data?.members.map(member => `, ${member.name}`).join('')}
          </p>
        </div>
        {group.data && (
          <>
            <GroupEditor
              group={group.data}
              open={modal === 'edit'}
              onOpenChange={open =>
                onNavigate(
                  open ? `${chatGroupPath(groupId)}/edit` : returnTo,
                  open ? { state: { returnTo: chatGroupPath(groupId) } } : undefined,
                )
              }
              onSaved={() => onNavigate(returnTo)}
              onDelete={() => onNavigate(`${chatGroupPath(groupId)}/delete`, { state: { returnTo } })}
            >
              <Button
                size="sm"
                variant="tool"
                aria-label="Edit group chat"
                title="Edit group"
                className="size-11 shrink-0 p-0 md:size-8 legacy:md:h-9 legacy:md:w-auto legacy:md:px-3"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  className="size-4 legacy:md:hidden"
                >
                  <path d="m15 5 4 4M5 15 16 4a2.8 2.8 0 0 1 4 4L9 19l-5 1z" />
                </svg>
                <span className="hidden legacy:md:inline">Edit group</span>
              </Button>
            </GroupEditor>
            <MessageSearchButton
              open={searchOpen}
              onOpen={onSearch}
              className="hidden shrink-0 md:inline-flex legacy:border legacy:md:size-9"
            />
            <ChatFilesDialog
              channelKey={groupFilesKey(groupId)}
              title={name}
              className="hidden shrink-0 md:inline-flex legacy:border legacy:md:size-9"
              open={filesOpen}
              onOpenChange={setFilesOpen}
              returnFocus={() => filesOpener.current}
            />
            <ConversationMoreMenu
              conversation={name}
              onSearch={onSearch}
              onFiles={opener => {
                filesOpener.current = opener;
                setFilesOpen(true);
              }}
              className="md:hidden"
            />
            <DeleteGroupForm
              group={group.data}
              open={modal === 'delete'}
              onOpenChange={open =>
                onNavigate(
                  open ? `${chatGroupPath(groupId)}/delete` : returnTo,
                  open ? { state: { returnTo } } : undefined,
                )
              }
              onDeleted={() => onNavigate('/chat', { replace: true })}
            />
          </>
        )}
      </header>
      <ScrollArea
        viewportRef={viewport}
        label="Group chat history"
        overlay={<JumpToLatest viewport={viewport} newest={messages.at(-1)?.id} onJump={window_.toLatest} />}
        className="chat-fade min-h-0 flex-1"
        onScroll={() => {
          const element = viewport.current;
          if (element) nearBottom.current = element.scrollHeight - element.clientHeight - element.scrollTop < 80;
          window_.onScroll();
        }}
      >
        {history.isPending && <ChatSkeleton />}
        {(history.isError || group.isError) && (
          <div className="p-3 text-center">
            <Button
              variant="outline"
              size="sm"
              disabled={history.isFetching}
              onClick={() => void (group.isError ? group.refetch() : history.refetch())}
            >
              Retry loading chat
            </Button>
          </div>
        )}
        {/* Older messages load as the reader nears the top; this stays for keyboard users. */}
        {history.data?.nextCursor != null && (
          <button
            type="button"
            disabled={loadingOlder}
            onClick={window_.loadOlder}
            className="sr-only focus:not-sr-only focus:mx-auto focus:mt-3 focus:block focus:rounded-md focus:px-3 focus:py-1 focus:text-xs focus:ring-2 focus:ring-ring"
          >
            Load earlier messages
          </button>
        )}
        {/* Always present while more exists above, so starting a load never shifts the view. */}
        {(history.data?.nextCursor != null || loadingOlder || window_.olderHidden) && (
          <EdgeSkeleton label="Loading earlier messages…" />
        )}
        <TicketScope organization={organizations.find(org => org.id === group.data?.organizationId)}>
          <GroupMessages
            messages={window_.visible}
            members={group.data?.members ?? []}
            onReply={message => {
              setReplyTo(message);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          />
        </TicketScope>
        {window_.newerHidden && <EdgeSkeleton label="Loading newer messages…" />}
        {history.isSuccess && !messages.length && (
          <p className="p-6 text-center text-sm text-muted-foreground">Start a conversation with this group.</p>
        )}
      </ScrollArea>
      <div className="mx-auto w-full max-w-4xl shrink-0 pl-[calc(1.5rem+env(safe-area-inset-left))] pr-[calc(1.5rem+env(safe-area-inset-right))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 sm:px-5 sm:pb-3">
        {error && (
          <p role="alert" className="mb-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="mb-1 flex min-h-5 flex-wrap items-center gap-x-3 px-2">
          {group.data?.members
            .filter(member => typingIn(member.channelId, `group:${groupId}`))
            .map(member => (
              <AgentTypingStatus key={member.id} name={member.name} typing />
            ))}
          {working.length > 0 && (
            <span role="status" className="text-xs text-muted-foreground">
              {working.map(member => member.name).join(', ')} {working.length === 1 ? 'is' : 'are'} working…
            </span>
          )}
        </div>
        <ChatComposer
          name={name}
          draft={draft}
          onChange={onDraft}
          onSend={() => void send()}
          busy={working.length > 0}
          onStop={() => working.forEach(member => onStop(member.channelId))}
          disabled={sending || !group.data || !history.data}
          inputRef={inputRef}
          attachments={attachments}
          reply={
            replyTo
              ? {
                  author: replyTo.role === 'user' ? humanName(replyTo.authorName, me) : replyTo.authorName,
                  text: replyExcerpt(messagePreview(replyTo.text, replyTo.files)),
                }
              : undefined
          }
          onCancelReply={() => {
            setReplyTo(null);
            inputRef.current?.focus();
          }}
        />
      </div>
      {fileDrop.overlay}
    </section>
  );
}
