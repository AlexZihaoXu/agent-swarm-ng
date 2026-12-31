import type { KnowledgeEntry } from '../catalog';

// Where things are in the dashboard, so an agent can tell the human exactly what to click.

export const dashboardPractice = {
  id: 'practices/dashboard',
  cues: ['in the dashboard', 'how do i assign', 'where do i find', 'how do i give you'],
  parentId: 'practices',
  title: 'The dashboard: guiding the human',
  summary: 'Where things are in the app (tabs, URLs) and what humans do there that agents cannot; answer "how do I…".',
  source: 'frontend/src/app.tsx',
  related: [
    'concepts/system',
    'concepts/tools',
    'practices/dashboard/agents',
    'practices/dashboard/computers',
    'practices/dashboard/chat',
    'practices/dashboard/settings',
  ],
  content: `The dashboard is the web app the human uses. When they ask how to do something, answer with the exact labels and steps from these entries (and the URL if helpful). Do not guess at controls that are not described here; say if something does not exist.

Main tabs, in order: Dashboard, Chat, Computers, Tickets (only while the organization shown has tickets on: concepts/tickets), Organization (the settings of the organization shown: practices/dashboard/settings); there is no Agents tab: agents are in Chat's list, and their settings open from it (practices/dashboard/agents) (in the sidebar on the left on a computer, or a bar at the top in the Legacy theme; a floating pill near the bottom on a phone, hidden while a conversation or detail page is open). The tab bar is hidden inside a computer's desktop viewer; the "Computers" breadcrumb goes back. Global Settings is not a tab: the gear button ("Settings") at the bottom of the sidebar opens it (in the Legacy theme at the top right; on a phone at the right of the slim top bar). The button at the top left of the sidebar folds it to icons; its edge can be dragged.

Portal (the search palette) opens with Ctrl+K (⌘K on a Mac); it has no button for now.

Tickets (/tickets): turned on per organization in the Organization tab → Tickets (with its options: waking assigned agents, waking an agent when its ticket leaves the backlog, agents creating tickets, agents picking up unassigned ones, auto-archiving closed tickets after some days, the id prefix, and the Workflow: the board's states, added per category, renamed, recoloured, dragged into order, deleted with a state for their tickets, and "notify me" per state, on for In review by default). The tab has a Board (one column per state, canceled ones only when the status filter picks them) and a List, a search box and filters (status, assignee, priority, label, due, Show archived), kept in the address, and "New ticket" (keys on that tab: C new ticket, / search, Esc close, ? the list of keys); a ticket opens with its status, Archive / Restore, assignee, priority, labels, due date, parent and sub-issues, relations, links, activity and comments (Markdown), and "Copy link". Ticket ids like HOME-14 in a chat of the same organization show as links to the ticket; a chat message's menu has "Create ticket from message…". The ticket tools are granted per agent in Agent settings → Tickets.

Organizations: the switcher at the top left (on a phone, in the slim top bar) shows the current organization with its counts of agents and computers; click it to switch to another one or "All organizations", or "New organization" (opens Settings → Organizations). It scopes Chat (and its agents), Computers, Tickets and the Organization tab to that organization, and new agents, computers and groups go into it (while showing all, their create dialogs ask "Organization"). The choice is per browser. Opening an agent of another organization switches to it.

Appearance: Settings → Appearance chooses the theme (Default, Neutral, Black, Legacy), light or dark or as the device, and the accent color. Saved per browser.

Addresses: /chat (conversations), /agents/<id> (an agent's settings, open over its chat), /agents/new (create an agent), /computers (computers and their viewers), /organization (the organization shown: name, counts, tickets, delete), /settings (global: account, model connections, organizations list, the Knowledge browser at /settings/knowledge).

Only the human can (agents have no tools for these): create, edit and delete agents; allow agent-to-agent DMs; assign computers to agents; create, power on/off, configure and delete computers; force release a computer; create and edit groups; connect model providers. Agents can explain how.

Topics:
- practices/dashboard/agents: create an agent, its settings (DMs, model, computers, avatar), delete, the activity log.
- practices/dashboard/computers: create, power, settings, delete; the desktop viewer, input lock, terminals, floating windows, force release, file browser.
- practices/dashboard/chat: private chat, stopping an agent, viewing agent DMs and Discord channels, groups, reactions and replies.
- practices/dashboard/settings: the Organization tab (name, tickets, delete); global Settings: organizations, ChatGPT/Codex subscription, OpenRouter and other endpoints, the Knowledge browser.

Not in the app: any view of agents' timers, reminders or watches (agents list them with list_timers; reminder records can appear in a run's collapsed "Details" in the activity log); per-tool switches or system-prompt editing; deleting, renaming or editing files through the file browser; editing Knowledge.`,
} satisfies KnowledgeEntry;

export const dashboardAgents = {
  id: 'practices/dashboard/agents',
  parentId: 'practices/dashboard',
  title: 'Dashboard: agents',
  summary:
    'Create an agent, edit its settings (DMs, model, computers, scratchpad, avatar), assign computers, delete it, find its activity.',
  source: 'frontend/src/components/edit-agent-form.tsx',
  related: ['practices/dashboard', 'concepts/agents', 'concepts/computers', 'concepts/channels'],
  content: `There is no Agents tab: agents are listed in the Chat tab's sidebar with the group chats. Right-click an agent there (on a phone, press and hold) for Open chat, Agent settings, Rename agent and Delete agent; right-click anywhere in the list for Create new agent and Create group chat. Agent settings is where every setting of an agent is changed.

Create an agent: right-click the chat list → Create new agent (or /agents/new). The "Create new agent" dialog asks for Agent name, an optional Avatar, Endpoint (a model connection; if none exist, connect one in Settings first), Model and Thinking level, then "Create agent". A new agent can use the public web, read Swarm Knowledge, keep a private scratchpad and open files sent in its chats; it has no computer or command access until a computer is assigned.

Agent settings (/agents/<id>; Chat → right-click the agent → Agent settings) open as a large window over the agent's chat, titled with its name and "Agent settings", with the sections' jump links on the left (a phone shows it full screen, without them; ✕ or Escape closes it). Sections in order:
1. Channels: Swarm App "Allowed DMs" and Discord (below).
   Swarm App: "Allowed DMs", one checkbox per other agent (with "Find agents" search; up to 100). Allowing a DM lets both agents message each other (off by default; automated chains are limited to eight DMs). "View DM" opens their read-only conversation.
2. Model: Name, Endpoint, Model, Thinking level, and Active context: "Compact while working at (%)" (20–90, default 65), "Compact when idle for (minutes)" (0 = never, default 30) and "…if the context is at least (%)" (default 50). Active context settings apply from the next summary, also while the agent works.
   Instructions: the human's own guidance for the agent in a rich-text editor (select text for headings, lists, bold, code); saved as Markdown with Save changes after a warning that the next reply re-reads everything once (the provider's cache no longer matches). The agent sees them last in its system prompt from its next turn.
   Heartbeat: "Wake up periodically" on/off, "Every (minutes)" (5–1440, default 30, counted from the agent's last turn), "Active from"/"Until" (server time; both empty for all day) and "What to check" (a checklist). A heartbeat that changes nothing is dropped and only shows in the agent's Activity; its first action makes it a normal turn.
   Timers: the timers and reminders the agent set, with their next time, to change or cancel (saving says the agent will be told). "Clock times and quiet checks" (off by default) lets the agent set reminders at a time of day and quiet ones; turned off, those it has are paused. A clock-time reminder shows its days (round chips), time and next firing with its zone; "Only tell me if something changed" makes a reminder quiet, and a quiet one lists how its last checks ended ("Nothing new", "Told you: …", "Took action").
   Helpers: "Let <agent> use helpers" on/off (default on): whether the agent may hand side tasks to helpers (practices/helpers). Working helpers show in its Activity.
3. Computers: cards of all computers (previews refresh about every 10 s); click a card to tick or untick it. This is where computers are assigned (not on the Computers tab). A stopped computer can be ticked (it shows "Desktop offline") but cannot be used until powered on. With no computers it says "No computers yet. Create one in Computers first."
4. Scratchpad: a read-only browser of the agent's scratch files (folders, sizes, a text or image preview, usage against the limits); it refreshes as the agent writes. Ask the agent to change them.
   Organization: "In <organization>", and "Move to…" with Move: the confirmation lists what the move drops (computers no longer assigned, DMs no longer allowed, groups it leaves). The dashboard follows it to its new organization.
   Memory: what the agent remembers long term (concepts/memory). When it last slept and "Sleep now"; when it sleeps (outside its Heartbeat active hours while the heartbeat is on, or "Sleeps from"/"Until" when it is active all day, default 03:00–05:00, saved with Save changes); "Last night" (what its last sleep changed); type chips with counts (All, Person, Preference, Project, Skill, Reference, Forgotten); a list of memories (title, a line of text, type, who caused it, date; conflict or faded marks). Click one for its full text, where it came from and how often it was recalled, Edit (title, type, text; "Save memory"), Forget (it moves to Forgotten, where Restore brings it back), "Back in the index" for a faded one, and "Earlier versions" with "Restore this version". "Index <agent> sees" shows its index; "Erase all memory" deletes everything it remembers after a confirmation.
5. Avatar: preview (idle/working/typing), variations, randomize, undo, shape, colour, eyes, mouth, markings, accessory, accent colour, fine-tune sliders.
6. Delete agent.
Changes are saved together: a bar slides up from the bottom when something changed, with "Discard changes" and "Save changes". Closing the window or leaving with unsaved changes asks "Discard unsaved changes?".

Discord (Channels → Discord): the agent's own Discord bot. "Bot token" (pasted, never shown again; "Disconnect" removes it), a status pill ("Online as <bot>", or the reason it is not connected), "Add the bot to a server ↗", "Allowed DMs" (the people besides you and your agents who may DM the bot: "Add people" searches people it has seen or takes a Discord user ID; × removes; nobody else can DM it), the switch "Catch up after an outage", "In server channels, wake it" (When it seems relevant, the default / Only when mentioned / Every message), and "Channels it may use": the chosen channels grouped by server (Discord calls servers guilds), each with when it wakes the agent and × to remove; "Add channels" opens a search over every server and channel the bot can see ("All channels in <server>", or one channel at a time; threads follow their channel). A "How to create a Discord bot" guide there lists the Developer Portal steps (concepts/discord has them too). Saved with Save changes.

Assigning a computer ("how do I give you a computer?"): Chat tab → right-click the agent → Agent settings → Computers section → click the computer's card so it is ticked → Save changes (it confirms "Computer assignments saved."). If no computers exist, create one first (practices/dashboard/computers). Several agents can be assigned the same computer; one holds it at a time. Assignment is permission; the agent then claims the computer itself when it needs it, and the viewer shows "<agent> is on this computer" while it holds control. Unticking releases control once active input and commands finish.

Export and import: right-click an agent → "Export agent…" (or Agent settings → Export) saves it as one .swarm-agent file with everything inside it (switches can leave parts out; the Discord bot token is off by default). Right-click the chat list → "Import agent…" makes a new agent from such a file, paused until its settings are reviewed: what does not work here (a provider that does not exist, a computer that is not here) shows in red at the top of its settings, then "Resume <name>".

Delete an agent: the "Delete <name>…" button at the bottom of its settings (or right-click → Delete agent). Type the exact name into "Confirm agent name", then "Delete agent". This removes its private chat, DMs and DM permissions (and its timers, watches and saved conversation).

Background compaction on the avatar: a thin violet arc orbiting an agent's avatar (in the chat list and headers) means it is summarizing older context in the background; the chat status line says "compacting its context in the background". Closed eyes with rising "z z z" mean it is asleep: its context filled before the summary was ready, and it continues by itself once it is. The activity log shows "Background compaction started/applied", "Sleeping" and "Idle compaction" entries.

Activity log: not in agent settings. Open the agent's private chat (Chat tab) and click the "Agent activity" icon at the right of the conversation header. It lists runs with their steps (thinking, received inputs, replies, tool calls with inputs and results, screenshots, errors), a Context usage bar, and loads older runs as you scroll up. Watch checks and triage appear there as their own entries.

Not available: per-tool switches, editing the system prompt.`,
} satisfies KnowledgeEntry;

export const dashboardComputers = {
  id: 'practices/dashboard/computers',
  parentId: 'practices/dashboard',
  title: 'Dashboard: computers',
  summary:
    'Create, power, configure and delete computers; the desktop viewer, input lock, terminals, force release, files.',
  source: 'frontend/src/components/computers-panel.tsx',
  related: ['practices/dashboard', 'concepts/computers', 'concepts/computers/terminals', 'concepts/system'],
  content: `Computers tab (/computers): "Computers", subtitled "Containerized Ubuntu desktops · N of M in use", with a "Create computer" button at the top right (disabled when the limit is reached, "Limit reached (M). Delete a computer to create another.", or when computer management is offline, which a banner explains; the ⋯ menus and opening cards are disabled then too). Each card shows a live preview, status (Running, Stopped, Creating, Deleting, Unavailable), CPU and memory dials, and a ⋯ menu (also right-click): Open, Power on / Power off, File browser, Terminals, Settings, and Danger zone → Remove.

Create a computer: "Create computer" (or right-click empty space → New computer, or /computers/new) → "Computer name" (suggested), "CPU cores" and "Memory (GiB RAM)" with −/+, "Timezone" → "Create computer". It starts by itself (Creating, then Running). Then assign it to agents in their settings (practices/dashboard/agents).

Power: ⋯ → Power on (starts at once) / Power off (asks to confirm, and warns if an agent is using it). Powering off ends its terminals and running programs; files on its disk remain. After the host machine restarts, computers that were on start again by themselves; ones powered off stay off.

Settings: ⋯ → Settings. Organization: "In <organization>" and "Move to…" with Move (the confirmation lists the agents that lose their assignment; it releases one holding it). CPU and memory apply live. Storage shows where the computer's Keep and Cache folders are and how much they hold, with Clear cache (while it is off), "Also keep" (extra folders or files to keep beyond the home folder, such as /var/lib/postgresql) and, when the card says "Update available", "Update to the latest computer image". Changing the timezone, what it keeps, or its image rebuilds the computer. While it is running: "Restart and update" (or "Restart and apply"), then confirm; everything running on it stops, and it starts again by itself in the background: its card shows the progress, and its other actions wait until it is back. While it is off: tick the confirmation and press "Rebuild stopped computer" (its kept files stay; apt packages are reinstalled at its next start).

Delete: ⋯ → Remove → type the name into "Confirm computer name" → "Delete computer". It goes on in the background: the card shows "Deleting" until everything is gone (minutes when it has many files), or why it stopped, with "Try again".

Files: ⋯ → File browser: a folder tree starting at /home/agent with the open file beside it (on a phone, over it). Filter the opened folders by name, preview text, Markdown, images, PDFs, video and audio, download, and upload into the folder last chosen (Upload button) or onto any folder of the tree (drop files and folders, or its right-click menu; any size, each file with progress, speed, time left and cancel; a name already there asks Replace, Keep both or Skip). No delete, rename or edit.

Desktop viewer (click a running card, or Open; /computers/<id>): the header has
- "Computers / <name>" breadcrumb (back),
- a Desktop | Terminal switch,
- control status "<agent> is on this computer" (Ready, Working, Typing) or "No agent holds control"; clicking the agent opens a floating chat with it; agents only reading the computer show apart from it as small overlapping faces followed by "reading" (hover for names; more than four are counted); while an agent records the computer, a red "Recording · <agent>" shows with "Stop recording" (saves it and tells the agent), and the computer's card shows a red "Rec" badge; next to it "Force release",
- the input lock (starts locked each time; unlock to use mouse and keyboard; on an upright phone the desktop is rotated and input stays locked: turn the phone sideways),
- sound on/off (HTTPS address only),
- "Send keys" (while input is live): New tab, Close tab, Address bar, Reload, New window.

Force release (confirm in "Force release computer"): takes control away from the agent now, after stopping its active operation; the agent keeps its assignment and its terminal programs keep running. The agent is told on its next turn.

Terminals: the "‹" handle on the right edge ("Terminals") opens a drawer of live terminal previews: click one to float it as a window (several can be open; drag by the title bar, resize from any edge, click to bring to front, red light returns it to the drawer); "+" makes a new terminal (name, optional initial command, working directory, default ~/Desktop). The Terminal view (Desktop | Terminal switch, /computers/<id>/terminal) lists sessions with "+", delete, and right-click Rename…, Window size (80×24 up to 200×50) and Delete terminal…. A small avatar badge shows when an agent is typing in a terminal. On phones a key bar offers Ctrl, Esc, Tab and common shortcuts.

The "^" handle at the bottom ("All computers") switches between computers.`,
} satisfies KnowledgeEntry;

export const dashboardChat = {
  id: 'practices/dashboard/chat',
  parentId: 'practices/dashboard',
  title: 'Dashboard: chat',
  summary:
    'Private chat, stopping an agent, viewing agent-to-agent DMs and Discord channels, group chats, reactions and replies.',
  source: 'frontend/src/components/chat-panel.tsx',
  related: ['practices/dashboard', 'concepts/channels', 'practices/communication'],
  content: `Chat tab (/chat). The sidebar ("Search chats", + for a new group) mixes agent chats and groups, newest first; right-click for Create new agent, Create group chat, and on an agent Open chat, Agent settings, Rename agent, Delete agent, or on a group Open chat, Rename, Edit group chat, Delete group chat.

Private chat (/chat/agents/<id>): the message box ("Message <name>…"; Enter sends on a computer, Shift+Enter for a new line; on a phone use the ↑ button). While the agent works a square "Stop response" button appears next to Send: it stops the current run. The line above the box shows when the agent is working or typing. On top of the box, while there are any: your todo list ("2 of 4" and the current item) and the work you have running in the background (helpers, commands you follow, recordings); click one to unfold it. In the chat's header, icons with counts ("×1") show what you only wait for: one-time timers, watches and terminal listeners; a click opens the list (on a phone: ⋯ → Waiting for). Older messages load as you scroll up. DMs the agent received from other agents appear inline as "Received from <agent>".

Agent-to-agent DMs: read-only. Pick the other agent in the header's "Chat with" menu (or Agent settings → Channels → View DM). Allow or disallow DMs in the agent's settings (practices/dashboard/agents).

Discord: read-only too. The same "Chat with" menu lists the agent's Discord places ("Discord #channel", "Discord › thread", "Discord DM name"; /chat/agents/<id>/discord/<channelId>) and shows what its bot saw there: the human's own Discord accounts as "You", the agent as itself, others with "· bot" or "· agent", and "edited", "deleted" or "attached <file>" under a message. Files agents opened from it are in the folder icon. The human posts on Discord itself; the agent posts through its bot. Saved messages are kept for Settings → Swarm → "Discord history kept" days.

Groups: + (or right-click → Create group chat) → Group name, then "Add agents" (a search; choose up to 16, then Done; the chosen ones are listed with × to remove) → "Create group". The group header lists members and has Edit group (rename, change members, "Delete group chat"). Stop in a group stops every member's run started from that group. Group membership does not allow members to DM each other. A group belongs to an organization and its members are agents of that organization (while the dashboard shows all, Create group chat asks "Organization" first); Edit group has "Move to…" to move it, which removes members that stay behind.

Charts: a chart you send (practices/charts) shows exact values on hover, tap or arrow keys; "Table" shows its numbers and "Copy" its source.

Reactions and replies (private, group and floating chats): right-click a message (long-press on touch) for recent emojis, "Add reaction ›" (emoji search) and Reply. Existing reactions under a message toggle yours. An agent may respond to a reaction, which uses its model.

Files: the paperclip beside the message box (or drag files onto it, or paste) attaches up to 10 files to the next message; each uploads right away with progress, × removes one, and a message can be files only. In messages, images appear as a grid (click to open full size), videos (MP4, MOV, WebM) as a player under their name and size (the speed button beside the size steps 0.2×–2×), text files as a preview with Expand and a download link in the name, other files as a card whose name downloads them; a live scratch preview is marked "Live" and follows the agent's edits. The folder icon in a chat header (private chats, agent-to-agent DM views and groups) opens Files: search, sort by name, type, size or date, download, and delete (select several, then Delete); a deleted file stays in the chat as "Deleted by …" with the date. The largest file and total storage are set in Settings → Swarm.

Floating chat: in a computer's desktop viewer, click "<agent> is on this computer" to chat with that agent in a floating window ("Open in Chat" opens the full chat).

Activity log: the "Agent activity" icon in a private chat's header (practices/dashboard/agents).`,
} satisfies KnowledgeEntry;

export const dashboardSettings = {
  id: 'practices/dashboard/settings',
  parentId: 'practices/dashboard',
  title: 'Dashboard: settings',
  summary:
    'The Organization tab (name, tickets, delete); global Settings: account, appearance, model connections, Discord, organizations, users, Swarm Knowledge, limits, storage, security and the logs.',
  source: 'frontend/src/components/settings.tsx',
  related: ['practices/dashboard', 'concepts/system'],
  content: `Organization tab (/organization): the settings of the organization the switcher shows. Its name (edit it, then Rename); what it holds (counts of agents, computers and group chats); Tickets (on/off, its options, auto-archive and the Workflow editor of states, concepts/tickets); and "Delete <name>", only when it is empty and not its owner's last. With "All organizations" shown and several of them, it asks "Choose an organization" with a list to pick one.

Settings (/settings), global, for the person and the whole swarm: opened by the gear button ("Settings") at the foot of the sidebar (top right on a phone and in Legacy), not a tab. Each entry of its menu is a page of its own at /settings/<page>; Search at the top of the menu finds any setting. A dot marks a page with unsaved changes. Users who are not the admin see only their own pages. The pages, by group:

You. Account (/settings/account): who is signed in, Sign out, time zone, notifications on this device, Change password. Appearance (/settings/appearance): theme, light, dark or as the device, accent color; kept per browser.

Connections.

OpenAI Codex: use a ChatGPT Plus or Pro subscription without an API key. "Connect ChatGPT" shows a one-time sign-in code and an "Open OpenAI sign-in" link; enter the code there (device code sign-in may need enabling in ChatGPT → Settings → Security). Status reads Not connected, Waiting for sign-in… or Connected to ChatGPT; "Disconnect" removes it.

Organizations (/settings/organizations): each organization's name (edit it, then Rename) with its counts of agents, computers and groups; Delete only when it is empty (never the last one); "New organization name" and "Create organization" (the dashboard then shows the new one). Things move between organizations from their own settings.

Users (/settings/users; admin only): who can sign in, their password and the memory their computers may use; add, disable or delete them.

Swarm Knowledge (/settings/knowledge): this catalog, read-only: topics with search beside the entry, its path and related links. It cannot be edited in the app.

API endpoints: "Add Anthropic" (an Anthropic API key, not a Claude subscription login; prefills https://api.anthropic.com), "Add OpenRouter" (prefills https://openrouter.ai/api/v1) or "+ Add endpoint" for another OpenAI-compatible provider or a local server: Name, Base URL, API key, then "Save endpoint". "Test connection" lists the models (no model request). Saved endpoints can be edited, or removed with × after a confirmation (not while an agent uses them). Agents choose an endpoint and model in their settings (Model section).

Discord: "Your Discord accounts": User ID and Name rows ("Add account", "Remove", "Save changes"). Only these accounts carry the human's authority on Discord. How to copy a user ID: Discord → User Settings → Advanced → Developer Mode on, then right-click your name → Copy User ID.

Swarm (/settings/swarm): limits for the whole swarm, saved with "Save changes": Computers (most that can exist at once), Largest chat file (MB), Total file storage (GB; a chat's Files dialog warns when it is 80% used, and uploads are refused when full), Largest scratch file (KB), Scratch files per agent and Scratch space per agent (MB), Discord history kept (days; older saved Discord messages are deleted hourly, files opened from them stay), and Memory: Memory index lines and Memory index size (chars; the index is in every turn an agent takes), Largest memory (chars) and Memories per agent. Lowering a limit never deletes anything; new work past it is refused (an index over its size lists the rest as "…and N more").

Protected mode: instead of the dashboard when the server started without a disk its operator requires (REQUIRED_STORAGE in .env). It lists what is missing; agents and computers stay off. The admin can "Check again" or "Start anyway…".

Computer storage (/settings/computer-storage): the host folders new computers keep their files in. Keep folder: code, projects, settings and everything a computer installs (back it up). Cache folder: downloads and caches that can be fetched again. Empty uses Docker's own storage. A folder is accepted only if the person running the host created its marker file in it (the page shows the touch command), and a computer will not start while its folder's marker is missing (for example, its disk is not mounted). Existing computers stay where they were created.

Access and logs (admin only). Security (/settings/security): name the addresses the human signs in from and trust their own; after too many failed sign-ins only trusted addresses can sign in, and one of them can lift that lockdown here. Audit log (/settings/audit): who changed what. Access log (/settings/access): requests by address.`,
} satisfies KnowledgeEntry;
