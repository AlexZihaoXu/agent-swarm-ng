import { test as base, type Locator, type Page } from '@playwright/test';
import { sampleAgents, sampleHistory } from './sample-agents';
export { expect, type Locator, type Page } from '@playwright/test';

/**
 * Measures an element where it comes to rest: a box read while its dialog or panel still eases in is a few pixels off
 * on a slow machine. Only animations that end, on the element or around it, are waited for.
 */
function measureAtRest(page: Page) {
  const locators = Object.getPrototypeOf(page.locator('body')) as Locator & { measuresAtRest?: true };
  if (locators.measuresAtRest) return;
  locators.measuresAtRest = true;
  const boundingBox = locators.boundingBox;
  locators.boundingBox = async function (this: Locator, options) {
    await this.evaluate(
      async element => {
        const easing = document.getAnimations().filter(animation => {
          const effect = animation.effect as KeyframeEffect | null;
          return (
            animation.playState === 'running' &&
            Number.isFinite(effect?.getComputedTiming().endTime) &&
            effect?.target?.contains(element)
          );
        });
        await Promise.allSettled(easing.map(animation => animation.finished));
      },
      undefined,
      options,
    );
    return boundingBox.call(this, options);
  };
}

// All sample agents live behind test-only API mocks, never in the application.
export const test = base.extend({
  page: async ({ page }, use) => {
    measureAtRest(page);
    // Exercise notification wiring without playing sounds on the developer's speakers.
    await page.addInitScript(() => {
      const stats = { starts: 0, decodes: 0 };
      class SilentAudioContext {
        state = 'suspended';
        destination = {};
        async resume() {
          this.state = 'running';
        }
        async close() {
          this.state = 'closed';
        }
        async decodeAudioData(bytes: ArrayBuffer) {
          if (!bytes.byteLength) throw new Error('Empty audio');
          stats.decodes++;
          return {};
        }
        createGain() {
          return { gain: { value: 1 }, connect() {} };
        }
        createBufferSource() {
          return {
            buffer: null,
            onended: null,
            connect() {},
            disconnect() {},
            stop() {},
            start() {
              stats.starts++;
            },
          };
        }
      }
      Object.assign(window, { AudioContext: SilentAudioContext, notificationAudio: stats });
      const scope = window as unknown as {
        agentRunSnapshot?: object[];
        emitAgentEvent: (event: object) => void;
        disconnectAgentEvents: () => void;
      };
      const original = window.fetch.bind(window);
      let current: ReadableStreamDefaultController<Uint8Array> | undefined;
      scope.emitAgentEvent = event => current?.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
      scope.disconnectAgentEvents = () => {
        current?.close();
        current = undefined;
      };
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (new URL(url, location.href).pathname !== '/api/events') return original(input, init);
        const signal = input instanceof Request ? input.signal : init?.signal;
        let streamController: ReadableStreamDefaultController<Uint8Array>;
        let closed = false;
        const abort = () => {
          if (!closed) {
            closed = true;
            streamController.error(new DOMException('Aborted', 'AbortError'));
          }
        };
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                current = controller;
                streamController = controller;
                controller.enqueue(
                  new TextEncoder().encode(
                    `${JSON.stringify({ type: 'snapshot', runs: scope.agentRunSnapshot ?? [] })}\n`,
                  ),
                );
                signal?.addEventListener('abort', abort, { once: true });
              },
              cancel() {
                closed = true;
                signal?.removeEventListener('abort', abort);
                if (current === streamController) current = undefined;
              },
            }),
            { headers: { 'Content-Type': 'application/x-ndjson' } },
          ),
        );
      };
    });
    let agents = structuredClone(sampleAgents);
    const history = structuredClone(sampleHistory);
    await page.route(/\/api\/agents(?:\?.*)?$/, route =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { agents, nextCursor: null } })
        : route.fulfill({ status: 501, json: { message: 'Configure an agent-creation mock for this test.' } }),
    );
    const grants = new Map<string, string[]>();
    await page.route('**/api/agents/*/settings', route => {
      const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]);
      const agent = agents.find(item => item.id === id);
      if (!agent) return route.fulfill({ status: 404, json: { message: 'Agent not found.' } });
      if (route.request().method() === 'PATCH') {
        const { avatar, allowedDmAgentIds } = route.request().postDataJSON();
        if (avatar) Object.assign(agent, { avatar });
        if (allowedDmAgentIds) {
          for (const peer of agents)
            if (peer.id !== id) {
              const current = (grants.get(peer.id) ?? []).filter(other => other !== id);
              grants.set(peer.id, allowedDmAgentIds.includes(peer.id) ? [...current, id] : current);
            }
          grants.set(id, allowedDmAgentIds);
        }
      }
      return route.fulfill({
        json: {
          avatar: 'avatar' in agent ? agent.avatar : null,
          allowedDmAgents: agents
            .filter(peer => (grants.get(id) ?? []).includes(peer.id))
            .map(({ id, name }) => ({ id, name })),
        },
      });
    });
    await page.route('**/api/agents/*/activity*', route =>
      route.fulfill({ json: { entries: [], nextCursor: null, contextUsage: null } }),
    );
    await page.route('**/api/agents/*/computers', route => route.fulfill({ json: { computers: [] } }));
    await page.route(/\/api\/organizations$/, route =>
      route.fulfill({
        json: {
          organizations: [
            {
              id: 'personal',
              name: 'Personal',
              createdAt: '2030-01-01T00:00:00.000Z',
              agents: 4,
              computers: 0,
              groups: 0,
            },
          ],
        },
      }),
    );
    await page.route(/\/api\/agents\/[^/]+\/memory$/, route =>
      route.fulfill({
        json: {
          index: '',
          memories: [],
          forgotten: [],
          maxCount: 1000,
          sleep: {
            from: '03:00',
            to: '05:00',
            activeFrom: '',
            activeTo: '',
            sleeping: false,
            sleptAt: null,
            lastNight: '',
          },
        },
      }),
    );
    // No Discord bot by default; tests that need one route these themselves.
    await page.route(/\/api\/agents\/[^/]+\/discord(\/token)?$/, route =>
      route.fulfill({
        json: {
          configured: false,
          status: { state: 'off' },
          bot: null,
          inviteUrl: null,
          admission: 'mention',
          dmAllowed: [],
          catchUp: true,
          channels: [],
        },
      }),
    );
    await page.route('**/api/discord/owner', route => route.fulfill({ json: { accounts: [] } }));
    await page.route(/\/api\/computers(?:\?.*)?$/, route =>
      route.fulfill({ json: { computers: [], controllerConnected: true } }),
    );
    await page.route('**/api/computers/control', route => route.fulfill({ json: { holders: [] } }));
    await page.route('**/api/agents/*/dm-peers*', route => route.fulfill({ json: { peers: [], nextCursor: null } }));
    await page.route('**/api/agents/*/dm-inbox*', route => route.fulfill({ json: { messages: [], nextCursor: null } }));
    await page.route('**/api/agents/*/dms/*', route => route.fulfill({ json: { messages: [], nextCursor: null } }));
    await page.route(/\/api\/agents\/[^/?]+$/, route => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);
      const agent = agents.find(item => item.id === id);
      if (!agent) return route.fulfill({ status: 404, json: { message: 'Agent not found.' } });
      if (route.request().postDataJSON().confirmation !== agent.name)
        return route.fulfill({ status: 400, json: { message: 'Wrong confirmation.' } });
      agents = agents.filter(item => item.id !== id);
      delete history[agent.channelId];
      return route.fulfill({ json: { deleted: true } });
    });
    await page.route('**/api/channels/*/messages*', route => {
      const channel = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]);
      return route.fulfill({ json: { messages: history[channel] ?? [], nextCursor: null } });
    });
    await page.route(/\/api\/groups(?:\?.*)?$/, route =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { groups: [], nextCursor: null } })
        : route.fulfill({ status: 501, json: { message: 'Configure a group-creation mock for this test.' } }),
    );
    await page.route('**/api/chats/*/reactions*', route =>
      route.fulfill({
        json: {
          messages: new URL(route.request().url()).searchParams.getAll('ids').map(id => ({ id, reactions: [] })),
        },
      }),
    );
    await page.route('**/api/chat', async route => {
      const body = route.request().postDataJSON();
      const agent = agents.find(item => item.id === body.agentId);
      if (!agent) return route.fulfill({ status: 501, json: { message: 'Configure a chat mock for this test.' } });
      const messages = history[agent.channelId];
      const parent = messages.find(item => item.id === body.replyToMessageId);
      const message = {
        id: body.clientMessageId,
        channelId: agent.channelId,
        sequence: messages.length + 1,
        role: 'user' as const,
        text: body.message,
        timestamp: await page.evaluate(() => Date.now()),
        replyTo: parent ? { id: parent.id, role: parent.role, text: parent.text.slice(0, 160) } : null,
      };
      messages.push(message);
      agent.lastMessage = message;
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: `${JSON.stringify({ type: 'user_message', ...message })}\n${JSON.stringify({ type: 'done' })}\n`,
      });
    });
    await page.route('**/api/agents/*/stop', route => route.fulfill({ json: { stopped: true } }));
    await page.route('**/api/agents/*/timers', route => route.fulfill({ json: { timers: [] } }));
    await page.route('**/api/agents/*/background', route => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/model-endpoints*', route => route.fulfill({ json: [] }));
    await page.route(/\/api\/providers\/openai-codex(?:\/login)?$/, route =>
      route.fulfill({ json: { connected: false, models: [], login: { state: 'idle' } } }),
    );
    await page.route(/\/api\/providers\/openai-codex\/accounts(?:\?.*)?$/, route =>
      route.fulfill({ json: codexAccounts([{ connected: false, models: [] }]) }),
    );
    await use(page);
  },
});

/** A ChatGPT accounts listing (the first account, then added ones with ids a0000001, a0000002, …). */
export function codexAccounts(
  accounts: { connected: boolean; models: string[]; email?: string; plan?: string; login?: object }[],
) {
  return {
    accounts: accounts.map((account, index) => {
      const id = index ? `a000000${index}` : '';
      return {
        account: id,
        endpointId: id ? `provider:openai-codex:${id}` : 'provider:openai-codex',
        login: { state: 'idle' },
        ...account,
      };
    }),
    max: 5,
  };
}

/** Opens an agent's settings the way people do: right-click it in the chat list → Agent settings (closing the
 * settings already open first). */
export async function chooseAgent(page: import('@playwright/test').Page, name: string) {
  const open = page.getByRole('dialog').filter({ has: page.getByText('Agent settings', { exact: true }) });
  if (await open.isVisible()) {
    await open.getByRole('button', { name: 'Close agent settings' }).click();
    await open.waitFor({ state: 'hidden' });
  }
  if (!(await page.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected'))?.includes('true'))
    await page.getByRole('tab', { name: 'Chat' }).click();
  const exact = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  await page
    .locator('[data-chat-kind="dm"]')
    .filter({ has: page.getByText(exact) })
    .first()
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Agent settings' }).click();
  await page.getByRole('region', { name: `Settings for ${name}` }).waitFor();
}

/** Opens "Create new agent" the way people do: right-click the chat list → Create new agent. */
export async function openCreateAgent(page: import('@playwright/test').Page) {
  if (!(await page.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected'))?.includes('true'))
    await page.getByRole('tab', { name: 'Chat' }).click();
  const list = page.getByRole('complementary', { name: 'Chats', exact: true });
  // Phones show the list on its own screen (not beside a conversation).
  if (!(await list.isVisible())) await page.goto('/chat');
  const box = (await list.boundingBox())!;
  // Empty space low in the list (above a phone's floating navigation; the menu then has no chat of its own).
  await list.click({ button: 'right', position: { x: 24, y: box.height - 120 } });
  await page.getByRole('menuitem', { name: 'Create new agent' }).click();
}

/** Opens a page of the global Settings as a person does: the gear, then its entry in the menu. */
export async function openSettings(page: Page, title: string) {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Settings pages' })
    // It also says when the page has edits that are not saved.
    .getByRole('link', { name: new RegExp(`^${title}( Not saved yet)?$`) })
    .click();
}
