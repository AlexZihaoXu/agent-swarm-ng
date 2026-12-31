import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { prepareDatabase } from './test-database';
import { AgentTimers, MAX_ACTIVE_TIMERS, TimerError, type Deliver } from './agent-timers';

async function setup() {
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const agent = await database.createAgent({ name: 'A', endpointId: 'mock', model: 'model', thinkingLevel: 'off' });
  let clock = Date.parse('2026-09-29T12:00:00.000Z');
  const events: { agentId: string; kind: string; text: string; human: boolean; eventId?: string }[] = [];
  const make = (answer: () => Awaited<ReturnType<Deliver>> = () => true) =>
    new AgentTimers(
      database,
      async (agentId, kind, text, human, eventId) => {
        events.push({ agentId, kind, text, human, eventId });
        return answer();
      },
      () => clock,
    );
  return { database, agent, events, make, advance: (ms: number) => (clock += ms) };
}

it('a timer fires once, with its note and the authority it was set with', async () => {
  const { database, agent, events, make, advance } = await setup();
  const timers = make();
  try {
    const timer = await timers.create(agent.id, {
      kind: 'timer',
      delaySeconds: 60,
      note: 'check the build',
      human: true,
    });
    await timers.check();
    expect(events).toHaveLength(0);
    advance(60_000);
    await timers.check();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ agentId: agent.id, kind: 'timer', human: true });
    expect(events[0].text).toContain(`timer ${timer.id} fired at 2026-09-29T12:01:00.000Z`);
    expect(events[0].text).toContain('Note: check the build');
    advance(60_000);
    await timers.check();
    expect(events).toHaveLength(1);
    expect(await timers.list(agent.id)).toEqual([]);
  } finally {
    timers.close();
    await database.close();
  }
});

it('a reminder counts its firings, shows the previous one, marks the last and then finishes', async () => {
  const { database, agent, events, make, advance } = await setup();
  const timers = make();
  try {
    await timers.create(agent.id, {
      kind: 'reminder',
      delaySeconds: 30,
      everySeconds: 30,
      times: 3,
      note: 'stretch',
      human: false,
    });
    for (let i = 0; i < 3; i++) {
      advance(30_000);
      await timers.check();
    }
    expect(events.map(event => event.text.match(/: (\d\/\d)/)?.[1])).toEqual(['1/3', '2/3', '3/3']);
    expect(events[0].text).toContain('this is the first');
    expect(events[1].text).toContain('previous at 2026-09-29T12:00:30.000Z');
    expect(events[2].text).toContain('This is the last reminder');
    expect(events[1].text).toContain('Next at 2026-09-29T12:01:30.000Z');
    expect(await timers.list(agent.id)).toEqual([]);
  } finally {
    timers.close();
    await database.close();
  }
});

it('survives a restart: an unlimited reminder resumes and counts what was missed while offline', async () => {
  const { database, agent, events, make, advance } = await setup();
  const before = make();
  await before.create(agent.id, {
    kind: 'reminder',
    delaySeconds: 300,
    everySeconds: 300,
    note: 'poll the queue',
    human: true,
  });
  before.close(); // the platform goes down
  advance(1_050_000); // occurrences at 5, 10 and 15 minutes fell due while it was down
  const after = make();
  try {
    await after.check();
    expect(events).toHaveLength(1);
    expect(events[0].text).toContain('3/∞');
    expect(events[0].text).toContain('2 earlier occurrence(s) were missed');
    expect(events[0].text).toContain('late');
    const [pending] = await after.list(agent.id);
    expect(pending).toMatchObject({
      kind: 'reminder',
      fired: 3,
      total: 'unlimited',
      nextAt: '2026-09-29T12:20:00.000Z',
    });
  } finally {
    after.close();
    await database.close();
  }
});

it('rejects bad timers and caps how many one agent holds; cancelling frees a slot', async () => {
  const { database, agent, make } = await setup();
  const timers = make();
  try {
    for (const bad of [
      { kind: 'timer' as const, delaySeconds: 0 },
      { kind: 'timer' as const, delaySeconds: 60, note: 'x'.repeat(257) },
      { kind: 'timer' as const, delaySeconds: 31 * 24 * 3600 },
      { kind: 'reminder' as const, delaySeconds: 5, everySeconds: 5, note: 'too often' },
      { kind: 'reminder' as const, delaySeconds: 60, everySeconds: 60, times: 0, note: 'never' },
      { kind: 'reminder' as const, delaySeconds: 60, everySeconds: 60 },
      // Faster than every 5 minutes: never endless, at most 360 firings.
      { kind: 'reminder' as const, delaySeconds: 60, everySeconds: 60, note: 'endless and fast' },
      { kind: 'reminder' as const, delaySeconds: 60, everySeconds: 60, times: 361, note: 'too many' },
    ])
      await expect(timers.create(agent.id, { ...bad, human: false })).rejects.toBeInstanceOf(TimerError);
    // Every 5 minutes or slower may repeat until cancelled.
    await timers.cancel(
      agent.id,
      (
        await timers.create(agent.id, {
          kind: 'reminder',
          delaySeconds: 300,
          everySeconds: 300,
          note: 'ok',
          human: false,
        })
      ).id,
    );
    const made = [];
    for (let i = 0; i < MAX_ACTIVE_TIMERS; i++)
      made.push(await timers.create(agent.id, { kind: 'timer', delaySeconds: 600, human: false }));
    await expect(timers.create(agent.id, { kind: 'timer', delaySeconds: 600, human: false })).rejects.toThrow(
      /At most/,
    );
    expect(await timers.cancel(agent.id, made[0].id)).toBe(true);
    expect(await timers.cancel(agent.id, made[0].id)).toBe(false);
    await timers.create(agent.id, { kind: 'timer', delaySeconds: 600, human: false });
  } finally {
    timers.close();
    await database.close();
  }
});

it('keeps a firing until a turn has seen it, and delivers it again after a restart', async () => {
  const { database, agent, events, make, advance } = await setup();
  let timers = make();
  try {
    await timers.create(agent.id, { kind: 'timer', delaySeconds: 30, note: 'call the lab', human: true });
    advance(30_000);
    await timers.check();
    expect(events).toHaveLength(1);
    const first = events[0]!;
    expect(await database.client.pendingTimerEvent.count()).toBe(1);
    // The platform stops before the agent's turn saw it: the next start delivers it again, with the same id.
    timers.close();
    timers = make();
    timers.start();
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events[1]).toMatchObject({ eventId: first.eventId, human: true });
    expect(events[1]!.text).toMatch(
      /^\[Delivered again: this timer fired at .+, but the platform restarted before you saw it\.\]/,
    );
    expect(events[1]!.text).toContain('call the lab');
    // Once a turn has seen it, it is done.
    await timers.seen([first.eventId!]);
    expect(await database.client.pendingTimerEvent.count()).toBe(0);
  } finally {
    timers.close();
    await database.close();
  }
});

it("applies the owner's changes all or nothing, and says what changed", async () => {
  const { database, agent, make } = await setup();
  const timers = make();
  try {
    const timer = await timers.create(agent.id, { kind: 'timer', delaySeconds: 600, note: 'old', human: true });
    const reminder = await timers.create(agent.id, {
      kind: 'reminder',
      delaySeconds: 60,
      everySeconds: 3600,
      note: 'stretch',
      human: true,
    });
    const nextAt = new Date(Date.parse('2026-09-29T12:00:00.000Z') + 7200_000).toISOString();
    // A bad change refuses the whole save.
    await expect(
      timers.edit(agent.id, [
        { id: timer.id, cancel: true },
        { id: reminder.id, everySeconds: 2 },
      ]),
    ).rejects.toThrow(TimerError);
    expect(await timers.list(agent.id)).toHaveLength(2);
    const said = await timers.edit(agent.id, [
      { id: timer.id, cancel: true },
      { id: reminder.id, note: 'drink water', nextAt, total: 5 },
    ]);
    expect(said).toEqual([
      `Cancelled your timer ${timer.id} ("old").`,
      `Changed your reminder ${reminder.id} ("stretch"): note now "drink water", next at ${nextAt}, 5 times in all.`,
    ]);
    expect(await timers.list(agent.id)).toMatchObject([{ id: reminder.id, note: 'drink water', nextAt, total: 5 }]);
    // Unchanged values change nothing (and say nothing).
    expect(await timers.edit(agent.id, [{ id: reminder.id, note: 'drink water' }])).toEqual([]);
    await expect(timers.edit(agent.id, [{ id: timer.id, note: 'x' }])).rejects.toThrow(/no longer exists/);
  } finally {
    timers.close();
    await database.close();
  }
});

/** Allowed clock times and quiet checks, with its owner in Toronto; Tuesday 2026-09-29, 08:00 there. */
async function granted() {
  const f = await setup();
  await f.database.client.agent.update({ where: { id: f.agent.id }, data: { quietChecks: true } });
  const zone = (timeZone: string) => f.database.client.user.updateMany({ data: { timeZone } });
  await zone('America/Toronto');
  return { ...f, zone, hour: 3_600_000 };
}
const morning = { kind: 'reminder' as const, at: '08:30', note: 'check the course page', human: true };

it('refuses clock times and quiet reminders until the owner allows them, and says so', async () => {
  const { database, agent, make } = await setup();
  const timers = make();
  try {
    await expect(timers.create(agent.id, morning)).rejects.toThrow(/Your owner can allow it/);
    const every = { kind: 'reminder' as const, everySeconds: 600, delaySeconds: 600, note: 'look', human: true };
    await expect(timers.create(agent.id, { ...every, quiet: true })).rejects.toThrow(/Your owner can allow it/);
    await timers.grant(agent.id, true);
    await timers.create(agent.id, { ...every, quiet: true });
    for (const bad of [
      { ...morning, everySeconds: 600 },
      { kind: 'reminder' as const, note: 'neither', human: true },
      { ...morning, at: '24:00' },
      { ...morning, days: [] },
      { ...morning, delaySeconds: 5 },
      { ...every, days: ['mon' as const] },
      { ...every, everySeconds: 299, times: 3, quiet: true },
    ])
      await expect(timers.create(agent.id, bad)).rejects.toThrow(TimerError);
  } finally {
    timers.close();
    await database.close();
  }
});

it("fires at a clock time in the owner's zone, follows a changed zone, and catches up once after an outage", async () => {
  const { database, agent, events, make, advance, zone, hour } = await granted();
  let timers = make();
  try {
    const reminder = await timers.create(agent.id, { ...morning, days: ['fri', 'tue'] });
    expect(reminder).toMatchObject({
      at: '08:30',
      days: ['tue', 'fri'],
      timeZone: 'America/Toronto',
      nextAt: '2026-09-29T12:30:00.000Z',
    });
    expect(reminder).not.toHaveProperty('everySeconds');
    advance(hour / 2);
    await timers.check();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'reminder', human: true });
    expect(events[0]!.text).toContain('1/∞ (every Tue, Fri at 08:30, America/Toronto; this is the first)');
    expect(events[0]!.text).toContain('Next at 2026-10-02T12:30:00.000Z.');
    // The owner moves: the same clock time, there.
    await zone('Europe/London');
    expect(await timers.list(agent.id)).toMatchObject([
      { timeZone: 'Europe/London', nextAt: '2026-10-02T07:30:00.000Z' },
    ]);
    // Down over Friday and the next Tuesday: once, late, with the other one counted.
    timers.close();
    advance(8 * 24 * hour);
    timers = make();
    await timers.check();
    expect(events).toHaveLength(2);
    expect(events[1]!.text).toMatch(/3\/∞ .*is \d+s late .* 1 earlier occurrence\(s\) were missed/);
    expect(events[1]!.text).toContain('Next at 2026-10-09T07:30:00.000Z.');
  } finally {
    timers.close();
    await database.close();
  }
});

it('pauses without the grant, shows it, and skips what came due meanwhile', async () => {
  const { database, agent, events, make, advance, hour } = await granted();
  const timers = make();
  try {
    await timers.create(agent.id, morning);
    await timers.create(agent.id, {
      kind: 'reminder',
      everySeconds: 3600,
      delaySeconds: 3600,
      note: 'stretch',
      human: true,
    });
    await timers.grant(agent.id, false);
    advance(hour);
    await timers.check();
    expect(events.map(event => event.text)).toEqual([expect.stringContaining('stretch')]);
    const paused = (await timers.list(agent.id)).map(timer => [timer.note, timer.paused]);
    expect(paused).toEqual([
      ['check the course page', true],
      ['stretch', undefined],
    ]);
    await timers.grant(agent.id, true);
    await timers.check();
    expect(events).toHaveLength(1);
    expect((await timers.list(agent.id)).find(timer => timer.at)).toMatchObject({
      nextAt: '2026-09-30T12:30:00.000Z',
      fired: 0,
    });
  } finally {
    timers.close();
    await database.close();
  }
});

it('keeps one quiet check pending, shows its note to the next, and delivers it again after a restart', async () => {
  const { database, agent, events, make, advance } = await granted();
  // Checks that end only when told to, as with a busy agent.
  let finish = () => {};
  const quiet = () => make(() => ({ finished: new Promise<void>(resolve => (finish = resolve)) }));
  let timers = quiet();
  try {
    const { id } = await timers.create(agent.id, {
      kind: 'reminder',
      everySeconds: 600,
      delaySeconds: 600,
      quiet: true,
      note: 'new assignments?',
      human: false,
    });
    const step = async () => {
      advance(600_000);
      await timers.check();
    };
    await step();
    await step();
    // The second firing is counted, but the first check still stands for it.
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'quiet', human: false });
    expect(events[0]!.text).toContain('No note from an earlier check.');
    expect(await database.client.pendingTimerEvent.count()).toBe(1);

    // Stopped before it ran: the next start delivers it again.
    timers.close();
    timers = quiet();
    await timers.start();
    expect(events).toHaveLength(2);
    expect(events[1]!.eventId).toBe(events[0]!.eventId);
    expect(events[1]!.text).toMatch(/^\[Delivered again: this quiet check was due at/);
    expect(await timers.mayCheck(agent.id, events[1]!.eventId!)).toBe(true);
    await timers.checked(agent.id, id, events[1]!.eventId!, { result: 'nothing', note: 'Newest: assignment 2.' });
    finish();
    expect(await database.client.pendingTimerEvent.count()).toBe(0);

    await step();
    expect(events).toHaveLength(3);
    expect(events[2]!.text).toContain('3/∞');
    expect(events[2]!.text).toMatch(/note you left at an earlier check, 2026-09-29 12:20 UTC: Newest: assignment 2\./);
    // A failed check stays pending until a newer one replaces it; only the last few outcomes are kept.
    for (let index = 0; index < 6; index++) {
      await timers.checked(agent.id, id, events.at(-1)!.eventId!, { result: 'failed' });
      finish();
      await step();
      expect(await database.client.pendingTimerEvent.count()).toBe(1);
    }
    const [listed] = await timers.list(agent.id);
    expect(listed!.outcomes).toHaveLength(5);
    // Cancelled while it waits, or no longer allowed: it does not start.
    await timers.grant(agent.id, false);
    expect(await timers.mayCheck(agent.id, events.at(-1)!.eventId!)).toBe(false);
    expect(await database.client.pendingTimerEvent.count()).toBe(0);
  } finally {
    timers.close();
    await database.close();
  }
});

it("applies the owner's changes to a clock-time reminder", async () => {
  const { database, agent, make } = await granted();
  const timers = make();
  try {
    const { id } = await timers.create(agent.id, morning);
    await expect(timers.edit(agent.id, [{ id, everySeconds: 600 }])).rejects.toThrow(/time and days/);
    expect(await timers.edit(agent.id, [{ id, at: '09:00', days: ['mon', 'wed'], quiet: true }])).toEqual([
      `Changed your reminder ${id} ("check the course page"): every Mon, Wed at 09:00 (America/Toronto), next at 2026-09-30T13:00:00.000Z, now quiet (only tell your owner if something changed).`,
    ]);
    expect(await timers.edit(agent.id, [{ id, days: ['wed', 'mon'], quiet: true }])).toEqual([]);
    const fast = await timers.create(agent.id, {
      kind: 'reminder',
      everySeconds: 60,
      delaySeconds: 60,
      times: 3,
      note: 'fast',
      human: true,
    });
    await expect(timers.edit(agent.id, [{ id: fast.id, quiet: true }])).rejects.toThrow(/at most often/);
    await expect(timers.edit(agent.id, [{ id: fast.id, at: '09:00' }])).rejects.toThrow(/time of day/);
  } finally {
    timers.close();
    await database.close();
  }
});
