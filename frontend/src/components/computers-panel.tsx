import { cn } from '@/lib/utils';
import { MoveToOrganization, OrganizationField, useCreateOrganization } from '@/components/organization-fields';
import { noAutofill } from '@/lib/no-autofill';
import { useOrganizations } from '@/lib/organizations';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useRetained } from '@/lib/use-retained';
import * as ContextMenu from '@radix-ui/react-context-menu';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, m } from 'motion/react';
import { api } from '@/api/client';
import { listInterval, withLocalWork, workOf, type ComputerWork } from '@/lib/computer-work';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ComputerIcon, ComputerAddIcon } from '@/components/ui/icons';
import { randomUuid } from '@/lib/random-uuid';
import { generateComputerName } from '@/lib/computer-name';
import { defaultComputerSettings, parseComputerSettings, type ComputerSettingsDraft } from '@/lib/computer-settings';
import { ComputerCard, type Computer } from './computer-card';
import { ComputerViewer } from './computer-viewer';
import { ComputerStorageFields, keptOf } from '@/components/computer-storage-fields';
import { ComputerResourceFields } from './computer-resource-fields';
import { ComputerFileBrowser } from './computer-file-browser';
import { ComputerTerminals } from './computer-terminals';
import { ConfirmDialog } from './confirm-dialog';
import { PageHeader } from './page-header';
import type { ComputerAgentState } from './computer-control';
import { computerPath } from '@/lib/dashboard-location';
import { computersQuery } from '@/lib/computers-query';
import {
  restartLabel as stepLabel,
  updateVersions,
  withLocalRestart,
  type ComputerRestart,
} from '@/lib/computer-restart';
import { dialogOverlay } from '@/lib/styles';
import { RenameDialog } from './rename-dialog';
import { dialogField, dialogSurface, menuItem, menuSurface } from './computer-styles';
import type { CardAgent } from './computer-card';
type ComputerList = { computers: Computer[] };

function MenuIcon({ path, label }: { path: string; label: string }) {
  return (
    <svg
      aria-hidden="true"
      role="img"
      aria-label={label}
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

/** From the image it has to the newest one; nothing when the versions are not known. */
function UpdateVersions({ computer, className }: { computer: Computer; className?: string }) {
  const versions = updateVersions(computer);
  return (
    versions && (
      <span className={cn('whitespace-nowrap tabular-nums', className)}>
        {versions.from} <span aria-label="to">→</span> {versions.to}
      </span>
    )
  );
}

/** What restarting a running computer to rebuild it costs. */
function RestartWarning({ computer, holder }: { computer: Computer; holder?: string }) {
  return (
    <>
      <p>
        This shuts down everything running on <strong className="text-foreground">{computer.name}</strong>: open
        programs, terminal sessions, and services such as databases, web servers and bots. Unsaved work is lost.
      </p>
      <p>
        The computer is rebuilt and starts again by itself (its card shows the progress), but services you started by
        hand do not. Its kept files stay, apt packages are reinstalled, and other system changes are reset.
      </p>
      {holder && (
        <p>
          <strong className="text-foreground">{holder}</strong> is using this computer right now and will be
          interrupted.
        </p>
      )}
    </>
  );
}

function ComputerDialog({ children }: { children: ReactNode }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className={dialogOverlay} />
      <Dialog.Content
        className={`dialog-motion fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-6 ${dialogSurface}`}
      >
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

export function ComputersPanel({
  viewingId,
  viewerView,
  terminalId,
  dialog,
  deleteId,
  settingsId,
  onOpen,
  onNavigate,
  onBack,
  agentState,
}: {
  agentState?: ComputerAgentState;
  viewingId: string | null;
  viewerView: 'desktop' | 'terminal';
  terminalId: string | null;
  dialog: 'new' | 'delete' | 'settings' | null;
  deleteId: string | null;
  settingsId: string | null;
  onOpen: (id: string) => void;
  onNavigate: (path: string, options?: { replace?: boolean }) => void;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({
    ...computersQuery,
    // Faster while something is being done to one, so its card follows along.
    refetchInterval: current => listInterval(current.state.data?.computers ?? []),
    refetchIntervalInBackground: false,
  });
  // Restarts asked for here that the server has not answered yet, or refused; and failure notices dismissed here.
  const [localRestarts, setLocalRestarts] = useState<Record<string, ComputerRestart>>({});
  const [dismissed, setDismissed] = useState<string[]>([]);
  const setLocalRestart = (id: string, restart: ComputerRestart | null) =>
    setLocalRestarts(({ [id]: _, ...rest }) => (restart ? { ...rest, [id]: restart } : rest));
  // The same for everything else asked for here (power, update, delete): the card shows it, and why when it failed.
  const [localWork, setLocalWork] = useState<Record<string, ComputerWork>>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const setProblem = (id: string, message: string | null) =>
    setProblems(({ [id]: _, ...rest }) => (message ? { ...rest, [id]: message } : rest));
  const computers = (query.data?.computers ?? []).map(computer => {
    const shown = withLocalWork(withLocalRestart(computer, localRestarts[computer.id]), localWork[computer.id]);
    return shown.restart?.step === 'failed' && dismissed.includes(`${shown.id}:${shown.restart.at}`)
      ? { ...shown, restart: null }
      : shown;
  });
  // The organization shown (docs/organizations.md); names and the limit stay swarm-wide.
  const { inScope } = useOrganizations();
  const shownComputers = computers.filter(computer => inScope(computer.organizationId));
  const organization = useCreateOrganization();
  const limitsQuery = useQuery({
    queryKey: ['computer-settings-limits'],
    queryFn: async ({ signal }) => {
      const { data, error } = await api.GET('/api/computers/settings-limits', { signal });
      if (!data || error) throw new Error(error?.message ?? 'Could not detect computer limits.');
      return data;
    },
    enabled: Boolean(query.data?.controllerConnected),
    staleTime: 60_000,
  });
  const maxComputers = limitsQuery.data?.maxComputers;
  const counted = computers.filter(computer => computer.state !== 'failed').length; // failed records have no container
  const atLimit = maxComputers !== undefined && counted >= maxComputers;
  const createOpen = dialog === 'new';
  const [name, setName] = useState('');
  const [settingsDraft, setSettingsDraft] = useState<ComputerSettingsDraft | null>(null);
  const [editDraft, setEditDraft] = useState<ComputerSettingsDraft | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  // A change made in Settings that rebuilds the computer: the paths it keeps.
  const [keptDraft, setKeptDraft] = useState<string[] | null>(null);
  // The second confirmation before a running computer is restarted to rebuild it.
  const [restartOpen, setRestartOpen] = useState(false);
  const suggestedSettings = limitsQuery.data ? defaultComputerSettings(limitsQuery.data) : null;
  const formSettings = settingsDraft ?? suggestedSettings;
  const parsedSettings =
    formSettings && limitsQuery.data ? parseComputerSettings(formSettings, limitsQuery.data) : null;
  const suggestion = useRef<string | null>(null);
  const alignedToRoster = useRef(false);
  // A default suggestion is generated locally, then aligned once with the live
  // roster; the backend still rejects any duplicate name authoritatively.
  const suggestName = () => {
    const previous = suggestion.current;
    const taken = new Set(computers.map(computer => computer.name));
    if (previous) taken.add(previous);
    suggestion.current = generateComputerName(taken);
    return suggestion.current;
  };
  useEffect(() => {
    if (alignedToRoster.current) return;
    if (query.data) alignedToRoster.current = true;
    else if (suggestion.current) return;
    const previous = suggestion.current;
    const next = suggestName();
    setName(current => (!current.trim() || current === previous ? (next ?? current) : current));
  }, [query.data]);

  const [requestKey, setRequestKey] = useState(randomUuid);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const selected = dialog === 'delete' ? (computers.find(computer => computer.id === deleteId) ?? null) : null;
  const settingsComputer =
    dialog === 'settings' ? (computers.find(computer => computer.id === settingsId) ?? null) : null;
  // While a dialog animates closed it keeps showing its computer, instead of emptying at once.
  const shownDelete = useRetained(selected, selected !== null);
  const shownSettings = useRetained(settingsComputer, settingsComputer !== null);
  /** What a computer is set to, as its settings form starts. */
  const draftOf = (computer: Computer, limits: NonNullable<typeof limitsQuery.data>): ComputerSettingsDraft => ({
    cpuCores: String(computer.cpuCores ?? limits.cpuCores.default),
    memoryGiB: String(computer.memoryGiB ?? limits.memoryGiB.default),
    timezone: computer.timezone ?? limits.timezoneDefault,
  });
  const ownSettings = (computer: Computer) =>
    limitsQuery.data ? parseComputerSettings(draftOf(computer, limitsQuery.data), limitsQuery.data) : null;
  const editSettings =
    editDraft ?? (settingsComputer && limitsQuery.data ? draftOf(settingsComputer, limitsQuery.data) : null);
  const keptChanged = Boolean(
    settingsComputer && keptDraft && keptDraft.join('\n') !== keptOf(settingsComputer).join('\n'),
  );
  const settingsChanged = Boolean(
    keptChanged ||
    (editDraft &&
      settingsComputer &&
      limitsQuery.data &&
      JSON.stringify(editDraft) !== JSON.stringify(draftOf(settingsComputer, limitsQuery.data))),
  );
  const parsedEdit = editSettings && limitsQuery.data ? parseComputerSettings(editSettings, limitsQuery.data) : null;
  const timezoneChanged = Boolean(
    settingsComputer && editSettings && editSettings.timezone !== settingsComputer.timezone,
  );
  // These only apply by rebuilding the powered-off computer (its Keep and Cache folders stay).
  const rebuild = timezoneChanged || keptChanged;
  // A running computer can be restarted to rebuild it (and stays so named while the dialogs close).
  const restartable = rebuild && (shownSettings?.state === 'running' || restartOpen);
  const viewing = computers.find(computer => computer.id === viewingId);
  const focusGridTab = useRef(false);
  useEffect(() => {
    if (viewingId !== null || !focusGridTab.current) return;
    focusGridTab.current = false;
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [viewingId]);
  const [confirmation, setConfirmation] = useState('');
  const [powerOffTarget, setPowerOffTarget] = useState<Computer | null>(null);
  const [updateTarget, setUpdateTarget] = useState<Computer | null>(null);
  const shownUpdate = useRetained(updateTarget, updateTarget !== null);
  const [renameTarget, setRenameTarget] = useState<Computer | null>(null);
  const holders = useQuery({
    queryKey: ['computer-control'],
    enabled: powerOffTarget !== null || updateTarget !== null || restartOpen,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const { data } = await api.GET('/api/computers/control', { signal });
      return data?.holders ?? [];
    },
  });
  // Who holds, reads and records each computer: its card shows their avatars and a red Rec badge.
  const control = useQuery({
    queryKey: ['computer-control-cards'],
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const { data } = await api.GET('/api/computers/control', { signal });
      return data ?? { holders: [], readers: [], recordings: [] };
    },
  });
  const recordings = { data: control.data?.recordings };
  const presence = (agent: { id: string; name: string }): CardAgent => {
    const listed = agentState?.agents.find(item => item.id === agent.id);
    return {
      ...agent,
      avatar: listed?.avatar,
      working: Boolean(listed && agentState?.busy[listed.channelId]),
      ready: Boolean(listed && agentState?.connected),
    };
  };
  const [menuPicked, setMenuTarget] = useState<Computer | null>(null);
  // As it is now, not as it was when the menu opened: a restart may have begun or ended since.
  const menuTarget = menuPicked && (computers.find(computer => computer.id === menuPicked.id) ?? menuPicked);
  const [filesTarget, setFilesTarget] = useState<Computer | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [terminalsTarget, setTerminalsTarget] = useState<Computer | null>(null);
  const [terminalsOpen, setTerminalsOpen] = useState(false);
  const terminalsComputer = computers.find(computer => computer.id === terminalsTarget?.id) ?? terminalsTarget;
  const filesComputer = computers.find(computer => computer.id === filesTarget?.id) ?? filesTarget;
  /** Why a computer that was still being made when its dialog closed did not come about. */
  const [createProblem, setCreateProblem] = useState('');
  const createId = useId();
  const confirmId = useId();

  const refresh = () => void client.invalidateQueries({ queryKey: ['computers'] });
  /**
   * Does something to a computer without anybody waiting for it: its card shows it until it is done, or why it failed.
   * A computer in the answer is how it is now; without one the list is read again.
   */
  const runWork = async (
    id: string,
    work: ComputerWork,
    request: () => Promise<{ data?: unknown; error?: { message?: string } }>,
    failed: string,
  ) => {
    setProblem(id, null);
    setLocalWork(all => ({ ...all, [id]: work }));
    let current: Computer | undefined;
    try {
      const { data, error } = await request();
      if (!data || error) setProblem(id, error?.message ?? failed);
      else if (typeof data === 'object' && 'state' in data) current = data as Computer;
    } catch {
      setProblem(id, `${failed} The server did not answer, so check it in a minute.`);
    }
    // A list asked for before this ended must not put the old state back.
    await client.cancelQueries({ queryKey: ['computers'] });
    if (current) {
      const now = current;
      client.setQueryData<ComputerList>(['computers'], previous => ({
        ...previous,
        computers: (previous?.computers ?? []).map(item => (item.id === id ? now : item)),
      }));
    } else await client.refetchQueries({ queryKey: ['computers'] });
    setLocalWork(({ [id]: _, ...rest }) => rest);
    if (current) refresh();
  };
  const submitCreate = async () => {
    const requested = name.trim();
    // !createOpen blocks a stray submit that lands on the dialog's exiting
    // (still-mounted, aria-modal) button during the close animation, which is
    // the only accessible "Create computer" match for a moment after Cancel.
    if (createBusy || !requested || !createOpen || !parsedSettings || !organization.ready) return;
    const usedSuggestion = requested === suggestion.current;
    setCreateBusy(true);
    setCreateError('');
    setCreateProblem('');
    let answered = false;
    const made = api
      .POST('/api/computers', {
        body: {
          name: requested,
          requestKey,
          ...parsedSettings,
          ...(organization.value ? { organizationId: organization.value } : {}),
        },
      })
      .then(({ data, error }) => {
        if (!data || error) throw new Error(error?.message ?? 'Could not create the computer.');
        return data;
      })
      .finally(() => (answered = true));
    /** Accepted (it is in the list, being made): the rest needs no dialog. A refusal comes before that. */
    const accepted = async () => {
      while (!answered) {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (answered) break;
        const { data } = await query.refetch();
        if (data?.computers.some(item => item.name === requested && item.state === 'creating')) return true;
      }
      return false;
    };
    const close = () => {
      // A consumed default must not linger: it is now a taken name. suggestName
      // still sees it as the previous suggestion, so the replacement avoids it.
      if (usedSuggestion) setName(suggestName() ?? '');
      else {
        suggestion.current = null;
        setName('');
      }
      alignedToRoster.current = true;
      setRequestKey(randomUuid());
      setCreateBusy(false);
      onBack();
    };
    let closed = false;
    try {
      if (await Promise.race([accepted(), made.then(() => false)])) {
        closed = true;
        close();
      }
      const computer = await made;
      await client.cancelQueries({ queryKey: ['computers'] });
      client.setQueryData<ComputerList>(['computers'], previous => ({
        ...previous,
        computers: (previous?.computers ?? []).some(item => item.id === computer.id)
          ? previous!.computers.map(item => (item.id === computer.id ? computer : item))
          : [...(previous?.computers ?? []), computer],
      }));
      if (!closed) close();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create the computer.';
      if (closed) setCreateProblem(`“${requested}” was not created: ${message}`);
      else {
        setCreateError(message);
        // An unedited suggestion is disposable: offer a fresh name so retrying is one click.
        if (requested === suggestion.current) setName(suggestName() ?? name);
        setCreateBusy(false);
      }
    }
    refresh();
  };
  /** From its settings, confirmed: both dialogs close at once and its card shows the progress. */
  const restartComputer = async () => {
    if (!settingsComputer || !parsedEdit || settingsBusy) return;
    onBack();
    await restartAndRebuild(settingsComputer.id, false, {
      ...parsedEdit,
      ...(keptChanged && keptDraft ? { keptPaths: keptDraft } : {}),
    });
  };
  /** Restart and rebuild a running computer. */
  const restartAndRebuild = async (
    id: string,
    update: boolean,
    settings: NonNullable<typeof parsedEdit> & { keptPaths?: string[] },
  ) => {
    const body = {
      ...settings,
      confirmReplacement: true as const,
      restart: true as const,
      ...(update ? { image: 'current' as const } : {}),
    };
    setLocalRestart(id, { step: 'stopping', update, at: Date.now(), message: null });
    const fail = (message: string) => setLocalRestart(id, { step: 'failed', update, at: Date.now(), message });
    try {
      const { data, error } = await api.POST('/api/computers/{id}/settings/replacement', {
        params: { path: { id } },
        body,
      });
      if (!data || error) fail(error?.message ?? 'The computer could not be restarted.');
      else {
        // A list asked for before the restart began must not put the old state back.
        await client.cancelQueries({ queryKey: ['computers'] });
        client.setQueryData<ComputerList>(['computers'], previous => ({
          ...previous,
          computers: (previous?.computers ?? []).map(item => (item.id === id ? data : item)),
        }));
        setLocalRestart(id, null);
      }
    } catch {
      fail('No answer from the server, so it is not known whether the restart began. Check the computer in a minute.');
    }
    refresh();
  };
  /** From the menu, confirmed: the newest image with the settings it has. A computer that is off stays off. */
  const updateComputer = async (computer: Computer) => {
    const settings = ownSettings(computer);
    if (!settings) throw new Error('Its settings could not be read. Update it from Settings.');
    if (computer.state === 'running') return void restartAndRebuild(computer.id, true, settings);
    void runWork(
      computer.id,
      'update',
      () =>
        api.POST('/api/computers/{id}/settings/replacement', {
          params: { path: { id: computer.id } },
          body: { ...settings, confirmReplacement: true, image: 'current' },
        }),
      'Could not update the computer.',
    );
  };
  const applySettings = async () => {
    if (!settingsComputer || !parsedEdit || settingsBusy) return;
    const { id } = settingsComputer;
    // Rebuilding takes a while: its card shows it. New limits apply in a moment.
    if (rebuild) {
      onBack();
      return void runWork(
        id,
        'rebuild',
        () =>
          api.POST('/api/computers/{id}/settings/replacement', {
            params: { path: { id } },
            body: {
              ...parsedEdit,
              confirmReplacement: true,
              ...(keptChanged && keptDraft ? { keptPaths: keptDraft } : {}),
            },
          }),
        'Could not apply the settings.',
      );
    }
    setSettingsBusy(true);
    setSettingsError('');
    try {
      const result = await api.PATCH('/api/computers/{id}/settings', { params: { path: { id } }, body: parsedEdit });
      if (!result.data || result.error) throw new Error(result.error?.message ?? 'Could not update computer settings.');
      client.setQueryData<ComputerList>(['computers'], previous => ({
        computers: (previous?.computers ?? []).map(item => (item.id === settingsComputer.id ? result.data! : item)),
      }));
      onBack();
      refresh();
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Could not update computer settings.');
    } finally {
      setSettingsBusy(false);
    }
  };
  const submitSettings = async () => {
    if (!settingsComputer || !parsedEdit || settingsBusy) return;
    if (rebuild && settingsComputer.state === 'running') return setRestartOpen(true);
    if (rebuild && (settingsComputer.state !== 'exited' || !replaceConfirmed)) return;
    await applySettings();
  };
  /** Confirmed: the dialog closes and the card shows the deletion until everything is gone (minutes, for many files). */
  const deleteComputer = (computer: Computer) =>
    runWork(
      computer.id,
      'delete',
      () =>
        api.DELETE('/api/computers/{id}', {
          params: { path: { id: computer.id } },
          body: { confirmation: computer.name },
        }),
      'Could not delete the computer.',
    );
  const submitDelete = () => {
    if (!selected || confirmation !== selected.name) return;
    onBack();
    void deleteComputer(selected);
  };

  const submitPower = (computer: Computer, action: 'start' | 'stop') =>
    runWork(
      computer.id,
      action,
      () => api.POST('/api/computers/{id}/power', { params: { path: { id: computer.id } }, body: { action } }),
      action === 'stop' ? 'Could not power off the computer.' : 'Could not power on the computer.',
    );
  /** What to say on its card about something that did not work, and what can be done about it. */
  const problemOf = (computer: Computer) => {
    const message = problems[computer.id];
    if (computer.state === 'deleting' && computer.removal?.message)
      return { message: message ?? computer.removal.message, onRetry: () => void deleteComputer(computer) };
    return message ? { message, onDismiss: () => setProblem(computer.id, null) } : undefined;
  };

  /** The agent using a computer right now. */
  const holderOf = (id: string | undefined) => holders.data?.find(item => item.computerId === id)?.agent.name;

  return (
    <section aria-label="Computers" className="flex min-h-0 w-full flex-col">
      {viewing ? (
        <ComputerViewer
          key={viewing.id}
          computer={viewing}
          agentState={agentState}
          canManage={Boolean(query.data?.controllerConnected)}
          onBack={() => {
            focusGridTab.current = true;
            onBack();
          }}
          onOpenComputer={onOpen}
          view={viewerView}
          terminalId={terminalId}
          onRoute={(path: string) => onNavigate(path, { replace: true })}
        />
      ) : (viewingId || (dialog === 'delete' && !selected) || (dialog === 'settings' && !settingsComputer)) &&
        query.isSuccess ? (
        <div className="p-6 text-sm" role="alert">
          Computer not found.{' '}
          <button type="button" className="cursor-pointer underline" onClick={onBack}>
            Return to computers
          </button>
        </div>
      ) : (
        <>
          <PageHeader
            title="Computers"
            description={
              <>
                Containerized Ubuntu desktops
                {maxComputers !== undefined && (
                  <>
                    {' '}
                    ·{' '}
                    <span data-testid="computer-cap">
                      {counted} of {maxComputers}
                    </span>{' '}
                    in use
                  </>
                )}
              </>
            }
            action={
              <Dialog.Root
                open={createOpen}
                onOpenChange={open => {
                  if (createBusy) return;
                  if (open) {
                    const previous = suggestion.current;
                    if (!name.trim() || name === previous) setName(suggestName() ?? name);
                    setRequestKey(randomUuid());
                    setCreateError('');
                    setSettingsDraft(null);
                    onNavigate('/computers/new');
                  } else onBack();
                }}
              >
                <Dialog.Trigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!query.data?.controllerConnected || atLimit}
                    title={
                      atLimit
                        ? `Limit reached (${maxComputers}). Delete a computer to create another.`
                        : 'Create computer'
                    }
                    variant="tool"
                    aria-label="Create computer"
                    className="size-11 p-0 md:size-9"
                  >
                    <ComputerAddIcon className="size-5" />
                  </Button>
                </Dialog.Trigger>
                <ComputerDialog>
                  <form
                    onSubmit={event => {
                      event.preventDefault();
                      void submitCreate();
                    }}
                  >
                    <Dialog.Title className="text-lg font-semibold">Create computer</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                      Create a separate Ubuntu desktop whose files and installs are kept.
                    </Dialog.Description>
                    <label htmlFor={createId} className="mt-5 block text-sm font-medium">
                      Computer name
                    </label>
                    <input
                      id={createId}
                      autoFocus
                      maxLength={80}
                      value={name}
                      disabled={createBusy}
                      onChange={event => setName(event.target.value)}
                      className={`mt-2 sm:h-10 ${dialogField}`}
                    />
                    {limitsQuery.isError && (
                      <p role="alert" className="mt-4 text-sm text-destructive">
                        {limitsQuery.error.message}{' '}
                        <button
                          type="button"
                          className="cursor-pointer underline"
                          onClick={() => void limitsQuery.refetch()}
                        >
                          Retry
                        </button>
                      </p>
                    )}
                    {!limitsQuery.isError && !limitsQuery.data && (
                      <p role="status" className="mt-4 text-sm text-muted-foreground">
                        Detecting host limits…
                      </p>
                    )}
                    {limitsQuery.data && formSettings && (
                      <ComputerResourceFields
                        limits={limitsQuery.data}
                        value={formSettings}
                        onChange={setSettingsDraft}
                        disabled={createBusy}
                      />
                    )}
                    <div className="mt-4">
                      <OrganizationField
                        value={organization.value}
                        onChange={organization.setValue}
                        disabled={createBusy}
                      />
                    </div>
                    {createError && (
                      <p role="alert" className="mt-4 text-sm text-destructive">
                        {createError}
                      </p>
                    )}
                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <Dialog.Close asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-0"
                          disabled={createBusy}
                        >
                          Cancel
                        </Button>
                      </Dialog.Close>
                      <Button
                        type="submit"
                        size="sm"
                        className="min-h-11 sm:min-h-0"
                        disabled={createBusy || !name.trim() || !parsedSettings || !organization.ready}
                      >
                        {createBusy ? 'Creating…' : 'Create computer'}
                      </Button>
                    </div>
                  </form>
                </ComputerDialog>
              </Dialog.Root>
            }
          />
          {/* Right-click on a card acts on that computer; anywhere else on the page offers page actions. */}
          <ContextMenu.Root>
            <ContextMenu.Trigger asChild>
              <div
                className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-6 md:pb-6"
                onContextMenuCapture={event => {
                  const card = (event.target as HTMLElement).closest<HTMLElement>('[data-computer-id]');
                  setMenuTarget(computers.find(computer => computer.id === card?.dataset.computerId) ?? null);
                }}
              >
                {query.isPending && (
                  <div
                    role="status"
                    aria-label="Loading computers…"
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4 md:gap-5"
                  >
                    {[0, 1].map(index => (
                      <div
                        key={index}
                        className="overflow-hidden rounded-xl border border-border bg-card ao-card legacy:bg-sidebar"
                      >
                        <Skeleton
                          className="aspect-video rounded-none"
                          style={{ animationDelay: `${index * 120}ms` }}
                        />
                        <div className="space-y-3 p-3">
                          <Skeleton className="h-4 w-2/3" />
                          <Skeleton className="h-8 w-full" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {query.isError && (
                  <div role="alert" className="space-y-3 text-sm">
                    <p>{query.error.message}</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
                      Retry loading computers
                    </Button>
                  </div>
                )}
                {query.isSuccess && !query.data.controllerConnected && (
                  <p
                    role="status"
                    className="mb-4 rounded-xl border border-border bg-card p-3 legacy:rounded-lg legacy:bg-sidebar text-sm text-muted-foreground"
                  >
                    Computer management is offline. Saved computers remain visible; creation, deletion and previews are
                    unavailable.
                  </p>
                )}
                {query.isSuccess && query.data.controllerConnected && shownComputers.length === 0 && (
                  <Empty role="status">
                    <EmptyHeader>
                      <EmptyMedia>
                        <ComputerIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        {computers.length ? 'No computers in this organization' : 'No computers yet'}
                      </EmptyTitle>
                      {/* The page header already carries Create computer; a second copy here would compete with it. */}
                      <EmptyDescription>Use Create computer above to get started.</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
                {createProblem && (
                  <div
                    role="alert"
                    className="restart-note mb-4 flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    <span className="min-w-0 flex-1 break-words">{createProblem}</span>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setCreateProblem('')}>
                      Dismiss
                    </Button>
                  </div>
                )}
                {shownComputers.length > 0 && (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4 md:gap-5">
                    {/* A deleted one fades out before the others close up. */}
                    <AnimatePresence initial={false}>
                      {shownComputers.map((computer, index) => (
                        <m.div
                          key={computer.id}
                          className="min-w-0"
                          exit={{ opacity: 0, scale: 0.97 }}
                          transition={{ duration: 0.18 }}
                        >
                          <ComputerCard
                            index={index}
                            computer={computer}
                            canManage={Boolean(query.data?.controllerConnected)}
                            onOpen={target => onOpen(target.id)}
                            problem={problemOf(computer)}
                            onDismissFailure={() => {
                              setLocalRestart(computer.id, null);
                              if (computer.restart)
                                setDismissed(keys => [...keys, `${computer.id}:${computer.restart!.at}`]);
                            }}
                            recording={(recordings.data ?? [])
                              .filter(item => item.computerId === computer.id)
                              .map(item => item.agent.name)}
                            holder={(() => {
                              const holder = control.data?.holders.find(item => item.computerId === computer.id);
                              return holder ? presence(holder.agent) : undefined;
                            })()}
                            readers={(control.data?.readers ?? [])
                              .filter(item => item.computerId === computer.id)
                              .map(item => presence(item.agent))}
                          />
                        </m.div>
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content
                className={`menu-motion phone-menu-targets z-50 min-w-56 ${menuSurface}`}
                onCloseAutoFocus={event => {
                  if (
                    createOpen ||
                    selected !== null ||
                    settingsComputer !== null ||
                    filesOpen ||
                    terminalsOpen ||
                    updateTarget !== null ||
                    renameTarget !== null
                  )
                    event.preventDefault();
                }}
              >
                {menuTarget ? (
                  <>
                    {menuTarget.state === 'restarting' && menuTarget.restart && (
                      <p role="status" className="max-w-56 px-3 py-2 text-xs text-muted-foreground">
                        {stepLabel(menuTarget.restart)} Its actions are back when it finishes.
                      </p>
                    )}
                    {workOf(menuTarget) && (
                      <p role="status" className="max-w-56 px-3 py-2 text-xs text-muted-foreground">
                        {workOf(menuTarget)}…{' '}
                        {menuTarget.state === 'deleting'
                          ? 'It leaves this page when it is done.'
                          : 'Its actions are back when it finishes.'}
                      </p>
                    )}
                    {menuTarget.outdated && menuTarget.state !== 'restarting' && !workOf(menuTarget) && (
                      <>
                        <ContextMenu.Item
                          disabled={
                            !query.data?.controllerConnected ||
                            (menuTarget.state !== 'running' && menuTarget.state !== 'exited') ||
                            !ownSettings(menuTarget)
                          }
                          onSelect={() => setUpdateTarget(menuTarget)}
                          className={cn(menuItem, 'text-warning')}
                        >
                          <MenuIcon path="M12 19V6M6 12l6-6 6 6" label="Update" />
                          <span className="min-w-0">
                            Update
                            <UpdateVersions computer={menuTarget} className="block text-xs opacity-90" />
                          </span>
                        </ContextMenu.Item>
                        <ContextMenu.Separator className="my-1 h-px bg-border" />
                      </>
                    )}
                    <ContextMenu.Item
                      disabled={!menuTarget || menuTarget.state !== 'running' || !query.data?.controllerConnected}
                      onSelect={() => {
                        if (menuTarget) onOpen(menuTarget.id);
                      }}
                      className={menuItem}
                    >
                      <MenuIcon path="M3 5.5h18v13H3zM8 21h8" label="Open desktop" />
                      Open
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      disabled={
                        !menuTarget ||
                        !query.data?.controllerConnected ||
                        (menuTarget.state !== 'running' && menuTarget.state !== 'exited')
                      }
                      onSelect={() => {
                        if (!menuTarget) return;
                        if (menuTarget.state === 'running') setPowerOffTarget(menuTarget);
                        else void submitPower(menuTarget, 'start');
                      }}
                      className={cn(menuItem, menuTarget?.state === 'running' && 'text-warning')}
                    >
                      <MenuIcon path="M12 3v9M6.5 6.5a8 8 0 1 0 11 0" label="Power" />
                      {menuTarget?.state === 'running' ? 'Power off' : 'Power on'}
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      disabled={!menuTarget || menuTarget.state !== 'running' || !query.data?.controllerConnected}
                      onSelect={() => {
                        if (menuTarget) {
                          setFilesTarget(menuTarget);
                          setFilesOpen(true);
                        }
                      }}
                      className={menuItem}
                    >
                      <MenuIcon path="M3 7h6l2 2h10v10H3zM8 13h8" label="Files" />
                      File browser
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      disabled={!menuTarget || menuTarget.state !== 'running' || !query.data?.controllerConnected}
                      onSelect={() => {
                        if (menuTarget) {
                          setTerminalsTarget(menuTarget);
                          setTerminalsOpen(true);
                        }
                      }}
                      className={menuItem}
                    >
                      <MenuIcon path="m4 6 6 6-6 6M13 18h7" label="Terminal" />
                      Terminals
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      disabled={
                        !menuTarget ||
                        !query.data?.controllerConnected ||
                        (menuTarget.state !== 'running' && menuTarget.state !== 'exited')
                      }
                      onSelect={() => {
                        setEditDraft(null);
                        setKeptDraft(null);
                        setSettingsError('');
                        setReplaceConfirmed(false);
                        if (menuTarget) onNavigate(`${computerPath(menuTarget.id)}/settings`);
                      }}
                      className={menuItem}
                    >
                      <MenuIcon
                        path="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8M12 2.4v2.4M12 19.2v2.4M4.6 7.8l2 1.2M17.4 15l2 1.2M4.6 16.2l2-1.2M17.4 9l2-1.2M2.4 12h2.4M19.2 12h2.4"
                        label="Settings"
                      />
                      Settings
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      disabled={!menuTarget || menuTarget.state === 'deleting' || menuTarget.state === 'creating'}
                      onSelect={() => setRenameTarget(menuTarget)}
                      className={menuItem}
                    >
                      <MenuIcon path="m15 5 4 4M5 15 16 4a2.8 2.8 0 0 1 4 4L9 19l-5 1z" label="Rename" />
                      Rename
                    </ContextMenu.Item>
                    <ContextMenu.Separator className="my-1 h-px bg-border" />
                    <div className="px-3 pb-1 pt-0.5 text-xs text-muted-foreground legacy:text-[10px] legacy:uppercase legacy:tracking-wide">
                      Danger zone
                    </div>
                    <ContextMenu.Item
                      disabled={
                        !menuTarget ||
                        menuTarget.state === 'restarting' ||
                        workOf(menuTarget) !== null ||
                        !query.data?.controllerConnected
                      }
                      onSelect={() => {
                        setConfirmation('');
                        if (menuTarget) onNavigate(`${computerPath(menuTarget.id)}/delete`);
                      }}
                      className={`${menuItem} text-destructive`}
                    >
                      <MenuIcon path="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" label="Remove" />
                      Remove
                    </ContextMenu.Item>
                  </>
                ) : (
                  <>
                    <ContextMenu.Item
                      disabled={!query.data?.controllerConnected}
                      onSelect={() => onNavigate('/computers/new')}
                      className={menuItem}
                    >
                      <MenuIcon path="M12 5v14M5 12h14" label="New" />
                      New computer
                    </ContextMenu.Item>
                    <ContextMenu.Item onSelect={() => void query.refetch()} className={menuItem}>
                      <MenuIcon path="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" label="Refresh" />
                      Refresh
                    </ContextMenu.Item>
                  </>
                )}
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        </>
      )}
      <Dialog.Root
        open={settingsComputer !== null}
        onOpenChange={open => {
          if (!open && !settingsBusy) {
            setEditDraft(null);
            setKeptDraft(null);
            onBack();
          }
        }}
      >
        {shownSettings && (
          <ComputerDialog>
            <form
              onSubmit={event => {
                event.preventDefault();
                void submitSettings();
              }}
            >
              <Dialog.Title className="text-lg font-semibold">Settings for {shownSettings.name}</Dialog.Title>
              <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                CPU and RAM changes apply without restarting the desktop. Lowering RAM below current use may kill
                processes.
              </Dialog.Description>
              {/* An action of its own, not a setting to save. */}
              {shownSettings.outdated && shownSettings.state !== 'restarting' && (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm legacy:rounded-lg">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-warning">Update available</p>
                    <UpdateVersions computer={shownSettings} className="block text-xs text-muted-foreground" />
                    {settingsChanged && (
                      <p className="text-xs text-muted-foreground">Save or cancel your changes first.</p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="warning"
                    size="sm"
                    className="min-h-11 shrink-0 sm:min-h-0"
                    disabled={
                      settingsBusy ||
                      settingsChanged ||
                      !query.data?.controllerConnected ||
                      (shownSettings.state !== 'running' && shownSettings.state !== 'exited') ||
                      !ownSettings(shownSettings)
                    }
                    onClick={() => setUpdateTarget(shownSettings)}
                  >
                    Update…
                  </Button>
                </div>
              )}
              {limitsQuery.data && editSettings && (
                <ComputerResourceFields
                  limits={limitsQuery.data}
                  value={editSettings}
                  onChange={setEditDraft}
                  disabled={settingsBusy}
                />
              )}
              <div className="mt-4">
                <MoveToOrganization
                  kind="computer"
                  id={shownSettings.id}
                  name={shownSettings.name}
                  organizationId={shownSettings.organizationId}
                  onMoved={() => refresh()}
                />
              </div>
              <ComputerStorageFields
                computer={shownSettings}
                kept={keptDraft ?? keptOf(shownSettings)}
                onKeptChange={setKeptDraft}
                disabled={settingsBusy}
              />
              {rebuild && (
                <div className="mt-4 rounded-xl border border-warning/40 legacy:rounded-lg bg-warning/10 p-3 text-sm text-warning">
                  <p role="alert">
                    {keptChanged ? 'Changing what it keeps' : 'Changing timezone'} rebuilds the computer.{' '}
                    {restartable
                      ? 'It is running, so it has to restart: every program and service on it stops. Its Keep and Cache folders stay.'
                      : shownSettings.state === 'exited'
                        ? 'The computer is off: its Keep and Cache folders stay. Power it on from the menu after saving.'
                        : 'Wait until the computer is running or off.'}
                  </p>
                  {shownSettings.state === 'exited' && !restartable && (
                    <label className="mt-3 flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        checked={replaceConfirmed}
                        disabled={settingsBusy}
                        onChange={event => setReplaceConfirmed(event.target.checked)}
                        className="mt-1"
                      />
                      I understand this will rebuild the stopped computer, keeping its Keep and Cache folders
                    </label>
                  )}
                </div>
              )}
              {settingsError && (
                <p role="alert" className="mt-4 text-sm text-destructive">
                  {settingsError}
                </p>
              )}
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Dialog.Close asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 sm:min-h-0"
                    disabled={settingsBusy}
                  >
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button
                  type="submit"
                  size="sm"
                  className="min-h-11 sm:min-h-0"
                  disabled={
                    settingsBusy ||
                    !parsedEdit ||
                    shownSettings.state === 'restarting' ||
                    (rebuild && !restartable && (shownSettings.state !== 'exited' || !replaceConfirmed)) ||
                    !query.data?.controllerConnected
                  }
                >
                  {settingsBusy
                    ? 'Saving…'
                    : rebuild
                      ? restartable
                        ? 'Restart and apply…'
                        : 'Rebuild stopped computer'
                      : 'Save settings'}
                </Button>
              </div>
            </form>
          </ComputerDialog>
        )}
      </Dialog.Root>
      <Dialog.Root
        open={selected !== null}
        onOpenChange={open => {
          if (!open) {
            setConfirmation('');
            onBack();
          }
        }}
      >
        {shownDelete && (
          <ComputerDialog>
            <form
              onSubmit={event => {
                event.preventDefault();
                submitDelete();
              }}
            >
              <Dialog.Title className="text-lg font-semibold">Delete computer</Dialog.Title>
              <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted-foreground">
                This permanently deletes the computer, its container, and all files in its Keep and Cache folders. This
                cannot be undone. It goes on by itself, and its card shows when it is done.
              </Dialog.Description>
              <p id={`${confirmId}-help`} className="mt-5 break-words text-sm">
                Type <strong className="select-text">{shownDelete.name}</strong> exactly to confirm.
              </p>
              <label htmlFor={confirmId} className="mt-4 block text-sm font-medium">
                Confirm computer name
              </label>
              <input
                id={confirmId}
                aria-describedby={`${confirmId}-help`}
                {...noAutofill}
                spellCheck={false}
                value={confirmation}
                onChange={event => setConfirmation(event.target.value)}
                className={`mt-2 sm:h-10 ${dialogField}`}
              />
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Dialog.Close asChild>
                  <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-0">
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button
                  type="submit"
                  variant="destructive"
                  size="sm"
                  className="ao-raised min-h-11 sm:min-h-0 legacy:border legacy:border-destructive/50 legacy:bg-background legacy:text-destructive legacy:hover:bg-destructive/10"
                  disabled={confirmation !== shownDelete.name}
                >
                  Delete computer
                </Button>
              </div>
            </form>
          </ComputerDialog>
        )}
      </Dialog.Root>
      <RenameDialog
        open={renameTarget !== null}
        onOpenChange={open => {
          if (!open) setRenameTarget(null);
        }}
        title="Rename computer"
        label="Computer name"
        current={renameTarget?.name ?? ''}
        description="Agents pick computers by name, so they use the new one from now on. Programs and files are not affected."
        onRename={async name => {
          if (!renameTarget) return;
          const { error } = await api.PUT('/api/computers/{id}/name', {
            params: { path: { id: renameTarget.id } },
            body: { name },
          });
          if (error) throw new Error(error.message ?? 'Could not rename the computer.');
          refresh();
        }}
      />
      <ConfirmDialog
        open={powerOffTarget !== null}
        onOpenChange={open => {
          if (!open) setPowerOffTarget(null);
        }}
        title="Power off computer"
        tone="warning"
        confirmLabel="Power off"
        busyLabel="Powering off…"
        onConfirm={async () => {
          if (powerOffTarget) void submitPower(powerOffTarget, 'stop');
        }}
        description={
          <>
            Shuts down <strong className="text-foreground">{powerOffTarget?.name}</strong>. Open programs and every
            terminal session end. Its kept files stay; /tmp is emptied.
            {holderOf(powerOffTarget?.id) && (
              <>
                {' '}
                <strong className="text-foreground">{holderOf(powerOffTarget?.id)}</strong> is using this computer right
                now and will lose it.
              </>
            )}
          </>
        }
      />
      <ConfirmDialog
        open={updateTarget !== null}
        onOpenChange={open => {
          if (!open) setUpdateTarget(null);
        }}
        title="Update computer?"
        tone="warning"
        confirmLabel={shownUpdate?.state === 'running' ? 'Restart and update' : 'Update'}
        busyLabel="Updating…"
        // Not awaited: its card shows the progress.
        onConfirm={async () => {
          if (!updateTarget) return;
          await updateComputer(updateTarget);
          if (settingsComputer) onBack();
        }}
        description={
          shownUpdate && (
            <div className="space-y-2">
              <UpdateVersions computer={shownUpdate} className="block font-medium text-foreground" />
              {shownUpdate.state === 'running' ? (
                <RestartWarning computer={shownUpdate} holder={holderOf(shownUpdate.id)} />
              ) : (
                <p>
                  <strong className="text-foreground">{shownUpdate.name}</strong> is rebuilt from the newest image and
                  stays off. Its kept files stay, apt packages are reinstalled at its next start, and other system
                  changes are reset.
                </p>
              )}
            </div>
          )
        }
      />
      <ConfirmDialog
        open={restartOpen}
        onOpenChange={setRestartOpen}
        title="Restart computer to apply?"
        confirmLabel="Restart and apply"
        busyLabel="Restarting…"
        tone="warning"
        // Not awaited: the restart goes on in the background.
        onConfirm={async () => void restartComputer()}
        description={
          <div className="space-y-2">
            {shownSettings && <RestartWarning computer={shownSettings} holder={holderOf(shownSettings.id)} />}
          </div>
        }
      />
      {terminalsComputer && (
        <ComputerTerminals
          key={terminalsComputer.id}
          computer={terminalsComputer}
          open={terminalsOpen}
          connected={
            Boolean(query.data?.controllerConnected) && computers.some(computer => computer.id === terminalsComputer.id)
          }
          onOpenChange={setTerminalsOpen}
        />
      )}
      {filesComputer && (
        <ComputerFileBrowser
          key={filesComputer.id}
          computer={filesComputer}
          open={filesOpen}
          connected={
            Boolean(query.data?.controllerConnected) && computers.some(computer => computer.id === filesComputer.id)
          }
          onOpenChange={setFilesOpen}
        />
      )}
    </section>
  );
}
