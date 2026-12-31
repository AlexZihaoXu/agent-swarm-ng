import { useEffect, useId, useRef, useState } from 'react';
import { sectionBody, sectionText, sectionTitle } from '@/lib/agent-settings-styles';
import { api } from '@/api/client';
import { Switch } from '@/components/ui/switch';
import type { ChatAgent, RealAgent } from '@/use-chat';
import type { RegisterSection } from '@/lib/settings-sections';

/**
 * Agent settings → Helpers (docs/agent-helpers.md): whether the agent may hand side tasks to helpers of its own.
 * Saved with the page's Save changes; checked each time it starts one.
 */
export function AgentHelperSettings({
  agent,
  onSaved,
  register,
}: {
  agent: ChatAgent & { real: RealAgent };
  onSaved: (agent: RealAgent) => void;
  register: RegisterSection;
}) {
  const id = useId();
  const saved = agent.real.helpersEnabled;
  const [draft, setDraft] = useState(saved);
  const [status, setStatus] = useState('');
  const dirty = draft !== saved;
  const latest = useRef({ save: async () => {}, discard: () => {} });
  latest.current = {
    save: async () => {
      const { data, error } = await api.PATCH('/api/agents/{id}', {
        params: { path: { id: agent.id } },
        body: { helpersEnabled: draft },
      });
      if (!data || error) throw new Error(error?.message ?? 'Could not save the helpers setting.');
      onSaved(data);
      setDraft(data.helpersEnabled);
      setStatus(
        data.helpersEnabled
          ? 'Saved. It can start helpers from its next turn.'
          : 'Saved. It starts no more helpers; any at work finish.',
      );
    },
    discard: () => {
      setDraft(saved);
      setStatus('');
    },
  };
  useEffect(() => {
    register('helpers', {
      label: 'Helpers',
      dirty,
      save: () => latest.current.save(),
      discard: () => latest.current.discard(),
    });
    return () => register('helpers');
  }, [dirty, register]);

  return (
    <section aria-label="Helpers" className="space-y-4">
      <div>
        <h3 className={sectionTitle}>Helpers</h3>
        <p className={sectionText}>
          For broad reading or a second opinion, {agent.name} can send out up to two helpers at once and answer from
          their reports. They use its own model and read only the web, Knowledge and files it passes on. You see them in
          Activity.
        </p>
      </div>
      <div className={`space-y-2 ${sectionBody}`}>
        <div className="flex items-center justify-between gap-4">
          <label htmlFor={`${id}-on`} className="cursor-pointer text-sm font-medium">
            Let {agent.name} use helpers
          </label>
          <Switch
            id={`${id}-on`}
            describedBy={`${id}-cost`}
            checked={draft}
            onCheckedChange={on => {
              setDraft(on);
              setStatus('');
            }}
          />
        </div>
        <p id={`${id}-cost`} className="text-xs text-muted-foreground">
          Helpers use more model tokens. Each stops after 10 minutes or 60 tool calls.
        </p>
        {status && (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
      </div>
    </section>
  );
}
