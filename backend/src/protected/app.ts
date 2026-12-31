import Fastify from 'fastify';
import { Type } from '@sinclair/typebox';
import { hideServerErrors } from '../app';
import { AuditLog } from '../audit/store';
import { registerAuth } from '../auth/routes';
import { Accounts } from '../auth/sessions';
import type { StartupStatus } from '../computer-controller-client';
import { allowedHosts } from '../host-policy';
import type { PlatformStore } from '../platform-store';
import { KnownAddresses } from '../security/addresses';
import { Alerts } from '../security/alerts';
import { SignInGuard } from '../security/guard';
import { SwarmSettingsStore } from '../swarm-settings';
import { Reach } from '../users/reach';
import { registerRules } from '../users/rules';
import { registerStartupRoutes } from './routes';

/** Tells an open page that the swarm is in protected mode. */
export const PROTECTED_HEADER = 'x-swarm-protected';

/**
 * Protected mode: signing in, why the swarm did not start, and the way out of it. Nothing else is even loaded: no
 * agent, timer, Discord bot or computer can run. `left` is called once it may start normally.
 */
export async function buildProtectedApp({
  platform,
  status,
  release,
  left,
}: {
  platform: PlatformStore;
  status: StartupStatus;
  release: (anyway: boolean) => Promise<StartupStatus>;
  left: (anyway: boolean) => void | Promise<void>;
}) {
  const app = Fastify({ logger: true });
  hideServerErrors(app);
  const hostAllowed = allowedHosts();
  app.addHook('onRequest', async (request, reply) => {
    if (!hostAllowed(request.headers.host))
      return reply.code(403).send({ message: 'This host name is not allowed. Add it to ALLOWED_HOSTS.' });
  });
  registerRules(app, new Reach(platform));
  const audit = new AuditLog(platform, event => app.log.info({ audit: event }, `audit ${event.kind} ${event.outcome}`));
  app.decorate('audit', audit);
  const settings = new SwarmSettingsStore(platform);
  const guard = new SignInGuard(platform, new KnownAddresses(platform), settings, audit, new Alerts(platform));
  registerAuth(app, new Accounts(platform), { requireLogin: true, audit, guard, settings, protectedMode: true });
  app.get('/api/health', { schema: { response: { 200: Type.Object({ status: Type.Literal('ok') }) } } }, async () => ({
    status: 'ok' as const,
  }));
  let current = status;
  registerStartupRoutes(app, {
    status: () => current,
    leave: async (anyway, actor) => {
      if (!current.protected) return current;
      current = await release(anyway);
      if (!current.protected) {
        await audit.record({
          kind: 'system.start',
          outcome: 'ok',
          actor,
          detail: { mode: anyway ? 'left protected mode with something missing' : 'left protected mode' },
        });
        await left(anyway);
      }
      return current;
    },
  });
  app.setNotFoundHandler((_, reply) =>
    reply.code(503).header(PROTECTED_HEADER, '1').send({ message: 'Agent Swarm is in protected mode.' }),
  );
  return app;
}
