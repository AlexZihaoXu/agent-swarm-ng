import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { buildApp } from './app';
import { prepareDatabase } from './test-database';
import { ControllerError, type ComputerController, type ComputerObservation } from './computer-controller-client';
import { ComputerStore, type ComputerSettings } from './computer-store';

async function fixture() {
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const calls: string[] = [];
  const settingsCalls: ComputerSettings[] = [];
  const limitCalls: (number | undefined)[] = [];
  const observed = new Map<string, ComputerObservation>();
  const controller: ComputerController = {
    async limits() {
      return {
        cpuCores: { min: 1, max: 8, default: 4 },
        memoryGiB: { min: 1, max: 16, default: 4 },
        timezoneDefault: 'America/Toronto',
      };
    },
    async create(id, name, settings, maxComputers) {
      calls.push(`create:${id}:${name}`);
      limitCalls.push(maxComputers);
      settingsCalls.push(settings);
      observed.set(id, {
        status: 'running',
        cpuPercent: 12.5,
        memoryBytes: 134217728,
        memoryLimitBytes: settings.memoryGiB * 1024 ** 3,
        cpuCount: settings.cpuCores,
      });
    },
    async remove(id, name) {
      calls.push(`remove:${id}:${name}`);
      observed.delete(id);
    },
    async observe() {
      return observed;
    },
    async preview(id, full = false) {
      if (!observed.has(id)) return null;
      if (full) calls.push(`full-preview:${id}`);
      return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    },
    async pointer(id, x, y) {
      calls.push(`pointer:${id}:${x}:${y}`);
    },
    async start(id, name) {
      calls.push(`start:${id}:${name}`);
      observed.set(id, {
        status: 'running',
        cpuPercent: 3,
        memoryBytes: 209715200,
        memoryLimitBytes: 4_294_967_296,
        cpuCount: 4,
      });
    },
    async stop(id, name) {
      calls.push(`stop:${id}:${name}`);
      observed.set(id, {
        status: 'exited',
        cpuPercent: null,
        memoryBytes: null,
        memoryLimitBytes: null,
        cpuCount: null,
      });
    },
    async updateResources(id, name, settings) {
      calls.push(`update:${id}:${name}:${settings.cpuCores}:${settings.memoryGiB}`);
      const previous = observed.get(id)!;
      observed.set(id, { ...previous, cpuCount: settings.cpuCores, memoryLimitBytes: settings.memoryGiB * 1024 ** 3 });
    },
    async replaceStopped(id, name, settings) {
      calls.push(`replace:${id}:${name}:${settings.timezone}`);
      observed.set(id, {
        status: 'exited',
        cpuPercent: null,
        memoryBytes: null,
        memoryLimitBytes: null,
        cpuCount: null,
      });
    },
  };
  const app = await buildApp({ requireLogin: false, database, computerController: controller });
  return { app, database, calls, settingsCalls, limitCalls, observed, controller };
}

it('creates one platform computer, lists status/usage and serves its bounded JPEG without granting agents tools', async () => {
  const { app, database, calls, limitCalls } = await fixture();
  try {
    const requestKey = crypto.randomUUID();
    const create = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'My computer', requestKey },
    });
    expect(create.statusCode).toBe(201);
    const computer = create.json();
    expect(computer).toMatchObject({ name: 'My computer', state: 'running', cpuPercent: 12.5, memoryBytes: 134217728 });
    const retry = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'My computer', requestKey },
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().id).toBe(computer.id);
    expect(calls).toEqual([`create:${computer.id}:My computer`]);
    expect(limitCalls).toEqual([4]); // the Settings → Swarm limit travels with the create
    expect((await app.inject({ method: 'GET', url: '/api/computers' })).json()).toEqual({
      computers: [computer],
      controllerConnected: true,
    });
    const image = await app.inject({ method: 'GET', url: `/api/computers/${computer.id}/preview` });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toContain('image/jpeg');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.headers['cache-control']).toBe('no-store');
    expect(image.rawPayload).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    expect(await database.client.agent.count()).toBe(0);
  } finally {
    await app.close();
    await database.close();
  }
});

it('offers detected host bounds and persists per-computer creation choices without changing defaults', async () => {
  const { app, database, settingsCalls } = await fixture();
  try {
    const limits = await app.inject({ method: 'GET', url: '/api/computers/settings-limits' });
    expect(limits.statusCode).toBe(200);
    expect(limits.json()).toMatchObject({
      cpuCores: { max: 8, default: 4 },
      memoryGiB: { max: 16, default: 4 },
      timezoneDefault: 'America/Toronto',
    });
    const key = crypto.randomUUID();
    const payload = { name: 'Custom desk', requestKey: key, cpuCores: 3, memoryGiB: 6, timezone: 'Etc/UTC' };
    const created = await app.inject({ method: 'POST', url: '/api/computers', payload });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      cpuCores: 3,
      memoryGiB: 6,
      timezone: 'Etc/UTC',
      memoryLimitBytes: 6 * 1024 ** 3,
      cpuCount: 3,
    });
    expect(settingsCalls).toEqual([{ cpuCores: 3, memoryGiB: 6, timezone: 'Etc/UTC' }]);
    expect(await database.client.computer.findUnique({ where: { id: created.json().id } })).toMatchObject({
      cpuCores: 3,
      memoryGiB: 6,
      timezone: 'Etc/UTC',
    });
    expect(
      (await app.inject({ method: 'POST', url: '/api/computers', payload: { ...payload, memoryGiB: 7 } })).statusCode,
    ).toBe(409);
    for (const bad of [
      { cpuCores: 9 },
      { memoryGiB: 17 },
      { cpuCores: 2.5 },
      { timezone: '../etc/passwd' },
      { timezone: 'Not/A/Zone' },
    ]) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/computers',
            payload: { name: 'Bad desk', requestKey: crypto.randomUUID(), ...bad },
          })
        ).statusCode,
      ).toBe(400);
    }
  } finally {
    await app.close();
    await database.close();
  }
});

it('edits an owned computer’s CPU and memory live but never silently changes its timezone', async () => {
  const { app, database, calls } = await fixture();
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Editable desk', requestKey: crypto.randomUUID() },
    });
    const id = created.json().id as string;
    const saved = await app.inject({
      method: 'PATCH',
      url: `/api/computers/${id}/settings`,
      payload: { cpuCores: 2, memoryGiB: 6, timezone: 'America/Toronto' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      cpuCores: 2,
      memoryGiB: 6,
      timezone: 'America/Toronto',
      cpuCount: 2,
      memoryLimitBytes: 6 * 1024 ** 3,
    });
    expect(calls).toContain(`update:${id}:Editable desk:2:6`);
    expect(await database.client.computer.findUnique({ where: { id } })).toMatchObject({
      cpuCores: 2,
      memoryGiB: 6,
      timezone: 'America/Toronto',
    });
    const timezone = await app.inject({
      method: 'PATCH',
      url: `/api/computers/${id}/settings`,
      payload: { cpuCores: 2, memoryGiB: 6, timezone: 'Etc/UTC' },
    });
    expect(timezone.statusCode).toBe(409);
    expect(timezone.json().message).toMatch(/replacement|restart/i);
    expect(calls.filter(call => call.startsWith('update:'))).toHaveLength(1);
    const replacementUrl = `/api/computers/${id}/settings/replacement`;
    const replacement = { cpuCores: 2, memoryGiB: 6, timezone: 'Etc/UTC', confirmReplacement: true };
    expect((await app.inject({ method: 'POST', url: replacementUrl, payload: replacement })).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'stop' } });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: replacementUrl,
          payload: { ...replacement, confirmReplacement: false },
        })
      ).statusCode,
    ).toBe(400);
    const replaced = await app.inject({ method: 'POST', url: replacementUrl, payload: replacement });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({ state: 'exited', cpuCores: 2, memoryGiB: 6, timezone: 'Etc/UTC' });
    expect(calls).toContain(`replace:${id}:Editable desk:Etc/UTC`);
    expect(await database.client.computer.findUnique({ where: { id } })).toMatchObject({
      timezone: 'Etc/UTC',
      desiredState: 'stopped',
    });
  } finally {
    await app.close();
    await database.close();
  }
});

it('powers a computer off and on, remembering the operator intent', async () => {
  const { app, calls, observed } = await fixture();
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Power desk', requestKey: crypto.randomUUID() },
    });
    const id = created.json().id as string;
    expect(observed.get(id)?.status).toBe('running');
    const stopped = await app.inject({
      method: 'POST',
      url: `/api/computers/${id}/power`,
      payload: { action: 'stop' },
    });
    expect(stopped.statusCode).toBe(202);
    expect(stopped.json()).toMatchObject({ accepted: true, action: 'stop', desiredState: 'stopped' });
    expect(calls).toContain(`stop:${id}:Power desk`);
    expect((await app.inject({ method: 'GET', url: '/api/computers' })).json().computers[0]).toMatchObject({
      state: 'exited',
      cpuPercent: null,
    });
    const started = await app.inject({
      method: 'POST',
      url: `/api/computers/${id}/power`,
      payload: { action: 'start' },
    });
    expect(started.statusCode).toBe(202);
    expect(started.json()).toMatchObject({ action: 'start', desiredState: 'running' });
    expect(calls).toContain(`start:${id}:Power desk`);
    expect((await app.inject({ method: 'GET', url: '/api/computers' })).json().computers[0].state).toBe('running');
  } finally {
    await app.close();
  }
});

it('renames a computer for people and agents, while its containers keep the name they were created with', async () => {
  const { app, calls } = await fixture();
  try {
    const create = (name: string) =>
      app.inject({ method: 'POST', url: '/api/computers', payload: { name, requestKey: crypto.randomUUID() } });
    const id = (await create('Old desk')).json().id as string;
    await create('Other desk');
    const rename = (name: string) => app.inject({ method: 'PUT', url: `/api/computers/${id}/name`, payload: { name } });
    expect((await rename('  Studio  ')).json()).toMatchObject({ id, name: 'Studio' });
    // Unambiguous, like a new computer's name (case-insensitive), and printable.
    expect((await rename('other DESK')).statusCode).toBe(409);
    expect((await rename('bad\u0007name')).statusCode).toBe(400);
    expect(
      (await app.inject({ method: 'PUT', url: '/api/computers/missing/name', payload: { name: 'X' } })).statusCode,
    ).toBe(404);
    const listed = (await app.inject({ method: 'GET', url: '/api/computers' })).json().computers;
    expect(listed.map((computer: { name: string }) => computer.name)).toContain('Studio');
    // The controller still knows it by the label on its containers.
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'stop' } });
    expect(calls).toContain(`stop:${id}:Old desk`);
    // Renamed twice, still the original label.
    await rename('Studio 2');
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'start' } });
    expect(calls).toContain(`start:${id}:Old desk`);
  } finally {
    await app.close();
  }
});
it('refuses an unknown power action, an unknown computer, and one still being created', async () => {
  const { app, calls, database } = await fixture();
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Guarded desk', requestKey: crypto.randomUUID() },
    });
    const id = created.json().id as string;
    expect(
      (await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'reboot' } }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/computers/${crypto.randomUUID()}/power`,
          payload: { action: 'stop' },
        })
      ).statusCode,
    ).toBe(404);
    const pending = await database.client.computer.create({
      data: { name: 'Half built', requestKey: crypto.randomUUID(), state: 'creating' },
    });
    expect(
      (await app.inject({ method: 'POST', url: `/api/computers/${pending.id}/power`, payload: { action: 'stop' } }))
        .statusCode,
    ).toBe(409);
    // Every refusal above happens before any Docker call.
    expect(calls.filter(call => call.startsWith('stop:') || call.startsWith('start:'))).toHaveLength(0);
  } finally {
    await app.close();
  }
});

it('limits first-run desktop input to an existing running computer and normalized coordinates', async () => {
  const { app, database, calls } = await fixture();
  try {
    const row = (
      await app.inject({
        method: 'POST',
        url: '/api/computers',
        payload: { name: 'Desk', requestKey: crypto.randomUUID() },
      })
    ).json();
    const path = `/api/computers/${row.id}/desktop/input`;
    for (const payload of [
      { x: -0.1, y: 0.5 },
      { x: 1.1, y: 0 },
      { x: 0.5, y: '3' },
    ]) {
      expect((await app.inject({ method: 'POST', url: path, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/computers/not-a-computer/desktop/input',
          payload: { x: 0.5, y: 0.5 },
        })
      ).statusCode,
    ).toBe(404);
    expect(calls.filter(call => call.startsWith('pointer:'))).toEqual([]);
    const accepted = await app.inject({ method: 'POST', url: path, payload: { x: 0.65, y: 0.43 } });
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json()).toEqual({ accepted: true });
    expect(calls).toContain(`pointer:${row.id}:0.65:0.43`);
    // Fastify strips extra JSON keys; they never become command arguments.
    const extra = await app.inject({ method: 'POST', url: path, payload: { x: 0.5, y: 0.5, command: 'shell' } });
    expect(extra.statusCode).toBe(202);
    expect(calls.filter(call => call.startsWith('pointer:'))).toEqual([
      `pointer:${row.id}:0.65:0.43`,
      `pointer:${row.id}:0.5:0.5`,
    ]);
    const full = await app.inject({ method: 'GET', url: `/api/computers/${row.id}/preview?full=1` });
    expect(full.statusCode).toBe(200);
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(calls).toContain(`full-preview:${row.id}`);
    expect((await app.inject({ method: 'GET', url: `/api/computers/${row.id}/preview?full=other` })).statusCode).toBe(
      400,
    );
    await database.client.computer.update({ where: { id: row.id }, data: { state: 'failed' } });
    expect((await app.inject({ method: 'POST', url: path, payload: { x: 0.5, y: 0.5 } })).statusCode).toBe(503);
  } finally {
    await app.close();
    await database.close();
  }
});

it('validates exact-name deletion on the backend and never calls Docker for invalid or foreign requests', async () => {
  const { app, database, calls } = await fixture();
  try {
    const key = crypto.randomUUID();
    expect(
      (await app.inject({ method: 'POST', url: '/api/computers', payload: { name: '   ', requestKey: key } }))
        .statusCode,
    ).toBe(400);
    const created = (
      await app.inject({ method: 'POST', url: '/api/computers', payload: { name: 'Example', requestKey: key } })
    ).json();
    expect(
      (await app.inject({ method: 'POST', url: '/api/computers', payload: { name: 'Other', requestKey: key } }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/computers/${created.id}`,
          payload: { confirmation: 'example' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/computers/foreign', payload: { confirmation: 'Example' } }))
        .statusCode,
    ).toBe(404);
    expect(calls).toEqual([`create:${created.id}:Example`]);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/computers/${created.id}`,
          payload: { confirmation: 'Example' },
        })
      ).statusCode,
    ).toBe(202);
    await vi.waitFor(async () => expect(await database.client.computer.count()).toBe(0));
    expect(calls).toContain(`remove:${created.id}:Example`);
  } finally {
    await app.close();
    await database.close();
  }
});

it('treats two identically confirmed concurrent deletes as one completed effect', async () => {
  const { app, database, controller, calls } = await fixture();
  try {
    const row = (
      await app.inject({
        method: 'POST',
        url: '/api/computers',
        payload: { name: 'Concurrent', requestKey: crypto.randomUUID() },
      })
    ).json();
    const remove = controller.remove;
    controller.remove = async (id, name) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return remove(id, name);
    };
    const results = await Promise.all(
      [1, 2].map(() =>
        app.inject({ method: 'DELETE', url: `/api/computers/${row.id}`, payload: { confirmation: 'Concurrent' } }),
      ),
    );
    expect(results.map(result => result.statusCode)).toEqual([202, 202]);
    await vi.waitFor(async () => expect(await database.client.computer.count()).toBe(0));
    expect(calls.filter(call => call.startsWith('remove:'))).toHaveLength(1);
  } finally {
    await app.close();
    await database.close();
  }
});

it('reconciles a crash between Docker creation and a saved status, and unlocks stale partial creates', async () => {
  const { app, database, observed } = await fixture();
  try {
    const store = new ComputerStore(database);
    const live = (await store.reserve('Recovered', crypto.randomUUID())).computer;
    observed.set(live.id, {
      status: 'running',
      cpuPercent: 1,
      memoryBytes: 123,
      memoryLimitBytes: 4_294_967_296,
      cpuCount: 4,
    });
    const first = (await app.inject({ method: 'GET', url: '/api/computers' })).json();
    expect(first.computers[0]).toMatchObject({ id: live.id, state: 'running' });
    const partial = (await store.reserve('Partial', crypto.randomUUID())).computer;
    await database.client.computer.update({
      where: { id: partial.id },
      data: { createdAt: new Date(Date.now() - 180_000) },
    });
    const second = (await app.inject({ method: 'GET', url: '/api/computers' })).json();
    expect(second.computers.find((item: { id: string }) => item.id === partial.id)).toMatchObject({ state: 'failed' });
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/computers/${partial.id}`,
          payload: { confirmation: 'Partial' },
        })
      ).statusCode,
    ).toBe(202);
  } finally {
    await app.close();
    await database.close();
  }
});

it('shows saved computers as unavailable during a controller outage without hiding identities', async () => {
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const store = new ComputerStore(database);
  const { computer } = await store.reserve('Kept machine', crypto.randomUUID());
  await store.markRunning(computer.id);
  const app = await buildApp({ requireLogin: false, database, computerController: null });
  try {
    const response = await app.inject({ method: 'GET', url: '/api/computers' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      controllerConnected: false,
      computers: [{ id: computer.id, name: 'Kept machine', state: 'unavailable', cpuPercent: null, memoryBytes: null }],
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/computers',
          payload: { name: 'Other', requestKey: crypto.randomUUID() },
        })
      ).statusCode,
    ).toBe(503);
  } finally {
    await app.close();
    await database.close();
  }
});

it('retains failed and deleting records for safe retry after controller failures', async () => {
  const { app, database, calls, controller } = await fixture();
  try {
    controller.create = async () => {
      throw new Error('engine offline');
    };
    const failed = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Failure', requestKey: crypto.randomUUID() },
    });
    expect(failed.statusCode).toBe(503);
    expect((await database.client.computer.findMany()).map(item => item.state)).toEqual(['failed']);
    expect(calls).toEqual([]);
  } finally {
    await app.close();
    await database.close();
  }
});

it("reports the controller's own refusal and leaves no stray record when a create is rejected before anything exists", async () => {
  const { createServer } = await import('node:http');
  const { HttpComputerController } = await import('./computer-controller-client');
  let refusal = { status: 409, message: 'Computer limit reached.' };
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/computers/settings-limits')
      return void response.end(
        JSON.stringify({
          cpuCores: { min: 1, max: 8, default: 2 },
          memoryGiB: { min: 1, max: 16, default: 4 },
          timezoneDefault: 'UTC',
        }),
      );
    if (request.url === '/computers' && request.method === 'GET')
      return void response.end(JSON.stringify({ computers: [] }));
    response.statusCode = refusal.status;
    response.end(JSON.stringify({ message: refusal.message }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const app = await buildApp({
    requireLogin: false,
    database,
    computerController: new HttpComputerController(`http://127.0.0.1:${(server.address() as { port: number }).port}`),
  });
  try {
    const capped = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Fifth', requestKey: crypto.randomUUID() },
    });
    expect(capped.statusCode).toBe(409);
    expect(capped.json().message).toBe('Computer limit reached.');
    expect(await database.client.computer.count()).toBe(0); // the name is not held by a failed record
    refusal = { status: 503, message: 'Build the approved computer images before creating computers.' };
    const missing = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'NoImages', requestKey: crypto.randomUUID() },
    });
    expect(missing.statusCode).toBe(503);
    expect(missing.json().message).toBe('Build the approved computer images before creating computers.');
    expect((await database.client.computer.findMany()).map(row => row.state)).toEqual(['failed']); // may have partially created: kept for cleanup
  } finally {
    await app.close();
    await new Promise(resolve => server.close(resolve));
  }
});

it('does not fail a slow create while the controller is unreachable', async () => {
  const { app, database, controller } = await fixture();
  try {
    const partial = (await new ComputerStore(database).reserve('Slow', crypto.randomUUID())).computer;
    await database.client.computer.update({
      where: { id: partial.id },
      data: { createdAt: new Date(Date.now() - 180_000) },
    });
    const outage = vi.spyOn(controller, 'observe').mockRejectedValue(new Error('controller down'));
    const during = (await app.inject({ method: 'GET', url: '/api/computers' })).json();
    expect(during.controllerConnected).toBe(false);
    expect(during.computers[0]).toMatchObject({ id: partial.id, state: 'creating' }); // unknown, not failed
    outage.mockRestore();
    const after = (await app.inject({ method: 'GET', url: '/api/computers' })).json();
    expect(after.computers[0]).toMatchObject({ id: partial.id, state: 'failed' }); // controller answered and has no such container
  } finally {
    await app.close();
    await database.close();
  }
});

it('marks a computer as deleting before releasing its holder, so nobody can claim it in between', async () => {
  const { database, controller } = await fixture();
  const states: string[] = [];
  const runtime = {
    async cancel(id: string) {
      states.push((await database.client.computer.findUnique({ where: { id } }))!.state);
    },
    capture: async () => {
      throw new Error('unused');
    },
    execute: async () => {
      throw new Error('unused');
    },
  };
  const app = await buildApp({ requireLogin: false, database, computerController: { ...controller, runtime } });
  try {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/computers',
        payload: { name: 'Held', requestKey: crypto.randomUUID() },
      })
    ).json();
    const agent = await database.createAgent({ name: 'Holder', endpointId: 'e', model: 'm', thinkingLevel: 'off' });
    await database.client.computerAssignment.create({ data: { agentId: agent.id, computerId: created.id } });
    await database.client.computerClaim.create({ data: { agentId: agent.id, computerId: created.id } });
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/computers/${created.id}`,
      payload: { confirmation: 'Held' },
    });
    expect(removed.statusCode).toBe(202);
    await vi.waitFor(async () => expect(await database.client.computer.count()).toBe(0));
    expect(states).toContain('deleting'); // the release ran while the computer could no longer be claimed
    expect(states.every(state => state === 'deleting')).toBe(true);
    expect(await database.client.computerClaim.count()).toBe(0);
  } finally {
    await app.close();
  }
});

it('sends the shared secret on every controller call, HTTP and WebSocket, and omits it when none is configured', async () => {
  const { createServer } = await import('node:http');
  const { HttpComputerController } = await import('./computer-controller-client');
  const { fetchComputerFile } = await import('./computer-files');
  const seen: { what: string; token: string | undefined }[] = [];
  const server = createServer((request, response) => {
    seen.push({
      what: `${request.method} ${request.url}`,
      token: request.headers['x-controller-token'] as string | undefined,
    });
    response.setHeader('content-type', request.url?.includes('preview') ? 'image/jpeg' : 'application/json');
    response.end(
      request.url?.includes('preview')
        ? Buffer.from([0xff, 0xd8, 0xff, 0xd9])
        : JSON.stringify({ computers: [], started: true, settled: true, valid: true, validationToken: 'x' }),
    );
  });
  server.on('upgrade', (request, socket) => {
    seen.push({ what: 'UPGRADE', token: request.headers['x-controller-token'] as string | undefined });
    socket.destroy();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const previous = process.env.COMPUTER_CONTROLLER_TOKEN;
  try {
    process.env.COMPUTER_CONTROLLER_TOKEN = 'shared-secret';
    const controller = new HttpComputerController(base);
    const id = '4a18018a-4689-4fa5-86ca-4dc080d41fb4';
    await controller.observe();
    await controller.preview(id);
    await controller.runtime.cancel(id).catch(() => {});
    await fetchComputerFile(fetch, base, id, 'files', { path: '/workspace' }).catch(() => {});
    const socket = controller.terminalSocket!(id, id);
    socket.onerror = () => {};
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.map(entry => entry.token)).toEqual(seen.map(() => 'shared-secret'));
    expect(seen.map(entry => entry.what.split(' ')[0])).toEqual(expect.arrayContaining(['GET', 'POST', 'UPGRADE']));
    seen.length = 0;
    delete process.env.COMPUTER_CONTROLLER_TOKEN;
    await new HttpComputerController(base).observe();
    expect(seen[0].token).toBeUndefined();
  } finally {
    if (previous === undefined) delete process.env.COMPUTER_CONTROLLER_TOKEN;
    else process.env.COMPUTER_CONTROLLER_TOKEN = previous;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

it('tells the dashboard which computers are portal-free X11 and what the computer cap is', async () => {
  const { app, database, observed, controller } = await fixture();
  try {
    const store = new ComputerStore(database);
    const x11 = (await store.reserve('X11 desk', crypto.randomUUID())).computer,
      wayland = (await store.reserve('Wayland desk', crypto.randomUUID())).computer;
    await store.markRunning(x11.id);
    await store.markRunning(wayland.id);
    const base = { status: 'running', cpuPercent: 1, memoryBytes: 1, memoryLimitBytes: 4_294_967_296, cpuCount: 2 };
    observed.set(x11.id, { ...base, displayServer: 'x11' });
    observed.set(wayland.id, { ...base, displayServer: 'wayland' });
    const listed = (await app.inject({ method: 'GET', url: '/api/computers' })).json().computers as {
      id: string;
      portalFree: boolean | null;
    }[];
    expect(listed.find(row => row.id === x11.id)!.portalFree).toBe(true);
    expect(listed.find(row => row.id === wayland.id)!.portalFree).toBe(false);
    vi.spyOn(controller, 'observe').mockRejectedValue(new Error('down'));
    expect(
      (await app.inject({ method: 'GET', url: '/api/computers' }))
        .json()
        .computers.every((row: { portalFree: unknown }) => row.portalFree === null),
    ).toBe(true); // unknown offline
    vi.spyOn(controller, 'limits').mockResolvedValue({
      cpuCores: { min: 1, max: 8, default: 2 },
      memoryGiB: { min: 1, max: 16, default: 4 },
      timezoneDefault: 'UTC',
    });
    // The computer count comes from Settings → Swarm, not the controller.
    expect((await app.inject({ method: 'GET', url: '/api/computers/settings-limits' })).json().maxComputers).toBe(4);
    await app.inject({ method: 'PATCH', url: '/api/settings/swarm', payload: { maxComputers: 7 } });
    expect((await app.inject({ method: 'GET', url: '/api/computers/settings-limits' })).json().maxComputers).toBe(7);
  } finally {
    await app.close();
    await database.close();
  }
});

it('keeps computers’ files where Settings → Storage says when they are made, and rebuilds, clears and measures them', async () => {
  const { app, database, calls, controller, observed } = await fixture();
  const storageCalls: unknown[] = [];
  controller.create = async (id, name, settings, _max, storage) => {
    storageCalls.push(['create', storage]);
    observed.set(id, {
      status: 'running',
      cpuPercent: null,
      memoryBytes: null,
      memoryLimitBytes: null,
      cpuCount: null,
    });
  };
  controller.remove = async (id, _name, storage) => {
    storageCalls.push(['remove', storage]);
    observed.delete(id);
  };
  controller.replaceStopped = async (_id, _name, _settings, options) => {
    storageCalls.push(['rebuild', options]);
  };
  controller.checkStorageFolder = async (kind, folder) => {
    if (folder === '/mnt/unplugged') throw new ControllerError(409, `The ${kind} folder is not ready.`);
  };
  controller.clearCache = async id => void calls.push(`clear:${id}`);
  controller.storageUsage = async () => ({
    lastStart: 'failed: apt:gone 2026-10-01T08:00:00Z',
    storage: [
      { kind: 'keep', bytes: 2048, folder: '/srv/keep' },
      { kind: 'cache', bytes: 512, folder: null },
    ],
  });
  try {
    // Unset by default: computers use their own Docker volumes.
    expect((await app.inject('/api/computer-storage')).json()).toEqual({
      keepFolder: null,
      cacheFolder: null,
      markers: { keep: '.agent-swarm-keep-root', cache: '.agent-swarm-cache-root' },
    });
    // A folder without its marker (or whose disk is missing) is refused and nothing is saved.
    const refused = await app.inject({
      method: 'PUT',
      url: '/api/computer-storage',
      payload: { keepFolder: '/mnt/unplugged', cacheFolder: null },
    });
    expect([refused.statusCode, refused.json().message]).toEqual([409, 'The keep folder is not ready.']);
    expect((await app.inject('/api/computer-storage')).json().keepFolder).toBeNull();
    await app.inject({
      method: 'PUT',
      url: '/api/computer-storage',
      payload: { keepFolder: '/srv/keep', cacheFolder: '' },
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Stored', requestKey: crypto.randomUUID() },
    });
    expect(created.json()).toMatchObject({
      keepFolder: '/srv/keep',
      cacheFolder: null,
      keptPaths: ['/home/agent', '/usr/local'],
      outdated: false,
    });
    const id = created.json().id;
    expect(storageCalls[0]).toEqual([
      'create',
      { keepFolder: '/srv/keep', cacheFolder: null, keptPaths: ['/home/agent', '/usr/local'] },
    ]);
    // Changing Settings later does not move it.
    await app.inject({ method: 'PUT', url: '/api/computer-storage', payload: { keepFolder: null, cacheFolder: null } });
    // A refused start (its folder's disk is missing) leaves it off, so it can still be rebuilt or cleared.
    const start = controller.start;
    controller.start = async () => {
      throw new ControllerError(409, 'The Keep folder is not ready.');
    };
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'stop' } });
    expect(
      (await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'start' } }))
        .statusCode,
    ).toBe(409);
    expect(
      (await database.client.computer.findUnique({ where: { id }, select: { desiredState: true } }))?.desiredState,
    ).toBe('stopped');
    controller.start = start;
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'start' } });
    // Clearing its cache and rebuilding it need it powered off.
    expect((await app.inject({ method: 'POST', url: `/api/computers/${id}/cache/clear` })).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/api/computers/${id}/power`, payload: { action: 'stop' } });
    expect((await app.inject({ method: 'POST', url: `/api/computers/${id}/cache/clear` })).json()).toEqual({
      cleared: true,
    });
    expect(calls).toContain(`clear:${id}`);
    const rebuilt = await app.inject({
      method: 'POST',
      url: `/api/computers/${id}/settings/replacement`,
      payload: {
        cpuCores: 4,
        memoryGiB: 4,
        timezone: 'America/Toronto',
        confirmReplacement: true,
        keptPaths: ['/var/lib/postgresql'],
        image: 'current',
      },
    });
    expect(rebuilt.json().keptPaths).toEqual(['/home/agent', '/var/lib/postgresql']);
    expect(storageCalls[1]).toEqual(['rebuild', { image: 'current', keptPaths: ['/var/lib/postgresql'] }]);
    expect((await app.inject(`/api/computers/${id}/storage`)).json()).toMatchObject({
      lastStart: 'failed: apt:gone 2026-10-01T08:00:00Z',
      storage: [{ kind: 'keep' }, { kind: 'cache' }],
    });
    // Deleting it deletes its folders where they are, whatever Settings says now.
    await app.inject({ method: 'DELETE', url: `/api/computers/${id}`, payload: { confirmation: 'Stored' } });
    expect(storageCalls.at(-1)).toEqual([
      'remove',
      { keepFolder: '/srv/keep', cacheFolder: null, keptPaths: ['/home/agent', '/var/lib/postgresql'] },
    ]);
  } finally {
    await app.close();
    await database.close();
  }
});

it('never shows a computer as off when its restart ends while its state is being read', async () => {
  const { app, database, controller, observed } = await fixture();
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Quick', requestKey: crypto.randomUUID() },
    });
    const id = created.json().id;
    let release = () => {};
    const gate = new Promise<void>(resolve => (release = resolve));
    controller.replaceStopped = async () => {
      if (observed.get(id)?.status === 'running') throw new ControllerError(409, 'Power off this computer first.');
      await gate;
    };
    await app.inject({
      method: 'POST',
      url: `/api/computers/${id}/settings/replacement`,
      payload: {
        cpuCores: 4,
        memoryGiB: 4,
        timezone: 'America/Toronto',
        confirmReplacement: true,
        restart: true,
        image: 'current',
      },
    });
    const list = async () => (await app.inject('/api/computers')).json().computers[0];
    await vi.waitFor(async () => expect((await list()).restart.step).toBe('rebuilding'));
    // Docker answers with what it saw at first: the computer still off. By then it is back.
    const observe = controller.observe;
    controller.observe = async () => {
      const seen = new Map([...observed].map(([key, value]) => [key, { ...value }]));
      release();
      await vi.waitFor(() => expect(observed.get(id)?.status).toBe('running'));
      await new Promise(resolve => setTimeout(resolve, 50));
      return seen;
    };
    expect((await list()).state).toBe('restarting');
    controller.observe = observe;
    expect(await list()).toMatchObject({ state: 'running', restart: null });
  } finally {
    await app.close();
    await database.close();
  }
});

it('restarts a running computer in the background to rebuild it, and starts it again as it was when that fails', async () => {
  const { app, database, calls, controller, observed } = await fixture();
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Busy', requestKey: crypto.randomUUID() },
    });
    const id = created.json().id;
    let refuse: ControllerError | null = null;
    let release = () => {};
    let gate = Promise.resolve();
    // Like the real controller: bad paths first, then the power state, then the rebuild itself.
    controller.replaceStopped = async (_id, _name, _settings, options) => {
      if (options?.keptPaths?.includes('/etc')) throw new ControllerError(400, 'That path cannot be kept.');
      if (observed.get(id)?.status === 'running') throw new ControllerError(409, 'Power off this computer first.');
      await gate;
      if (refuse) throw refuse;
      calls.push(`rebuild:${options?.image}`);
    };
    const url = `/api/computers/${id}`;
    const rebuild = (extra: object) =>
      app.inject({
        method: 'POST',
        url: `${url}/settings/replacement`,
        payload: { cpuCores: 4, memoryGiB: 4, timezone: 'America/Toronto', confirmReplacement: true, ...extra },
      });
    const shown = async () => (await app.inject('/api/computers')).json().computers[0];
    const finished = () => vi.waitFor(async () => expect((await shown()).state).not.toBe('restarting'));
    const desired = async () => (await database.client.computer.findUnique({ where: { id } }))?.desiredState;
    calls.length = 0;
    // Without `restart` a running computer is never touched, nor is it for a path that would be refused anyway.
    expect((await rebuild({ image: 'current' })).statusCode).toBe(409);
    const badPath = await rebuild({ restart: true, keptPaths: ['/etc'] });
    expect([badPath.statusCode, badPath.json().message]).toEqual([400, 'That path cannot be kept.']);
    expect(calls).toEqual([]);
    expect(await shown()).toMatchObject({ state: 'running', restart: null });

    // Answered at once; the list then follows it, and everything else that changes the computer waits.
    gate = new Promise(resolve => (release = resolve));
    const accepted = await rebuild({ restart: true, image: 'current', keptPaths: ['/var/lib/postgresql'] });
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json()).toMatchObject({ state: 'restarting', restart: { step: 'stopping', update: true } });
    await vi.waitFor(async () => expect((await shown()).restart.step).toBe('rebuilding'));
    const blocked = await Promise.all([
      app.inject({ method: 'POST', url: `${url}/power`, payload: { action: 'start' } }),
      app.inject({
        method: 'PATCH',
        url: `${url}/settings`,
        payload: { cpuCores: 2, memoryGiB: 4, timezone: 'America/Toronto' },
      }),
      app.inject({ method: 'POST', url: `${url}/cache/clear` }),
      app.inject({ method: 'DELETE', url, payload: { confirmation: 'Busy' } }),
      rebuild({ restart: true, image: 'current' }),
    ]);
    for (const answer of blocked)
      expect([answer.statusCode, answer.json().message]).toEqual([
        409,
        'This computer is restarting. Try again when it is back.',
      ]);
    release();
    await finished();
    expect(await shown()).toMatchObject({
      state: 'running',
      restart: null,
      keptPaths: ['/home/agent', '/var/lib/postgresql'],
    });
    expect(calls).toEqual([`stop:${id}:Busy`, 'rebuild:current', `start:${id}:Busy`]);
    expect(await desired()).toBe('running');

    calls.length = 0;
    refuse = new ControllerError(503, 'Docker is busy.');
    expect((await rebuild({ restart: true, image: 'current' })).statusCode).toBe(202);
    await finished();
    const message = 'The computer was not rebuilt; it was started again as it was. Docker is busy.';
    expect(await shown()).toMatchObject({ state: 'running', restart: { step: 'failed', message } });
    expect(calls).toEqual([`stop:${id}:Busy`, `start:${id}:Busy`]);
    expect(await desired()).toBe('running');
    await vi.waitFor(async () => {
      const row = await database.client.auditEvent.findFirst({
        where: { targetId: id, outcome: 'failed' },
        orderBy: { sequence: 'desc' },
      });
      expect(row?.detail).toContain('Docker is busy.');
    });

    // Rebuilt, but it cannot start: it says so and stays off, so it can be fixed and powered on.
    refuse = null;
    const start = controller.start;
    controller.start = async () => {
      throw new ControllerError(409, 'The Keep folder is not ready.');
    };
    await rebuild({ restart: true, image: 'current' });
    await finished();
    expect((await shown()).restart.message).toContain('was rebuilt but did not start');
    expect(await desired()).toBe('stopped');
    expect((await rebuild({ restart: true, image: 'current' })).statusCode).toBe(409);
    // The next action on it takes the notice away.
    controller.start = start;
    await app.inject({ method: 'POST', url: `${url}/power`, payload: { action: 'start' } });
    expect(await shown()).toMatchObject({ state: 'running', restart: null });
  } finally {
    await app.close();
    await database.close();
  }
});

it('logs computers being created and deleted in the audit log', async () => {
  const { app, database } = await fixture();
  try {
    const requestKey = crypto.randomUUID();
    const create = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Audit box', requestKey },
    });
    expect(create.statusCode).toBe(201);
    // A retried create answers the same computer again: nothing new to log.
    const retry = await app.inject({
      method: 'POST',
      url: '/api/computers',
      payload: { name: 'Audit box', requestKey },
    });
    expect(retry.statusCode).toBe(200);
    const { id } = create.json();
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/computers/${id}`,
      payload: { confirmation: 'Audit box' },
    });
    expect(removed.statusCode).toBeLessThan(300);
    const rows = await database.client.auditEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(rows.map(row => [row.kind, row.outcome, row.targetId, row.targetName])).toEqual([
      ['computer.create', 'ok', id, 'Audit box'],
      ['computer.delete', 'ok', id, 'Audit box'],
    ]);
  } finally {
    await app.close();
  }
});

it('deletes in the background: it answers at once, shows it until the computer is gone, and says why when it fails', async () => {
  const { app, database, controller } = await fixture();
  try {
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/api/computers',
        payload: { name: 'Big files', requestKey: crypto.randomUUID() },
      })
    ).json();
    const remove = () =>
      app.inject({ method: 'DELETE', url: `/api/computers/${id}`, payload: { confirmation: 'Big files' } });
    const list = async () => (await app.inject({ method: 'GET', url: '/api/computers' })).json().computers;
    let end = (_error?: Error) => {};
    controller.remove = () =>
      new Promise((resolve, reject) => (end = error => void (error ? reject(error) : resolve())));

    const accepted = await remove();
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json()).toMatchObject({ id, state: 'deleting', removal: { message: null } });
    expect(await list()).toMatchObject([{ id, state: 'deleting', removal: { message: null } }]);
    // Nothing else can be done with it meanwhile.
    const power = await app.inject({
      method: 'POST',
      url: `/api/computers/${id}/power`,
      payload: { action: 'stop' },
    });
    expect(power.statusCode).toBe(409);

    await vi.waitFor(() => end(new ControllerError(409, 'Its Keep folder is not mounted.')));
    await vi.waitFor(async () =>
      expect(await list()).toMatchObject([
        { id, state: 'deleting', removal: { message: 'Its Keep folder is not mounted.' } },
      ]),
    );
    await vi.waitFor(async () =>
      expect(
        await database.client.auditEvent.findMany({ where: { kind: 'computer.delete', outcome: 'failed' } }),
      ).toMatchObject([{ targetId: id, targetName: 'Big files' }]),
    );

    // Tried again. A list being made while it ends still shows it as deleting, not as a deletion that failed.
    expect((await remove()).json().removal.message).toBe(null);
    const observe = controller.observe;
    controller.observe = async () => {
      end();
      await vi.waitFor(async () => expect(await database.client.computer.count()).toBe(0));
      return observe();
    };
    expect(await list()).toMatchObject([{ id, state: 'deleting', removal: { message: null } }]);
    controller.observe = observe;
    expect(await list()).toEqual([]);
  } finally {
    await app.close();
    await database.close();
  }
});

it('finishes a deletion the last shutdown cut off when the backend starts', async () => {
  const { app, database, calls } = await fixture();
  try {
    const store = new ComputerStore(database);
    const { computer } = await store.reserve('Cut off', crypto.randomUUID());
    await store.markRunning(computer.id);
    await store.markDeleting(computer.id, 'Cut off');
    // Not running (yet): it can be deleted again.
    const [shown] = (await app.inject({ method: 'GET', url: '/api/computers' })).json().computers;
    expect(shown.removal.message).toContain('interrupted');
    await app.listen({ host: '127.0.0.1', port: 0 });
    await vi.waitFor(async () => expect(await database.client.computer.count()).toBe(0));
    expect(calls).toEqual([`remove:${computer.id}:Cut off`]);
  } finally {
    await app.close();
    await database.close();
  }
});
