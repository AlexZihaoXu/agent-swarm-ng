import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { prepareDatabase } from './test-database';
import { EndpointStore } from './endpoint-store';
import { CodexProvider } from './codex-provider';
import { AgentRuns } from './agent-runs';
import { DmBroker } from './dm-broker';
import type { DiscordPresence } from './discord/presence';
import { createNoteTool, HeartbeatScheduler, inHours, type HeartbeatBranch } from './heartbeat';

type Message = { role: string; content: unknown; tool_calls?: { function: { name: string } }[] };
/**
 * A scripted model. On a heartbeat it calls `first` (a read, or a change), then stops; asked for a note it leaves
 * one (or not). A real message is answered with send_message.
 */
async function fixture(script: {
  first: 'help' | 'send_message';
  note?: string;
  arrive?: () => void;
  /** Rows left by the run a restart interrupted, written before the broker starts. */
  interrupted?: (agentId: string, channelId: string) => { label: string; state?: string }[];
}) {
  const asked: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body: { model: string; messages: Message[] } = JSON.parse(Buffer.concat(chunks).toString());
    const last = body.messages.at(-1)!;
    const text = JSON.stringify(last.content);
    if (last.role === 'user') asked.push(text);
    const channel = /\[channel: ([^\]]+)\]/.exec(JSON.stringify(body.messages))?.[1];
    let call: { name: string; args: object } | undefined;
    if (last.role === 'user' && text.includes('Leave a short note for yourself'))
      call = script.note ? { name: 'leave_note', args: { text: script.note } } : undefined;
    else if (last.role === 'user' && (text.includes('Heartbeat ') || text.includes('Restart check ')))
      call =
        script.first === 'help'
          ? { name: 'help', args: { class: 'r' } }
          : { name: 'send_message', args: { channelId: channel, text: 'Build finished.' } };
    else if (last.role === 'user' && text.includes('Real question'))
      call = { name: 'send_message', args: { channelId: channel, text: 'Answer.' } };
    else if (last.role === 'tool' && script.arrive) {
      script.arrive();
      script.arrive = undefined;
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta: object, finish_reason: string | null = null) =>
      response.write(
        `data: ${JSON.stringify({ id: 't', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      );
    chunk({ role: 'assistant' });
    if (call)
      chunk({
        tool_calls: [
          {
            index: 0,
            id: crypto.randomUUID(),
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          },
        ],
      });
    else chunk({ content: 'Nothing to do.' });
    chunk({}, call ? 'tool_calls' : 'stop');
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const folder = await mkdtemp(join('.scratch', 'heartbeat-'));
  const endpoints = new EndpointStore(join(folder, 'endpoints.json'));
  await endpoints.save({
    id: 'mock',
    name: 'Mock',
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
  });
  const agent = await database.createAgent({
    name: 'A',
    endpointId: 'mock',
    model: 'test-model',
    thinkingLevel: 'off',
  });
  const runId = crypto.randomUUID();
  for (const [index, row] of (script.interrupted?.(agent.id, agent.channels[0].id) ?? []).entries())
    await database.client.activity.create({
      data: {
        id: `${runId}:${index}`,
        agentId: agent.id,
        runId,
        channelId: agent.channels[0].id,
        kind: 'status',
        label: row.label,
        text: '',
        timestamp: Date.now() - 60_000 + index,
        revision: 1,
        state: row.state,
      },
    });
  const runs = new AgentRuns();
  const broker = new DmBroker(database, endpoints, new CodexProvider(), runs);
  await broker.ready();
  // The agent's Discord status: each time it would turn (or stay) online.
  const online = vi.fn();
  broker.discord = {
    store: {},
    connections: { status: () => ({ state: 'off' }) },
    presence: { active: online } as unknown as DiscordPresence,
  } as unknown as DmBroker['discord'];
  const idle = () => vi.waitFor(() => expect(runs.snapshot()).toHaveLength(0), { timeout: 30000 });
  const saved = async () => JSON.stringify((await broker.sessions.load(agent.id))?.getEntries() ?? []);
  const labels = async () =>
    (await database.client.activity.findMany({ where: { agentId: agent.id }, orderBy: { sequence: 'asc' } })).map(
      row => `${row.label}: ${row.text}`,
    );
  const close = async () => {
    broker.close();
    await runs.shutdown();
    await broker.settled();
    await database.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(folder, { recursive: true, force: true });
  };
  /** Until a restart check has ended (it starts just after start-up). */
  const checked = () =>
    vi.waitFor(async () => expect((await labels()).join('\n')).toContain('Restart check ended'), { timeout: 30000 });
  return { database, agent, runs, broker, idle, saved, labels, close, asked, checked, endpoints, online };
}

it('drops a quiet heartbeat from the saved context, keeping only the note it chose to leave', async () => {
  const f = await fixture({ first: 'help', note: 'Build still running; look again at 15:00.' });
  try {
    await f.broker.startHeartbeat(f.agent.id, 'Check the nightly build.');
    await f.idle();
    const saved = await f.saved();
    expect(saved).not.toContain('Check the nightly build.');
    expect(saved).not.toContain('Nothing to do.');
    expect(saved).toContain('note to self] Build still running; look again at 15:00.');
    const log = (await f.labels()).join('\n');
    expect(log).toContain('Heartbeat ended');
    expect(log).toContain('Heartbeat dropped: Nothing changed. Note kept in its context: Build still running');
    expect(await f.database.client.message.count()).toBe(0);
    expect(f.online).not.toHaveBeenCalled();
    // Without a note nothing is kept at all.
    const before = await f.saved();
    const next = await fixture({ first: 'help' });
    try {
      await next.broker.startHeartbeat(next.agent.id, '');
      await next.idle();
      expect(await next.saved()).not.toContain('Heartbeat');
      expect((await next.labels()).join('\n')).toContain('nothing was kept in its context');
    } finally {
      await next.close();
    }
    expect(await f.saved()).toBe(before);
  } finally {
    await f.close();
  }
}, 60_000);

it('promotes a heartbeat at its first change and keeps it all', async () => {
  const f = await fixture({ first: 'send_message', note: 'never asked' });
  try {
    await f.broker.startHeartbeat(f.agent.id, 'Check the nightly build.');
    await f.idle();
    const saved = await f.saved();
    expect(saved).toContain('Check the nightly build.');
    expect(saved).toContain('This heartbeat is now your real turn (you called send_message)');
    expect(saved).not.toContain('never asked');
    expect((await f.labels()).join('\n')).toContain(
      'Heartbeat promoted: It became a real turn: you called send_message.',
    );
    expect((await f.database.client.message.findMany()).map(message => message.text)).toEqual(['Build finished.']);
  } finally {
    await f.close();
  }
}, 60_000);

it('promotes a heartbeat when a real message arrives during it', async () => {
  let f!: Awaited<ReturnType<typeof fixture>>;
  f = await fixture({
    first: 'help',
    arrive: () => {
      const id = crypto.randomUUID();
      f.runs.offer(
        f.agent.id,
        { role: 'user', id, text: 'Real question', timestamp: Date.now() },
        { type: 'message', channelId: f.agent.channels[0].id },
      );
    },
  });
  try {
    await f.broker.startHeartbeat(f.agent.id, 'Check the nightly build.');
    await f.idle();
    const saved = await f.saved();
    expect(saved).toContain('Check the nightly build.');
    expect(saved).toContain('Real question');
    expect((await f.labels()).join('\n')).toContain(
      'Heartbeat promoted: It became a real turn: a new message arrived.',
    );
    expect((await f.database.client.message.findMany()).map(message => message.text)).toContain('Answer.');
    expect(f.online).toHaveBeenCalled();
  } finally {
    await f.close();
  }
}, 60_000);

it('starts heartbeats when due, inside active hours, only while the agent is idle', async () => {
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  try {
    const agent = await database.createAgent({ name: 'A', endpointId: 'm', model: 'm', thinkingLevel: 'off' });
    await database.client.agent.update({
      where: { id: agent.id },
      data: { heartbeatEnabled: true, heartbeatMinutes: 30, heartbeatChecklist: 'Look.' },
    });
    let now = 0,
      idle = false;
    const started: string[] = [];
    const scheduler = new HeartbeatScheduler(
      database,
      () => idle,
      async (_id, checklist) => void started.push(checklist),
      () => now,
    );
    await scheduler.tick();
    now = 29 * 60_000;
    idle = true;
    await scheduler.tick();
    expect(started).toEqual([]);
    now = 31 * 60_000;
    idle = false;
    await scheduler.tick();
    expect(started).toEqual([]);
    idle = true;
    await scheduler.tick();
    expect(started).toEqual(['Look.']);
    // Real work resets the clock.
    now = 50 * 60_000;
    scheduler.active(agent.id);
    now = 70 * 60_000;
    await scheduler.tick();
    expect(started).toHaveLength(1);
    now = 81 * 60_000;
    await scheduler.tick();
    expect(started).toHaveLength(2);
  } finally {
    await database.close();
  }
  const at = (hours: number, minutes = 0) => new Date(2026, 9, 1, hours, minutes);
  expect(inHours('', '', at(3))).toBe(true);
  expect(inHours('09:00', '17:00', at(9))).toBe(true);
  expect(inHours('09:00', '17:00', at(17))).toBe(false);
  expect(inHours('22:00', '06:00', at(23, 30))).toBe(true);
  expect(inHours('22:00', '06:00', at(12))).toBe(false);
});

it('promotes a heartbeat whose first input already includes a real message', async () => {
  const f = await fixture({ first: 'help', note: 'should not be kept' });
  try {
    await f.broker.startHeartbeat(f.agent.id, 'Check the nightly build.');
    // Offered while the heartbeat is still starting: it is read together with the heartbeat prompt.
    f.runs.offer(
      f.agent.id,
      { role: 'user', id: crypto.randomUUID(), text: 'Real question', timestamp: Date.now() },
      { type: 'message', channelId: f.agent.channels[0].id },
    );
    await f.idle();
    const saved = await f.saved();
    expect(saved).toContain('Real question');
    expect(saved).not.toContain('should not be kept');
    expect((await f.labels()).join('\n')).toContain(
      'Heartbeat promoted: It became a real turn: a new message arrived.',
    );
  } finally {
    await f.close();
  }
}, 60_000);

it('takes a note only when a quiet heartbeat asks for one', async () => {
  const branch: HeartbeatBranch = { claimPromotes: () => false };
  const note = createNoteTool(branch);
  const leave = () => note.execute('call', { text: 'x' } as never, undefined, undefined, undefined as never);
  await expect(leave()).rejects.toThrow('only for the end of a quiet heartbeat');
  branch.asking = true;
  await leave();
  expect(branch.note).toBe('x');
  branch.promoted = true;
  await expect(leave()).rejects.toThrow('only for the end of a quiet heartbeat');
});

it('after a restart, an agent cut off mid-run gets a restart check; staying idle leaves nothing behind', async () => {
  const f = await fixture({ first: 'help', interrupted: () => [{ label: 'Run active', state: 'active' }] });
  try {
    await f.checked();
    await f.idle();
    const log = (await f.labels()).join('\n');
    expect(log).toContain('Run interrupted');
    expect(log).toContain('Restart check: not resuming');
    // No note question: a restart check that changes nothing is as if it never happened.
    expect(f.asked.join('\n')).toContain('Restart check ');
    expect(f.asked.join('\n')).not.toContain('Leave a short note');
    expect(await f.saved()).not.toContain('Restart check');
    expect(await f.database.client.message.count()).toBe(0);
  } finally {
    await f.close();
  }
}, 60_000);

it('a restart check that acts resumes: it becomes the real turn and is kept', async () => {
  const f = await fixture({ first: 'send_message', interrupted: () => [{ label: 'Run active', state: 'active' }] });
  try {
    await f.checked();
    await f.idle();
    const saved = await f.saved();
    expect(saved).toContain('the platform restarted while you were working');
    expect(saved).toContain('This restart check is now your real turn (you called send_message)');
    expect((await f.labels()).join('\n')).toContain('Restart check: resuming');
    expect((await f.database.client.message.findMany()).map(message => message.text)).toEqual(['Build finished.']);
  } finally {
    await f.close();
  }
}, 60_000);

it('only real work counts as interrupted: not a heartbeat that never changed anything', async () => {
  const quiet = await fixture({ first: 'help', interrupted: () => [{ label: 'Heartbeat active', state: 'active' }] });
  try {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await quiet.idle();
    expect((await quiet.labels()).join('\n')).not.toContain('Restart check');
  } finally {
    await quiet.close();
  }
  const promoted = await fixture({
    first: 'help',
    interrupted: () => [{ label: 'Heartbeat active', state: 'active' }, { label: 'Heartbeat promoted' }],
  });
  try {
    await promoted.checked();
    await promoted.idle();
    expect((await promoted.labels()).join('\n')).toContain('Restart check: not resuming');
  } finally {
    await promoted.close();
  }
}, 60_000);

it('a restart while a restart check was still deciding asks again', async () => {
  const f = await fixture({ first: 'help', interrupted: () => [{ label: 'Restart check active', state: 'active' }] });
  try {
    await f.checked();
    await f.idle();
    expect((await f.labels()).join('\n')).toContain('Restart check: not resuming');
  } finally {
    await f.close();
  }
}, 60_000);

it('a clean shutdown (a deploy) notes the work it stops, and the next start gives it a restart check', async () => {
  const f = await fixture({ first: 'help' });
  const runs = new AgentRuns();
  let next: DmBroker | undefined;
  try {
    const row = {
      agentId: f.agent.id,
      runId: crypto.randomUUID(),
      channelId: f.agent.channels[0].id,
      kind: 'status',
      text: '',
      timestamp: Date.now(),
      revision: 1,
    };
    await f.database.client.activity.create({
      data: { ...row, id: `${row.runId}:run-status`, label: 'Run active', state: 'active' },
    });
    await f.broker.noteShutdown();
    // The shutdown stops it cleanly: nothing active is left for the next start to find.
    await f.database.client.activity.updateMany({
      where: { runId: row.runId },
      data: { state: 'stopped', label: 'Run ended' },
    });
    next = new DmBroker(f.database, f.endpoints, new CodexProvider(), runs);
    await next.ready();
    await f.checked();
    await vi.waitFor(() => expect(runs.snapshot()).toHaveLength(0), { timeout: 30000 });
    expect((await f.labels()).join('\n')).toContain('Restart check: not resuming');
  } finally {
    next?.close();
    await runs.shutdown();
    await next?.settled();
    await f.close();
  }
}, 60_000);
