import { checkMemoryCap } from './users/store';
import { viewerOf } from './users/reach';
import { Organizations } from './organizations';
import { SwarmSettingsStore } from './swarm-settings';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { Type } from '@sinclair/typebox';
import type { PlatformStore } from './platform-store';
import { ComputerStore, ComputerStoreError, controllerName, storageOf, type ComputerSettings } from './computer-store';
import { computerStorageFolders } from './computer-storage-routes';
import { ControllerError, type ComputerController, type ComputerObservation } from './computer-controller-client';
import type { ComputerUseService } from './computer-use/service';
import { restartAround } from './computer-power';
import { ComputerRestarts, type RestartView } from './computer-restarts';
import { ComputerRemovals, type RemovalView } from './computer-removals';
import { registerComputerFileRoutes } from './computer-file-routes';

const idParams = Type.Object({ id: Type.String({ minLength: 1, maxLength: 80 }) });
const errorSchema = Type.Object({ message: Type.String() });
const errors = { 400: errorSchema, 404: errorSchema, 409: errorSchema, 503: errorSchema };
const boundedChoice = Type.Object({ min: Type.Integer(), max: Type.Integer(), default: Type.Integer() });
const limitsSchema = Type.Object({
  cpuCores: boundedChoice,
  memoryGiB: boundedChoice,
  timezoneDefault: Type.String(),
  maxComputers: Type.Optional(Type.Integer()),
});
const viewSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  /** The organization it belongs to (organizations.ts): only that organization's agents can be assigned it. */
  organizationId: Type.String(),
  state: Type.String(),
  createdAt: Type.Number(),
  cpuCores: Type.Union([Type.Integer(), Type.Null()]),
  memoryGiB: Type.Union([Type.Integer(), Type.Null()]),
  timezone: Type.Union([Type.String(), Type.Null()]),
  cpuPercent: Type.Union([Type.Number(), Type.Null()]),
  memoryBytes: Type.Union([Type.Number(), Type.Null()]),
  // Dial denominators come from the enforced container quotas, never the browser.
  memoryLimitBytes: Type.Union([Type.Number(), Type.Null()]),
  // Docker sums CPU across cores, so the count is needed for an honest fraction.
  cpuCount: Type.Union([Type.Number(), Type.Null()]),
  // True for GNOME/X11 computers (no screen-share consent step), false for Wayland, null when unknown (controller offline).
  portalFree: Type.Union([Type.Boolean(), Type.Null()]),
  // Its Keep and Cache folders on the host (null = its own Docker volumes) and the paths it keeps.
  keepFolder: Type.Union([Type.String(), Type.Null()]),
  cacheFolder: Type.Union([Type.String(), Type.Null()]),
  keptPaths: Type.Array(Type.String()),
  // Made from an older image than the current one (Update image); null when unknown.
  outdated: Type.Union([Type.Boolean(), Type.Null()]),
  // When its image and the current one were built, which is all that tells their versions apart; null when up to date.
  update: Type.Union([
    Type.Object({
      from: Type.Union([Type.Number(), Type.Null()]),
      to: Type.Union([Type.Number(), Type.Null()]),
    }),
    Type.Null(),
  ]),
  // Running, but its own memory/CPU view (LXCFS) is broken until it restarts; null when unknown.
  resourceViewStale: Type.Union([Type.Boolean(), Type.Null()]),
  // Restart and update, running in the background: `state` is "restarting" meanwhile. "failed" keeps the last failure.
  restart: Type.Union([
    Type.Object({
      step: Type.Unsafe<RestartView['step']>({
        type: 'string',
        enum: ['stopping', 'rebuilding', 'starting', 'failed'],
      }),
      update: Type.Boolean(),
      at: Type.Number(),
      message: Type.Union([Type.String(), Type.Null()]),
    }),
    Type.Null(),
  ]),
  // While `state` is "deleting": since when it runs in the background, or why it stopped (`message`; delete it again).
  removal: Type.Union([
    Type.Object({ at: Type.Number(), message: Type.Union([Type.String(), Type.Null()]) }),
    Type.Null(),
  ]),
});

function view(
  record: {
    id: string;
    name: string;
    organizationId: string;
    state: string;
    createdAt: Date;
    cpuCores: number | null;
    memoryGiB: number | null;
    timezone: string | null;
    keepFolder: string | null;
    cacheFolder: string | null;
    keptPaths: string;
  },
  observed?: ComputerObservation,
  restart: RestartView | null = null,
  removal: RemovalView | null = null,
) {
  const restarting = restart !== null && restart.step !== 'failed';
  return {
    restart,
    removal:
      record.state === 'deleting'
        ? (removal ?? { at: Date.now(), message: 'Deleting it was interrupted before it was done.' })
        : null,
    ...storageOf(record),
    outdated: observed ? (observed.outdated ?? false) : null,
    update: observed?.outdated ? (observed.update ?? { from: null, to: null }) : null,
    resourceViewStale: observed ? (observed.resourceViewStale ?? false) : null,
    id: record.id,
    name: record.name,
    organizationId: record.organizationId,
    cpuCores: observed?.cpuCount ?? record.cpuCores ?? null,
    memoryGiB:
      observed?.memoryLimitBytes && Number.isInteger(observed.memoryLimitBytes / 1024 ** 3)
        ? observed.memoryLimitBytes / 1024 ** 3
        : record.memoryGiB,
    timezone: record.timezone,
    state: record.state !== 'running' ? record.state : restarting ? 'restarting' : (observed?.status ?? 'unavailable'),
    createdAt: record.createdAt.getTime(),
    cpuPercent: observed?.cpuPercent ?? null,
    memoryBytes: observed?.memoryBytes ?? null,
    memoryLimitBytes: observed?.memoryLimitBytes ?? null,
    cpuCount: observed?.cpuCount ?? null,
    portalFree: observed?.displayServer ? observed.displayServer === 'x11' : null,
  };
}
function unavailable(reply: FastifyReply) {
  return reply.code(503).send({ message: 'Computer management is unavailable. Retry when the controller is healthy.' });
}
function failure(reply: FastifyReply, error: unknown) {
  if (error instanceof ComputerStoreError) {
    return reply
      .code(error.code === 'missing' ? 404 : error.code === 'conflict' ? 409 : 400)
      .send({ message: error.message });
  }
  if (error instanceof ControllerError) {
    // Controller messages are operator-safe; keep the real reason (cap reached, images not built, ...).
    return reply.code([400, 404, 409].includes(error.status) ? error.status : 503).send({ message: error.message });
  }
  return unavailable(reply);
}

/** What changes a computer as a whole, and so has to wait for its restart. */
const CHANGES = new Set([
  'POST /api/computers/:id/power',
  'PATCH /api/computers/:id/settings',
  'POST /api/computers/:id/settings/replacement',
  'POST /api/computers/:id/cache/clear',
  'DELETE /api/computers/:id',
]);

export function registerComputerRoutes(
  app: FastifyInstance,
  platform: PlatformStore,
  controller: ComputerController | null,
  use?: ComputerUseService,
  swarmSettings: SwarmSettingsStore = new SwarmSettingsStore(platform),
) {
  const store = new ComputerStore(platform);
  const restarts = new ComputerRestarts();
  const removals = new ComputerRemovals();
  app.addHook('onClose', async () => {
    removals.close();
    await restarts.settled();
  });
  /** Deletes a computer marked 'deleting' in the background: its card shows that, and why when it fails. */
  const remove = (record: NonNullable<Awaited<ReturnType<ComputerStore['get']>>>, actor: string | null) => {
    if (!controller) return;
    removals.begin(
      record.id,
      async () => {
        // Its recordings end with it (their folders are deleted too); their agents are told.
        use?.recordings?.dropComputer(record.id);
        if ((await use?.holders())?.some(holder => holder.computerId === record.id)) await use?.forceRelease(record.id);
        await controller.remove(record.id, controllerName(record), storageOf(record));
      },
      () => store.finalizeDelete(record.id, record.name),
      // The request itself was logged as accepted: how it ended is logged when it went wrong.
      message =>
        void app.audit
          .record({
            kind: 'computer.delete',
            outcome: 'failed',
            actor,
            targetId: record.id,
            targetName: record.name,
            detail: { reason: message },
          })
          .catch(() => {}),
    );
  };
  // Deletions the last shutdown cut off were confirmed then: finish them.
  app.addHook('onListen', async () => {
    try {
      for (const record of await store.list()) if (record.state === 'deleting') remove(record, 'system');
    } catch (error) {
      app.log.error(error, 'Unfinished computer deletions could not be resumed');
    }
  });
  // While a computer restarts in the background nothing else may change it; anything done to it later replaces the
  // notice of a failed restart. (Agents and terminals are refused already: it is recorded as powered off.)
  app.addHook<{ Params: { id: string } }>('preHandler', async (request, reply) => {
    if (!CHANGES.has(`${request.method} ${request.routeOptions.url}`)) return;
    if (restarts.active(request.params.id))
      return reply.code(409).send({ message: 'This computer is restarting. Try again when it is back.' });
    restarts.clearFailure(request.params.id);
  });
  registerComputerFileRoutes(app, store, controller);
  app.get(
    '/api/computers',
    {
      schema: {
        operationId: 'listComputers',
        response: {
          200: Type.Object({ computers: Type.Array(viewSchema), controllerConnected: Type.Boolean() }),
          ...errors,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const reachable = await app.reach.organizations(viewerOf(request));
        // As before the records are read, for one that is deleted while this answer is made.
        const removing = removals.all();
        const records = (await store.list()).filter(record => !reachable || reachable.includes(record.organizationId));
        // Observing takes a second or more. A restart that ends meanwhile was seen with its computer still off, so this
        // answer goes on showing the restart; the next one (the page asks every second during it) shows it running.
        const during = new Map(
          records.filter(record => restarts.active(record.id)).map(record => [record.id, restarts.view(record.id)]),
        );
        const observed = controller ? await controller.observe().catch(() => null) : null;
        const reconciled = await Promise.all(
          records.map(async record => {
            if (record.state !== 'creating') return record;
            if (observed?.get(record.id)?.status === 'running' && (await store.markRunning(record.id)))
              return { ...record, state: 'running' };
            // A backend crash can leave a completed or partial Docker operation
            // without its response. Once the 120s create deadline has elapsed,
            // expose a failed record for exact-name cleanup instead of a permanent
            // 'creating' row that the operator cannot delete.
            // Only conclude that a create failed when the controller actually answered: during an outage nothing is known.
            if (
              observed !== null &&
              Date.now() - record.createdAt.getTime() > 120_000 &&
              (await store.markFailed(record.id))
            )
              return { ...record, state: 'failed' };
            return record;
          }),
        );
        return {
          computers: reconciled.map(record =>
            view(
              record,
              observed?.get(record.id),
              restarts.view(record.id) ?? during.get(record.id),
              removals.view(record.id) ?? removing.get(record.id),
            ),
          ),
          controllerConnected: observed !== null,
        };
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.get(
    '/api/computers/settings-limits',
    {
      schema: { operationId: 'getComputerSettingsLimits', response: { 200: limitsSchema, ...errors } },
    },
    async (_, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      try {
        // The computer count comes from Settings → Swarm; CPU/RAM bounds from the host.
        return { ...(await controller.limits()), maxComputers: (await swarmSettings.get()).maxComputers };
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.post<{
    Body: {
      name: string;
      requestKey: string;
      cpuCores?: number;
      memoryGiB?: number;
      timezone?: string;
      organizationId?: string;
    };
  }>(
    '/api/computers',
    {
      schema: {
        operationId: 'createComputer',
        body: Type.Object(
          {
            name: Type.String({ minLength: 1, maxLength: 80 }),
            requestKey: Type.String({ format: 'uuid' }),
            cpuCores: Type.Optional(Type.Integer({ minimum: 1, maximum: 8 })),
            memoryGiB: Type.Optional(Type.Integer({ minimum: 1, maximum: 16 })),
            timezone: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
            /** Where it goes (default: the first organization). */
            organizationId: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
          },
          { additionalProperties: false },
        ),
        response: { 200: viewSchema, 201: viewSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      let recordId: string | undefined;
      try {
        const limits = await controller.limits();
        const settings: ComputerSettings = {
          cpuCores: request.body.cpuCores ?? limits.cpuCores.default,
          memoryGiB: request.body.memoryGiB ?? limits.memoryGiB.default,
          timezone: request.body.timezone ?? limits.timezoneDefault,
        };
        if (settings.cpuCores > limits.cpuCores.max || settings.memoryGiB > limits.memoryGiB.max) {
          throw new ComputerStoreError('invalid', 'Computer settings exceed this host’s capacity.');
        }
        // New computers use the Keep/Cache folders chosen in Settings now; they stay there afterwards.
        const folders = await computerStorageFolders(platform);
        const organizationId = await new Organizations(platform)
          .resolve(viewerOf(request), request.body.organizationId)
          .catch(() => {
            throw new ComputerStoreError('missing', 'Organization not found.');
          });
        // Its owner's RAM cap (docs/users.md); a retried create (same request key) is already counted.
        await platform.initialize();
        const retry = await platform.client.computer.findFirst({
          where: { requestKey: request.body.requestKey },
          select: { id: true },
        });
        const capped = await checkMemoryCap(platform, organizationId, settings.memoryGiB, retry?.id);
        if (capped) throw new ComputerStoreError('invalid', capped);
        const { computer, created } = await store.reserve(
          request.body.name,
          request.body.requestKey,
          settings,
          folders,
          organizationId,
        );
        recordId = computer.id;
        if (computer.state === 'deleting' || computer.state === 'failed')
          return reply
            .code(409)
            .send({ message: 'Delete the incomplete computer before reusing this create request.' });
        if (computer.state === 'creating') {
          await controller.create(
            computer.id,
            computer.name,
            settings,
            (await swarmSettings.get()).maxComputers,
            storageOf(computer),
          );
          await store.markRunning(computer.id);
        }
        const observed = await controller.observe();
        const current = await store.get(computer.id);
        if (!current) return unavailable(reply);
        return reply.code(created ? 201 : 200).send(view(current, observed.get(computer.id)));
      } catch (error) {
        if (recordId && error instanceof ControllerError && [400, 409].includes(error.status))
          await store.discardReservation(recordId).catch(() => {});
        else if (!(error instanceof ComputerStoreError) && recordId) await store.markFailed(recordId).catch(() => {});
        return failure(reply, error);
      }
    },
  );
  app.delete<{ Params: { id: string }; Body: { confirmation: string } }>(
    '/api/computers/:id',
    {
      schema: {
        operationId: 'deleteComputer',
        params: idParams,
        body: Type.Object(
          { confirmation: Type.String({ minLength: 1, maxLength: 80 }) },
          { additionalProperties: false },
        ),
        // Accepted: it goes in the background, and the list shows it as "deleting" until it is gone (`removal`).
        response: { 202: viewSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      try {
        // Mark it deleting first: a computer that is not 'running' cannot be claimed, so no agent can take it again
        // between its release and the removal. Asked again while it runs, this only answers the same.
        const record = await store.markDeleting(request.params.id, request.body.confirmation);
        remove(record, request.signedIn?.name ?? null);
        return reply.code(202).send(view(record, undefined, null, removals.view(record.id)));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.post<{ Params: { id: string }; Body: { action: 'start' | 'stop' } }>(
    '/api/computers/:id/power',
    {
      schema: {
        operationId: 'powerComputer',
        params: idParams,
        body: Type.Object(
          { action: Type.Unsafe<'start' | 'stop'>({ type: 'string', enum: ['start', 'stop'] }) },
          { additionalProperties: false },
        ),
        response: {
          202: Type.Object({ accepted: Type.Boolean(), action: Type.String(), desiredState: Type.String() }),
          ...errors,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      try {
        const record = await store.get(request.params.id);
        if (!record) return reply.code(404).send({ message: 'Computer not found.' });
        if (record.state !== 'running') {
          return reply
            .code(409)
            .send({ message: 'This computer cannot change power state while its create or delete is unfinished.' });
        }
        // Record the operator's intent BEFORE touching Docker: a crash in between
        // then leaves a computer that is running but marked stopped, which startup
        // reconciliation stops again. The reverse order could silently revive it.
        const desired = request.body.action === 'start' ? 'running' : 'stopped';
        const updated = await store.setDesiredState(record.id, desired);
        if (request.body.action === 'start') {
          try {
            await controller.start(record.id, controllerName(record));
          } catch (error) {
            // A refused start (its Keep/Cache disk is missing, say) leaves the computer off: say so, so it can still
            // be rebuilt or have its cache cleared. An unreachable controller may still start it: keep the intent.
            if (error instanceof ControllerError && error.status === 409)
              await store.setDesiredState(record.id, 'stopped').catch(() => {});
            throw error;
          }
        } else {
          // Recordings on it are saved before it goes (its /tmp, where they are cut, does not survive).
          await use?.recordings?.stopComputer(record.id, 'the computer was turned off').catch(() => {});
          await controller.stop(record.id, controllerName(record));
        }
        return reply
          .code(202)
          .send({ accepted: true, action: request.body.action, desiredState: updated.desiredState });
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  // A new name for people and agents (agents pick computers by name); its containers keep their original label.
  app.put<{ Params: { id: string }; Body: { name: string } }>(
    '/api/computers/:id/name',
    {
      schema: {
        operationId: 'renameComputer',
        params: idParams,
        body: Type.Object({ name: Type.String({ minLength: 1, maxLength: 80 }) }, { additionalProperties: false }),
        response: { 200: viewSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const updated = await store.rename(request.params.id, request.body.name);
        const observed = controller ? await controller.observe().catch(() => undefined) : undefined;
        return view(updated, observed?.get(updated.id), restarts.view(updated.id));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.patch<{ Params: { id: string }; Body: ComputerSettings }>(
    '/api/computers/:id/settings',
    {
      schema: {
        operationId: 'updateComputerSettings',
        params: idParams,
        body: Type.Object(
          {
            cpuCores: Type.Integer({ minimum: 1, maximum: 8 }),
            memoryGiB: Type.Integer({ minimum: 1, maximum: 16 }),
            timezone: Type.String({ minLength: 1, maxLength: 64 }),
          },
          { additionalProperties: false },
        ),
        response: { 200: viewSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      try {
        const record = await store.get(request.params.id);
        if (!record) return reply.code(404).send({ message: 'Computer not found.' });
        if (record.state !== 'running')
          return reply.code(409).send({ message: 'Computer creation or deletion is unfinished.' });
        if (request.body.timezone !== record.timezone) {
          return reply.code(409).send({
            message:
              'Changing timezone requires container replacement and a desktop restart. Confirm the restart separately before applying it.',
          });
        }
        const limits = await controller.limits();
        if (request.body.cpuCores > limits.cpuCores.max || request.body.memoryGiB > limits.memoryGiB.max) {
          throw new ComputerStoreError('invalid', 'Computer settings exceed this host’s capacity.');
        }
        const capped = await checkMemoryCap(platform, record.organizationId, request.body.memoryGiB, record.id);
        if (capped) throw new ComputerStoreError('invalid', capped);
        await controller.updateResources(record.id, controllerName(record), request.body);
        const updated = await store.updateResources(record.id, request.body);
        const observed = await controller.observe();
        return view(updated, observed.get(record.id));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.post<{
    Params: { id: string };
    Body: ComputerSettings & {
      confirmReplacement: true;
      keptPaths?: string[];
      image?: 'current' | 'same';
      restart?: true;
    };
  }>(
    '/api/computers/:id/settings/replacement',
    {
      schema: {
        operationId: 'replaceStoppedComputerSettings',
        params: idParams,
        body: Type.Object(
          {
            cpuCores: Type.Integer({ minimum: 1, maximum: 8 }),
            memoryGiB: Type.Integer({ minimum: 1, maximum: 16 }),
            timezone: Type.String({ minLength: 1, maxLength: 64 }),
            confirmReplacement: Type.Literal(true),
            // Paths to keep beyond the home folder (validated by the controller); omitted = unchanged.
            keptPaths: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 255 }), { maxItems: 32 })),
            // 'current' rebuilds it on the current computer image (Update image).
            image: Type.Optional(Type.Union([Type.Literal('current'), Type.Literal('same')])),
            // For a running computer: power it off, rebuild it and power it on again. Everything running on it stops.
            // Answers 202 at once; the list shows its progress (`restart`).
            restart: Type.Optional(Type.Literal(true)),
          },
          { additionalProperties: false },
        ),
        response: { 200: viewSchema, 202: viewSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      try {
        const record = await store.get(request.params.id);
        if (!record) return reply.code(404).send({ message: 'Computer not found.' });
        const restart = request.body.restart === true;
        if (record.state !== 'running' || (!restart && record.desiredState !== 'stopped')) {
          return reply.code(409).send({ message: 'Power off this computer before rebuilding it.' });
        }
        const observed = await controller.observe();
        const status = observed.get(record.id)?.status;
        if (restart && (record.desiredState !== 'running' || status !== 'running')) {
          return reply.code(409).send({ message: 'This computer is not running, so it cannot be restarted.' });
        }
        if (!restart && status !== 'exited') {
          return reply
            .code(409)
            .send({ message: 'Wait for the computer to finish powering off before rebuilding it.' });
        }
        const limits = await controller.limits();
        if (request.body.cpuCores > limits.cpuCores.max || request.body.memoryGiB > limits.memoryGiB.max) {
          throw new ComputerStoreError('invalid', 'Computer settings exceed this host’s capacity.');
        }
        const capped = await checkMemoryCap(platform, record.organizationId, request.body.memoryGiB, record.id);
        if (capped) throw new ComputerStoreError('invalid', capped);
        const settings = {
          cpuCores: request.body.cpuCores,
          memoryGiB: request.body.memoryGiB,
          timezone: request.body.timezone,
        };
        const replace = () =>
          controller.replaceStopped(record.id, controllerName(record), settings, {
            ...(request.body.image ? { image: request.body.image } : {}),
            ...(request.body.keptPaths ? { keptPaths: request.body.keptPaths } : {}),
          });
        // As the controller keeps them: in the given order, the home folder always included.
        const given = request.body.keptPaths ? [...new Set(request.body.keptPaths)] : undefined;
        const keptPaths = given && !given.includes('/home/agent') ? ['/home/agent', ...given] : given;
        const apply = async () => {
          await replace();
          await store.updateSettings(record.id, settings, keptPaths);
        };
        if (restart) {
          // The controller checks the paths before it looks at the power state: a running computer always refuses (409),
          // but a bad path is refused as such (400), before anything on the computer is stopped.
          if (keptPaths) {
            const refusal = await replace().catch((error: unknown) => error);
            if (refusal instanceof ControllerError && refusal.status === 400) throw refusal;
          }
          const actor = request.signedIn?.name ?? null;
          const begun = restarts.begin(
            record.id,
            request.body.image === 'current',
            async step => {
              // Recordings on it are saved before it goes (its /tmp, where they are cut, does not survive).
              await use?.recordings?.stopComputer(record.id, 'the computer was restarted').catch(() => {});
              await restartAround(store, controller, record, apply, step);
            },
            // The request itself was logged as accepted: how it ended is logged when it went wrong.
            message =>
              void app.audit
                .record({
                  kind: 'computer.update',
                  outcome: 'failed',
                  actor,
                  targetId: record.id,
                  targetName: record.name,
                  detail: { section: 'restart and rebuild', reason: message },
                })
                .catch(() => {}),
          );
          if (!begun)
            return reply.code(409).send({ message: 'This computer is restarting. Try again when it is back.' });
          return reply.code(202).send(view(record, observed.get(record.id), restarts.view(record.id)));
        }
        await apply();
        const updated = (await store.get(record.id))!;
        const current = await controller.observe();
        return view(updated, current.get(record.id));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.get<{ Params: { id: string }; Querystring: { full?: '1' } }>(
    '/api/computers/:id/preview',
    {
      schema: {
        operationId: 'getComputerPreview',
        params: idParams,
        querystring: Type.Object({ full: Type.Optional(Type.Literal('1')) }),
        response: { 200: Type.String({ format: 'binary' }), ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      const record = await store.get(request.params.id);
      if (!record) return reply.code(404).send({ message: 'Computer not found.' });
      if (record.state !== 'running') return unavailable(reply);
      try {
        const image = await controller.preview(record.id, request.query.full === '1');
        if (!image) return unavailable(reply);
        // Sudo in the computer controls these bytes. Never let a direct
        // navigation or script tag interpret a JPEG polyglot as executable.
        return reply.header('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(Buffer.from(image));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
  app.post<{ Params: { id: string }; Body: { x: number; y: number } }>(
    '/api/computers/:id/desktop/input',
    {
      schema: {
        operationId: 'sendComputerDesktopPointer',
        params: idParams,
        body: Type.Object(
          { x: Type.Number({ minimum: 0, maximum: 1 }), y: Type.Number({ minimum: 0, maximum: 1 }) },
          { additionalProperties: false },
        ),
        response: { 202: Type.Object({ accepted: Type.Boolean() }), ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!controller) return unavailable(reply);
      const record = await store.get(request.params.id);
      if (!record) return reply.code(404).send({ message: 'Computer not found.' });
      if (record.state !== 'running') return unavailable(reply);
      try {
        await controller.pointer(record.id, request.body.x, request.body.y);
        return reply.code(202).send({ accepted: true });
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
}
