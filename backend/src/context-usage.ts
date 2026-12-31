import type { AgentSession } from '@earendil-works/pi-coding-agent';

/** Pi keeps this much of the window free, and estimates tokens at 3.5 characters each (pi-ai's simple-options.ts). */
const SAFETY_TOKENS = 4096;
const CHARS_PER_TOKEN = 3.5;
/** With less room than this left for the conversation and the reply, an agent cannot work. */
const LEAST_ROOM = 2048;

/**
 * Says so when the parts sent with every request (system prompt and tools) leave no room in the model's context.
 * Compaction cannot help then: it only shortens the conversation.
 */
export function fixedPromptProblem(
  contextWindow: number,
  systemPrompt: string,
  tools: { name: string; description?: string; parameters?: unknown }[],
) {
  const declared = tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
  const fixed = Math.ceil((systemPrompt.length + JSON.stringify(declared).length) / CHARS_PER_TOKEN);
  if (!(contextWindow > 0) || contextWindow - fixed - SAFETY_TOKENS >= LEAST_ROOM) return undefined;
  const number = (value: number) => value.toLocaleString('en-US');
  return `The agent's instructions and ${tools.length} tools take about ${number(fixed)} of the ${number(contextWindow)} tokens this model can use, which leaves no room for a reply. Set the endpoint's Context window in Settings if the model has more, or choose another model.`;
}

/** Pi's current-context estimate, not summed usage across requests or forks. */
export function formatContextUsage(usage: ReturnType<AgentSession['getContextUsage']>) {
  if (!usage || !Number.isFinite(usage.contextWindow) || usage.contextWindow <= 0) return 'Context usage unavailable.';
  const number = (value: number) => Math.round(value).toLocaleString('en-US');
  const known = usage.tokens !== null && Number.isFinite(usage.tokens) && usage.tokens >= 0;
  const amount = known
    ? `≈ ${number(usage.tokens!)} / ${number(usage.contextWindow)} tokens · ${((usage.tokens! / usage.contextWindow) * 100).toFixed(1)}%`
    : `Context tokens unknown / ${number(usage.contextWindow)}`;
  return `${amount}\nMain session estimate · configured context limit, not cumulative billing.\nUses provider usage when available plus estimated trailing messages (the system prompt and tool declarations included). Triage forks are separate and are not included.`;
}
