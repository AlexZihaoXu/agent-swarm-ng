import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { LIMIT_RANGES } from './endpoint-store';
import { readModelCatalog } from './model-catalog';

/**
 * Context sizes that OpenAI-compatible servers report in GET /models (docs/development.md#model-limits): vLLM's
 * max_model_len, OpenRouter-style context_length, context_window, LM Studio's max_context_length, llama.cpp's
 * meta.n_ctx (the size it runs with), meta.n_ctx_train, or Anthropic's max_input_tokens. Provider metadata is untrusted: only an integer in the
 * allowed range counts.
 */
export function detectContextWindow(row: Record<string, unknown>): number | undefined {
  const meta = row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const { minimum, maximum } = LIMIT_RANGES.contextWindow;
  for (const value of [
    row.max_model_len,
    row.context_length,
    row.context_window,
    row.max_context_length,
    row.max_input_tokens,
    meta.n_ctx,
    meta.n_ctx_train,
  ]) {
    const size = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof size === 'number' && Number.isInteger(size) && size >= minimum && size <= maximum) return size;
  }
  return undefined;
}

export type DetectedModel = { id: string; contextWindow: number };

/** The same server however its URL was typed (a trailing slash, letter case of the host). */
function normalized(baseUrl: string) {
  try {
    return new URL(baseUrl.trim()).toString().replace(/\/+$/, '');
  } catch {
    return baseUrl.trim();
  }
}
const key = (baseUrl: string, model: string) => `${normalized(baseUrl)}\n${model}`;
const MAX_REMEMBERED = 5000;
/** A turn asks an endpoint at most this often (a failure or a model that reports nothing falls back meanwhile). */
export const RECHECK_MS = 5 * 60_000;
const LOOKUP_TIMEOUT_MS = 3000;

/**
 * What each endpoint reported when its models were last listed. The sizes are also saved to a file (`attach`), so a
 * restart does not forget the size of a model its server no longer lists (renamed, but still served under the old name).
 */
class DetectedLimits {
  private readonly sizes = new Map<string, number>();
  /** The model ids each endpoint (normalized base URL) listed, since this process started. */
  private readonly listings = new Map<string, Set<string>>();
  private path?: string;
  private saving: Promise<void> = Promise.resolve();
  /** When each endpoint (normalized base URL) was last asked by a turn, and the lookup in flight. */
  private readonly asked = new Map<string, { at: number; pending?: Promise<void> }>();
  /** Tests replace the network and the clock. */
  fetcher: typeof fetch = fetch;
  now = () => Date.now();

  remember(baseUrl: string, rows: Record<string, unknown>[]): DetectedModel[] {
    const details: DetectedModel[] = [];
    const before = JSON.stringify([...this.sizes].sort());
    const endpoint = normalized(baseUrl);
    this.listings.delete(endpoint);
    this.listings.set(endpoint, new Set(rows.map(row => row.id as string)));
    if (this.listings.size > MAX_REMEMBERED) this.listings.delete(this.listings.keys().next().value!);
    for (const row of rows) {
      const id = row.id as string;
      const contextWindow = detectContextWindow(row);
      this.sizes.delete(key(baseUrl, id));
      if (contextWindow === undefined) continue;
      this.sizes.set(key(baseUrl, id), contextWindow);
      details.push({ id, contextWindow });
    }
    // Oldest first: a bounded memory however many endpoints are listed.
    for (const old of this.sizes.keys()) {
      if (this.sizes.size <= MAX_REMEMBERED) break;
      this.sizes.delete(old);
    }
    if (JSON.stringify([...this.sizes].sort()) !== before) this.save();
    return details;
  }

  /** Reads the sizes saved by earlier runs, and saves them there from now on. A damaged file is ignored. */
  async attach(path: string) {
    this.path = path;
    try {
      const saved: unknown = JSON.parse(await readFile(path, 'utf8'));
      if (!Array.isArray(saved)) return;
      for (const row of saved.slice(-MAX_REMEMBERED) as Record<string, unknown>[]) {
        if (typeof row?.baseUrl !== 'string' || typeof row.model !== 'string') continue;
        const size = detectContextWindow({ context_window: row.contextWindow });
        const name = key(row.baseUrl, row.model);
        if (size !== undefined && !this.sizes.has(name)) this.sizes.set(name, size);
      }
    } catch {
      // No file yet, or a damaged one: the sizes are read from the endpoints again.
    }
  }

  private save() {
    const path = this.path;
    if (!path) return;
    this.saving = this.saving.then(async () => {
      try {
        const rows = [...this.sizes].map(([name, contextWindow]) => {
          const split = name.indexOf('\n');
          return { baseUrl: name.slice(0, split), model: name.slice(split + 1), contextWindow };
        });
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(rows, null, 2), { mode: 0o600 });
        await rename(temporary, path);
      } catch {
        // Only a restart needs the file: the sizes in memory still apply.
      }
    });
  }

  /** Resolves once the sizes known so far are on disk. */
  saved() {
    return this.saving;
  }

  contextWindow(baseUrl: string, model: string) {
    return this.sizes.get(key(baseUrl, model));
  }

  /** One size for the whole endpoint when every remembered model agrees (what the settings form shows). */
  endpointContextWindow(baseUrl: string) {
    const prefix = key(baseUrl, '');
    const sizes = new Set([...this.sizes].filter(([name]) => name.startsWith(prefix)).map(([, size]) => size));
    return sizes.size === 1 ? [...sizes][0] : undefined;
  }

  /**
   * The size a model reports, asking its server when nobody has listed its models since the restart (a saved size may
   * be out of date) or no size is known: a server-side GET {base}/models like the Settings listing (no redirects, bounded, 3 s), with the
   * endpoint's key as a bearer token. After a failure the saved size, if any, applies; the endpoint is not asked again for 5 minutes.
   */
  async lookup(baseUrl: string, model: string, apiKey?: string, fetcher = this.fetcher) {
    const known = this.contextWindow(baseUrl, model);
    if (known !== undefined && this.listings.has(normalized(baseUrl))) return known;
    await this.ask(baseUrl, apiKey, fetcher);
    return this.contextWindow(baseUrl, model);
  }

  /**
   * Whether the endpoint's model list has this model, asking again at most every 5 minutes; undefined when it could
   * not be read. A server may still answer for a model it does not list.
   */
  async lists(baseUrl: string, model: string, apiKey?: string, fetcher = this.fetcher) {
    await this.ask(baseUrl, apiKey, fetcher);
    return this.listings.get(normalized(baseUrl))?.has(model);
  }

  private async ask(baseUrl: string, apiKey: string | undefined, fetcher: typeof fetch) {
    const endpoint = normalized(baseUrl);
    const previous = this.asked.get(endpoint);
    if (previous?.pending) await previous.pending;
    else if (!previous || this.now() - previous.at >= RECHECK_MS) {
      const pending = this.fetchSizes(endpoint, apiKey, fetcher).finally(() => {
        this.asked.set(endpoint, { at: this.now() });
      });
      this.asked.set(endpoint, { at: this.now(), pending });
      if (this.asked.size > MAX_REMEMBERED) this.asked.delete(this.asked.keys().next().value!);
      await pending;
    }
  }

  private async fetchSizes(endpoint: string, apiKey: string | undefined, fetcher: typeof fetch) {
    try {
      const response = await fetcher(`${endpoint}/models`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      });
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      this.remember(endpoint, await readModelCatalog(response));
    } catch {
      // Unknown: the turn uses the default. Errors are not logged (they could echo the request).
    }
  }

  clear() {
    this.sizes.clear();
    this.asked.clear();
    this.listings.clear();
    this.path = undefined;
  }
}

export const detectedLimits = new DetectedLimits();
