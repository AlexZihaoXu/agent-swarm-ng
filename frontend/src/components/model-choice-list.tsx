import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { NumberField } from '@/components/number-field';
import { ChevronDownIcon, ChevronUpIcon, GripIcon, PlusIcon, XIcon } from '@/components/ui/icons';
import { isCodexConnection, loadConnections, useModelSelection, type ModelEndpoint } from '@/use-model-selection';
import type { RealAgent } from '@/use-chat';
import { cn } from '@/lib/utils';
import { CONTEXT_RANGE, parseTokens, REPLY_RANGE, TokenField } from '@/components/token-field';

export type ModelChoice = RealAgent['models'][number];
/** A row being edited: `invalid` while a typed token cap is not a valid number (it is not saved then). */
export type ChoiceRow = ModelChoice & { key: string; invalid?: boolean };
type Thinking = RealAgent['thinkingLevel'];

/** Bounds the backend enforces too (docs/agent-models.md). */
export const MAX_MODELS = 5;
const COME_BACK_MINUTES = [1, 2, 5, 10, 15, 30, 60];
export const NEW_CHOICE: ModelChoice = {
  endpointId: '',
  model: '',
  thinkingLevel: 'off',
  attempts: 3,
  tooBig: 'skip',
  comeBack: 5,
};
/** An agent's ranked models (one, with the default options, when a record predates fallback models). */
export const modelsOf = (agent: Pick<RealAgent, 'endpointId' | 'model' | 'thinkingLevel'> & Partial<RealAgent>) =>
  agent.models?.length
    ? agent.models
    : [{ ...NEW_CHOICE, endpointId: agent.endpointId, model: agent.model, thinkingLevel: agent.thinkingLevel }];
export const rowsOf = (models: ModelChoice[]): ChoiceRow[] =>
  models.map(model => ({ ...model, key: crypto.randomUUID() }));
export const choicesOf = (rows: ChoiceRow[]): ModelChoice[] =>
  rows.map(({ key: _key, invalid: _invalid, ...choice }) => choice);

const thinkingLabel = (level: Thinking) => (level === 'off' ? 'Off' : level[0]!.toUpperCase() + level.slice(1));

/** The owner's model connections, for the collapsed rows' names (the open row loads its own lists). */
function useEndpointNames(organizationId: string) {
  const [endpoints, setEndpoints] = useState<ModelEndpoint[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadConnections({ organizationId }, controller.signal)
      .then(({ endpoints }) => {
        if (!controller.signal.aborted) setEndpoints(endpoints);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [organizationId]);
  const name = (id: string) =>
    endpoints?.find(endpoint => endpoint.id === id)?.name ??
    (isCodexConnection(id) ? 'ChatGPT (signed out)' : 'Removed endpoint');
  /** A row whose provider is not one of the owner's connections (e.g. an imported agent's): shown in red. */
  const missing = (id: string) => endpoints !== null && !endpoints.some(endpoint => endpoint.id === id);
  return { name, missing };
}

/**
 * Fallback models: the agent's ranked models, #1 first, as collapsed rows (the owner's chosen layout). One row opens
 * at a time to edit its model and options, and to move or remove it. Rank by dragging the grip, or with ↑/↓ on it.
 */
export function ModelChoiceList({
  rows,
  onChange,
  organizationId,
  active,
  disabled,
}: {
  rows: ChoiceRow[];
  onChange: (rows: ChoiceRow[]) => void;
  organizationId: string;
  /** The model the agent is on now (0 is #1), shown on its row when it is not #1. */
  active: number;
  disabled: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { name: endpointName, missing: providerMissing } = useEndpointNames(organizationId);
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const latest = useRef({ rows, onChange });
  latest.current = { rows, onChange };
  // A moved row's focused control loses focus when React moves its element: it gets it back, and the new place is
  // announced.
  const refocus = useRef<HTMLElement | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useLayoutEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    if (!target?.isConnected) return;
    // "Move up" to #1 (or down to the end) is now disabled: its row's grip takes the focus instead (the browser
    // drops focus from a disabled button only after this, so it is checked first).
    if ((target as HTMLButtonElement).disabled)
      target.closest('li')?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    else if (document.activeElement !== target) target.focus({ preventScroll: true });
  }, [rows]);

  const move = (from: number, to: number) => {
    const current = latest.current.rows;
    if (to < 0 || to >= current.length || from === to) return;
    const next = current.slice();
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row!);
    if (document.activeElement instanceof HTMLElement && list.current?.contains(document.activeElement))
      refocus.current = document.activeElement;
    // Alternating an invisible mark makes a repeated message ("Moved to #2" again) a change to announce.
    setAnnouncement(current => `Moved to #${to + 1}${current.endsWith('\u200b') ? '' : '\u200b'}`);
    latest.current.onChange(next);
    latest.current.rows = next;
  };
  const update = (key: string, patch: Partial<ChoiceRow>) =>
    onChange(rows.map(row => (row.key === key ? { ...row, ...patch } : row)));

  // Dragging a grip: the row trades places with a neighbour once the pointer passes that neighbour's middle.
  const startDrag = (event: PointerEvent<HTMLButtonElement>, key: string) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const pointerId = event.pointerId;
    setDragging(key);
    const onMove = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId || !list.current) return;
      // Layout positions (offsetTop ignores the rows' moving animation), relative to the list.
      const items = [...list.current.querySelectorAll<HTMLElement>(':scope > li')];
      const y = moved.clientY - list.current.getBoundingClientRect().top;
      const index = latest.current.rows.findIndex(row => row.key === key);
      const middle = (item?: HTMLElement) => (item ? item.offsetTop + item.offsetHeight / 2 : undefined);
      const above = middle(items[index - 1]);
      const below = middle(items[index + 1]);
      if (above !== undefined && y < above) move(index, index - 1);
      else if (below !== undefined && y > below) move(index, index + 1);
    };
    const onEnd = (ended: globalThis.PointerEvent) => {
      if (ended.pointerId !== pointerId) return;
      setDragging(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };
  const gripKeys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    move(index, event.key === 'ArrowUp' ? index - 1 : index + 1);
  };

  return (
    <div className="space-y-2">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <ol ref={list} className="relative space-y-2" aria-label="Models in order of use">
        {rows.map((row, index) => {
          const expanded = open === row.key;
          const summary = row.model
            ? `${endpointName(row.endpointId)} · ${row.model} · ${thinkingLabel(row.thinkingLevel)}`
            : 'Choose a model';
          const broken = Boolean(row.model) && providerMissing(row.endpointId);
          return (
            <m.li
              key={row.key}
              layout="position"
              transition={{ type: 'spring', stiffness: 520, damping: 40 }}
              className={cn(
                'rounded-card border border-border bg-card legacy:rounded-lg legacy:bg-background/60',
                broken && 'border-destructive/60 bg-destructive/5 legacy:bg-destructive/5',
                dragging === row.key && 'relative z-10 shadow-lg ao-raised',
              )}
            >
              <div className="flex min-h-12 items-center gap-1 py-1 pr-2 pl-1">
                <button
                  type="button"
                  aria-label={`Move #${index + 1} (drag, or use the arrow keys)`}
                  title="Drag to rank"
                  disabled={disabled || rows.length < 2}
                  onPointerDown={event => startDrag(event, row.key)}
                  onKeyDown={event => gripKeys(event, index)}
                  className="flex size-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground legacy:rounded-md focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <GripIcon />
                </button>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={expanded ? `${row.key}-editor` : undefined}
                  onClick={() => setOpen(expanded ? null : row.key)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 py-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <span className="shrink-0 text-sm font-semibold tabular-nums">#{index + 1}</span>
                  <span className={cn('min-w-0 truncate text-sm', !row.model && 'text-muted-foreground')}>
                    {summary}
                  </span>
                  {active === index && active > 0 && (
                    <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                      In use
                    </span>
                  )}
                  <ChevronDownIcon
                    className={cn(
                      'ml-auto text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                      expanded && 'rotate-180',
                    )}
                  />
                </button>
              </div>
              {broken && (
                <p className="px-3 pb-2 text-xs text-destructive sm:px-4">
                  This provider does not exist here. Open the row and switch to one of your connections.
                </p>
              )}
              <AnimatePresence initial={false}>
                {expanded && (
                  <m.div
                    key="editor"
                    id={`${row.key}-editor`}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <ChoiceEditor
                      row={row}
                      first={index === 0}
                      last={index === rows.length - 1}
                      organizationId={organizationId}
                      disabled={disabled}
                      onChange={patch => update(row.key, patch)}
                    />
                    <div className="flex flex-wrap gap-2 border-t border-border px-3 py-3 sm:px-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        disabled={disabled || index === 0}
                        onClick={() => move(index, index - 1)}
                      >
                        <ChevronUpIcon />
                        Move up
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        disabled={disabled || index === rows.length - 1}
                        onClick={() => move(index, index + 1)}
                      >
                        <ChevronDownIcon />
                        Move down
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-auto gap-1.5"
                        aria-label={`Remove #${index + 1}`}
                        disabled={disabled || rows.length < 2}
                        onClick={() => {
                          setOpen(null);
                          onChange(rows.filter(item => item.key !== row.key));
                        }}
                      >
                        <XIcon />
                        Remove
                      </Button>
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </m.li>
          );
        })}
      </ol>
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2 rounded-card border-dashed legacy:rounded-control legacy:border-solid"
        disabled={disabled || rows.length >= MAX_MODELS}
        onClick={() => {
          const row = { ...NEW_CHOICE, key: crypto.randomUUID() };
          onChange([...rows, row]);
          setOpen(row.key);
        }}
      >
        <PlusIcon />
        {rows.length >= MAX_MODELS ? `Up to ${MAX_MODELS} models` : 'Add model'}
      </Button>
    </div>
  );
}

/** One open row: its model (endpoint → model → thinking, loaded for this row only) and its fallback options. */
function ChoiceEditor({
  row,
  first,
  last,
  organizationId,
  disabled,
  onChange,
}: {
  row: ChoiceRow;
  first: boolean;
  last: boolean;
  organizationId: string;
  disabled: boolean;
  onChange: (patch: Partial<ChoiceRow>) => void;
}) {
  const id = useId();
  const choice = useModelSelection(
    row.model ? { endpointId: row.endpointId, model: row.model, thinkingLevel: row.thinkingLevel } : undefined,
    organizationId,
  );
  const [attempts, setAttempts] = useState(String(row.attempts));
  const [context, setContext] = useState(row.contextWindow ? String(row.contextWindow) : '');
  const [reply, setReply] = useState(row.maxOutputTokens ? String(row.maxOutputTokens) : '');
  const parsedContext = parseTokens(context, CONTEXT_RANGE);
  const parsedReply = parseTokens(reply, REPLY_RANGE);
  // A typed cap reports up as soon as it is a valid number (or empty: the model's own); until then the row is invalid.
  const caps = (nextContext: string, nextReply: string) => {
    const contextWindow = parseTokens(nextContext, CONTEXT_RANGE);
    const maxOutputTokens = parseTokens(nextReply, REPLY_RANGE);
    onChange({
      contextWindow: Number.isNaN(contextWindow) ? row.contextWindow : contextWindow,
      maxOutputTokens: Number.isNaN(maxOutputTokens) ? row.maxOutputTokens : maxOutputTokens,
      invalid: Number.isNaN(contextWindow) || Number.isNaN(maxOutputTokens),
    });
  };
  // The pickers report up as they settle (a new endpoint clears its model; a model picks its thinking level).
  useEffect(() => {
    if (choice.endpointId !== row.endpointId || choice.model !== row.model || choice.thinking !== row.thinkingLevel)
      onChange({ endpointId: choice.endpointId, model: choice.model, thinkingLevel: choice.thinking });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice.endpointId, choice.model, choice.thinking]);
  const models =
    choice.model && !choice.models.includes(choice.model) ? [choice.model, ...choice.models] : choice.models;
  const comeBackOptions = [...new Set([...COME_BACK_MINUTES, ...(row.comeBack > 0 ? [row.comeBack] : [])])]
    .sort((a, b) => a - b)
    .map(minutes => ({ value: String(minutes), label: `After ${minutes} minute${minutes === 1 ? '' : 's'}` }));
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4 border-t border-border p-3 sm:p-4">
      <legend className="sr-only">Model and options</legend>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="min-w-0 space-y-2">
          <label htmlFor={`${id}-endpoint`} className="block text-sm font-medium">
            Endpoint
          </label>
          <Select
            id={`${id}-endpoint`}
            value={choice.endpointId}
            onValueChange={choice.chooseEndpoint}
            placeholder="Select a connection"
            options={choice.endpoints.map(endpoint => ({ value: endpoint.id, label: endpoint.name }))}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <label htmlFor={`${id}-model`} className="block text-sm font-medium">
            Model
          </label>
          <Select
            id={`${id}-model`}
            value={choice.model}
            onValueChange={choice.chooseModel}
            disabled={!choice.endpointId || (choice.loading && models.length === 0)}
            placeholder={choice.loading ? 'Loading models…' : 'Select a model'}
            options={models.map(value => ({ value, label: value }))}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <label htmlFor={`${id}-thinking`} className="block text-sm font-medium">
            Thinking level
          </label>
          <Select
            id={`${id}-thinking`}
            value={choice.thinking}
            disabled={choice.levels.length <= 1}
            onValueChange={value => {
              if (choice.levels.includes(value as Thinking)) choice.setThinking(value as Thinking);
            }}
            options={(choice.levels.length ? choice.levels : [choice.thinking]).map(level => ({
              value: level,
              label: level === 'off' && choice.levels.length <= 1 ? 'Not configurable' : thinkingLabel(level),
            }))}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <NumberField
          stacked
          label="Tries before moving on"
          unit=""
          value={attempts}
          min={1}
          max={5}
          hint="1–5 · a rejected login moves on at once"
          disabled={disabled}
          onChange={value => {
            setAttempts(value);
            const parsed = Number(value);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 5) onChange({ attempts: parsed });
          }}
        />
        {!first && (
          <div className="min-w-0 space-y-2">
            <label htmlFor={`${id}-too-big`} className="block text-sm font-medium">
              If the chat is too big for it
            </label>
            <Select
              id={`${id}-too-big`}
              value={row.tooBig}
              onValueChange={value => onChange({ tooBig: value === 'compact' ? 'compact' : 'skip' })}
              options={[
                { value: 'skip', label: 'Skip it' },
                { value: 'compact', label: 'Compact to fit, then use it' },
              ]}
            />
          </div>
        )}
        {!last && (
          <div className="min-w-0 space-y-2">
            <label htmlFor={`${id}-come-back`} className="block text-sm font-medium">
              Come back to it after it fails
            </label>
            <Select
              id={`${id}-come-back`}
              value={String(row.comeBack)}
              onValueChange={value => onChange({ comeBack: Number(value) })}
              options={[...comeBackOptions, { value: '0', label: 'Only when I switch back' }]}
            />
          </div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TokenField
          id={`${id}-context`}
          label="Context window (tokens)"
          value={context}
          onChange={value => {
            setContext(value);
            caps(value, reply);
          }}
          invalid={Number.isNaN(parsedContext)}
          range={CONTEXT_RANGE}
          placeholder="The model's own"
          help="A cap on how much it reads at once. Empty: the model's (or its endpoint's) own."
        />
        <TokenField
          id={`${id}-reply`}
          label="Max reply length (tokens)"
          value={reply}
          onChange={value => {
            setReply(value);
            caps(context, value);
          }}
          invalid={Number.isNaN(parsedReply)}
          range={REPLY_RANGE}
          placeholder="The model's own"
          help="The longest single reply, thinking included. Empty: the model's own."
        />
      </div>
      {choice.error && (
        <p role="alert" className="text-sm">
          {choice.error}
        </p>
      )}
    </fieldset>
  );
}
