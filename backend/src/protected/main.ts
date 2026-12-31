import type { HttpComputerController, StartupStatus } from '../computer-controller-client';
import { PlatformStore } from '../platform-store';
import { PushNotifier } from '../push/notifier';
import { Presence } from '../push/presence';
import { PushSender } from '../push/sender';
import { PushStore } from '../push/store';
import { loadVapidKeys, vapidSubject } from '../push/vapid';
import { Reach } from '../users/reach';
import { buildProtectedApp } from './app';
import { rememberStartAnyway } from './startup';

/** Runs protected mode until it is left; the container then starts again, normally. */
export async function runProtected(controller: HttpComputerController, status: StartupStatus) {
  const platform = new PlatformStore();
  await platform.initialize();
  const app = await buildProtectedApp({
    platform,
    status,
    release: anyway => controller.releaseStartup(anyway),
    left: async anyway => {
      if (anyway) await rememberStartAnyway(platform.dataDirectory, status.bootId);
      // After this answer is out. The restart policy brings the process back.
      setTimeout(() => void app.close().finally(() => process.exit(0)), 300);
    },
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => void app.close().finally(() => process.exit(0)));
  await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) });
  const reasons = status.problems.map(problem => `${problem.label}: ${problem.detail}`).join(' ');
  app.log.error({ problems: status.problems }, 'Started in protected mode');
  await app.audit.record({
    kind: 'system.start',
    outcome: 'failed',
    actor: 'system',
    detail: { mode: 'protected', reason: reasons.slice(0, 500) },
  });
  const store = new PushStore(platform);
  const notifier = new PushNotifier({
    platform,
    reach: new Reach(platform),
    store,
    sender: new PushSender(store, () => loadVapidKeys(platform.dataDirectory), vapidSubject(), app.log),
    presence: new Presence(),
    log: app.log,
  });
  await notifier
    .swarm('start', 'Agent Swarm is in protected mode', `${reasons} Agents and computers stay off.`.slice(0, 300))
    .catch(error => app.log.warn(error, 'Push: protected mode notice skipped'));
}
