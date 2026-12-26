import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DiscordConnections } from './connections';
import type { DiscordStore } from './store';
import type { DiscordTokenStore } from './token-store';
import { MockDiscord } from './testing/mock-discord';

const TOKEN = 'token';
let discord: MockDiscord;
let connections: DiscordConnections;
beforeEach(async () => {
  discord = await new MockDiscord().start();
  discord.tokens.set(TOKEN, { id: '1000000000000000001', username: 'aether-bot' });
  connections = new DiscordConnections(
    { get: async () => TOKEN, read: async () => ({ a: TOKEN }) } as unknown as DiscordTokenStore,
    { paused: async () => false, identify: async () => {}, discovered: async () => {} } as unknown as DiscordStore,
    { api: discord.api },
  );
});
afterEach(async () => {
  await discord.stop();
});

/** Stops the bot and gives a wrongly recovered connection time to come back (the library retries after 500 ms). */
async function stopped() {
  const stop = connections.stop('a').then(() => 'stopped');
  expect(await Promise.race([stop, new Promise(resolve => setTimeout(() => resolve('hung'), 3000))])).toBe('stopped');
  const identified = discord.identifies.length;
  await new Promise(resolve => setTimeout(resolve, 1500));
  expect(discord.connected).toBe(0);
  expect(discord.identifies).toHaveLength(identified);
  expect(connections.status('a')).toEqual({ state: 'off' });
}

it('stops a connected bot', async () => {
  await connections.restart('a');
  await vi.waitFor(() => expect(connections.status('a').state).toBe('online'), { timeout: 5000 });
  await stopped();
}, 15_000);

it.each(['profile', 'gateway', 'socket', 'hello', 'identify'] as const)(
  'stops a bot that is still connecting (%s), for good',
  async phase => {
    const reached = discord.pauseAt(phase);
    await connections.restart('a');
    const resume = await reached;
    // Discord answers only once the stop is under way.
    setTimeout(resume, 200);
    await stopped();
  },
  15_000,
);

it('a stop does not keep the next start from connecting', async () => {
  const reached = discord.pauseAt('identify');
  await connections.restart('a');
  const resume = await reached;
  await connections.restart('a');
  resume();
  await vi.waitFor(() => expect(connections.status('a').state).toBe('online'), { timeout: 5000 });
  await vi.waitFor(() => expect(discord.connected).toBe(1), { timeout: 5000 });
  await stopped();
}, 15_000);
