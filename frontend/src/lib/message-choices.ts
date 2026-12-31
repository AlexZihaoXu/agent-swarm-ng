import type { ChatMessage } from '@/chat-types';

export type ChoiceState = { open: boolean; chosen?: string };
/**
 * Each question's buttons (docs/message-replies.md#questions-with-buttons), from the whole loaded conversation: the
 * next human message or question closes one; it was answered by a tap when that message replies to it with a label.
 * The backend decides the same way when a tap arrives.
 */
export function choiceStates(messages: ChatMessage[]) {
  const states = new Map<string, ChoiceState>();
  let closer: ChatMessage | undefined;
  for (const message of [...messages].reverse()) {
    if (message.choices?.length)
      states.set(message.id, {
        open: !closer,
        chosen:
          closer?.author === 'user' && closer.replyTo?.id === message.id && message.choices.includes(closer.text)
            ? closer.text
            : undefined,
      });
    if (message.author === 'user' || message.choices?.length) closer = message;
  }
  return states;
}
