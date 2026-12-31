import { Type } from '@sinclair/typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vitest';
import { ability, accessOf, classify, guidanceOf } from './tool-access';

const tool = (name: string) =>
  defineTool({
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
    async execute() {
      return { content: [], details: {} };
    },
  });

test('an ability brings its prompt section once, only while it has tools, and keeps their classes', () => {
  const time = ability('## Time', classify({ now: 'r', wake: 'w' }, [tool('now'), tool('wake')]));
  const todos = ability(
    names => `## Todos${names.has('discord') ? ' and status' : ''}`,
    classify({ todo: 'w' }, [tool('todo')]),
  );
  const plain = classify({ discord: 'w' }, [tool('discord')]);
  expect(time.map(accessOf)).toEqual(['r', 'w']);
  expect(guidanceOf([...time, ...todos])).toEqual(['## Time', '## Todos']);
  expect(guidanceOf([...todos, ...plain, time[1]])).toEqual(['## Todos and status', '## Time']);
  // Nothing granted: nothing said.
  expect(guidanceOf([...ability('## Tickets', []), ...plain])).toEqual([]);
});
