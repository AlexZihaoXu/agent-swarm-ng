import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { prepareDatabase } from './test-database';
import { EndpointStore } from './endpoint-store';
import { CodexProvider } from './codex-provider';
import { AgentRuns } from './agent-runs';
import { startRun } from './start-run';
import { DmBroker } from './dm-broker';
import { wordless } from './stay-silent';

const DISCORD = '3000000000000000002';
type Call = { name: string; args: Record<string, unknown> };
type Message = { role: string; content: unknown };

/** A model that plays `script` one call per request (then stops), and a Discord that only records what is posted. */
async function fixture(script: (channelId: string) => Call[]) {
  let calls: Call[] = [];
  const results: string[] = [],
    prompts: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body: { model: string; messages: Message[] } = JSON.parse(Buffer.concat(chunks).toString());
    const last = body.messages.at(-1)!;
    (last.role === 'tool' ? results : prompts).push(JSON.stringify(last.content));
    const call = calls.shift();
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
    else chunk({ content: 'Nothing more.' });
    chunk({}, call ? 'tool_calls' : 'stop');
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const folder = await mkdtemp(join('.scratch', 'stay-silent-'));
  const endpoints = new EndpointStore(join(folder, 'endpoints.json'));
  await endpoints.save({
    id: 'mock',
    name: 'Mock',
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
  });
  const agent = await database.createAgent({ name: 'A', endpointId: 'mock', model: 'm', thinkingLevel: 'off' });
  const channelId = agent.channels[0].id;
  calls = script(channelId);
  const runs = new AgentRuns();
  const broker = new DmBroker(database, endpoints, new CodexProvider(), runs);
  await broker.ready();
  const posted: string[] = [];
  broker.discord = {
    store: {
      usable: async (_agentId: string, id: string) => ({ channelId: id, kind: 'text' }),
      bot: async () => ({ botName: 'A' }),
      recordOwn: async () => {},
    },
    connections: {
      status: () => ({ state: 'online' }),
      api: () => ({
        rest: { post: async () => {} },
        api: {
          channels: {
            createMessage: async (id: string, body: { content: string }) => {
              posted.push(body.content);
              return { id: '1400000000000000001', channel_id: id, author: { id: '1' }, content: body.content };
            },
          },
        },
      }),
    },
  } as unknown as DmBroker['discord'];
  const idle = async () => {
    await vi.waitFor(() => expect(runs.snapshot().length).toBeGreaterThan(0), { timeout: 10_000, interval: 5 });
    await vi.waitFor(() => expect(runs.snapshot()).toHaveLength(0), { timeout: 20_000 });
  };
  return {
    results,
    prompts,
    posted,
    /** A message on Discord, from the owner unless said otherwise. */
    discord: async (text: string, human = true) => {
      broker.deliverDiscord(agent.id, {
        role: 'user',
        id: crypto.randomUUID(),
        text,
        timestamp: Date.now(),
        source: {
          agentId: 'discord:4',
          name: human ? 'Human' : 'Sam',
          channelId: `discord:${DISCORD}`,
          chainId: '',
          messageId: '1300000000000000001',
          ...(human ? { human: true } : {}),
          discord: { place: 'Lab › #chat' },
        },
      });
      await idle();
    },
    private: async (text: string) => {
      const message = { role: 'user' as const, id: crypto.randomUUID(), text, timestamp: Date.now() };
      await database.appendMessage(channelId, 'user', text, message.id);
      await startRun(runs, { agentId: agent.id, channelId, clientMessageId: message.id }, context =>
        broker.runInbox(agent.id, message, context),
      ).finished;
    },
    said: async () =>
      (await database.client.message.findMany({ where: { channelId, role: 'assistant' } })).map(row => row.text),
    activity: async () =>
      (await database.client.activity.findMany({ where: { agentId: agent.id }, orderBy: { sequence: 'asc' } })).map(
        row => `${row.label}: ${row.text}`,
      ),
    close: async () => {
      broker.close();
      await runs.shutdown();
      await broker.settled();
      await database.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(folder, { recursive: true, force: true });
    },
  };
}

const quiet = { name: 'stay_silent', args: { reason: 'Nothing to add.' } };
const toPrivate = (channelId: string, text: string, final = true) => ({
  name: 'send_message',
  args: { channelId, text, final },
});
const toDiscord = (text: string) => ({ name: 'discord_send_message', args: { channelId: `discord:${DISCORD}`, text } });

it('ends a turn without a message, with no reminder to send one', async () => {
  const f = await fixture(() => [quiet]);
  try {
    await f.private('stop messaging me');
    expect(await f.said()).toEqual([]);
    expect(f.prompts).toHaveLength(1);
    const activity = (await f.activity()).join('\n');
    expect(activity).toContain('Turn ended: It chose to stay silent.');
    expect(activity).not.toContain('Turn failed');
  } finally {
    await f.close();
  }
}, 30_000);

it('does not go silent on someone it told it was working', async () => {
  const f = await fixture(id => [toPrivate(id, 'On it.', false), quiet, toPrivate(id, 'Here it is.')]);
  try {
    await f.private('do the thing');
    expect(await f.said()).toEqual(['On it.', 'Here it is.']);
    expect(f.results[1]).toContain('have not sent the result');
  } finally {
    await f.close();
  }
}, 30_000);

it('finishes a turn its owner started on Discord with the Discord post, not with a second message in private', async () => {
  const f = await fixture(id => [toDiscord('Sure.'), toPrivate(id, 'Done.')]);
  try {
    await f.discord('can you help?');
    expect(f.posted).toEqual(['Sure.']);
    expect(await f.said()).toEqual([]);
    // The post ended the turn: the model was not asked again.
    expect(f.prompts.length + f.results.length).toBe(1);
  } finally {
    await f.close();
  }
}, 30_000);

it('stops a stray private message about a Discord turn once, and lets a wanted one through', async () => {
  const stray = await fixture(id => [toPrivate(id, 'Staying quiet.'), quiet]);
  try {
    await stray.discord('lol');
    expect(await stray.said()).toEqual([]);
    expect(stray.posted).toEqual([]);
    expect(stray.results[0]).toContain('stay_silent');
  } finally {
    await stray.close();
  }
  const wanted = await fixture(id => [toPrivate(id, 'The report.'), toPrivate(id, 'The report.')]);
  try {
    await wanted.discord('send me the report in our private chat');
    expect(await wanted.said()).toEqual(['The report.']);
  } finally {
    await wanted.close();
  }
}, 40_000);

it('stops a wordless Discord post once a turn', async () => {
  const f = await fixture(() => [toDiscord('😄'), toDiscord('Hi, what do you need?')]);
  try {
    await f.discord('say something', false);
    expect(f.posted).toEqual(['Hi, what do you need?']);
  } finally {
    await f.close();
  }
  const insisted = await fixture(() => [toDiscord('🎉'), toDiscord('🎉')]);
  try {
    await insisted.discord('reply with just a party emoji');
    expect(insisted.posted).toEqual(['🎉']);
  } finally {
    await insisted.close();
  }
}, 40_000);

it('knows a post without words', () => {
  for (const text of ['😄', ' …', '...', '<:bang:900000000000000001>', '👍🏽 !']) expect(wordless(text)).toBe(true);
  for (const text of ['ok', '好', '7', '😄 nice', '<@123456789012345678>']) expect(wordless(text)).toBe(false);
});
