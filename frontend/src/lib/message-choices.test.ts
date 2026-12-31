import { expect, it } from 'vitest';
import type { ChatMessage } from '@/chat-types';
import { choiceStates } from './message-choices';

const ask = (id: string): ChatMessage => ({ id, author: 'agent', text: 'Which?', choices: ['Red', 'Blue'] });
const say = (id: string, text: string, replyTo?: string): ChatMessage => ({
  id,
  author: 'user',
  text,
  replyTo: replyTo ? { id: replyTo, role: 'assistant', text: 'Which?' } : null,
});

it('leaves only the newest unanswered question open, and marks the tapped answer', () => {
  const note: ChatMessage = { id: 'n', author: 'agent', text: 'Backup finished.' };
  expect(choiceStates([say('u', 'Hi'), ask('q'), note]).get('q')).toEqual({ open: true });
  expect(choiceStates([ask('q'), note, say('u', 'Blue', 'q'), say('v', 'Red', 'q')]).get('q')).toEqual({
    open: false,
    chosen: 'Blue',
  });
  // Something else was written, or a newer question came: closed, nothing marked.
  expect(choiceStates([ask('q'), say('u', 'Neither', 'q')]).get('q')).toEqual({ open: false });
  expect(choiceStates([ask('q'), say('u', 'Blue')]).get('q')).toEqual({ open: false });
  const two = choiceStates([ask('p'), ask('q')]);
  expect([two.get('p'), two.get('q')]).toEqual([{ open: false }, { open: true }]);
});
