import { expect, it } from 'vitest';
import { mentions } from './chat-runner';

const human = (text: string) => ({ role: 'user' as const, text });
it('recognizes @Name from a human, whole name only, any case', () => {
  expect(mentions(human('@Aether stop'), 'Aether')).toBe(true);
  expect(mentions(human('hey @aether, look'), 'Aether')).toBe(true);
  expect(mentions(human('@Chat test please'), 'Chat test')).toBe(true);
  expect(mentions(human('Aether stop'), 'Aether')).toBe(false);
  expect(mentions(human('@Aetherial'), 'Aether')).toBe(false);
  expect(mentions(human('mail me at x@Aether'), 'Aether')).toBe(false);
  expect(mentions(human('@A.I. go'), 'A.I.')).toBe(true);
  const agent = {
    ...human('@Aether stop'),
    source: { agentId: 'b', name: 'B', channelId: 'c', chainId: '', messageId: 'm' },
  };
  expect(mentions(agent, 'Aether')).toBe(false);
});
