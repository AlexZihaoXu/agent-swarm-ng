import { useEffect, type ReactNode } from 'react';
import { Disclosure } from '@/components/disclosure';
import { Button } from '@/components/ui/button';
import { helperView, shortTokens, type HelperState } from '@/lib/activity-helpers';
import { helperRun, type ActivityStep, type HelperActivity, type ToolStep } from '@/lib/activity-timeline';
import { cn } from '@/lib/utils';
import type { ActivityEntry } from '@/use-chat';
import type { useActivityHistory } from '@/use-activity-history';

type Helper = ToolStep & { helper: HelperActivity };
type Shared = {
  history: ReturnType<typeof useActivityHistory>['activityHistory']['helpers'];
  load: (helper: string, older?: boolean) => void;
  renderText: (entry: ActivityEntry) => ReactNode;
  renderStep: (step: ActivityStep) => ReactNode;
};

const badges: Record<HelperState, [string, string]> = {
  working: ['Working', 'text-live bg-live/10'],
  done: ['Done', 'text-muted-foreground bg-foreground/[0.06]'],
  incomplete: ['Incomplete', 'text-warning bg-warning/10'],
  failed: ['Failed', 'text-destructive bg-destructive/10'],
  stopped: ['Stopped', 'text-muted-foreground bg-foreground/[0.06]'],
};
const heading = 'mb-1 text-[11px] font-medium text-muted-foreground';

/** The helpers an agent sent out together (docs/agent-helpers.md), live, each with its own steps on demand. */
export function HelperGroup({ helpers, ...shared }: { helpers: Helper[] } & Shared) {
  const tokens = helpers.reduce((sum, item) => sum + helperView(item.helper.entry).tokens, 0);
  return (
    <section
      aria-label={helpers.length === 1 ? 'Helper' : `${helpers.length} helpers`}
      className="rounded-lg border border-border bg-background/60 px-2.5 py-2"
    >
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <h4 className="font-medium">{helpers.length === 1 ? '1 helper' : `${helpers.length} helpers`}</h4>
        {tokens > 0 && (
          <span
            className="text-[11px] tabular-nums text-muted-foreground"
            title="Used by the helpers, not in the context"
          >
            {shortTokens(tokens)} tokens
          </span>
        )}
      </div>
      <ul className="mt-1.5 space-y-1 border-l-2 border-border pl-2.5">
        {helpers.map(item => (
          <li key={item.id} className="status-enter min-w-0">
            <HelperRow item={item} {...shared} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function HelperRow({ item, ...shared }: { item: Helper } & Shared) {
  const view = helperView(item.helper.entry);
  const [label, tone] = badges[view.state];
  const used = [
    view.toolCalls && `${view.toolCalls} tool ${view.toolCalls === 1 ? 'call' : 'calls'}`,
    view.tokens && `${shortTokens(view.tokens)} tokens`,
  ].filter(Boolean);
  return (
    <Disclosure
      kind="helper"
      summary={
        <span className="block min-w-0 flex-1 py-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-medium">{view.kind}</span>
            <span className={cn('ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px]', tone)}>
              {view.state === 'working' && (
                <span className="presence-pulse mr-1 inline-block size-1.5 rounded-full bg-current align-middle" />
              )}
              {label}
            </span>
          </span>
          {view.task && <span className="line-clamp-2 break-words text-muted-foreground">{view.task}</span>}
          {view.doing && <span className="mt-0.5 block break-words text-[11px]">{view.doing}</span>}
          {used.length > 0 && (
            <span className="block text-[11px] tabular-nums text-muted-foreground">{used.join(' · ')}</span>
          )}
        </span>
      }
    >
      <HelperDetails item={item} {...shared} />
    </Disclosure>
  );
}

/** The call's input as its task in plain text, once all of it is here. */
function readable(call: ActivityEntry): ActivityEntry {
  try {
    const { task } = JSON.parse(call.text) as { task?: unknown };
    return typeof task === 'string' ? { ...call, text: task } : call;
  } catch {
    return call;
  }
}

/** What it was asked, what it reported and each of its own steps, loaded when opened. */
function HelperDetails({ item, history, load, renderText, renderStep }: { item: Helper } & Shared) {
  const id = item.helper.entry.id;
  const state = history[id];
  useEffect(() => load(id), [id]);
  const steps = helperRun(item.helper);
  return (
    <div className="space-y-2 pb-2">
      {item.call && (
        <div>
          <p className={heading}>Task</p>
          {renderText(readable(item.call))}
        </div>
      )}
      {item.result && (
        <div>
          <p className={heading}>{item.result.state === 'failed' ? 'Error' : 'Report'}</p>
          {renderText(item.result)}
        </div>
      )}
      <div>
        <p className={heading}>Its own steps</p>
        {state?.cursor != null && (
          <Button
            variant="outline"
            size="sm"
            className="mb-1.5 h-9 px-2 text-[11px] sm:h-7"
            disabled={state.loading}
            onClick={() => load(id, true)}
          >
            Load earlier steps
          </Button>
        )}
        {state?.failed && (
          <p role="alert" className="mb-1.5 text-[11px] text-muted-foreground">
            Could not load its steps.{' '}
            <button type="button" className="underline" onClick={() => load(id)}>
              Try again
            </button>
          </p>
        )}
        <ol className="space-y-1.5">
          {steps.map(step => (
            <li key={step.id} className="min-w-0">
              {renderStep(step)}
            </li>
          ))}
        </ol>
        {!steps.length && !state?.failed && (
          <p className="text-[11px] text-muted-foreground">{state?.loading ? 'Loading…' : 'No steps yet.'}</p>
        )}
      </div>
    </div>
  );
}
