import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';

const Status = Type.Object({
  protected: Type.Boolean(),
  /** What is missing: what it is, and what is wrong with it. */
  problems: Type.Array(Type.Object({ label: Type.String(), detail: Type.String() })),
});
const Message = Type.Object({ message: Type.String() });
type View = { protected: boolean; problems: { label: string; detail: string }[] };

/** What protected mode can be asked; without it (a normal start) there is nothing to leave. */
export function registerStartupRoutes(
  app: FastifyInstance,
  mode?: { status: () => View; leave: (anyway: boolean, actor: string | null) => Promise<View> },
) {
  const normal: View = { protected: false, problems: [] };
  const only = ({ protected: held, problems }: View): View => ({ protected: held, problems });
  app.get('/api/startup', { schema: { operationId: 'getStartup', response: { 200: Status } } }, async (_, reply) => {
    reply.header('Cache-Control', 'no-store');
    return only(mode?.status() ?? normal);
  });
  app.post<{ Body: { anyway?: boolean } }>(
    '/api/startup/leave',
    {
      schema: {
        operationId: 'leaveProtectedMode',
        // Without `anyway` it only leaves when nothing is missing any more.
        body: Type.Object({ anyway: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
        response: { 200: Status, 503: Message },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!mode) return normal;
      try {
        return only(await mode.leave(request.body.anyway === true, request.signedIn?.name ?? null));
      } catch (error) {
        request.log.error(error, 'Leaving protected mode failed');
        return reply.code(503).send({ message: 'The computer controller does not answer. Try again in a moment.' });
      }
    },
  );
}
