import { clockTime } from '@/lib/format-time';
import { Fragment } from 'react';
import { AgentAvatarArt } from '@/components/agent-avatar-art';
import { MessageMarkdown } from '@/components/message-markdown';
import { defaultAvatar } from '@/lib/agent-avatar';
import { continuesGroup } from '@/lib/group-message-layout';
import { cn } from '@/lib/utils';
import { MessageReactions, useMessageReactions, ReactionLoadError } from '@/components/message-reactions';
import { MessageReply } from '@/components/message-reply';
import { MessageFiles } from '@/components/message-files';
import type { GroupChat, GroupMessage } from '@/use-groups';
import { useSignedIn } from '@/lib/auth';
import { humanName } from '@/lib/people';

const clock = clockTime;
/** What the transcript shows: a group message, or another multi-author chat mapped onto one (Discord). */
export type ShownMessage = Pick<
  GroupMessage,
  'id' | 'groupId' | 'role' | 'authorId' | 'authorName' | 'authorAvatar' | 'text' | 'timestamp' | 'files'
> & {
  replyTo?: { role: string; authorName: string; text: string } | null;
  /** Shown small after the text: "edited", "deleted", attachments not opened. */
  note?: string;
};
// Kibo scroll-area-layout-3, adapted to the requested adjacent-author blocks and time gutter.
export function GroupMessages<M extends ShownMessage>({
  messages,
  members,
  onReply,
  reactions: withReactions = true,
}: {
  messages: M[];
  members: GroupChat['members'];
  onReply?: (message: M) => void;
  /** Platform reactions exist only for the platform's own chats. */
  reactions?: boolean;
}) {
  const { name: me } = useSignedIn();
  const channelId = withReactions && messages.length ? `group:${messages[0].groupId}` : undefined;
  const reactions = useMessageReactions(
    channelId,
    messages.map(message => message.id),
  );
  return (
    <ol
      aria-label="Messages"
      aria-live="polite"
      aria-relevant="additions"
      className="mx-auto max-w-4xl py-5 legacy:py-3"
    >
      {reactions.isError && (
        <li>
          <ReactionLoadError failed retry={() => void reactions.refetch()} />
        </li>
      )}
      {messages.map((message, index) => {
        const previous = messages[index - 1];
        const continued = continuesGroup(previous, message);
        const human = message.role === 'user';
        const hasFiles = Boolean(message.files?.length);
        // Files sit below the text bubble as their own blocks; a message of only files has no text bubble.
        const hasText = Boolean(message.text.trim() || message.replyTo || message.note);
        const date = new Date(message.timestamp);
        const newDay = !previous || new Date(previous.timestamp).toDateString() !== date.toDateString();
        const avatar =
          members.find(member => member.id === message.authorId)?.avatar ??
          message.authorAvatar ??
          defaultAvatar(message.authorId ?? message.id);
        const time = (
          <time
            dateTime={date.toISOString()}
            title={date.toLocaleString()}
            className="mt-1 block text-right text-[10px] leading-none opacity-75 md:hidden legacy:opacity-60"
          >
            {clock(message.timestamp)}
          </time>
        );
        const textClass = cn(
          'w-fit max-w-full min-w-0 whitespace-pre-wrap text-sm leading-5 [overflow-wrap:anywhere]',
          human
            ? 'ao-raised rounded-2xl bg-bubble-own px-3.5 py-2 text-bubble-own-foreground'
            : // Phones show it as a bubble; wider screens as plain lines.
              'max-md:ao-raised rounded-2xl bg-bubble-agent px-3.5 py-2 md:rounded-md md:bg-transparent md:px-0 md:py-0.5',
        );
        const textBody = (
          <>
            {message.replyTo && (
              <div className="mb-1">
                <MessageReply
                  author={
                    message.replyTo.role === 'user'
                      ? humanName(message.replyTo.authorName, me)
                      : message.replyTo.authorName
                  }
                  text={message.replyTo.text}
                />
              </div>
            )}
            {message.text.trim() && <MessageMarkdown text={message.text} />}
            {message.note && <p className="mt-0.5 text-[11px] opacity-70">{message.note}</p>}
          </>
        );
        const target = cn(
          'message-context-target min-w-0 max-w-[90%] rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          human ? 'md:max-w-[75%]' : 'md:max-w-full',
        );
        // The message element: the text bubble itself, or (with files) a column of the bubble and file blocks.
        const content = hasFiles ? (
          <div
            tabIndex={channelId ? 0 : undefined}
            className={cn(target, 'flex w-full flex-col gap-1.5', human ? 'items-end' : 'items-start')}
          >
            {hasText && <div className={textClass}>{textBody}</div>}
            <MessageFiles files={message.files!} align={human ? 'end' : 'start'} />
            {time}
          </div>
        ) : (
          <div tabIndex={channelId ? 0 : undefined} className={cn(target, textClass, human && 'md:max-w-[75%]')}>
            {textBody}
            {time}
          </div>
        );
        return (
          <Fragment key={message.id}>
            {newDay && (
              <li className="mx-5 my-4 flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                <time dateTime={date.toISOString()}>
                  {date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                </time>
                <span className="h-px flex-1 bg-border" />
              </li>
            )}
            <li
              data-message-id={message.id}
              data-window-id={message.id}
              data-grouped={continued || undefined}
              className={cn(
                'group relative grid grid-cols-[2.25rem_minmax(0,1fr)] px-2 py-0.5 md:grid-cols-[3rem_minmax(0,1fr)] md:px-3',
                !continued && 'mt-3 pt-1.5',
              )}
            >
              <div className="relative flex justify-center pt-0.5">
                {!continued && !human && (
                  <span className="md:group-hover:opacity-0 md:group-focus-within:opacity-0">
                    <AgentAvatarArt {...avatar} size={32} />
                  </span>
                )}
                <time
                  dateTime={date.toISOString()}
                  title={date.toLocaleString()}
                  className="absolute inset-x-0 top-1.5 hidden text-center text-[10px] leading-5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 md:block"
                >
                  {clock(message.timestamp)}
                </time>
              </div>
              <div className={cn('min-w-0 pr-3', human && 'flex flex-col items-end')}>
                {!continued && (
                  <div className={cn('mb-0.5 flex max-w-full items-baseline gap-2', human && 'max-md:hidden')}>
                    <span className="truncate text-sm font-semibold">
                      {human ? humanName(message.authorName, me) : message.authorName}
                    </span>
                    <time
                      dateTime={date.toISOString()}
                      title={date.toLocaleString()}
                      className="hidden shrink-0 text-[11px] text-muted-foreground md:inline"
                    >
                      {clock(message.timestamp)}
                    </time>
                  </div>
                )}
                {continued && (
                  <span className="sr-only">{human ? humanName(message.authorName, me) : message.authorName}: </span>
                )}
                {channelId ? (
                  <MessageReactions
                    channelId={channelId}
                    messageId={message.id}
                    reactions={reactions.data?.[message.id]}
                    onReply={onReply ? () => onReply(message) : undefined}
                    text={message.text}
                  >
                    {content}
                  </MessageReactions>
                ) : (
                  content
                )}
              </div>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
