import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import type { PlatformStore } from './platform-store';
import { CLOCK_TIME, DAYS } from './clock-times';
import { TIMER_NOTE_MAX, TimerError, type AgentTimers } from './agent-timers';

const error = Type.Object({ message: Type.String() });
const params = Type.Object({ id: Type.String({ minLength: 1, maxLength: 64 }) });
const Day = Type.Union(DAYS.map(day => Type.Literal(day)));
const timer = Type.Object({
  id: Type.String(),
  kind: Type.Union([Type.Literal('timer'), Type.Literal('reminder')]),
  note: Type.String(),
  nextAt: Type.String(),
  everySeconds: Type.Optional(Type.Number()),
  fired: Type.Optional(Type.Integer()),
  total: Type.Optional(Type.Union([Type.Integer(), Type.Literal('unlimited')])),
  /** A reminder at a time of day ("HH:MM" in timeZone, its owner's) on these days, instead of an interval. */
  at: Type.Optional(Type.String()),
  days: Type.Optional(Type.Array(Day)),
  timeZone: Type.Optional(Type.String()),
  /** Its firings are quiet checks (docs/agent-time.md#quiet-checks), and how the last few ended, newest first. */
  quiet: Type.Optional(Type.Boolean()),
  outcomes: Type.Optional(
    Type.Array(
      Type.Object({
        at: Type.String(),
        result: Type.Union([
          Type.Literal('nothing'),
          Type.Literal('told'),
          Type.Literal('acted'),
          Type.Literal('joined'),
          Type.Literal('failed'),
        ]),
        text: Type.Optional(Type.String()),
      }),
    ),
  ),
  /** Kept but not firing: the agent may not have clock times and quiet checks now. */
  paused: Type.Optional(Type.Boolean()),
  createdAt: Type.String(),
});
const listing = Type.Object({ timers: Type.Array(timer) });
const Change = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 64 }),
    cancel: Type.Optional(Type.Literal(true)),
    note: Type.Optional(Type.String({ maxLength: TIMER_NOTE_MAX })),
    nextAt: Type.Optional(Type.String({ format: 'date-time' })),
    everySeconds: Type.Optional(Type.Number({ minimum: 1 })),
    total: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
    at: Type.Optional(Type.String({ pattern: CLOCK_TIME.source })),
    days: Type.Optional(Type.Array(Day, { minItems: 1, maxItems: 7, uniqueItems: true })),
    quiet: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/**
 * The owner's view of an agent's timers and reminders (Agent settings → Timers, docs/agent-time.md#owner-changes),
 * with changes saved all at once. The agent is told what changed, in its next turn, as a platform event with the
 * owner's authority (it may answer in the private chat).
 */
export function registerTimerRoutes(
  app: FastifyInstance,
  database: PlatformStore,
  timers: AgentTimers,
  notify: (agentId: string, text: string) => Promise<unknown>,
) {
  app.get<{ Params: Static<typeof params> }>(
    '/api/agents/:id/timers',
    { schema: { operationId: 'listAgentTimers', params, response: { 200: listing, 404: error } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!(await database.findAgent(request.params.id))) return reply.code(404).send({ message: 'Agent not found.' });
      return { timers: await timers.list(request.params.id) };
    },
  );
  app.put<{ Params: Static<typeof params>; Body: { changes: Static<typeof Change>[] } }>(
    '/api/agents/:id/timers',
    {
      schema: {
        operationId: 'changeAgentTimers',
        params,
        body: Type.Object(
          { changes: Type.Array(Change, { minItems: 1, maxItems: 25 }) },
          { additionalProperties: false },
        ),
        response: { 200: listing, 400: error, 404: error },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const agentId = request.params.id;
      if (!(await database.findAgent(agentId))) return reply.code(404).send({ message: 'Agent not found.' });
      let said: string[];
      try {
        said = await timers.edit(agentId, request.body.changes);
      } catch (failure) {
        if (failure instanceof TimerError) return reply.code(400).send({ message: failure.message });
        throw failure;
      }
      if (said.length)
        // Told after the change is saved; a notice that cannot start now is not worth failing the save for.
        await notify(
          agentId,
          `Your owner changed your timers and reminders from your settings:\n${said.map(line => `- ${line}`).join('\n')}\nlist_timers shows them now. Adjust your plans to match; message your owner only if something needs their attention.`,
        ).catch(() => {});
      return { timers: await timers.list(agentId) };
    },
  );
}
