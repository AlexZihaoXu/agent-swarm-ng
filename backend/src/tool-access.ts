import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

/**
 * What a tool does to the world, declared where its tools are made and enforced centrally (heartbeats, help):
 * r reads only (nothing anyone else can see changes); w changes something; rw both, or cannot be told apart (bash
 * runs anything, so even `ls` counts); claim selects or claims a computer (use_computer), not a change in itself.
 */
export type ToolAccess = 'r' | 'w' | 'rw' | 'claim';
const access = Symbol('tool access');
const records = Symbol('recording events');
const guidance = Symbol('guidance');
/**
 * A second label: the tool's actions are events of agent recordings of this kind (start_recording). Desktop and
 * terminal recordings are separate: run_actions counts only for desktop recordings, terminal_run_actions only for
 * recordings of the terminal it types into. No other tool counts.
 */
export type RecordingEvents = 'desktop' | 'terminal';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AgentTool = ToolDefinition<any, any> & { readonly [access]: ToolAccess };

/**
 * Tags a factory's tools with their classes. Every tool it makes must be listed (some are made only when available),
 * so a new tool cannot ship unclassified: sessions accept only tagged tools, by type and again when created.
 */
export function classify<Name extends string>(
  classes: Record<Name, ToolAccess>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: ToolDefinition<any, any>[],
  recording: Partial<Record<Name, RecordingEvents>> = {},
): AgentTool[] {
  for (const tool of tools)
    if (!Object.hasOwn(classes, tool.name)) throw new Error(`Tool ${tool.name} has no access class.`);
  return tools.map(
    tool =>
      Object.assign(tool, {
        [access]: classes[tool.name as Name],
        ...(recording[tool.name as Name] ? { [records]: recording[tool.name as Name] } : {}),
      }) as AgentTool,
  );
}

export function recordingEventsOf(tool: { name: string }): RecordingEvents | undefined {
  return (tool as { [records]?: RecordingEvents })[records];
}

/** What the system prompt says about an ability: fixed text, or built from the names of all tools of the session. */
export type Guidance = string | ((names: ReadonlySet<string>) => string);

/**
 * One ability: its tools and the system prompt section that explains them, kept together so neither ships without the
 * other. An ability with no tools in this session (nothing granted) says nothing.
 */
export function ability(text: Guidance, tools: AgentTool[]): AgentTool[] {
  return tools.map(tool => Object.assign(tool, { [guidance]: text }));
}

/** The prompt sections of the abilities behind these tools, one each, in the order the tools are given. */
export function guidanceOf(tools: { name: string }[]): string[] {
  const names = new Set(tools.map(tool => tool.name));
  const found = new Set(tools.flatMap(tool => (tool as { [guidance]?: Guidance })[guidance] ?? []));
  return [...found].map(text => (typeof text === 'string' ? text : text(names)));
}

export function accessOf(tool: { name: string }): ToolAccess | undefined {
  return (tool as Partial<AgentTool>)[access];
}

/** What each class means for the agent, in help and refusals. */
export const ACCESS_MEANING: Record<ToolAccess, string> = {
  r: 'reads only; changes nothing anyone else can see',
  w: 'changes something (a message, a file, a timer, the computer)',
  rw: 'reads and changes, or may change anything (bash)',
  claim: 'selects a computer to read, or with write:true claims it to change it; not a change in itself',
};
