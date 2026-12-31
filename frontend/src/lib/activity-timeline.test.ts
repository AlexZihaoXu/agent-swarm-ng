import { describe, expect, it } from 'vitest';
import type { ActivityEntry } from './activity-history';
import { buildActivityRuns, groupHelpers, helperRun, toolStatus, type ToolStep } from './activity-timeline';
import { helpersWorking, helperView } from './activity-helpers';
import { reconcileActivityPage } from './activity-history';
import { describeDoing } from './agent-doing';

let sequence = 0;
const entry = (kind: ActivityEntry['kind'], label: string, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: `e${++sequence}`,
  runId: 'run-1',
  channelId: 'channel',
  kind,
  label,
  text: label,
  timestamp: 1000 + sequence,
  state: 'complete',
  ...extra,
});

describe('buildActivityRuns', () => {
  it('pairs tool calls with their results and details, and keeps bookkeeping out of the steps', () => {
    const [run] = buildActivityRuns([
      entry('metadata', 'Provider request'),
      entry('thinking', 'Thinking'),
      entry('tool_call', 'web_search'),
      entry('metadata', 'web_search — execution details'),
      entry('tool_result', 'web_search — result'),
      entry('tool_call', 'send_message'),
      entry('tool_result', 'send_message — result'),
      entry('channel', 'Channel publication'),
      entry('metadata', 'SDK generation ended'),
      entry('status', 'Turn ended'),
    ]);
    expect(run.steps.map(step => step.type)).toEqual(['thinking', 'tool', 'tool', 'publish']);
    const search = run.steps[1];
    expect(search.type === 'tool' && [search.name, search.result?.label, search.details.length]).toEqual([
      'web_search',
      'web_search — result',
      1,
    ]);
    expect(run.details.map(item => item.label)).toEqual(['Provider request', 'SDK generation ended']);
    expect(run.outcome?.label).toBe('Turn ended');
    expect(run.active).toBe(false);
  });

  it('splits runs, marks a streaming run active, and reports tool status', () => {
    const runs = buildActivityRuns([
      entry('tool_call', 'bash', { runId: 'a' }),
      entry('tool_call', 'read', { runId: 'b', state: 'running' }),
    ]);
    expect(runs.map(run => [run.id, run.active])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    const bash = runs[0].steps[0];
    expect(bash.type === 'tool' && toolStatus(bash)).toBe('running');
    const [done] = buildActivityRuns([entry('tool_call', 'x'), entry('tool_result', 'x — result')]);
    expect(done.steps[0].type === 'tool' && toolStatus(done.steps[0])).toBe('done');
  });

  it('pairs calls that run side by side with their own results', () => {
    const [run] = buildActivityRuns([
      entry('tool_call', 'web_search', { id: 'r:a-0' }),
      entry('tool_call', 'web_search', { id: 'r:a-1' }),
      entry('tool_result', 'web_search — result', { id: 'r:a-0-result', text: 'first' }),
      entry('tool_result', 'web_search — result', { id: 'r:a-1-result', text: 'second' }),
    ]);
    expect(run.steps.map(step => step.type === 'tool' && step.result?.text)).toEqual(['first', 'second']);
  });

  it('shows helpers under the calls that started them, apart from the agent’s own steps', () => {
    const state = (id: string, saved: object, extra: Partial<ActivityEntry> = {}) =>
      entry('metadata', 'Helper', { id, text: JSON.stringify(saved), state: 'running', ...extra });
    const entries = [
      entry('tool_call', 'run_helper', { id: 'r:a-0', state: 'running' }),
      entry('tool_call', 'run_helper', { id: 'r:a-1', state: 'running' }),
      state('r:a-0-helper', { kind: 'researcher', task: 'Desks', doing: 'Thinking', toolCalls: 2, tokens: 1200 }),
      state('r:a-1-helper', { kind: 'reviewer', task: 'Text', doing: 'Thinking', toolCalls: 0, tokens: 0 }),
      entry('thinking', 'Helper · Thinking', { id: 'r:a-0-helper:assistant-1-0' }),
      entry('tool_call', 'Helper · web_search', { id: 'r:a-0-helper:assistant-1-1' }),
      entry('tool_result', 'Helper · web_search — result', { id: 'r:a-0-helper:assistant-1-1-result' }),
    ];
    const [run] = buildActivityRuns(entries);
    expect(run.steps.map(step => step.type === 'tool' && step.name)).toEqual(['run_helper', 'run_helper']);
    const [group] = groupHelpers(run.steps);
    const helpers = 'helpers' in group! ? group.helpers : [];
    expect(helpers.map(item => helperView(item.helper.entry))).toMatchObject([
      { kind: 'Researcher', state: 'working', tokens: 1200 },
      { kind: 'Reviewer', state: 'working' },
    ]);
    const own = helperRun(helpers[0]!.helper);
    expect(own.map(step => step.type)).toEqual(['thinking', 'tool']);
    expect((own[1] as ToolStep).result?.id).toBe('r:a-0-helper:assistant-1-1-result');
    expect(helperRun(helpers[1]!.helper)).toEqual([]);

    // The status line counts them and never takes a helper's work for the agent's.
    expect(helpersWorking(entries)).toBe(2);
    expect(describeDoing(entries, 0)).toBe('working with a helper');
    // A reconnect reloads the agent's page; a helper's steps are not on it and stay.
    expect(reconcileActivityPage(entries, entries.slice(0, 4), entries)).toHaveLength(7);
    // Cut off by a restart: no pretence that it still works. Its call may be on an older page.
    const [cut] = buildActivityRuns([{ ...entries[2]!, state: 'interrupted' }]);
    expect(helperView((cut.steps[0] as ToolStep).helper!.entry)).toMatchObject({ state: 'stopped', doing: 'Stopped' });
  });
});
