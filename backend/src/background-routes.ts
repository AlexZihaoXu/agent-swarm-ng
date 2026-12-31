import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import type { PlatformStore } from './platform-store';
import type { AgentTimers } from './agent-timers';
import type { ComputerWatches } from './computer-use/watches';
import type { HarnessListeners } from './computer-use/harness-listeners';
import type { AgentRecordings } from './computer-use/recordings';

const TEXT_MAX = 300;
const Item = Type.Object({
  id: Type.String(),
  kind: Type.Union([
    Type.Literal('command'),
    Type.Literal('watch'),
    Type.Literal('listener'),
    Type.Literal('recording'),
    Type.Literal('timer'),
  ]),
  /** The command, what is waited for, the terminal listened to, what is recorded, or the timer's note. */
  text: Type.String(),
  computer: Type.Union([Type.String(), Type.Null()]),
  startedAt: Type.Number(),
  /** When a timer goes off. */
  dueAt: Type.Union([Type.Number(), Type.Null()]),
});
type BackgroundItem = Static<typeof Item>;

export type BackgroundSources = {
  timers: Pick<AgentTimers, 'list'>;
  watches?: Pick<ComputerWatches, 'forAgent'> & {
    monitors?: Pick<NonNullable<ComputerWatches['monitors']>, 'forAgent'>;
  };
  harnessListeners?: Pick<HarnessListeners, 'forAgent'>;
  recordings?: Pick<AgentRecordings, 'forAgent'>;
};

/**
 * What an agent has going besides its turn, oldest first. Repeating reminders are left out: they are always there
 * (Agent settings → Timers). Helpers are in its activity, which the page follows live.
 */
export async function backgroundOf(agentId: string, sources: BackgroundSources): Promise<BackgroundItem[]> {
  const item = (
    kind: BackgroundItem['kind'],
    source: { id: string; createdAt: number; computerName?: string },
    text: string,
    dueAt: number | null = null,
  ): BackgroundItem => ({
    id: source.id,
    kind,
    text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text,
    computer: source.computerName ?? null,
    startedAt: source.createdAt,
    dueAt,
  });
  const timers = await sources.timers.list(agentId);
  return [
    ...(sources.watches?.monitors?.forAgent(agentId) ?? []).map(one => item('command', one, one.command)),
    ...(sources.watches?.forAgent(agentId) ?? []).map(one => item('watch', one, one.until)),
    ...(sources.harnessListeners?.forAgent(agentId) ?? []).map(one => item('listener', one, one.terminalName)),
    ...(sources.recordings?.forAgent(agentId) ?? []).map(one =>
      item(
        'recording',
        { id: one.id, createdAt: one.startedAt, computerName: one.computerName },
        one.source === 'desktop' ? 'its desktop' : one.label.replace(/^terminal-/, 'terminal '),
      ),
    ),
    ...timers
      .filter(timer => timer.kind === 'timer')
      .map(timer =>
        item('timer', { id: timer.id, createdAt: Date.parse(timer.createdAt) }, timer.note, Date.parse(timer.nextAt)),
      ),
  ].sort((a, b) => a.startedAt - b.startedAt);
}

/** The line above the message box and the counts in the header (docs/agent-todos.md#in-the-chat): read only, asked for while a chat is open. */
export function registerBackgroundRoutes(app: FastifyInstance, database: PlatformStore, sources: BackgroundSources) {
  app.get<{ Params: { id: string } }>(
    '/api/agents/:id/background',
    {
      schema: {
        operationId: 'listAgentBackground',
        params: Type.Object({ id: Type.String({ minLength: 1, maxLength: 64 }) }),
        response: { 200: Type.Object({ items: Type.Array(Item) }), 404: Type.Object({ message: Type.String() }) },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!(await database.findAgent(request.params.id))) return reply.code(404).send({ message: 'Agent not found.' });
      return { items: await backgroundOf(request.params.id, sources) };
    },
  );
}
