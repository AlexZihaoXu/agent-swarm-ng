import { ControllerError, type ComputerController } from './computer-controller-client';
import type { RestartStep } from './computer-restarts';
import { controllerName, type ComputerStore } from './computer-store';

/**
 * Powers a running computer off, applies a change that needs it off (a rebuild), and powers it on again, on
 * the server so a closed browser tab cannot leave it off halfway. When the change fails, the computer as it was is
 * started again. The intent is saved as "stopped" meanwhile, so the periodic reconciliation agrees with what happens.
 */
export async function restartAround(
  store: ComputerStore,
  controller: ComputerController,
  record: { id: string; name: string; labelName: string | null },
  change: () => Promise<void>,
  onStep: (step: RestartStep) => void = () => {},
) {
  const name = controllerName(record);
  const powerOn = async () => {
    onStep('starting');
    await store.setDesiredState(record.id, 'running');
    try {
      await controller.start(record.id, name);
    } catch (error) {
      // Refused (its disk is missing, say): it stays off. An unreachable controller may still start it: keep the intent.
      if (error instanceof ControllerError && error.status === 409)
        await store.setDesiredState(record.id, 'stopped').catch(() => {});
      throw error;
    }
  };
  const failed = (what: string, error: unknown) =>
    new ControllerError(
      error instanceof ControllerError ? error.status : 503,
      `${what} ${error instanceof Error ? error.message : ''}`.trim(),
    );
  await store.setDesiredState(record.id, 'stopped');
  try {
    await controller.stop(record.id, name);
    onStep('rebuilding');
    await change();
  } catch (error) {
    const back = await powerOn().then(
      () => true,
      () => false,
    );
    throw failed(
      back
        ? 'The computer was not rebuilt; it was started again as it was.'
        : 'The computer was not rebuilt and could not be started again: power it on from its menu.',
      error,
    );
  }
  try {
    await powerOn();
  } catch (error) {
    throw failed('The computer was rebuilt but did not start: power it on from its menu.', error);
  }
}

/**
 * Re-apply the operator's power intent after a backend or controller restart.
 *
 * The controller's own boot reconciliation starts every owned desktop it finds,
 * which is right after a host reboot but would silently revive a computer the
 * operator explicitly turned off. The platform database is the only place that
 * intent is recorded, so the backend corrects it once at startup. Failures are
 * reported rather than thrown: a controller outage must not stop the dashboard
 * from booting, and the next restart retries.
 */
export async function reconcileStoppedComputers(store: ComputerStore, controller: ComputerController | null) {
  const summary = { considered: 0, stopped: 0, failed: 0 };
  if (!controller) return summary;
  const ids = await store.stoppedIds();
  summary.considered = ids.length;
  if (!ids.length) return summary;
  let observed: Map<string, { status: string }>;
  try {
    observed = await controller.observe();
  } catch {
    return { ...summary, failed: ids.length };
  }
  for (const id of ids) {
    if (observed.get(id)?.status !== 'running') continue;
    try {
      const record = await store.get(id);
      // Powered on again since the list was read (a restart does that within seconds).
      if (record && record.desiredState !== 'stopped') continue;
      await controller.stop(id, record ? controllerName(record) : '');
      summary.stopped += 1;
    } catch {
      summary.failed += 1;
    }
  }
  return summary;
}

/**
 * The controller revives every owned desktop whenever it restarts, and it cannot see the operator's intent.
 * Re-apply that intent periodically so a controller-only restart cannot leave a powered-off computer running.
 * Returns a function that stops the watcher.
 */
export function watchStoppedComputers(reconcile: () => Promise<unknown>, intervalMs = 30_000) {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void reconcile()
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
