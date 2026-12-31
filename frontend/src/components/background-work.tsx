import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { paths } from '@/api/schema';
import { helperView, isHelperEntry } from '@/lib/activity-helpers';
import { cn } from '@/lib/utils';
import type { ActivityEntry } from '@/use-chat';

type Item =
  paths['/api/agents/{id}/background']['get']['responses'][200]['content']['application/json']['items'][number];
/** `said`: what kind of thing it is, before its own words. */
export type Running = {
  id: string;
  kind: Item['kind'] | 'helper';
  said: string;
  text: string;
  detail?: string;
  startedAt: number;
  dueAt?: number | null;
};

const SAID: Record<Item['kind'], string> = {
  command: 'Running',
  watch: 'Waiting until',
  listener: 'Listening to',
  recording: 'Recording',
  timer: 'Timer',
};
const ICONS: Record<Running['kind'], string> = {
  helper: 'M8 7.4a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM3 13.8c.3-2.6 2.3-4.2 5-4.2s4.7 1.6 5 4.2',
  command: 'm3.5 5 3 3-3 3M8.5 11.5h4',
  watch:
    'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8Zm6.2 1.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z',
  listener: 'M4 6.5a4 4 0 0 1 8 0c0 3 1.5 4 1.5 4.7h-11C2.5 10.5 4 9.5 4 6.5ZM6.7 13.5h2.6',
  recording: 'M8 13.8A5.8 5.8 0 1 0 8 2.2a5.8 5.8 0 0 0 0 11.6Zm0-3.8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  timer: 'M8 14A5.2 5.2 0 1 0 8 3.6 5.2 5.2 0 0 0 8 14Zm0-8v2.8l1.8 1.2M6.5 1.8h3',
};

/** Kinds that only wait for something: they are in the header. The others are work going on, on the message box. */
const WAITING: readonly Running['kind'][] = ['timer', 'watch', 'listener'];

/** What the server knows an agent has going besides its turn, oldest first. */
function useBackground(agentId: string | undefined, working: boolean): Running[] {
  const client = useQueryClient();
  const key = ['agent-background', agentId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const { data, error } = await api.GET('/api/agents/{id}/background', {
        params: { path: { id: agentId! } },
        signal,
      });
      if (!data || error) throw new Error('Could not load what runs in the background.');
      return data.items;
    },
    enabled: Boolean(agentId),
    refetchInterval: 5000,
    retry: false,
  });
  // Its timers changed, or a turn began or ended: likely something here did too.
  useEffect(() => {
    void client.invalidateQueries({ queryKey: key });
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === agentId) void client.invalidateQueries({ queryKey: key });
    };
    window.addEventListener('swarm-timers-updated', refresh);
    return () => window.removeEventListener('swarm-timers-updated', refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, working]);
  return (data ?? []).map(item => ({
    ...item,
    said: SAID[item.kind],
    detail: item.computer ? `on ${item.computer}` : undefined,
  }));
}

/** The work going on: helpers (live, from its activity), commands and recordings, oldest first. */
export function useRunning(agentId: string, activity: readonly ActivityEntry[] | undefined, working: boolean) {
  const rest = useBackground(agentId, working).filter(item => !WAITING.includes(item.kind));
  const helpers = (working ? (activity ?? []) : [])
    .filter(entry => isHelperEntry(entry.id) && entry.state === 'running')
    .map((entry): Running => {
      const view = helperView(entry);
      return {
        id: entry.id,
        kind: 'helper',
        said: view.kind,
        text: view.task,
        detail: view.doing,
        startedAt: entry.timestamp,
      };
    });
  return [...helpers, ...rest].sort((a, b) => a.startedAt - b.startedAt);
}

/** Its timers, watches and terminal listeners. */
export const useWaiting = (agentId: string | undefined, working: boolean) =>
  useBackground(agentId, working).filter(item => WAITING.includes(item.kind));

/** "40s", "12m", "3h 5m": how long, in at most two units. */
export function span(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${Math.floor(hours / 24)}d`;
}

export function KindIcon({ kind }: { kind: Running['kind'] }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-3.5 shrink-0', kind === 'recording' ? 'text-destructive' : 'text-info')}
    >
      <path d={ICONS[kind]} />
    </svg>
  );
}

/** The time now, each second while `on`. */
export function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** How long it has been going, or when a timer goes off. */
export const timeOf = (item: Running, now: number) =>
  item.dueAt ? (item.dueAt > now ? `in ${span(item.dueAt - now)}` : 'now') : span(now - item.startedAt);

export function BackgroundList({ items, now, label }: { items: Running[]; now: number; label: string }) {
  return (
    <ul className="space-y-2 text-sm" aria-label={label}>
      {items.map(item => (
        <li key={item.id} className="flex items-start gap-2.5">
          <span className="mt-[3px]">
            <KindIcon kind={item.kind} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-foreground">
              {item.said} {item.kind === 'command' ? <code className="font-mono text-xs">{item.text}</code> : item.text}
            </span>
            {item.detail && <span className="line-clamp-2 break-words text-xs">{item.detail}</span>}
          </span>
          <span className="shrink-0 pt-0.5 text-xs tabular-nums">{timeOf(item, now)}</span>
        </li>
      ))}
    </ul>
  );
}
