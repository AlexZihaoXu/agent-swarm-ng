import { REST, DiscordAPIError } from '@discordjs/rest';
import { WebSocketManager, WebSocketShardEvents, type SessionInfo } from '@discordjs/ws';
import { API } from '@discordjs/core/http-only';
import {
  ActivityType,
  ChannelType,
  GatewayOpcodes,
  PresenceUpdateStatus,
  type GatewayPresenceUpdateData,
  GatewayCloseCodes,
  GatewayDispatchEvents,
  GatewayIntentBits,
  type GatewayDispatchPayload,
  type APIChannel,
} from 'discord-api-types/v10';
import type { ConnectionStatus, DiscordConnectionControl } from './routes';
import type { DiscordStore, DiscoveredChannel } from './store';
import type { DiscordTokenStore } from './token-store';

/** Messages, DMs, their text, reactions and polls: what a member sees. No presence or member lists. */
export const INTENTS =
  GatewayIntentBits.Guilds |
  GatewayIntentBits.GuildMessages |
  GatewayIntentBits.DirectMessages |
  GatewayIntentBits.MessageContent |
  GatewayIntentBits.GuildMessageReactions |
  GatewayIntentBits.DirectMessageReactions |
  GatewayIntentBits.GuildMessagePolls |
  GatewayIntentBits.DirectMessagePolls;

const RETRY_MS = [30_000, 60_000, 5 * 60_000, 15 * 60_000];

/** What the rest of the backend receives from a bot: Discord's own dispatch, tagged with the agent it belongs to. */
export type DiscordEvent = { agentId: string; botUserId: string; payload: GatewayDispatchPayload };

type Connection = {
  status: ConnectionStatus;
  api?: API;
  rest?: REST;
  gateway?: WebSocketManager;
  stopGateway?: () => Promise<void>;
  botUserId?: string;
  retry?: ReturnType<typeof setTimeout>;
  attempts: number;
  generation: number;
  /** Set by a failure retrying cannot fix (a refused token, a missing intent). */
  fatal?: boolean;
  /** What Discord shows for the bot (sent again on every new Gateway session). */
  presence?: GatewayPresenceUpdateData;
};
/** A bot shows online, idle or dnd: bots may not hide their presence, so there is no invisible. */
export type BotStatus = 'online' | 'idle' | 'dnd';

export function channelKind(type: ChannelType) {
  switch (type) {
    case ChannelType.DM:
      return 'dm';
    case ChannelType.GuildAnnouncement:
      return 'announcement';
    case ChannelType.PublicThread:
    case ChannelType.PrivateThread:
    case ChannelType.AnnouncementThread:
      return 'thread';
    case ChannelType.GuildForum:
    case ChannelType.GuildMedia:
      return 'forum';
    case ChannelType.GuildVoice:
    case ChannelType.GuildStageVoice:
      return 'voice';
    case ChannelType.GuildCategory:
      return 'category';
    default:
      return 'text';
  }
}

/**
 * One live Discord bot per configured agent, owned by the backend (never by a browser). A token Discord refuses
 * (401, or Gateway close 4004) stops that bot and says so, with no retries: failed requests count toward Discord's
 * IP block. Other failures back off and retry; the Gateway library resumes short drops by itself.
 */
export class DiscordConnections implements DiscordConnectionControl {
  private live = new Map<string, Connection>();
  private closing = false;
  /** Told when a bot's Gateway session is ready (its status is set then). */
  onReady?: (agentId: string) => void;
  /** Receives every dispatch from every bot (the intake decides what reaches an agent). */
  onEvent?: (event: DiscordEvent) => void;

  constructor(
    private tokens: DiscordTokenStore,
    private store: DiscordStore,
    private options: { api?: string } = {},
  ) {}

  status(agentId: string): ConnectionStatus {
    return this.live.get(agentId)?.status ?? { state: 'off' };
  }
  /** The bot's REST client, for tools. REST keeps working while the Gateway reconnects; throws once the bot is stopped. */
  api(agentId: string) {
    const connection = this.live.get(agentId);
    if (!connection?.api) throw new Error('This agent’s Discord bot is not connected.');
    return { api: connection.api, rest: connection.rest!, botUserId: connection.botUserId! };
  }
  /** Shows the bot's status and custom status text now and on every reconnect. */
  async setPresence(agentId: string, status: BotStatus, text: string) {
    const connection = this.live.get(agentId);
    if (!connection) return false;
    const presence: GatewayPresenceUpdateData = {
      since: null,
      afk: false,
      status: {
        online: PresenceUpdateStatus.Online,
        idle: PresenceUpdateStatus.Idle,
        dnd: PresenceUpdateStatus.DoNotDisturb,
      }[status],
      activities: text ? [{ name: 'Custom Status', type: ActivityType.Custom, state: text }] : [],
    };
    if (JSON.stringify(presence) === JSON.stringify(connection.presence)) return true;
    connection.presence = presence;
    if (connection.gateway) {
      connection.gateway.options.initialPresence = presence;
      if (connection.status.state === 'online')
        await Promise.resolve(connection.gateway.send(0, { op: GatewayOpcodes.PresenceUpdate, d: presence })).catch(
          () => {},
        );
    }
    return true;
  }
  /** Agents with a bot (connected or connecting). */
  agents() {
    return [...this.live.keys()];
  }
  /** What the bot shows now (null until set). */
  presence(agentId: string) {
    return this.live.get(agentId)?.presence ?? null;
  }
  botUserId(agentId: string) {
    return this.live.get(agentId)?.botUserId;
  }

  /** Connects every agent that has a saved token. */
  async start() {
    for (const agentId of Object.keys(await this.tokens.read())) void this.restart(agentId);
  }
  async restart(agentId: string) {
    // The chosen status carries over to the new session (sent when it identifies).
    const presence = this.live.get(agentId)?.presence;
    await this.stop(agentId);
    if (this.closing) return;
    const connection: Connection = { status: { state: 'connecting' }, attempts: 0, generation: 0, presence };
    this.live.set(agentId, connection);
    this.run(agentId, connection);
  }
  /** Connecting runs in the background: the status says how it is going. */
  private run(agentId: string, connection: Connection) {
    const generation = connection.generation;
    void this.connect(agentId, connection).catch(() => {
      if (this.live.get(agentId) === connection && connection.generation === generation && !connection.fatal)
        this.scheduleRetry(agentId, connection, 'Discord could not be reached.');
    });
  }
  async stop(agentId: string) {
    const connection = this.live.get(agentId);
    if (!connection) return;
    this.live.delete(agentId);
    connection.generation++;
    clearTimeout(connection.retry);
    await connection.stopGateway?.();
  }
  async close() {
    this.closing = true;
    await Promise.all([...this.live.keys()].map(agentId => this.stop(agentId)));
  }

  private fail(connection: Connection, message: string) {
    connection.fatal = true;
    connection.status = { state: 'error', message };
    connection.api = undefined;
  }
  private scheduleRetry(agentId: string, connection: Connection, message: string) {
    connection.status = { state: 'error', message: `${message} Retrying…` };
    const delay = RETRY_MS[Math.min(connection.attempts, RETRY_MS.length - 1)];
    connection.attempts++;
    const generation = connection.generation;
    connection.retry = setTimeout(() => {
      if (this.live.get(agentId) === connection && connection.generation === generation) this.run(agentId, connection);
    }, delay);
    connection.retry.unref?.();
  }

  private async connect(agentId: string, connection: Connection) {
    const generation = connection.generation;
    const current = () => this.live.get(agentId) === connection && connection.generation === generation;
    // A retry replaces the previous attempt's Gateway, so a late recovery cannot deliver every event twice.
    const stopPrevious = connection.stopGateway;
    connection.gateway = connection.stopGateway = undefined;
    await stopPrevious?.();
    const token = await this.tokens.get(agentId);
    if (!current()) return;
    if (!token) return void this.live.delete(agentId);
    if (await this.store.paused(agentId)) {
      connection.status = { state: 'error', message: 'The agent is paused until its settings are reviewed.' };
      connection.fatal = true;
      return;
    }
    connection.status = { state: 'connecting' };
    const rest = new REST({
      version: '10',
      ...(this.options.api ? { api: this.options.api } : {}),
      // Send through the global fetch, the same implementation as the global FormData uploads are built with
      // (the model SDK installs its own undici globally; the REST client's bundled one cannot send those bodies).
      makeRequest: (url, init) => fetch(url, init as RequestInit) as never,
      // Short rate limits are waited out; a long one fails the tool call instead of stalling the turn.
      rejectOnRateLimit: limit => limit.retryAfter > 10_000,
    }).setToken(token);
    const api = new API(rest);
    let me;
    try {
      me = await api.users.getCurrent();
    } catch (error) {
      if (!current()) return;
      if (error instanceof DiscordAPIError && error.status === 401)
        return this.fail(
          connection,
          'Discord refused this token. Paste the bot token again from the Developer Portal.',
        );
      return this.scheduleRetry(agentId, connection, 'Discord could not be reached.');
    }
    if (!current()) return;
    connection.rest = rest;
    connection.botUserId = me.id;
    await this.store.identify(agentId, me.id, me.global_name ?? me.username);
    if (!current()) return;
    const { gateway, stop } = openGateway({ token, rest, initialPresence: connection.presence ?? null });
    connection.gateway = gateway;
    connection.stopGateway = stop;
    gateway.on(WebSocketShardEvents.Dispatch, payload => {
      if (!current()) return;
      // A resumed session sends RESUMED instead of READY.
      if (payload.t === GatewayDispatchEvents.Ready || payload.t === GatewayDispatchEvents.Resumed) {
        connection.status = { state: 'online' };
        connection.api = api;
        connection.attempts = 0;
        this.onReady?.(agentId);
      }
      if (payload.t === GatewayDispatchEvents.GuildCreate)
        void this.store
          .discovered(
            agentId,
            guildChannels(payload.d.id, payload.d.name ?? 'Server', [
              ...(payload.d.channels ?? []),
              ...(payload.d.threads ?? []),
            ]),
          )
          .catch(() => {});
      if (payload.t === GatewayDispatchEvents.GuildUpdate)
        void this.store.nameServer(agentId, payload.d.id, payload.d.name).catch(() => {});
      if (payload.t === GatewayDispatchEvents.ChannelCreate || payload.t === GatewayDispatchEvents.ThreadCreate)
        void this.store
          .discovered(agentId, guildChannels(payload.d.guild_id ?? null, null, [payload.d]))
          .catch(() => {});
      this.onEvent?.({ agentId, botUserId: me.id, payload });
    });
    // The library reports fatal close codes as errors (and recovers from the rest by itself).
    const fatal: Record<string, string> = {
      'Authentication failed': 'Discord refused this token. Paste the bot token again from the Developer Portal.',
      'Used disallowed intents':
        'Discord refused the Message Content intent. Turn on “Message Content Intent” for this bot in the Developer Portal (Bot → Privileged Gateway Intents), then save the token again.',
    };
    gateway.on(WebSocketShardEvents.Error, error => {
      if (!current()) return;
      const message = fatal[error.message];
      if (message) {
        this.fail(connection, message);
        void stop();
      }
    });
    gateway.on(WebSocketShardEvents.Closed, code => {
      if (!current()) return;
      if (code === GatewayCloseCodes.AuthenticationFailed)
        return this.fail(
          connection,
          'Discord refused this token. Paste the bot token again from the Developer Portal.',
        );
      if (code === GatewayCloseCodes.DisallowedIntents)
        return this.fail(
          connection,
          'Discord refused the Message Content intent. Turn on “Message Content Intent” for this bot in the Developer Portal (Bot → Privileged Gateway Intents), then save the token again.',
        );
      if (
        code === GatewayCloseCodes.InvalidIntents ||
        code === GatewayCloseCodes.InvalidShard ||
        code === GatewayCloseCodes.ShardingRequired
      )
        return this.fail(connection, `Discord closed the connection (${code}).`);
      connection.status = { state: 'connecting' };
    });
    try {
      await gateway.connect();
    } catch {
      if (current() && !connection.fatal)
        this.scheduleRetry(agentId, connection, 'The Discord Gateway could not be reached.');
    }
  }
}

/**
 * A Gateway that can be stopped at any point of its connection, for good. The library's own destroy() is only safe
 * once connected: before that it does nothing or takes the stop for a failed attempt and reconnects, and it may never
 * resolve. So a stopped Gateway closes its socket as soon as it is open, and the library's next attempt, which it only
 * makes once it is done with the old socket, waits forever at its first step (reading the session).
 */
function openGateway(options: { token: string; rest: REST; initialPresence: GatewayPresenceUpdateData | null }) {
  const sessions = new Map<number, SessionInfo | null>();
  let stopped = false;
  let open = false;
  let retried = () => {};
  const retry = new Promise<void>(resolve => (retried = resolve));
  const gateway = new WebSocketManager({
    ...options,
    intents: INTENTS,
    retrieveSessionInfo: shardId => {
      if (!stopped) return sessions.get(shardId) ?? null;
      retried();
      return new Promise<never>(() => {});
    },
    updateSessionInfo: (shardId, session) => void sessions.set(shardId, session),
  });
  const close = () => Promise.race([retry, Promise.resolve(gateway.destroy()).catch(() => {})]);
  gateway.on(WebSocketShardEvents.Hello, () => {
    open = true;
    if (stopped) void close();
  });
  gateway.on(WebSocketShardEvents.Closed, () => (open = false));
  gateway.on(WebSocketShardEvents.SocketError, () => (open = false));
  const stop = async () => {
    stopped = true;
    if (open) await close();
  };
  return { gateway, stop };
}

/** Channels a bot can see in a server (categories are only grouping, not places to talk). */
function guildChannels(
  guildId: string | null,
  guildName: string | null,
  channels: Partial<APIChannel>[],
): DiscoveredChannel[] {
  return channels.flatMap(channel => {
    if (!channel.id || channel.type === undefined) return [];
    const kind = channelKind(channel.type);
    if (kind === 'category' || kind === 'voice') return [];
    return [
      {
        channelId: channel.id,
        guildId,
        guildName,
        parentId: ('parent_id' in channel && channel.parent_id) || null,
        name: ('name' in channel && channel.name) || 'channel',
        kind,
      },
    ];
  });
}
