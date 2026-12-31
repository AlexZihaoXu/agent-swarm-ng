import type { Page } from './fixtures';

const DAY = '2030-01-01T00:00:00.000Z';
const NAMES = ['Personal', 'Lab', 'Home', 'Robotics club', 'Night shift', 'Archive', 'Field notes'];

/** Global Settings with a lot in every list (test data; nothing reaches the backend). */
export async function fullSettings(page: Page, many = 14) {
  const list = <T>(item: (index: number) => T) => Array.from({ length: many }, (_, index) => item(index));
  const organizations = list(index => ({
    id: `org-${index}`,
    name: NAMES[index] ?? `Project ${index + 1}`,
    ownerId: index % 4 === 3 ? 'sam' : 'admin',
    ownerName: index % 4 === 3 ? 'Sam' : 'Admin',
    createdAt: DAY,
    agents: (index * 5) % 7,
    computers: index % 3,
    groups: index % 2,
  }));
  await page.route(/\/api\/organizations$/, route =>
    route.request().method() === 'GET' ? route.fulfill({ json: { organizations } }) : route.fallback(),
  );
  await page.route(/\/api\/users$/, route =>
    route.fulfill({
      json: {
        users: list(index => ({
          id: `user-${index}`,
          name: index ? `Person ${index}` : 'Admin',
          admin: !index,
          disabled: index === 3,
          memoryLimitGiB: index % 2 ? 16 : null,
          memoryUsedGiB: (index * 4) % 13,
          organizations: [{ id: `org-${index}`, name: organizations[index]!.name }],
          createdAt: DAY,
        })),
      },
    }),
  );
  await page.route(/\/api\/security$/, route =>
    route.fulfill({
      json: {
        yourAddress: '192.0.2.10',
        yourLabel: 'Desk',
        yourTrusted: true,
        lockdown: null,
        addresses: list(index => ({
          id: `address-${index}`,
          address: `192.0.2.${10 + index}`,
          label: index ? `Place ${index}` : 'Desk',
          trusted: index % 2 === 0,
          createdAt: DAY,
        })),
      },
    }),
  );
  await page.route('**/api/model-endpoints*', route =>
    route.fulfill({
      json: list(index => ({
        id: `endpoint-${index}`,
        name: index ? `Server ${index}` : 'Anthropic',
        baseUrl: index ? `http://192.0.2.${index}:8000/v1` : 'https://api.anthropic.com',
        kind: index ? 'openai' : 'anthropic',
        hasApiKey: index % 2 === 0,
      })),
    }),
  );
  await page.route('**/api/discord/owner', route =>
    route.fulfill({
      json: { accounts: list(index => ({ id: `4000000000000000${10 + index}`, name: `Account ${index + 1}` })) },
    }),
  );
  await page.route(/\/api\/audit(\?.*)?$/, route =>
    route.fulfill({
      json: {
        next: 5,
        events: Array.from({ length: 60 }, (_, index) => ({
          sequence: 100 - index,
          at: new Date(Date.parse(DAY) - index * 700_000).toISOString(),
          kind: ['auth.login', 'agent.update', 'computer.create', 'auth.lockdown'][index % 4],
          outcome: ['ok', 'ok', 'failed', 'denied'][index % 4],
          actor: 'Admin',
          ip: '192.0.2.10',
          targetId: null,
          targetName: [null, 'Avery', 'Build box', null][index % 4],
          detail: index % 4 === 1 ? { section: 'model', fields: ['model', 'thinking'] } : null,
          ipLabel: 'Desk',
          ipTrusted: true,
        })),
      },
    }),
  );
  const row = (key: string, index: number) => ({
    key,
    requests: 4000 - index * 97,
    errors: index % 5,
    avgMs: 12 + index,
    maxMs: 300 + index * 9,
  });
  const buckets = Array.from({ length: 24 }, (_, index) => Date.parse(DAY) + index * 3_600_000);
  const wave = (size: number) => buckets.map((_, index) => Math.round(size * (1 + Math.sin(index / 3))));
  await page.route(/\/api\/access(\?.*)?$/, route =>
    route.fulfill({
      json: {
        range: '24h',
        bucketMinutes: 60,
        buckets,
        series: { ok: wave(200), redirect: wave(20), client: wave(12), server: wave(2) },
        totals: { requests: 48_210, errors: 133, addresses: 24, countries: 14 },
        countries: list(index => row(`C${String.fromCharCode(65 + index)}`, index)),
        statuses: list(index => row(String(200 + index), index)),
        routes: Array.from({ length: 24 }, (_, index) => row(`GET /api/example/${index}`, index)),
        addresses: Array.from({ length: 24 }, (_, index) => ({
          ip: `192.0.2.${10 + index}`,
          label: index ? null : 'Desk',
          trusted: !index,
          country: 'CA',
          users: index ? [] : ['Admin'],
          requests: 4000 - index * 97,
          errors: index % 5,
          avgMs: 12 + index,
          maxMs: 300 + index * 9,
        })),
      },
    }),
  );
}
