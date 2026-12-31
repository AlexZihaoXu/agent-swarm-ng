import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { ControllerError, type StartupStatus } from '../computer-controller-client';
import { prepareDatabase } from '../test-database';
import { buildProtectedApp } from './app';
import { rememberStartAnyway, startupStatus } from './startup';

const problems = [{ label: 'Second SSD', detail: 'This disk is not connected, or was not found.' }];
const held: StartupStatus = { protected: true, bootId: 'boot-1', problems };
const free: StartupStatus = { protected: false, bootId: 'boot-1', problems: [] };

it('asks the controller only when something is required, and holds back when nobody can tell', async () => {
  const data = await mkdtemp(join(tmpdir(), 'protected-'));
  try {
    const controller = { startup: vi.fn(async () => held), releaseStartup: vi.fn(async () => free) };
    const ask = (required: string | undefined) => startupStatus(controller, data, { required, waitMs: 5, stepMs: 1 });
    expect((await ask('')).protected).toBe(false);
    expect(controller.startup).not.toHaveBeenCalled();
    expect(await ask('disk:b')).toEqual(held);

    // Started anyway: that holds for this start of the host, not for the next.
    await rememberStartAnyway(data, 'boot-1');
    expect(await ask('disk:b')).toEqual(free);
    expect(controller.releaseStartup).toHaveBeenCalledWith(true);
    controller.startup.mockResolvedValue({ ...held, bootId: 'boot-2' });
    expect((await ask('disk:b')).protected).toBe(true);

    controller.startup.mockRejectedValue(new ControllerError(404, 'Not found.'));
    expect((await ask('disk:b')).protected).toBe(false); // an older controller
    controller.startup.mockRejectedValue(new Error('refused'));
    expect(await ask('disk:b')).toMatchObject({ protected: true, problems: [{ label: 'Computer controller' }] });
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});

it('serves only sign-in, the reason and the way out', async () => {
  const platform = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  let now = held;
  const left = vi.fn();
  const release = vi.fn(async (anyway: boolean) => (anyway ? free : now));
  const app = await buildProtectedApp({ platform, status: held, release, left });
  try {
    expect((await app.inject({ url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/session' })).json()).toMatchObject({
      signedIn: false,
      protectedMode: true,
    });
    expect((await app.inject({ url: '/api/startup' })).statusCode).toBe(401);
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { name: 'Admin', password: 'correct horse' },
    });
    const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
    const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    expect((await call('GET', '/api/auth/session')).json()).toMatchObject({ signedIn: true, protectedMode: true });
    expect((await call('GET', '/api/startup')).json()).toEqual({ protected: true, problems });
    const agents = await call('GET', '/api/agents');
    expect(agents.statusCode).toBe(503);
    expect(agents.headers['x-swarm-protected']).toBe('1');

    expect((await call('POST', '/api/startup/leave', {})).json().protected).toBe(true);
    expect(left).not.toHaveBeenCalled();
    expect((await call('POST', '/api/startup/leave', { anyway: true })).json()).toEqual({
      protected: false,
      problems: [],
    });
    expect(left).toHaveBeenCalledExactlyOnceWith(true);
    now = free;
    await call('POST', '/api/startup/leave', {});
    expect(left).toHaveBeenCalledTimes(1);
    expect(await platform.client.auditEvent.findFirst({ where: { kind: 'system.start' } })).toMatchObject({
      actor: 'Admin',
      outcome: 'ok',
    });
  } finally {
    await app.close();
    await platform.close();
  }
});
