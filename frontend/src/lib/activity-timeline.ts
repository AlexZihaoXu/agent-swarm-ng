import type { ActivityEntry } from './activity-history';
import { isHelperEntry, isHelperStep } from './activity-helpers';

/** One visible step of a run. Tool calls absorb their result and execution details into a single step. */
export type ActivityStep =
  | {
      type: 'tool';
      id: string;
      name: string;
      call?: ActivityEntry;
      result?: ActivityEntry;
      details: ActivityEntry[];
      /** The helper this call started, with its own steps (docs/agent-helpers.md). */
      helper?: HelperActivity;
    }
  | { type: 'thinking' | 'message' | 'reply' | 'publish' | 'error' | 'note'; id: string; entry: ActivityEntry };

export type HelperActivity = { entry: ActivityEntry; steps: ActivityEntry[] };
export type ToolStep = Extract<ActivityStep, { type: 'tool' }>;

export type ActivityRun = {
  id: string;
  channelId: string;
  started: number;
  ended?: number;
  /** "Turn ended" and similar summary line, when the run has finished. */
  outcome?: ActivityEntry;
  steps: ActivityStep[];
  /** Provider/SDK bookkeeping (requests, responses, lifecycle), kept out of the step list. */
  details: ActivityEntry[];
  active: boolean;
};

const toolName = (label: string) => label.split(' — ')[0].trim();
const suffix = (label: string) => label.split(' — ')[1]?.trim() ?? '';

/**
 * Turns the flat, durable activity log into runs of meaningful steps: what the agent read, thought, called and
 * published. Bookkeeping stays available under each run's Details instead of competing with the steps.
 */
export function buildActivityRuns(entries: ActivityEntry[]): ActivityRun[] {
  const runs = new Map<string, ActivityRun>();
  const helperSteps = new Map<string, ActivityEntry[]>();
  for (const entry of entries) {
    if (isHelperStep(entry.id)) {
      const helper = entry.id.slice(0, entry.id.indexOf('-helper:') + '-helper'.length);
      helperSteps.set(helper, [...(helperSteps.get(helper) ?? []), entry]);
      continue;
    }
    let run = runs.get(entry.runId);
    if (!run) {
      run = {
        id: entry.runId,
        channelId: entry.channelId,
        started: entry.timestamp,
        steps: [],
        details: [],
        active: false,
      };
      runs.set(entry.runId, run);
    }
    run.started = Math.min(run.started, entry.timestamp);
    if (['streaming', 'running', 'pending'].includes(entry.state ?? '')) run.active = true;
    const name = toolName(entry.label);
    const calls = () => [...run.steps].reverse().filter((step): step is ToolStep => step.type === 'tool');
    // By its call's id, since calls of one response run side by side; else the latest call of that tool.
    const callId = entry.id.replace(/-(?:result|details|helper)$/, '');
    const open = () => calls().find(step => step.id === callId) ?? calls().find(step => step.name === name);
    switch (entry.kind) {
      case 'tool_call':
        run.steps.push({ type: 'tool', id: entry.id, name, call: entry, details: [] });
        break;
      case 'tool_result': {
        const step = open();
        if (step && !step.result) step.result = entry;
        else run.steps.push({ type: 'tool', id: entry.id, name, result: entry, details: [] });
        break;
      }
      case 'metadata': {
        if (isHelperEntry(entry.id)) {
          let step = calls().find(item => item.id === callId);
          // Its call may be on an older page.
          if (!step) run.steps.push((step = { type: 'tool', id: callId, name: 'run_helper', details: [] }));
          step.helper = { entry, steps: [] };
          break;
        }
        // "<tool> — execution details" belongs to that tool's card; everything else is run bookkeeping.
        const step = suffix(entry.label) === 'execution details' ? open() : undefined;
        if (step) step.details.push(entry);
        else run.details.push(entry);
        break;
      }
      case 'status':
        // The context estimate lives in the panel header, not in any run.
        if (entry.label === 'Context usage') break;
        run.outcome = entry;
        run.ended = entry.timestamp;
        break;
      case 'thinking':
        run.steps.push({ type: 'thinking', id: entry.id, entry });
        break;
      case 'user':
        run.steps.push({ type: 'message', id: entry.id, entry });
        break;
      case 'assistant':
        run.steps.push({ type: 'reply', id: entry.id, entry });
        break;
      case 'channel':
        run.steps.push({ type: 'publish', id: entry.id, entry });
        break;
      case 'error':
        run.steps.push({ type: 'error', id: entry.id, entry });
        break;
      default:
        // system prompts and reminders: context, not actions.
        run.details.push(entry);
    }
  }
  for (const run of runs.values())
    for (const step of run.steps)
      if (step.type === 'tool' && step.helper) step.helper.steps = helperSteps.get(step.helper.entry.id) ?? [];
  return [...runs.values()];
}

/** A helper's own steps, built like a run's. */
export function helperRun({ steps }: HelperActivity) {
  // Its entries are named after it ("Helper · web_search"); a plain id makes them ordinary steps here.
  const labelled = steps.map(entry => ({ ...entry, label: entry.label.replace(/^Helper · /, '') }));
  const plain = new Map(labelled.map(entry => [entry.id.replace('-helper:', '-steps:'), entry]));
  const [run] = buildActivityRuns([...plain].map(([id, entry]) => ({ ...entry, id })));
  const original = (entry?: ActivityEntry) => entry && plain.get(entry.id)!;
  return (run?.steps ?? []).map((step): ActivityStep =>
    step.type === 'tool'
      ? { ...step, call: original(step.call), result: original(step.result) }
      : { ...step, entry: original(step.entry)! },
  );
}

/** Steps for display: helpers started one after another (or together) stand as one group. */
export function groupHelpers(steps: ActivityStep[]) {
  const shown: (ActivityStep | { id: string; helpers: (ToolStep & { helper: HelperActivity })[] })[] = [];
  for (const step of steps) {
    if (step.type !== 'tool' || !step.helper) {
      shown.push(step);
      continue;
    }
    const helper = { ...step, helper: step.helper };
    const last = shown.at(-1);
    if (last && 'helpers' in last) last.helpers.push(helper);
    else shown.push({ id: step.id, helpers: [helper] });
  }
  return shown;
}

/** Tool card status from its call/result states. */
export function toolStatus(step: ToolStep): 'running' | 'done' | 'error' {
  const state = (step.result ?? step.call)?.state ?? '';
  if (step.result?.kind === 'error' || state === 'error' || state === 'failed') return 'error';
  if (!step.result || ['streaming', 'running', 'pending'].includes(state)) return 'running';
  return 'done';
}
