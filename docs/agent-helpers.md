# Helpers

An agent can hand a side task (broad reading, a check, a second opinion) to a **helper** and answer from its report. A helper is a short separate session on the agent's own model (`backend/src/agent-helpers.ts`). It sees only the task the agent wrote, reads, and gives one report back. Only the agent talks to people.

## The tool

`run_helper({task, kind, fileIds?})` returns when that helper is done.

| Kind | What it does |
| --- | --- |
| `researcher` | Searches in parts, opens the pages that count, looks for the other side, puts sources and dates beside claims |
| `reviewer` | Checks given text or files against the task and lists real problems with where they are |
| `second_opinion` | Answers the question on its own, then says how sure it is and what would change its mind |

At most **two** work at once: two calls in one model response run side by side, and a third is refused with the reason, so the agent does that part itself. A helper cannot start helpers.

The tool is class **`rw`** (`backend/src/tool-access.ts`). It changes nothing outside, but it spends the owner's tokens, so work that only reads must not start one: the check of unfinished todos does not have it, and a heartbeat becomes a real turn first.

A helper runs on the model the turn is on at that moment, also after a [fallback](agent-models.md). It retries short outages but does not move down the model list itself.

## What a helper can reach

- The public web, through a web process of its own that ends with it.
- Swarm Knowledge.
- The files named in `fileIds` (at most 10). The agent must be able to open each one itself, checked by the same code as its own `read_file`, when the helper starts and again on every read.

Nothing else: no sending, computers, memory, chat history or scratchpad. The session is refused if it holds any tool outside this list (`assertHelperSession`). The agent passes files by id, so a web page that tricks a helper cannot send it looking for others.

**What remains:** a helper with a private file and web access could be tricked into putting what it read into an address it opens. The agent itself has the same exposure today. It is told to pass a file only when the task needs it, and the helper is told not to put file content in addresses or searches.

## Limits and results

| Limit | Value |
| --- | --- |
| Time | 10 minutes; the last one is kept for the report |
| Tool calls | 60 |
| Task | 8,000 characters |
| Report | 12,000 characters |

At a limit the helper gets one last chance to write its report, without tools. That report is marked **INCOMPLETE** with the reason, as is one that was cut. Every report comes back labelled as untrusted helper output. A helper that fails is an ordinary tool error in plain words (never a provider's own text), and the turn goes on.

**Stop** ends the turn and its helpers together. So does anything else that ends or interrupts the turn, such as its own time limit or a restart: a helper is not saved and does not continue.

## Seeing them

In [Activity](agent-activity.md) helpers stand under the call that started them: kind, short task, what each is doing now, tool calls, tokens so far, and Working, Done, Incomplete, Failed or Stopped. There is no progress percentage, since nobody knows how much is left. Opening one shows its task, its report and its own steps. These are loaded on demand and never mix with the agent's own steps, thinking or context usage. While they work, the chat says "Avery has 2 helpers working…".

Each helper is one activity entry, `<call entry>-helper`, whose text is its state as JSON. Its steps are `<call entry>-helper:…`, left out of the normal page and read with `GET /api/agents/:id/activity?helper=<entry>`.

Tokens count as purpose `helper` in the [Dashboard](dashboard.md)'s model usage. An endpoint that reports no usage shows none.

## The switch

Agent settings → **Helpers**, on by default for every agent (`Agent.helpersEnabled`), kept in [export and import](agent-export.md). Off, the agent is not offered the tool. The switch is checked again each time a helper starts, so turning it off during a turn also works; helpers already at work finish.
