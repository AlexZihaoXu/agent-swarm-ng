# Dashboard

The **Dashboard** tab (`/dashboard`) shows how the platform and its agents are doing over a period: the last 12, 24, **48** (default, remembered per browser), 72 hours or a week. The period sets each chart's span and how much accumulates (spend, tokens, active hours). It refreshes every minute while open.

A user sees their own organizations (all of them, or one); admin any. Host stats are system-wide for everyone ([users](users.md)).

## What it shows

| Chart | Scope | Source |
| --- | --- | --- |
| Host CPU, host memory, host network | system-wide | `SystemSample`, every minute |
| Disk I/O, one chart per physical disk | system-wide | `DiskIoSample`, every minute |
| Space, one chart per storage area | system-wide | `DiskSample`, every 5 minutes |
| Computer CPU, computer memory (one line per computer) | current organization | `ComputerSample`, every minute |
| Agent active hours | current organization | `AgentRunSpan` |
| Spend per provider (running total) | current organization's agents | `UsageEvent.cost` |
| Tokens per agent, by type (input, output, cache read, cache write, reasoning), and how many its helpers used | current organization | `UsageEvent` |

"Current organization" follows the organization switcher; with all organizations shown, everything is included. A summary row shows spend, tokens and active time in the period (host CPU and memory now are in [Now](#now-live)). Charts are Kibo's `chart/area/chart-area-interactive` (and its line form) and a horizontal bar chart, through the shadcn chart component (`frontend/src/components/ui/chart.tsx`, Recharts 2 with `react-is` 19 for React 19). Series colours are `--chart-1…8`.

## Now (live)

At the top: rings for host CPU (with its core count), memory and each storage area's space (the computer cards' `UsageDial`, larger: CPU blue, memory cyan, each storage area its own green; any dial turns yellow from 75% and red from 90%, here and on the computer cards), the network's current in/out (CPU, memory and network figures are the last second's mean), and the last minute at four readings a second: CPU, memory, network, and each physical disk's read/write (`nvme0n1 · HighRel 512GB SSD · 512 GB`, `sda · SABRENT · 1.4 TB`: model or vendor and size from `/sys/block`). Space is per storage area (a partition or a ZFS pool), I/O per physical disk; a pool's disks are not mapped to it (that needs the ZFS tools). The backend keeps the minute in memory (`backend/src/metrics/live.ts`, started only while the server listens) and streams it: `GET /api/dashboard/live/stream` sends the minute as an NDJSON snapshot, then each reading as it is taken (a new disk sends a new snapshot), like the agent-run stream; signing out ends it. The page follows it only while visible and reconnects after a drop, saying so and dimming the last readings meanwhile (the snapshot fills the gap; `GET /api/dashboard/live` returns the same snapshot once). The live charts (`live-chart.tsx`, TimeChart's look) slide continuously with the clock, about three readings behind the newest so the line never runs out, join readings with straight lines and ease their value axis to a new top; one animation loop serves the charts on screen (none off screen) and each frame only moves the lines and labels. With reduced motion they step once per reading. The period charts use the same colours for CPU, memory and storage.

**Network** is the host's physical interfaces (those with a device behind them, e.g. `eno1`, `wlp3s0`; bridges, veths and `tailscale0`, whose traffic also crosses a physical interface, are left out). The backend's own `/proc/net/dev` shows only its container, so a tiny `host-net` service (busybox, host network namespace, read-only, all capabilities dropped, as nobody, no ports) copies the host's counters four times a second, stamped with the host's uptime, into an in-memory volume the backend reads; rates use the sidecar's own interval (the minute sampler treats a snapshot read twice as no reading, not a zero; the live readings keep the last rate until the next snapshot, for up to a second), and a snapshot more than three seconds old means the helper stopped (no network figures). Over a period, **Host network** and one **Disk I/O** chart per physical disk show the averages per bucket (sampled every minute: `SystemSample.netRx/netTx`, `DiskIoSample`).

Lines break where there is no data (the platform or host was off, or a reading was missing) instead of joining across the gap; running totals (spend) carry on.

## Critical events

A banner across the top of every page, for admin only (Kibo `alert/error/alert-error-5`; failed sign-ins in the warning colour), reports, with its time span and (except a full disk) a **View logs** link to the audit log on the right category:

- **Possible power outage** — at start-up the last minute sample is more than five minutes old, no clean `system.stop` followed it, and the host booted since (`/proc/uptime`); without a host reboot it reads **The platform stopped unexpectedly** (a crash or a killed container). A clean stop is not reported.
- **Failed sign-ins** — five or more from any address within an hour, with the names tried and the addresses ([login](login.md#known-addresses-and-lockdown)).
- **Sign-in is locked down** — while it lasts.
- **Disk nearly full** — a storage area at 90% or more (from its latest reading within the hour), while it lasts.

Each also reaches admin as a [push notification](notifications.md) when it starts (a disk when it crosses 90%), unless admin turned critical alerts off or has the dashboard open.

Events (`Alert`) can be dismissed; ongoing conditions cannot and end on their own. `GET /api/alerts`, `POST /api/alerts/:id/dismiss`.

## How it is measured

- **Host CPU and memory** (`backend/src/metrics/host.ts`): the backend container sees the host's `/proc/stat` and `/proc/meminfo` (no lxcfs); CPU is the share of busy time between two readings (iowait counts as idle), memory is MemTotal − MemAvailable.
- **Computers**: the controller's existing per-computer stats; CPU is a share of the computer's own CPU quota (0–100, like its card's dial), memory as a share of its limit at that moment (`memPercent`, kept per sample so a later limit change does not rewrite history; empty without a limit).
- **Disks are detected, not chosen**: the physical storage the platform uses — Docker's data root, the platform data folder (`.local`), each Keep and Cache host folder — plus host paths the operator lists in `DASHBOARD_EXTRA_DISKS` (`.env`; never from the dashboard). The controller adds Docker's root and the listed paths itself; the backend sends only the Keep/Cache folders in use (Settings' first, deduplicated, at most 16), and the controller measures one only when it passes the Keep/Cache folder rules (outside Docker's storage, not `/`, not inside a computer's storage) and carries its `.agent-swarm-keep-root` or `.agent-swarm-cache-root` marker. It measures them with a short-lived helper container (the computer image, no network, read-only mounts, every capability dropped: `df` reads its mount points' statistics without any) running `df`, one measurement at a time (a request during one gets its result) with a 30-second limit, and a path found unavailable (missing, or without its marker) is skipped for an hour rather than retried in its own helper every five minutes (a Docker failure for another reason is retried next time; a fallback run stops within 75 seconds). Without capabilities the helper cannot enter a folder the host keeps private (mode 0700): such a folder shows as unavailable; and paths on the same device are merged into one disk: a block device by its source (e.g. `nvme0n1p2`), ZFS by pool (`bulk/drive-2026` → `bulk (ZFS)`, used = the datasets seen, total = used + free; snapshots and datasets outside the measured paths are not counted, so list a pool's mountpoint to see it whole). Each disk says what lives there (docker, platform data, computer keep/cache, listed).
- **Model usage** (`backend/src/usage/`): every model call is recorded from its Pi `message_end` (main turns, heartbeats and [quiet checks](agent-time.md#quiet-checks) (counted together), triage forks, decision forks, the Discord relevance check, watch checks, sleep, [helpers](agent-helpers.md)) or from compaction (the SDK's own and background/idle compaction), with its purpose, provider, model, the five token counts and Pi's price. **Subscription providers** (ChatGPT, `openai-codex`) show the API-equivalent price, marked as such; it is not money billed. **Anthropic** connections (provider `anthropic`) are priced from Pi's model metadata at Anthropic's API prices (input, output, cache reads and writes). **Custom endpoints** (OpenAI-compatible servers saved in Settings) have no known prices: they are listed by endpoint name as *not priced* and left out of spend (their tokens still count when the server reports usage). Reasoning tokens are part of output: the token charts stack the rest of output and reasoning separately, and totals count them once. The backfill attributes older usage to the agent's current endpoint. Main-session rows share a key with their saved session entry, so the backfill from older saved sessions never counts a call twice. Usage rows are written in batches about once a second (flushed on shutdown).
- **Active hours**: a run's span from leaving the queue to finishing (completed, failed or stopped); heartbeats and quiet checks count only once they become real work; watch checks, sleep and compaction are not runs. Every start closes the spans a restart left open at their last activity; older runs are backfilled from the activity archive.

The history backfill (run spans from the activity archive, usage from saved sessions) runs once, in the background after start-up: when it has finished, it writes `.dashboard-backfill-v1` in the platform data folder and later starts skip it (a failed one is tried again next start). Samples (`SystemSample`, `DiskSample`, `DiskIoSample`, `ComputerSample`) are kept 14 days, usage and run spans 400 days, all pruned hourly in small batches (a deleted agent's usage still counts, as **Deleted agents**, when all organizations are shown; its run spans are no longer charted). `GET /api/dashboard?range=12h|24h|48h|72h|7d&organization=` returns everything in fixed buckets (10 min, 20 min, 30 min, 1 h, 3 h).

## Header and settings

The main tabs are Dashboard, Chat, Computers, Tickets (while the organization in view has [tickets](tickets.md) on) and **Organization**; agents are managed from Chat ([chat and groups](chat-and-groups.md)). Settings come in two kinds:

- **Organization** (`/organization`, a main tab) is the settings of the organization in view, the one the switcher shows, since agents, computers and groups all belong to one: its name (rename), what it holds (agents, computers, group chats), **Organization → Tickets**, and deleting it when it is empty (never its owner's last). With **All organizations** in view and several of them, it asks which one and switching to it shows its settings ([organizations](organizations.md)).
- **Settings** (`/settings/<page>`, a [menu of pages](appearance.md#settings)) is global, about the person and the whole swarm: Account, [Appearance](appearance.md), Users, Security, ChatGPT accounts, Organizations (the list: create, rename, delete), Swarm Knowledge, API endpoints, Discord accounts, Swarm limits, Computer storage, and the [audit](audit-log.md) and [access](access-log.md) logs. It is not a tab: the gear button (**Settings**) at the foot of the sidebar opens it, shown as current while there; the tab indicator fades out meanwhile.

[Portal](portal.md) has no header button for now (owner's request, 2026-10-17); Ctrl/⌘+K still opens it.

## Phone layout

Phones get a floating bottom capsule of icons (each tab at least 44 px wide and tall; the names are for screen readers) and a slim top bar with the organization switcher and the Settings gear; both hide in detail views (a conversation, the desktop viewer), which have their own back links. An agent's settings open full screen over its chat. Wider screens have the sidebar ([appearance](appearance.md#layout)); in the Legacy theme one header row: organization, tabs, Settings gear.
