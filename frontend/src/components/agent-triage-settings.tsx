import { useEffect, useId, useRef, useState } from 'react';
import { api } from '@/api/client';
import { Switch } from '@/components/ui/switch';
import type { ChatAgent, RealAgent } from '@/use-chat';
import type { RegisterSection } from '@/lib/settings-sections';

/**
 * Agent settings → Messages while it works (docs/message-interruption.md#parallel-triage): on, a parallel fork of
 * its context decides whether a new message interrupts; off (for models that cannot serve two requests at once),
 * new messages join its context when its current step ends. An @mention interrupts either way. Same section
 * composition as Heartbeat; saved with the page's Save changes.
 */
export function AgentTriageSettings({
  agent,
  onSaved,
  register,
}: {
  agent: ChatAgent & { real: RealAgent };
  onSaved: (agent: RealAgent) => void;
  register: RegisterSection;
}) {
  const id = useId();
  const saved = agent.real.parallelTriage;
  const [draft, setDraft] = useState(saved);
  const [status, setStatus] = useState('');
  const dirty = draft !== saved;
  const latest = useRef({ save: async () => {}, discard: () => {} });
  latest.current = {
    save: async () => {
      const { data, error } = await api.PATCH('/api/agents/{id}', {
        params: { path: { id: agent.id } },
        body: { parallelTriage: draft },
      });
      if (!data || error) throw new Error(error?.message ?? 'Could not save how messages are handled.');
      onSaved(data);
      setDraft(data.parallelTriage);
      setStatus('Saved. It applies from the next message, even mid-work.');
    },
    discard: () => {
      setDraft(saved);
      setStatus('');
    },
  };
  useEffect(() => {
    register('parallel-triage', {
      label: 'Messages while it works',
      dirty,
      save: () => latest.current.save(),
      discard: () => latest.current.discard(),
    });
    return () => register('parallel-triage');
  }, [dirty, register]);

  return (
    <section aria-label="Messages while it works" className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold">Messages while it works</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          When you write while {agent.name} is busy, a copy of its conversation runs beside it and decides whether your
          message is worth interrupting for. Turn this off for models that cannot answer two requests at once (many
          local models): your messages then reach {agent.name} as soon as its current step finishes. Either way, writing
          @{agent.name} interrupts it at once.
        </p>
      </div>
      <div className="space-y-2 rounded-lg border border-border bg-sidebar/30 ao-card p-4">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor={`${id}-on`} className="cursor-pointer text-sm font-medium">
            Decide in parallel whether to interrupt
          </label>
          <Switch
            id={`${id}-on`}
            checked={draft}
            onCheckedChange={on => {
              setDraft(on);
              setStatus('');
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">Default on · off: no second request while it works</p>
        {status && (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
      </div>
    </section>
  );
}
