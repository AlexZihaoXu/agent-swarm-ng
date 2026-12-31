import type { ActivityEntry } from './activity-history';

/**
 * Helpers in an agent's activity (docs/agent-helpers.md): `<call entry>-helper` is a helper's one live entry, and
 * `<call entry>-helper:…` are its own steps, which are the helper's and never the agent's.
 */
export const isHelperEntry = (id: string) => id.endsWith('-helper');
export const isHelperStep = (id: string) => id.includes('-helper:');

export type HelperState = 'working' | 'done' | 'incomplete' | 'failed' | 'stopped';
export type HelperView = {
  kind: string;
  task: string;
  doing: string;
  toolCalls: number;
  tokens: number;
  state: HelperState;
};
const states: Record<string, HelperState> = {
  running: 'working',
  complete: 'done',
  partial: 'incomplete',
  failed: 'failed',
};
const kinds: Record<string, string> = {
  researcher: 'Researcher',
  reviewer: 'Reviewer',
  second_opinion: 'Second opinion',
};

export function helperView(entry: ActivityEntry): HelperView {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(entry.text) as Record<string, unknown>;
  } catch {
    /* Cut or redacted: its state still shows. */
  }
  // A restart or a stop ends it without a last word.
  const state = states[entry.state ?? ''] ?? 'stopped';
  return {
    kind: kinds[String(saved.kind)] ?? 'Helper',
    task: String(saved.task ?? ''),
    doing: state === 'stopped' ? 'Stopped' : String(saved.doing ?? ''),
    toolCalls: Number(saved.toolCalls) || 0,
    tokens: Number(saved.tokens) || 0,
    state,
  };
}

/** How many helpers work for the agent in its current run. */
export function helpersWorking(entries: readonly ActivityEntry[]) {
  const run = entries.at(-1)?.runId;
  return entries.filter(entry => entry.runId === run && isHelperEntry(entry.id) && entry.state === 'running').length;
}

export const shortTokens = (value: number) =>
  value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}k` : String(value);
