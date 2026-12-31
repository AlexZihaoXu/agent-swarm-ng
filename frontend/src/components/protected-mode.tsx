import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { m } from 'motion/react';
import { api } from '@/api/client';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { surface } from '@/lib/motion';

const KEY = ['startup'];

/**
 * Instead of the dashboard while the swarm is in protected mode (docs/protected-mode.md): what this machine is
 * missing, and the way on. Leaving it restarts the server, and the page loads anew once that is back.
 */
export function ProtectedMode({ admin, onSignOut }: { admin: boolean; onSignOut: () => void }) {
  const id = useId();
  const client = useQueryClient();
  const [leaving, setLeaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const startup = useQuery({
    queryKey: KEY,
    queryFn: async ({ signal }) => {
      const { data } = await api.GET('/api/startup', { signal });
      if (!data) throw new Error('The server does not answer.');
      return data;
    },
    refetchInterval: leaving ? 1000 : 5000,
    retry: false,
  });
  // Started normally, here or from another device. The answer to leaving comes before the restart: only a later one
  // is from the server that is back.
  const started = startup.data?.protected === false && startup.isSuccess;
  useEffect(() => {
    if (!started) return;
    setLeaving(true);
    const timer = setInterval(() => {
      void api
        .GET('/api/auth/session')
        .then(({ data }) => {
          if (data && !data.protectedMode) window.location.reload();
        })
        .catch(() => undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [started]);

  const leave = async (anyway: boolean) => {
    const { data, error } = await api.POST('/api/startup/leave', { body: anyway ? { anyway } : {} });
    if (!data) throw new Error(error?.message ?? 'That did not work. Try again.');
    client.setQueryData(KEY, data);
    return data;
  };
  const check = async () => {
    setChecking(true);
    setNote('');
    try {
      const data = await leave(false);
      if (data.protected)
        setNote(
          data.problems.length === 1 ? 'It is still missing.' : `${data.problems.length} things are still missing.`,
        );
    } catch (error) {
      setNote(error instanceof Error && error.message ? error.message : 'The server does not answer.');
    } finally {
      setChecking(false);
    }
  };
  const problems = startup.data?.problems ?? [];
  return (
    <div className="grid min-h-dvh place-items-center bg-background p-4">
      <m.main
        aria-labelledby={`${id}-title`}
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 ao-card legacy:rounded-xl"
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={surface}
      >
        {leaving ? (
          <div role="status" className="space-y-1 py-4 text-center">
            <h1 id={`${id}-title`} className="text-lg font-semibold">
              Starting Agent Swarm…
            </h1>
            <p className="text-sm text-muted-foreground">This page opens by itself when it is ready.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="size-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3 5 6v5c0 4.6 2.9 8.2 7 10 4.1-1.8 7-5.4 7-10V6zM12 8.5v4M12 16h.01" />
                </svg>
              </span>
              <h1 id={`${id}-title`} className="text-lg font-semibold">
                Protected mode
              </h1>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              This server started without everything the swarm needs. Agents and computers stay off, so nothing is
              written to the wrong place. Your data was not changed.
            </p>
            <h2 className="mt-5 text-sm font-medium">What is missing</h2>
            <ul className="mt-2 max-h-[40dvh] space-y-2 overflow-y-auto">
              {problems.map(problem => (
                <li
                  key={`${problem.label}:${problem.detail}`}
                  className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm legacy:rounded-lg"
                >
                  <p className="break-words font-medium">{problem.label}</p>
                  <p className="break-words text-muted-foreground">{problem.detail}</p>
                </li>
              ))}
            </ul>
            {admin ? (
              <p className="mt-4 text-sm text-muted-foreground">
                Reconnect it and restart the server, or check again if it is back already.
              </p>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">Ask the admin of this server to look at it.</p>
            )}
            <p role="status" className="mt-3 min-h-5 text-sm text-warning">
              {note}
            </p>
            <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 sm:mr-auto sm:min-h-0"
                onClick={onSignOut}
              >
                Sign out
              </Button>
              {admin && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 sm:min-h-0"
                    onClick={() => setAsking(true)}
                  >
                    Start anyway…
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-11 sm:min-h-0"
                    disabled={checking}
                    onClick={() => void check()}
                  >
                    {checking ? 'Checking…' : 'Check again'}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </m.main>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Start with something missing?"
        tone="warning"
        confirmLabel="Start anyway"
        busyLabel="Starting…"
        onConfirm={async () => void (await leave(true))}
        description="Agents and computers start now. Computers whose files are on a missing disk stay off, and a mirror with one disk has no second copy of what is written. This holds until the server is started again."
      />
    </div>
  );
}
