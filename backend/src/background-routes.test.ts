import { expect, it } from 'vitest';
import { backgroundOf, type BackgroundSources } from './background-routes';

it("lists an agent's watched commands, waits, listeners, recordings and one-time timers, oldest first", async () => {
  const asked: string[] = [];
  const of = <T>(items: T[]) => ({
    forAgent: (agentId: string) => {
      asked.push(agentId);
      return items as never;
    },
  });
  const on = { computerName: 'Workspace' };
  const sources: BackgroundSources = {
    timers: {
      list: async () =>
        [
          {
            id: 't',
            kind: 'timer',
            note: 'look again',
            createdAt: new Date(50).toISOString(),
            nextAt: new Date(9000).toISOString(),
          },
          {
            id: 'r',
            kind: 'reminder',
            note: 'every day',
            createdAt: new Date(1).toISOString(),
            nextAt: new Date(2).toISOString(),
          },
        ] as never,
    },
    watches: {
      ...of([{ id: 'w', ...on, until: 'the build ends', createdAt: 20 }]),
      monitors: of([{ id: 'c', ...on, command: 'x'.repeat(400), createdAt: 40 }]),
    },
    harnessListeners: of([{ id: 'l', ...on, terminalName: 'claude', createdAt: 10 }]),
    recordings: of([{ id: 'v', ...on, source: 'desktop', label: 'desktop', startedAt: 30 }]),
  };
  const items = await backgroundOf('avery', sources);
  expect(items.map(item => [item.kind, item.id])).toEqual([
    ['listener', 'l'],
    ['watch', 'w'],
    ['recording', 'v'],
    ['command', 'c'],
    ['timer', 't'],
  ]);
  expect(items[1]).toEqual({
    id: 'w',
    kind: 'watch',
    text: 'the build ends',
    computer: 'Workspace',
    startedAt: 20,
    dueAt: null,
  });
  expect(items[3]!.text).toHaveLength(300);
  expect(items[4]).toMatchObject({ text: 'look again', computer: null, dueAt: 9000 });
  expect(new Set(asked)).toEqual(new Set(['avery']));
  // Without computers there are only timers.
  expect(await backgroundOf('avery', { timers: sources.timers })).toHaveLength(1);
});
