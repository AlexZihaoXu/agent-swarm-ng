import { useEffect, useId, useRef, useState } from 'react';
import { sectionBody, sectionText, sectionTitle } from '@/lib/agent-settings-styles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DayChips, QuietOutcomes, zoneName, type Day, type Timer } from '@/components/clock-reminder-fields';
import { Switch } from '@/components/ui/switch';
import { XIcon } from '@/components/ui/icons';
import { settingsInput } from '@/lib/styles';
import { noAutofill } from '@/lib/no-autofill';
import { cn } from '@/lib/utils';
import type { ChatAgent, RealAgent } from '@/use-chat';
import type { RegisterSection } from '@/lib/settings-sections';
import type { paths } from '@/api/schema';

type Change = paths['/api/agents/{id}/timers']['put']['requestBody']['content']['application/json']['changes'][number];
/** What the owner typed for one row; empty fields are unchanged. */
type Draft = {
  cancel?: boolean;
  note?: string;
  next?: string;
  everyMinutes?: string;
  total?: string;
  at?: string;
  days?: Day[];
  quiet?: boolean;
};
/** A quiet check runs no more often than this (backend MIN_QUIET_SECONDS). */
const MIN_QUIET_SECONDS = 300;

/** `datetime-local` text in this browser's zone, and back. */
const localInput = (iso: string) => {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const minutesText = (seconds?: number) => (seconds === undefined ? '' : String(Math.round((seconds / 60) * 100) / 100));
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
/** Within a week: "Fri 8:30 AM"; further off with its date. In the reminder's zone, or this browser's. */
const shortWhen = (iso: string, timeZone?: string) => {
  const near = Math.abs(Date.parse(iso) - Date.now()) < 6 * 86_400_000;
  const date = new Date(iso).toLocaleDateString(undefined, {
    timeZone,
    ...(near ? { weekday: 'short' } : { month: 'short', day: 'numeric' }),
  });
  return `${date} ${new Date(iso).toLocaleTimeString(undefined, { timeZone, hour: 'numeric', minute: '2-digit' })}`;
};

/** The changes a draft makes to its timer, in the API's terms (nothing when it matches). */
function changeOf(timer: Timer, draft: Draft): Change | null {
  if (draft.cancel) return { id: timer.id, cancel: true };
  const change: Change = { id: timer.id };
  if (draft.note !== undefined && draft.note.trim() !== timer.note) change.note = draft.note.trim();
  if (draft.next !== undefined && draft.next !== localInput(timer.nextAt) && draft.next)
    change.nextAt = new Date(draft.next).toISOString();
  if (draft.at && draft.at !== timer.at) change.at = draft.at;
  if (draft.days && draft.days.join() !== timer.days?.join()) change.days = draft.days;
  if (draft.quiet !== undefined && draft.quiet !== Boolean(timer.quiet)) change.quiet = draft.quiet;
  if (timer.kind === 'reminder') {
    if (draft.everyMinutes !== undefined && draft.everyMinutes !== minutesText(timer.everySeconds))
      change.everySeconds = Number(draft.everyMinutes) * 60;
    const total = timer.total === 'unlimited' ? '' : String(timer.total ?? '');
    if (draft.total !== undefined && draft.total.trim() !== total)
      change.total = draft.total.trim() ? Number(draft.total) : null;
  }
  return Object.keys(change).length > 1 ? change : null;
}

/**
 * Agent settings → Timers (docs/agent-time.md#owner-changes): the timers and reminders the agent set, with their
 * next time, kept across restarts. The owner may change or cancel them; Save first says the agent will be told, and
 * after saving it is (a platform note in its next turn). The list follows the agent's own changes live. Clock times and
 * quiet checks need the owner's permission, given here (docs/agent-time.md#quiet-checks).
 */
export function AgentTimerSettings({
  agent,
  onSaved,
  register,
}: {
  agent: ChatAgent & { real: RealAgent };
  onSaved: (agent: RealAgent) => void;
  register: RegisterSection;
}) {
  const id = useId();
  const client = useQueryClient();
  const key = ['agent-timers', agent.id];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await api.GET('/api/agents/{id}/timers', { params: { path: { id: agent.id } } });
      if (!data || error) throw new Error(error?.message ?? 'Could not load the timers.');
      return data.timers;
    },
  });
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === agent.id) void client.invalidateQueries({ queryKey: key });
    };
    window.addEventListener('swarm-timers-updated', refresh);
    return () => window.removeEventListener('swarm-timers-updated', refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id, client]);
  const timers = query.data ?? [];
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const allowed = agent.real.quietChecks;
  const [allow, setAllow] = useState(allowed);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState('');
  const pending = useRef<{ resolve: () => void; reject: (error: Error) => void } | null>(null);
  // A timer that fired or was cancelled meanwhile drops its draft.
  const live = timers.filter(timer => drafts[timer.id]);
  const changes = live.flatMap(timer => changeOf(timer, drafts[timer.id]!) ?? []);
  const dirty = changes.length > 0 || allow !== allowed;
  const draft = (timerId: string, patch: Draft) => {
    setStatus('');
    setDrafts(current => ({ ...current, [timerId]: { ...current[timerId], ...patch } }));
  };

  async function persist() {
    const { data, error } = await api.PUT('/api/agents/{id}/timers', {
      params: { path: { id: agent.id } },
      body: { changes },
    });
    if (!data || error) throw new Error(error?.message ?? 'Could not save the timers.');
    client.setQueryData(key, data.timers);
    setDrafts({});
    setStatus(`Saved. ${agent.name} has been told what changed.`);
  }
  const latest = useRef({ save: async () => {}, discard: () => {} });
  latest.current = {
    // The page's Save waits for the owner to confirm the notice.
    save: async () => {
      setStatus('');
      if (allow !== allowed) {
        const { data, error } = await api.PATCH('/api/agents/{id}', {
          params: { path: { id: agent.id } },
          body: { quietChecks: allow },
        });
        if (!data || error) throw new Error(error?.message ?? 'Could not save the permission.');
        onSaved(data);
        await client.invalidateQueries({ queryKey: key });
        setStatus('Saved.');
      }
      if (!changes.length) return;
      setConfirming(true);
      return new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject };
      });
    },
    discard: () => {
      setDrafts({});
      setAllow(allowed);
      setStatus('');
    },
  };
  useEffect(() => {
    register('timers', {
      label: 'Timers',
      dirty,
      save: () => latest.current.save(),
      discard: () => latest.current.discard(),
    });
    return () => register('timers');
  }, [dirty, register]);

  return (
    <section aria-label="Timers" className="space-y-4">
      <div>
        <h3 className={sectionTitle}>Timers</h3>
        <p className={sectionText}>
          The timers and repeating reminders {agent.name} set for itself. They survive restarts: anything that came due
          while Agent Swarm was down fires when it is back, and {agent.name} is told how late it is. Change or cancel
          them here; {agent.name} is told what you changed.
        </p>
      </div>
      <div className={cn(sectionBody, 'space-y-3')}>
        <div className="flex items-start justify-between gap-4 pb-2">
          <div className="space-y-1">
            <label htmlFor={`${id}-allow`} className="block cursor-pointer text-sm font-medium">
              Clock times and quiet checks
            </label>
            <p id={`${id}-allow-help`} className="text-xs leading-relaxed text-muted-foreground">
              Lets {agent.name} set reminders at a time of day, and quiet ones that only tell you if something changed.
              Each quiet check reads its whole context, so frequent ones cost tokens. Turned off, those it has are
              paused.
            </p>
          </div>
          <Switch
            id={`${id}-allow`}
            checked={allow}
            onCheckedChange={next => {
              setAllow(next);
              setStatus('');
            }}
            describedBy={`${id}-allow-help`}
            className="mt-0.5"
          />
        </div>
        {query.isPending ? (
          <p className="text-sm text-muted-foreground">Loading timers…</p>
        ) : query.isError ? (
          <p role="alert" className="text-sm">
            Could not load the timers.{' '}
            <button type="button" className="cursor-pointer underline" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        ) : !timers.length ? (
          <p className="text-sm text-muted-foreground">
            No timers or reminders. {agent.name} sets them with set_timer and set_reminder.
          </p>
        ) : (
          <ul className="space-y-3" aria-label={`${agent.name}'s timers`}>
            {timers.map(timer => {
              const row = drafts[timer.id] ?? {};
              const cancelled = Boolean(row.cancel);
              const field = `${id}-${timer.id}`;
              const quiet = row.quiet ?? Boolean(timer.quiet);
              const gated = Boolean(timer.at || timer.quiet);
              const mayBeQuiet = gated || (allow && (timer.everySeconds ?? 0) >= MIN_QUIET_SECONDS);
              return (
                <li
                  key={timer.id}
                  aria-label={`${timer.kind === 'reminder' ? 'Reminder' : 'Timer'}: ${timer.note || '(no note)'}`}
                  className={cn(
                    'rounded-card border border-border bg-card p-4 legacy:rounded-lg legacy:bg-background/60 legacy:p-3',
                    cancelled && 'opacity-60',
                  )}
                >
                  <div className="flex items-center gap-2 legacy:items-start">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {timer.kind === 'reminder' ? 'Reminder' : 'Timer'}
                        <span className="ml-2 font-normal text-muted-foreground">
                          {[
                            !timer.paused &&
                              (timer.at
                                ? `next ${shortWhen(timer.nextAt, timer.timeZone)}, ${zoneName(timer.timeZone ?? '')}`
                                : `next ${when(timer.nextAt)}`),
                            timer.kind === 'reminder' &&
                              `fired ${timer.fired ?? 0}${timer.total === 'unlimited' ? '' : ` of ${timer.total}`}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </p>
                      {cancelled ? (
                        <p className="text-xs text-muted-foreground">Cancelled when you save.</p>
                      ) : (
                        timer.paused && (
                          <p className="text-xs text-warning">
                            Does not fire while clock times and quiet checks are off.
                          </p>
                        )
                      )}
                    </div>
                    {gated && !cancelled && (
                      <span
                        className={cn(
                          'text-[13px] legacy:leading-9',
                          timer.paused ? 'text-warning' : 'text-muted-foreground',
                        )}
                      >
                        {timer.paused ? 'Paused' : 'On'}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 shrink-0 gap-1.5 px-2"
                      aria-label={cancelled ? `Keep ${timer.note || timer.id}` : `Cancel ${timer.note || timer.id}`}
                      onClick={() => draft(timer.id, { cancel: !cancelled })}
                    >
                      {cancelled ? (
                        'Undo'
                      ) : (
                        <>
                          <XIcon />
                          Cancel
                        </>
                      )}
                    </Button>
                  </div>
                  {!cancelled && (
                    <div
                      className={cn(
                        'mt-3 grid grid-cols-1 gap-3',
                        timer.at
                          ? 'sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]'
                          : 'sm:grid-cols-3 sm:legacy:grid-cols-2',
                      )}
                    >
                      <div className="space-y-1.5 sm:col-span-full">
                        <label htmlFor={`${field}-note`} className="block text-xs font-medium">
                          Note
                        </label>
                        <input
                          id={`${field}-note`}
                          value={row.note ?? timer.note}
                          maxLength={256}
                          onChange={event => draft(timer.id, { note: event.target.value })}
                          className={cn(settingsInput, 'rounded-xl legacy:rounded-lg')}
                          {...noAutofill}
                        />
                      </div>
                      {timer.at ? (
                        <>
                          <div className="space-y-1.5">
                            <p className="text-xs font-medium">Days</p>
                            <DayChips
                              value={row.days ?? timer.days ?? []}
                              onChange={days => draft(timer.id, { days })}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label htmlFor={`${field}-at`} className="block text-xs font-medium">
                              Time
                            </label>
                            <input
                              id={`${field}-at`}
                              type="time"
                              required
                              value={row.at ?? timer.at}
                              onChange={event => draft(timer.id, { at: event.target.value })}
                              className={cn(settingsInput, 'rounded-xl legacy:rounded-lg')}
                            />
                          </div>
                        </>
                      ) : (
                        <div className="space-y-1.5">
                          <label htmlFor={`${field}-next`} className="block text-xs font-medium">
                            Next time
                          </label>
                          <input
                            id={`${field}-next`}
                            type="datetime-local"
                            value={row.next ?? localInput(timer.nextAt)}
                            onChange={event => draft(timer.id, { next: event.target.value })}
                            className={cn(settingsInput, 'rounded-xl legacy:rounded-lg')}
                          />
                        </div>
                      )}
                      {timer.kind === 'reminder' && (
                        <>
                          {!timer.at && (
                            <div className="space-y-1.5">
                              <label htmlFor={`${field}-every`} className="block text-xs font-medium">
                                Every (minutes)
                              </label>
                              <input
                                id={`${field}-every`}
                                inputMode="decimal"
                                value={row.everyMinutes ?? minutesText(timer.everySeconds)}
                                onChange={event => draft(timer.id, { everyMinutes: event.target.value })}
                                className={cn(settingsInput, 'rounded-xl legacy:rounded-lg')}
                                {...noAutofill}
                              />
                            </div>
                          )}{' '}
                          <div className="space-y-1.5">
                            <label htmlFor={`${field}-total`} className="block text-xs font-medium">
                              Times in all
                            </label>
                            <input
                              id={`${field}-total`}
                              inputMode="numeric"
                              placeholder="Until cancelled"
                              value={row.total ?? (timer.total === 'unlimited' ? '' : String(timer.total ?? ''))}
                              onChange={event => draft(timer.id, { total: event.target.value })}
                              className={cn(settingsInput, 'rounded-xl legacy:rounded-lg')}
                              {...noAutofill}
                            />
                          </div>
                        </>
                      )}
                      {mayBeQuiet && (
                        <div className="flex items-center justify-between gap-4 sm:col-span-full">
                          <label htmlFor={`${field}-quiet`} className="cursor-pointer text-sm">
                            Only tell me if something changed
                          </label>
                          <Switch
                            id={`${field}-quiet`}
                            checked={quiet}
                            onCheckedChange={next => draft(timer.id, { quiet: next })}
                          />
                        </div>
                      )}
                      {timer.quiet && (
                        <div className="border-t border-border pt-3 sm:col-span-full">
                          <QuietOutcomes outcomes={timer.outcomes ?? []} when={iso => shortWhen(iso, timer.timeZone)} />
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {status && (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        tone="info"
        onOpenChange={open => {
          setConfirming(open);
          // Closed without saving: the changes stay unsaved.
          if (!open && pending.current) {
            pending.current.reject(new Error('Timer changes not saved.'));
            pending.current = null;
          }
        }}
        title="Save timer changes?"
        description={
          <>
            <span className="block">
              {agent.name} will be told what you changed ({changes.length} timer{changes.length === 1 ? '' : 's'}), in
              its next turn, so it can adjust its plans. If it is working right now, it hears about it straight away.
            </span>
          </>
        }
        confirmLabel="Save and tell it"
        busyLabel="Saving…"
        onConfirm={async () => {
          await persist();
          pending.current?.resolve();
          pending.current = null;
        }}
      />
    </section>
  );
}
