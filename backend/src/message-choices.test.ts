import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareDatabase } from './test-database';
import { buildApp } from './app';
import { EndpointStore } from './endpoint-store';
import { createChatHistoryTools } from './chat-history-tools';
import { checkChoices, parseChoices, withChoiceList } from './message-choices';

type Body = { messages: { role: string; content: unknown }[]; model: string };
const LOGOS = ['Round mark', 'Wordmark', 'Show me both again'];
let server: Server;
let baseUrl: string;
let folder: string;
const requests: Body[] = [];
vi.setConfig({ testTimeout: 30_000 });

/** A scripted model: asks with choices in the input's channel (first wrongly, as a progress message). */
beforeAll(async () => {
  folder = await mkdtemp(join(process.env.SQLITE_TEST_ROOT!, 'choices-'));
  server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body: Body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(body);
    const last = JSON.stringify(body.messages.at(-1));
    const input = JSON.stringify(body.messages.filter(message => message.role === 'user').at(-1));
    const channelId =
      input.match(/reply channel: ([^.\]]+)/)?.[1] ??
      String(body.messages.find(message => message.role === 'system')?.content).match(/channel is ([\w-]+)\./)?.[1];
    const args = input.includes('Which logo')
      ? { channelId, text: 'Which one should I finish?', choices: LOGOS, final: last.includes('final:true') }
      : { channelId, text: 'Noted.', final: true };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta: object, finish: string | null = null) =>
      response.write(
        `data: ${JSON.stringify({ id: 't', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
      );
    chunk({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: `c${requests.length}`,
          type: 'function',
          function: { name: 'send_message', arguments: JSON.stringify(args) },
        },
      ],
    });
    chunk({}, 'tool_calls');
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await rm(folder, { recursive: true, force: true });
});

async function setup() {
  const store = new EndpointStore(join(folder, `${crypto.randomUUID()}.json`));
  await store.save({ id: 'endpoint', name: 'Mock', baseUrl, apiKey: 'test-key' });
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  const app = await buildApp({ requireLogin: false, endpointStore: store, database });
  const agent = (
    await app.inject({
      method: 'POST',
      url: '/api/agents',
      payload: { name: 'Nova', endpointId: 'endpoint', model: 'test-model', thinkingLevel: 'off' },
    })
  ).json();
  const send = (message: string, extra: object = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/chat',
      headers: { Prefer: 'respond-async' },
      payload: { agentId: agent.id, clientMessageId: crypto.randomUUID(), message, ...extra },
    });
  const history = async () =>
    (await app.inject(`/api/channels/${agent.channelId}/messages`)).json().messages as {
      id: string;
      role: string;
      text: string;
      choices?: string[];
      replyTo: { id: string } | null;
    }[];
  return { app, database, agent, send, history };
}

it('accepts 2 to 4 short, different choices, with a question, on the last message only', () => {
  expect(checkChoices([' Round \n mark ', 'Wordmark'], 'Which?', true)).toEqual(['Round mark', 'Wordmark']);
  expect(() => checkChoices(['a', 'b'], 'Which?', false)).toThrow('final:true');
  expect(() => checkChoices(['a', 'b'], ' ', true)).toThrow('question');
  expect(() => checkChoices(['a'], 'Which?', true)).toThrow('2 to 4');
  expect(() => checkChoices(['a', 'b', 'c', 'd', 'e'], 'Which?', true)).toThrow('2 to 4');
  expect(() => checkChoices(['a', '  '], 'Which?', true)).toThrow('none empty');
  expect(() => checkChoices(['Yes', 'yes '], 'Which?', true)).toThrow('differ');
  expect(() => checkChoices(['a', 'x'.repeat(81)], 'Which?', true)).toThrow('at most 80');
  expect(withChoiceList('Which?', ['a', 'b'])).toBe('Which?\n\n1. a\n2. b');
  for (const bad of [null, 'nope', '{}', '["one"]', '[1,2]']) expect(parseChoices(bad)).toBeUndefined();
});

it('stores a question with its choices; one tap answers it and closes it', async () => {
  const { app, database, agent, send, history } = await setup();
  try {
    expect((await send('Which logo?')).statusCode).toBe(202);
    await vi.waitFor(async () => expect(await history()).toHaveLength(2), 20_000);
    // The first try (final:false) was refused, so only the final question is there.
    expect(JSON.stringify(requests)).toContain('choices end your turn');
    const question = (await history()).at(-1)!;
    expect(question).toMatchObject({ role: 'assistant', text: 'Which one should I finish?', choices: LOGOS });
    expect(String(requests[0]!.messages[0]!.content)).toContain('## Ask with choices');

    const tap = (message: string, id = question.id) => send(message, { choice: true, replyToMessageId: id });
    expect((await tap('Something else')).statusCode).toBe(400);
    expect((await tap('Wordmark', 'missing')).statusCode).toBe(400);
    expect((await send('Wordmark', { choice: true })).statusCode).toBe(400);
    expect(await history()).toHaveLength(2);

    const answers = [await tap('Wordmark'), await tap('Round mark')];
    expect(answers.map(answer => answer.statusCode)).toEqual([202, 409]);
    expect(answers[1]!.json().message).toBe('This question is already closed. You can still write a message.');
    await vi.waitFor(async () => expect((await history()).at(-1)!.text).toBe('Noted.'), 20_000);
    expect((await history())[2]).toMatchObject({ role: 'user', text: 'Wordmark', replyTo: { id: question.id } });

    // The agent's own history tools say what it offered.
    const [read] = createChatHistoryTools(
      database,
      { id: agent.channelId, agentId: agent.id, kind: 'platform-chat' },
      'Nova',
    );
    const page = await read!.execute('t', {}, undefined, undefined, undefined as never);
    expect(JSON.parse((page.content[0] as { text: string }).text).messages[1].choices).toEqual(LOGOS);
    const activity = (await app.inject(`/api/agents/${agent.id}/activity`)).body;
    expect(activity).toContain('[Offered as buttons: 1. Round mark · 2. Wordmark · 3. Show me both again]');
  } finally {
    await app.close();
  }
});

it('closes a question on a typed message or a newer question, never on a later plain message of the agent', async () => {
  const database = await prepareDatabase(join(process.env.SQLITE_TEST_ROOT!, `${crypto.randomUUID()}.db`));
  try {
    const agent = await database.createAgent({ name: 'Nova', endpointId: 'e', model: 'm', thinkingLevel: 'off' });
    const channel = agent.channels[0].id;
    const ask = () =>
      database.appendMessage(channel, 'assistant', 'Which?', undefined, undefined, undefined, { choices: LOGOS });
    const tap = (id: string) =>
      database.appendMessage(channel, 'user', 'Wordmark', undefined, id, undefined, { tap: true });
    const first = await ask();
    const second = await ask();
    await expect(tap(first.id)).rejects.toMatchObject({ status: 409 });
    await database.appendMessage(channel, 'assistant', 'By the way, the backup finished.');
    // Two at the same moment: exactly one wins.
    const both = await Promise.allSettled([tap(second.id), tap(second.id)]);
    expect(both.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const third = await ask();
    await database.appendMessage(channel, 'user', 'Neither, thanks');
    await expect(tap(third.id)).rejects.toMatchObject({ status: 409 });
  } finally {
    await database.close();
  }
});

it('posts the choices as a numbered list in a group', async () => {
  const { app, agent } = await setup();
  try {
    const group = (
      await app.inject({ method: 'POST', url: '/api/groups', payload: { name: 'Team', agentIds: [agent.id] } })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/api/groups/${group.id}/messages`,
      payload: { message: 'Which logo?', clientMessageId: crypto.randomUUID() },
    });
    await vi.waitFor(async () => {
      const { messages } = (await app.inject(`/api/groups/${group.id}/messages`)).json();
      expect(messages.at(-1).text).toBe(
        'Which one should I finish?\n\n1. Round mark\n2. Wordmark\n3. Show me both again',
      );
    }, 20_000);
  } finally {
    await app.close();
  }
});
