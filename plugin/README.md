# Next Agent

One shortcut (`Ctrl+Shift+U`, or `Cmd+Shift+U` on macOS) jumps to the agent pane that has waited longest for you. Agents
waiting on you (Orca's `blocked` or `waiting`) go first, oldest first; finished turns (`done`) come
after them only when the `includeDone` setting is on (off by default). Press again to cycle.
`jump.order` can put quick answers first instead (see Jump order).

This file describes how the plugin works today. What changed in each version is in the
[changelog](../CHANGELOG.md); a short overview and the install steps are in the [top README](../README.md).

The status bar shows up to six items: three counts, a Bots count, then two toggles. Each is an
icon with a short text and a short hover (the hovers name no panes; the panel does).

| Item | Shows | Colour | Hover | Click |
|---|---|---|---|---|
| bell | how many agents need you (hidden at 0) | amber, red when one is blocked | `Needs you 2 (1 blocked). Click to jump (Cmd+Shift+U)` (`Ctrl+Shift+U` off macOS) | jumps to the next one |
| activity | how many agents are working (hidden at 0) | blue | `Working 3 (claude 2, codex 1)` | shows the right sidebar at the Working section (`show-working`) |
| check | how many agents finished and sit idle (hidden at 0) | grey | `Idle 1: finished, nothing to answer` | shows the right sidebar at the Idle section (`show-idle`) |
| bot | how many bot sessions are running (hidden at 0; see Session types) | grey | `Bots 2 (claude 2)` | shows the right sidebar at the Working section |
| Auto | chevron (next) when auto jump is on, pause when off | green on, grey off | `Auto jump on. Click to stop (Cmd+Shift+Alt+U)` (`Ctrl+Shift+Alt+U` off macOS) | turns auto jump on or off |
| Form | form icon | green on, grey off | `Auto-form on. Click to stop (Cmd+Shift+Alt+F)` (`Ctrl+Shift+Alt+F` off macOS) | turns auto-form on or off |

The keys in the hovers follow Orca Settings > Shortcuts. The Working hover splits the count by
provider: `agents.list` (at start, and once per new terminal) and the tool hooks name it; a pane with
none counts as "other". Paired hosts count too once Orca lists any; their provider comes from the
host's agent list.

Clicking Working or Idle runs Orca's `sidebar.right.toggle` and posts `panel.focusSection` to open
panels. Orca gives plugins no sidebar state and that toggle hides an open sidebar, so each panel
tells the worker when it is visible (`panel.visible`, src/sidebar.ts) and the worker toggles only
while none is. Orca cannot pick which tab the sidebar shows: if it opens on another tab, pick Next
Agent. If the sidebar is already open on another tab, the click hides it (no panel of ours is
visible); click again to show it. The panel then scrolls to that section (Needs you, Working
or Idle), opens it and lights it in the accent colour for a moment. The panel counts as visible while its frame
shows and has a size; it checks every 2 s and repeats that every 30 s, and the worker forgets a
report after 70 s.

The Next Agent panel (open it from Orca's right sidebar) lists everyone in line, in
jump order, with how long each has waited and the paired host for remote panes. It is
an HTML panel (`"ui": "html"`) in Orca's sandboxed frame, drawn with Preact and htm vendored as
plain ES modules in `src/html/vendor/` (no build step, no network). `src/html/panel.ts` is the
frame entry; `src/html/view.ts` and `src/html/settings-view.ts` are the components;
`src/html/state.ts`, `model.ts`, `actions.ts` and `settings.ts` hold every rule as pure code with
node tests. `src/protocol.ts` types the worker requests and posts.

### Panel layout

Orca's own theme greys inside the panel, with one accent colour kept to the Jump buttons, the
Needs you header and waiting dots. The accent and, optionally, every grey come from
`panel.theme` in config.json (see Panel theme); Orca's own theme is untouched. One
list, top to bottom:

- A bar in three rows: the brand ("ORCA NEXT AGENT") with the settings gear at the right;
  a "N need you" badge and the Auto and Form (auto-form) switches, which read "Auto on" or "Auto off" and
  "Form on" or "Form off" in words; a line that says what Auto does now ("Auto is on: after you answer the
  agent a jump brought you to, it moves you to the next one that waits." or "Auto is off: nothing moves
  you. Use Jump to next."); then two large buttons side by side, "Jump to next" (filled
  with the accent) and "Enter" (outlined). Enter presses Enter in the pane your last jump opened (Jump
  to next, a card's Jump, the shortcut or auto jump); its tooltip names that pane. It
  is on only while that pane is the focused terminal (see Arrow row and button grid). It is
  disabled before your first jump, when the pane is on a paired host, or once its terminal closed.
  `panel.show.enter` false hides it and Jump to next takes the whole row. Narrow sidebars drop the badge.
- Each agent's title starts with a small mark for its provider (`src/html/provider.ts`):
  Claude, Codex, Antigravity and Gemini have their own, any other shows its first letter, and an agent
  Orca has not named yet shows none. In Needs you, Working, Idle, Snoozed and Resolved.
- Needs you, Working and Idle rows show the context left and the prompt cache time left ("67% 42m")
  when a stats source is set (see Context and cache).
- Under the bar's buttons: the arrow row, the target line and your own button grid.
- Tabs: Queue (everything below), Decisions (see Decisions tab) and
  Events (see Live event feed). On Queue, a two-line event ticker sits under the tabs while
  something just happened.
- A warning box when the last action did not work, with Dismiss.
- A "Stalled" box when an agent's terminal closed while it waited (Resume, Dismiss).
- Needs you: one row per agent, grouped (see below). Grey placeholder rows show until the worker
  first answers.
- Folded sections, each with its count: Working, Idle (panes not in line, with Jump; paired hosts'
  panes too, marked "on <host>"), Snoozed, Resolved, and More (today's wait-time stats,
  the last 7 days by session type, then Group by).
- Idle is a list of agents that finished and ask nothing. It is not a switch, and auto jump never
  jumps to them (the Idle head's tooltip says so). A pane leaves Working and Idle when its terminal
  closes, and also when its agent ended while the terminal stays open: Orca sends no event for an
  ended agent, so the worker asks `agents.list` for the workspace every 30 s and on a pane jump, and
  drops panes Orca lists no agent for. A workspace that has an agent without a terminal keeps all its
  panes, and a failed call keeps them too.
- A pane on a paired host that stopped answering shows "not confirmed" first in its line, with a dashed
  hollow dot: that is its last known state.
- One small line per paired host: its saved name (else its id) and when it last answered, or that it is
  failing. Nothing without paired hosts.

Every row is one line that never wraps, at the sidebar's usual ~300 px and narrower: state dot,
title (cut with an ellipsis; the full title is in its tooltip and label), state, wait time, an
Approve or Take recommended button when the wait can be answered from the row (see Answer from the
closed row), Jump and a chevron. Only the title shrinks; in a narrow sidebar a row with that button
drops its state word. The top row's Jump is the filled one. Under a closed row a
muted line shows the place (when not grouped by workspace) and, for a question form, its first
question and the picks Take recommended would send; for any other call, the pending call. Group headers are one line with the count always
shown. Hovering (or focusing) a closed row shows a card with the workspace, project, host, the
pending call and the last message; near the panel's bottom it opens upward.

Every card and every folded section starts closed each time the panel opens. Click a row (or its
chevron, or press Space) to open its card; one is open at a time. The open card shows the pending
call, what the agent asks (Show all for long ones), the answer buttons, refresh, pin and snooze,
and the reply box. The wait time turns amber past `notify.afterMinutes`.

Keys inside the panel: Up and Down (Home, End) move between rows, Enter jumps, Space or Left and
Right open and close. Orca's shortcuts do not reach a frame that has focus, so the panel runs the
three shortcut keys in use (see Shortcuts) itself while it has focus.

### Bar at the bottom (off by default)

`panel.layout` (Settings > Panel > Layout) is `"top"` (the default, as above) or `"bottom"`, a
mirror of the same panel:

- The bar is pinned at the bottom. Its own rows keep the top layout's order: brand and gear, the
  badge and switches, Jump to next and Enter, the arrow row, the target line and the grid.
- The tabs sit just above the bar, the event ticker above them, then the warning and Stalled boxes, then Needs you with its header next to them
  and the next agent to jump to as the row nearest the bar. The folded sections follow upward, More
  at the top.
- Open cards, folded sections and hover cards open upward, away from the bar (a hover card near the
  frame's top opens downward instead).
- Up and Down still move in screen order: the panel sorts rows by where they show.

The panel draws the same markup in both layouts; `.na-root--bottom` in `src/html/style.ts` turns it
around with `column-reverse` and `order`. The settings view keeps its usual layout.

### Decisions tab

The Decisions tab lists the auto-form decision log (`autoForm.log.path`, by default
`~/.orca-next-agent/auto-form.jsonl`), newest first. Chips filter it: All, Answered, Left (left for
you, dry runs included) and Cancelled, each with its count. Each entry shows the time and the pane's
title (its tab name; else the workspace, else the agent), a "dry run" mark
for a form a dry run would have answered and for every form that came in while auto-form was off; a line
with the repo, workspace, session type and agent; one line per question (`header: pick`, or the header
alone when nothing was picked); then what happened as a sentence that wraps: "Answered", "Cancelled:
…" or "Left for you: auto-form is off for this session type (other)". Click an entry to see each
question in full with its options, the pick marked, and the wait, terminal, path and the reason as the
log stores it.

New log lines carry `title`, `project` and `type` when the worker knows the pane. Lines from 0.9.32 and
older have none and show the workspace as before. The log keeps the short `why`
("session type other has autoForm off"); the panel rewords the known ones (`plainWhy` in
`src/html/decisions.ts`) and shows any other as stored.

A line above the list counts why the forms in it were left ("deny word 62 · type off 31").
Lines a dry run writes always count as Left, never as Answered. In the count line, "dry run, would
answer" is how many forms passed every check and were left only because of the dry run.

When the log is empty or off, the tab says so and points at the Decision log setting (Settings >
Auto-form). Turning the log off keeps showing the lines already written, with a note. The tab you
pick stays for as long as the panel is open; each open starts on Queue, and a Working or Idle
status bar click goes back to Queue.

The worker reads the file, not a copy in memory: `decisions.get` (with an optional `limit`, 100 by
default, at most 500) reads the whole lines in the file's last 1 MB, skips lines it cannot read,
and reads the rotated `.1` file only when the current one holds fewer than the limit. After each
line it writes, and after each config.json change, it posts `decisions.changed` with the same
answer. Pure parts: `src/decisions.ts` (parse and tail), `src/html/decisions.ts` (filters and lines).

### Live event feed

The worker keeps the last 200 things it did in memory (`src/events.ts`; gone when it restarts):

| Kind | From | Text, for example | Auto |
|---|---|---|---|
| jump | a jump log line from the shortcut, the palette or status bar, Jump to next, a card's Jump; a Working or Idle list jump | `Jumped to lead (shortcut)` | no |
| auto-jump | a jump log line from auto jump | `Auto jump to lead` | yes |
| form-answered, form-left, form-cancelled | a decision log record (written or not: the event comes even with the log off) | `Auto-form left PROJ-1 for you: deny word: push`, with `Dry run: ` in front for a dry run's picks and for every form that came in while auto-form was off | yes |
| toggle | a jump log toggle line: auto jump, auto-form | `Auto-form off (auto jump turned off)` | only when auto jump going off turned auto-form off |
| rule | an approve rule's press, a deny rule's refusal | ``Approve rule pressed Yes for lead: Bash `npm test` `` | yes |
| resolved | a request leaving the feed (answered in the panel or the terminal, terminal closed, the agent went on) | `lead: answered in the terminal` | no |

Each event is `{ id, ts, kind, text, auto, key? }`; `id` counts up from 1. The panel reads them with
`events.get` and hears each new one as `events.added`. Auto-form answers and approve rule presses
show once, as their own kind, not again as a resolved request.

The Events tab lists them newest first with an icon per kind and the age; the plugin's own actions
get an accent edge and an "auto" tag. Events that come in while the panel is open slide down and
fade in. On the Queue tab the ticker shows the newest two events of the last 8 s: each slides in,
stays, and fades out by 8 s, and the ticker goes away when none is that new. Click it to open the
Events tab. `panel.show.ticker` (Settings > Panel > Event ticker) turns it off. With reduced motion
set in the OS, nothing slides or fades. Pure parts: `src/events.ts` (the events from each record),
`src/html/events.ts` (merging, the ticker window, the icons).

### Settings view

The gear opens settings inside the panel; the back arrow returns to the line. One
schema (`SETTINGS_SCHEMA` in `src/settings-schema.ts`) draws every knob, so each config.json value
has an input except the file-only ones (`FILE_ONLY`: answer buttons, the rule list, feed answers,
the log path, `categoryDefaults`). Sections, in order: Safety, Jumping, Auto-form, Notifications,
Session types, Buttons, Panel, Status bar, Theme, Shortcuts, Files. Each has a one-line intro; the open ones
stay open until the panel reloads. A search box filters rows by label, help and config key.

Each row: the label and its control, then a help line with the default and range ("Default 20 s,
5 to 600."). Number boxes have - and + buttons and the unit inside the box; time windows use two
time pickers with a read-back ("22:00 to 07:00 (9 h), runs past midnight."); agents are chips with
a pick list; deny words are chips you can add to (built-in words stay); 2 or 3 options are a
segmented control. A changed value gets an accent bar and a reset button; reset removes the key
from config.json (worker request `config.unset`) so the default applies, or sets an Orca setting
back to its manifest default. Rows under a switch that is off are dimmed and disabled and say which
switch to turn on. Switches, chips and choices save at once; boxes save on Enter or leaving the box.
A bad value is never written: the row turns red with the reason under it, and Escape puts the saved
value back. A saved row says "Saved" for a moment; a refused write shows the worker's message under
that row. Pure parts: `src/html/fields.ts` (values, checks, default lines). The session types grid
and the theme editor (see Theme editor and saved themes; the session types grid, see Session types)
plug in through `SECTION_BLOCKS` in `src/html/settings-view.ts`; `BLOCK_ONLY` lists the config keys a
block draws instead of a row.

The built-in deny words are generic (merge, push, deploy, delete, send, secret and the
like). Words for your own tools go in `autoForm.denyWords`; a list there replaces the built-in one,
so keep the built-in words in it.

**Allow list**: `autoForm.allow` in config.json lists rules like
`{ "header": "Resume" }` or `{ "header": "Handoff*", "type": "tickets" }`. With any rule there, a form is
answered only when every question's header matches one (`*` globs, any case; `type` is a session type
id). It only narrows: deny words, approval tags, the one-Recommended rule and each type's `autoForm`
switch still apply. Empty is no allow list. A list whose entries are all bad allows nothing. To try
one, set `autoForm.dryRun` and read what it would have answered on the Decisions tab; auto-form can stay off.

**Denied sessions**: `autoForm.denySessions` lists session names (`*` globs, any case)
whose forms always go to you. It is checked first, so no session type, workspace or allow rule gets
past it, and a dry run logs them as left, not as "would answer". With any name listed, a form is
answered only when `agentStats.command` gives a `session` for its terminal and that name is not listed: without a stats program, before its first answer, after a failed read or with no row
for the terminal, forms are left for you. A pane's title, or any part of it split by `·`, can also deny
but never clears a pane, since an agent can change its title. A list with a bad entry denies every
session.

**Dry run** (`autoForm.dryRun`): every form is checked and logged, and none is answered. This works
with the auto-form switch off too, so you can see what it would do before you turn it on. A form that
passes every check gets a line with `dryRun: true` and its picks; any other form gets its usual line
with the reason. Lines for forms that came in while the switch was off also have `switchOn: false`; no
`switchOn` means it was on. Turning the dry run on also covers a form auto-form is already waiting to
answer: when its delay ends, it is left for you. A dry run spends none of the hourly limits, so a real
run could answer fewer forms than the log says. With `autoForm.denySessions` set, a dry run also runs
`agentStats.command` while the switch is off, to get session names. With `dryRun` false and the switch
off, forms are not checked or logged. The log lines need `autoForm.log.enabled` on.

Orca settings (`autoNext`, `includeDone`, `shortcuts`, `autoForm`)
are written with `orca.settings.set`; config.json options go through the worker's `config.set`,
which keeps the rest of the file. Shortcuts lists the key each command uses
now; Orca has no action a plugin can run to open its settings, so it names Orca Settings >
Shortcuts. Files opens config.json, the jump log and the auto-form log in Orca's editor
(`files.open` in the worker). `editor.open` takes only a path inside the workspace, so
the worker hard-links the file into `.orca-next-agent/` in the focused workspace (listed in the
repo's `.git/info/exclude`, never in .gitignore) and opens that. A hard link is the same file, so
edits land in the real one. A link left from before is reused while it is still the same file and
made again after a log rotation (`src/filelink.ts`). When the link fails (another volume, a paired
host's workspace, a file that does not exist yet), the path shows with a Copy button and the reason.

### Terminal preview

The open card shows what the agent asks (see Full prompt below), or with `preview.cleanup` off the
last lines of its terminal (12 by default, `preview.lines`), so you can read it without jumping. The worker reads a pane's terminal when the pane joins the line and each
time it changes state, never again for a pane already read in the same state. The refresh button
on a card reads it again. Escape codes, control characters, trailing spaces and trailing blank
lines are stripped (`src/preview.ts`, pure, unit-tested). The text sits in a box with a small
fixed height that scrolls.

- This machine: host `terminal.read` (`terminal:read` capability).
- Paired hosts: their `agent.list` names no terminal, so the worker asks that host's runtime for
  the worktree's terminals (`terminal.list` with `worktree: "id:<worktree id>"`), picks the one
  whose tab and leaf match the pane, and reads it with the runtime `terminal.read` (`src/reveal.ts`,
  same Orca internals as the tab reveal). Tried against a paired Orca 1.4 host with
  `orca terminal list/read --environment`.
- A read that fails shows "No preview: Orca could not read this terminal." and is logged once;
  the next state change or the refresh button tries again. A pane with no terminal id shows the
  same.

`preview.enabled: false` hides the previews and the refresh buttons and stops the reads.

The panel groups the line: one section per workspace by default, with a header and
its count, or one per project (repository or folder), or one flat list. Inside a section agents
keep their jump order; sections come in the order of their oldest waiting agent,
or, with `jump.order` set to `quick`, in the order of their first agent in line. The Group by menu
in the panel's collapsed More section changes `panel.groupBy` in the config file: the panel sends the worker
a `config.set` request with only that key, and the worker writes it into `config.json`, keeping
the rest of the file as you wrote it. A value `parseConfig` rejects, or a file that is not valid
JSON, leaves the file alone and the panel says why. Names come from host `workspace.list` (its
`project` field, else `project.list` by `projectId`). The worker keeps them and reads them again on
`workspace.created`, `workspace.removed` and `workspace.changed`, and when a pane's workspace is
not among them (at most every 10 s; once for a paired host's workspace). A paired-host
pane whose workspace this Orca does not list goes under the workspace and repository names its host
gives, else under its host's name; under a workspace header its row still says the host. A pane with no known workspace goes under "Unknown workspace" (or
"Unknown project"). `src/grouping.ts` holds the names and the grouping (pure, unit-tested).

### Readable previews

The preview shows the agent's message, not its screen frame. With `preview.cleanup` on (the
default) the worker drops Claude Code's chrome from the lines it read: the input box and its
border lines (with any draft typed in it), the status line and mode footer under it, the spinner
or "Worked for" line and the tip right above it, key hints such as "(ctrl+b to run in
background)", and lines made only of box borders. A permission question stays: it has no input
box under it. A finished turn (`done`, shown when `includeDone` is on) shows the agent's last
message, from its last `⏺` mark on, under the word "finished". When no `⏺` mark is in the lines
read (a message longer than the read, or another agent), it shows all the cleaned lines.

- `src/preview.ts` holds the rules (`dropChrome`, `lastMessage`; pure, unit-tested against real
  Claude Code screens in `src/fixtures/`, read with `orca terminal read` and trimmed).
- Only Claude Code's frame is known. No Codex pane was open to read, so a Codex screen passes
  through as it is, apart from the shared rules (border-only lines, "esc to interrupt", "? for
  shortcuts").
- `preview.cleanup: false` shows the terminal's last lines as they are, done panes included.
  Changing it reads every pane again.

### Full prompt

With `preview.cleanup` on, the open card shows the whole of what the agent asks, not only the last
lines: from the start of its last message (its last `⏺` mark, which a permission question sits
under too), or from where the `preview.lines` preview starts when that is earlier. It sits in a
small box that scrolls; a prompt over 8 lines gets "Show all", which grows the box to fit, and
"Show less". The worker sends it as `prompt` on the row, only when it holds more than `preview`.

- To have the whole message, a read asks for at least 220 lines with cleanup on (`preview.lines`
  plus 20 with it off).
- The prompt keeps at most 200 lines and 16,000 characters, from the end, since the question sits
  there; a first line says how many lines were cut (`PROMPT_MAX_LINES` and `PROMPT_MAX_CHARS` in
  `src/preview.ts`).
- A pending tool call cut to fit its one line (80 characters), or a Bash command over several
  lines, rides along in full as `pendingFull`, and the open card shows that.
- Feed items carry the same text as `prompt` (`promptOf` in `src/feed.ts`: the full message, else
  the preview, else the whole tool call). Resolved items drop it to keep the history small.

Every agent provider Orca tracks (Claude, Codex, Gemini, others) goes through the same rules: the
queue reads Orca's state, never the provider name. Agents on paired Orca hosts (a paired Orca
server, any number of them) count in the same badge and are jump targets like local ones.

- `src/queue.ts`: the waiting list and the pick order. Pure, unit-tested.
- `src/order.ts`: the quick answers first order (`jump.order`). Pure, unit-tested.
- `src/worker.ts`: listens to `agent.status.changed`, updates the status bar, runs the command.
  At start it reads the agents already waiting (`workspace.list` + `agents.list`). On each press it
  drops panes whose terminal is gone (`terminal.list`), then brings the pane's workspace, tab and
  pane forward with Orca's runtime `terminal.reveal`.
- Paired hosts: Orca sends no `agent.status.changed` events for them and the host API does not
  list them. Every 30 s the worker reads which paired hosts this Orca knows, from two places: the
  local runtime's `agent.list` (`hostScope.omittedHostIds`, as `runtime:<environment id>`) and
  the environments saved in Orca (its own `listEnvironments`). Those records hold pairing
  secrets, so only their ids are kept. While one source fails, the hosts known before stay. Every
  5 s it polls each host's `agent.list`; each poll replaces that host's entries. A host that fails
  is polled again with backoff (up to 2 min) and drops out of the line after 2 failed polls in a
  row; a host neither source names drops out at the next read. Hosts are polled apart from each
  other, and a press waits at most 250 ms, only for hosts whose panes it knows. Its panes are revealed with `terminal.reveal` and `executionHostId: "runtime:<id>"`, as
  Orca's CLI does; there is no host-call fallback for them.
- Paired panes in the Working and Idle lists: Jump asks the host again first, then
  reveals the pane the same way. A pane that is gone, a host that does not answer or a failed reveal
  says so; nothing on this machine is tried instead.
- Session types see a paired pane's workspace, repository and path (the part of its worktree id
  after `::`), from Orca's own names or else the host's `agent.list`.
- Paired panes can be answered from their card (see Answer from the panel for the checks). Not for
  them: Enter, the button grid, the closed row's buttons, auto-form and approve rules.
- `src/reveal.ts`: the runtime calls (tab reveal, paired hosts, remote agent lists). Host API 1.10 has no call that activates a tab: host
  `terminal.focus` (and `orca terminal switch`) focuses the pane inside its tab but leaves another
  workspace or tab on screen. So the worker loads Orca's own CLI RuntimeClient once at start
  (Orca internals, 1.4.301) and calls `terminal.show` then `terminal.reveal`. If that fails it
  falls back to host `workspace.open`, then host `terminal.focus`. Each step is logged.

## Shortcuts

| Key | macOS | Linux, Windows |
|---|---|---|
| Jump to the next agent (`next-key`) | `Cmd+Shift+U` or `Ctrl+Shift+U` | `Ctrl+Shift+U` (also `Super+Shift+U`) |
| Jump back (`back-key`) | `Cmd+Shift+Y` or `Ctrl+Shift+K` | `Ctrl+Shift+K` (also `Super+Shift+Y`) |
| Auto jump on or off (`toggle-auto-key`) | `Cmd+Shift+Alt+U` or `Ctrl+Shift+Alt+U` | `Ctrl+Shift+Alt+U` (also `Super+Shift+Alt+U`) |
| Auto-form on or off (`toggle-auto-form-key`) | `Cmd+Shift+Alt+F` or `Ctrl+Shift+Alt+F` | `Ctrl+Shift+Alt+F` (also `Super+Shift+Alt+F`) |

Every key can be changed or cleared in Orca Settings > Shortcuts (search "Next Agent"; the
plugin's page in Orca Settings > Plugins links there too). See "Changing a key" below.

Jump back is `Ctrl+Shift+K`, not `Ctrl+Shift+Y`: off macOS, Orca opens Plugins with `Ctrl+Shift+Y`.

`Shift+Alt+F` keeps the auto-form key next to the auto jump key (same modifiers, F for form). Orca
1.4.310 binds `Mod+Alt+F` and `Mod+Shift+F` but not `Mod+Alt+Shift+F`, and the manifest test
checks it lands on no other Next Agent chord.

The literal `Ctrl` keys are for a PC keyboard on a Mac, where the Windows key acts
as Cmd, and for any machine off macOS. The manifest spells the Mac keys `Cmd`, not `Mod`: Orca
reads `Mod` as Cmd on macOS and Ctrl elsewhere, and its validator rejects a manifest where two
keys land on the same chord on any platform (`Mod+Shift+U` next to `Ctrl+Shift+U` fails with
"duplicate keybinding: ctrl+shift+u"). Off macOS, `Cmd` is the Super (Windows) key, which the
desktop usually takes for itself. `src/manifest.test.ts` checks both keys per command and that no
two collide on any platform.

Hints name the key in use, one per platform. That covers the status
bar tooltips (bell, Auto, Form) and the "Jump to next" hover in the panel. With no change in
Orca, a hint names the default: `Cmd` on macOS, `Ctrl` on Linux and Windows. The literal `Ctrl` key
still works on a Mac; the hints just don't name it there. After a change in Orca Settings >
Shortcuts, the hint names the first key set there (`Mod` shown as `Cmd` on macOS, `Ctrl`
elsewhere), and a cleared key drops out of the hint. The worker reads it from Orca's file
(`src/keys.ts`, `src/keybindings-file.ts`) at start and on every change, and hands the names to the
panel (`keys.get`, `keys.changed`). Settings descriptions can't branch or read the file, so they
name both defaults: "Cmd+Shift+U (Mac) / Ctrl+Shift+U".

### Turning the shortcuts off

The `shortcuts` setting ("Keyboard shortcuts" in Orca Settings, under the plugin) is on by
default. Turn it off and the keys above do nothing. It changes at once, no reload. The palette
commands and the Auto and bell status bar items keep working, and the status bar tooltips and panel hovers stop naming the
keys.

Orca still takes the keys while the setting is off. They do not reach the terminal or other
apps. Orca gives a plugin no way to release its own keys at runtime:

- A keybinding's `when` takes only `global` or `workspace`; it can't read a setting.
- The host API has no call that adds, removes or changes a keybinding.
- A command handler gets only an abort signal, so it can't tell a key press from a palette pick.

So the keys run their own commands (`next-key`, `back-key`, `toggle-auto-key`, `toggle-auto-form-key`),
which return without doing anything when the setting is off. The palette commands (`next`,
`back`, `toggle-auto`, `toggle-auto-form`) carry no key. The palette lists all eight; the four marked
"shortcut" are the key ones.

To free a key for real, clear it in Orca Settings > Shortcuts (next section).

### Changing a key

Orca's own Settings > Shortcuts lists plugin commands next to Orca's, and can record a new key or
clear one for each of the four "(shortcut)" commands. The plugin adds no key settings of its own:
Orca already does this, and the host API has no call that changes a keybinding, so a plugin
setting could not move the key anyway.

Orca keeps the change in `~/.orca/keybindings.json` (Orca 1.4.310; older Orca kept it in its
`keybindings` setting), under `plugin:<plugin key>/<command id>`, in the `keybindings` section or
a per-platform section (`platforms.darwin`, `linux`, `win32`) that wins over it. The plugin key is
`<publisher>.<id>`: `local.next-agent` for a dev folder. An empty list clears the key:

```jsonc
{
  "version": 1,
  "keybindings": {},
  "platforms": {
    "darwin": {
      "plugin:local.next-agent/next-key": ["Mod+Alt+J"],
      "plugin:local.next-agent/toggle-auto-form-key": []
    }
  }
}
```

The worker only reads that file, for the hints. It can't learn its own plugin key, so it matches
any `plugin:<publisher>.next-agent/...` entry; if two installs set different keys for one command,
that hint falls back to the default and the log says why. Keys still in Orca's old `keybindings`
setting (from before the file) work in Orca, but the plugin can't read them, so their hints show
the defaults. Found in Orca 1.4.310's app bundle, not in Orca's docs.

### When a terminal pane has focus

Orca runs plugin shortcuts in a capture-phase key listener on the window, before the terminal
sees the key, and calls `preventDefault` on a match. Inside a focused terminal that happens only
under Orca's default terminal shortcut setting (`terminalShortcutPolicy: orca-first`). With
`terminal-first` the terminal gets the key, because plugin shortcuts are not marked as allowed in
terminals. Found in Orca 1.4.305's renderer bundle (the plugin keybinding matcher and the
`orca-first` / `terminal-first` check), not in Orca's docs.

- macOS: no system use of `Ctrl+Shift+U`; Orca takes it with the default setting. Orca only
  calls `preventDefault`, so the terminal's own key handler still runs. A plain shell gets nothing
  from it (Ctrl with Shift on a letter sends no control character); a program that turned on the
  kitty keyboard protocol may also receive the key.
- Linux: GTK and IBus use `Ctrl+Shift+U` to start Unicode input. When IBus handles it, Chromium
  hands Orca a "Process" key, which Orca's shortcut code skips, so the shortcut does not fire. Use
  the status bar item, or turn off IBus's Unicode hotkey. Not tried on a Linux machine.
- Windows: no system use known.

## Jump back

A jump notes the pane you were in, whatever runs there, and a "Back to <pane>" row shows above
Jump to next. The row, the `back-key` shortcut or the "jump back" palette command returns you to it;
again steps back through earlier jumps (the last 20, forgotten on a reload). Panes that closed are
passed over, and with nothing left the row is gone.

- Back only moves focus. It types nothing, so a half-written prompt stays as it was.
- Going back lets go of auto jump: answering that pane does not move you on. The next jump arms it again.
- Before each jump the worker reads which pane has focus from Orca's CLI (`src/focus.ts`), for 400 ms
  at most. Orca does not say this for a paired host, so there Back knows only panes a jump opened.
- Pure parts in `src/back.ts`; the jump log gets `event: "back"`.

## Jump order

The `jump.order` option (gear > Jumping > Order) says who goes first. The panel, the shortcut and
auto jump use the same order.

- `oldest` (Oldest first, the default): pinned agents, then agents that ask before finished turns,
  then the higher session type `priority`, then the longest wait.
- `quick` (Quick answers first): pins, finished turns last and session type `priority` work the
  same. Among equals, permission requests go first, then question forms, then free-text questions,
  oldest first inside each.

With `quick`, an agent that has waited `notify.afterMinutes` (10 by default) goes ahead of those
three groups, so nobody is left behind. It does not pass a pin or a higher `priority`. This limit
counts with notifications off too, and a session type's `notifyAfterMinutes` does not change it. Open
panels move the agent up when it crosses the limit.

The groups come from the tool call the agent announced: a pending `AskUserQuestion` is a form, any
other pending call is a permission request. An agent with no known call counts as free text: every
agent on a paired host, and an agent that was already asking when the plugin started. With
`pendingTool.enabled` off no call is known, so the order is the same as oldest first.

## Auto jump

Off by default. Turn it on or off with `Ctrl+Shift+Alt+U` (or `Cmd+Shift+Alt+U` on macOS), by clicking the "Auto" status
bar item, or with the `autoNext` switch in Orca Settings. The choice is saved and changes at once,
no reload. Turning auto jump off, from anywhere, also turns off auto-form; turning it
back on leaves auto-form off.

When it is on, each jump (by key, click or auto) arms the pane it brought forward. When that pane
goes from asking (`blocked` or `waiting`) to `working` and stays working for 1.5 s, the plugin
jumps to the next agent in line. That switch is the sign you answered it: the plugin API has no
keystroke or focused-pane event.

Auto jump moves on only from a pane you answered. When nothing is armed, a new waiting agent only
raises the badge.

Auto jump passes over an agent that started waiting under 5 seconds ago while an older one is in
line: such an agent often carries on by itself. When everyone in line is that fresh, it waits until
the first one has waited 5 seconds, then looks again. The shortcut, the panel button and a card's
Jump do not wait. The 5 seconds are fixed.

Auto jump does nothing when:

- the pane flips back to resting within 1.5 s (a flicker; it stays armed for your real answer);
- you moved to another workspace in the main window since the jump, or its terminal closed (it lets go of the pane);
- the pane was `done`, not asking (a message waking an idle agent is not an answer);
- no one else is waiting (it lets go; the log says so);
- the pane got no answer for 10 min.

Pop-out cards work too: Orca reports only the main window's focus, so the plugin does
not check the workspace when the timer fires. Known limit: clicking to another workspace in the
main window while you answer a pane in a pop-out still lets that pane go.

Within 3 s of the previous jump it waits out the rest of the 3 s, then jumps. Paired-host panes
work the same way; their state comes from the 5 s poll, so the jump can come up to about 5 s
after you answer. `src/auto.ts` holds these rules (pure, unit-tested); `src/worker.ts` holds the
armed pane and its timer.

## Pending tool call

Each panel card shows the tool call its agent is waiting to run, for example
`Bash git push --force`: as inline code on a closed card, as a code block on the open one (with
a muted "Wants to run" caption only when the agent's prompt shows under it). The worker hears it from Orca's
`agent.tool.before` hook and shows one call per terminal (it also keeps count of every open call, for the closed row's
buttons). The hook only observes: it always
passes the call on unchanged, at once, and never denies or edits one. The call leaves the row on
`agent.tool.after` for the same terminal (and the same call id when both have one), or when the
pane leaves the line for `working` (you answered it).

- Bash shows its command, Edit and Write the file path, any other tool its name and the start of
  its input as JSON. At most 80 characters. `src/pending.ts` holds the formatter and the map
  (pure, unit-tested).
- Only Claude Code waits on this hook; other agents report their calls after the fact, which is
  enough to show them.
- Agents on SSH or WSL hosts are not hooked (Orca does not run the hook for them yet), and
  paired-host rows never show a call: the hook only runs on this machine.
- `pendingTool.enabled: false` in the client config stops recording and drops what was shown.
- The hooks need no capability beyond `agent:read`, but adding them to `contributes.hooks` changes
  what the plugin asks for, so Orca asks to approve the plugin again on the next load.

## Answer from the panel

The open card of an agent on this machine has answer buttons and a reply box under what it asks.
A button types its text into that agent's terminal; the reply box types what you wrote and presses
Enter (an empty reply sends nothing). The panel sends `queue.answer` `{ key, text, enter }` (a
reply adds `as: "replied"` with `feed.enabled` on); the worker types it and answers what happened. This works for an agent in any
workspace: in the focused one it types with host `terminal.sendText` (capability `terminal:send`),
which reaches only that workspace, and elsewhere, or when that call fails, with the orca CLI. A
failed answer shows in the warning box at the top. On a permission request the panel shows
Approve and Deny (see below) and leaves out the answer buttons that type the same as them, so
with the defaults it shows Approve, Deny and "Yes, always".

The default buttons fit Claude Code's permission menu, read from a real prompt in Orca
("Do you want to proceed? ❯ 1. Yes / 2. Yes, and always allow access to /tmp from this project /
3. Yes, and switch to auto mode / 4. No · Esc to cancel"). The menu takes a digit alone, no Enter;
tried live with `orca terminal send`: "1" ran the command, Esc cancelled it.

| Button | Types | Enter |
|---|---|---|
| Yes | `1` | no |
| Yes, always | `2` (Claude's "Yes, and don't ask again" for this kind of call) | no |
| No | Esc (`\u001b`) | no |

No is Esc, not a digit, because Claude numbers No 3 or 4 depending on the menu. Other agents
(Codex, Gemini) number their menus differently: set `answers.buttons` for them.

- The worker types only into a local pane with a terminal id that is still in the queue (snoozed
  counts). Any other key answers "That agent no longer needs you"; a pane with no terminal id says
  to jump to it. `src/answer.ts` holds that check (pure, unit-tested).
- The pane stays in line after an answer. It leaves by itself when its agent reports `working`,
  the same as when you type in the terminal, so auto jump and the pending call behave as usual.
- Paired-host cards get the buttons and the reply box once the worker has read the
  pane's prompt (`preview.enabled` on). A press asks the host again and sends with `orca terminal send
  --environment` only if every check holds: the host answers now, the pane has the same state and
  `updatedAt` the panel showed, its terminal is looked up again, the rendered screen still ends in the
  same prompt, and its input box holds no unsent text. Any failed check refuses with a note and reads
  the prompt again. Each wait takes one answer; a send that failed is not repeated, since it may have
  arrived. `src/remoteanswer.ts` holds the checks (pure, unit-tested).
- `answers.enabled: false` hides the buttons and the box and the worker refuses `queue.answer`,
  except from Approve, Deny and replies sent with `feed.enabled` on; it also turns off Take recommended.
  `answers.reply: false` hides only the box.

### Answer from the closed row

Simple waits can be answered without opening the card. The button sits just left of Jump, and Jump
stays where it is.

- **Approve** shows on a permission request. It does what the open card's Approve does: same
  settings (`feed.enabled`, `allowTerminalSend`), same keys (`feed.approveAnswer`). Hover it to read
  the whole call. Deny stays in the open card.
- **Take recommended** ("Take rec." in a narrow sidebar) shows on a Claude Code question form where
  every question has exactly one "(Recommended)" option. The muted line shows the picks
  ("→ Postgres"), and hovering the button lists every question with its pick. A click closes the
  form with Esc, then types one message that says you clicked Take recommended, with the picks. It is
  your own click, so it works with auto-form off or in a dry run, does not count toward
  `autoForm.perHour`, and ignores `autoForm.allow`, `autoForm.denySessions`, `autoForm.activeHours` and
  the session type. It needs `answers.enabled` and `allowTerminalSend`.

The row keeps only Jump when:

- a question is multi-select, carries an approval tag, or contains one of `autoForm.denyWords`: the
  message is not a recorded form answer, so those forms are yours to answer in the terminal;
- more than one tool call is open in that terminal (a parallel call, a subagent's), so it is not
  certain which one the prompt is for;
- the call is a plan (`ExitPlanMode`): open the card and read it first;
- the pane is on a paired host, the plugin did not see the call (it started while the agent was
  already waiting), or `pendingTool.enabled` is off.

Every click is checked again when it lands: the pane must still wait on the very call the row showed,
and each call takes one Approve or Take recommended. A click within 0.7 s of the previous one is
refused, because the line moves up and a double click would land on the next agent. A refused click
types nothing and says why at the top of the panel. If the form closes but the message cannot be
typed, a notification says so. `src/rowanswer.ts` holds the checks (pure, unit-tested).

## Approve and deny rules (off by default)

Rules in the client config refuse or answer tool calls by themselves. `rules.enabled` is `false`
and `rules.list` is empty by default: the plugin approves nothing without a rule you wrote.

```json
"rules": {
  "enabled": true,
  "list": [
    { "action": "deny", "tool": "Bash", "match": "git push (.* )?(--force|-f)[ `]", "reason": "No force pushes; push a new branch instead." },
    { "action": "approve", "tool": "Bash", "match": "^Bash `npm test`$" },
    { "action": "approve", "agent": "claude", "tool": "Read", "answer": "Yes, always" }
  ]
}
```

- A rule takes a call when `tool` is the tool's exact name, `agent` (optional) is the hook's agent
  (`claude`, `codex`, ...), and `match` (optional, a JavaScript regular expression,
  case-sensitive) finds a match in the call's one-line summary. The summary is the one the panel
  shows ("wants to run: ..."), without its 80-character cap: Bash `<command>` with whitespace
  collapsed, "Edit <path>", "Write <path>", or "<Tool> <input as JSON>". Without `match` a rule
  takes every call of that tool.
- Anchor approve patterns with `^` and `$`: `npm test` alone also matches
  `npm test && rm -rf ~`.
- Deny wins: when a deny rule and an approve rule both take a call, the call is refused.
- A deny rule makes the `agent.tool.before` hook return `{ deny: reason }`, so the agent sees
  `reason` (default "Refused by a Next Agent rule (<tool> matching /<match>/)") and does not run
  the call. Only Claude Code waits on the hook. Other agents only report their calls, so Orca
  ignores the refusal and their calls run; deny rules cannot stop them.
- The hook cannot approve a call: the agent still asks you. So an approve rule remembers the call
  for its terminal, and when that same terminal goes `blocked` or `waiting` within 5 s, the worker
  types the answer button into it with host `terminal.sendText`: the `answers.buttons` entry
  labelled `answer`, or "Yes" (`1` with the default buttons). Once per call. A newer call on that
  terminal that no approve rule takes, the call finishing (`agent.tool.after`), or more than 5 s
  passing cancels it. A label no button has leaves the question for you (logged). The host call reaches
  only the focused workspace; when Orca does not take it, the question is left for you (logged).
- Never for paired-host panes: status events and the hook only come from this machine, and
  `src/answer.ts` refuses paired panes.
- The worker logs every refusal and every automatic answer (`rules: ...`), and the panel lists
  each automatic answer as "auto-approved: <call>" for a minute.
- A rule with a missing or bad field, an unknown key, or a `match` that is not a valid regular
  expression is reported by the config parser and skipped; the other rules stay.
- `src/rules.ts` holds the matching (pure, unit-tested).

## Approve, Deny and Resolved

These are part of the one list: a card is a permission request when its agent has a pending tool call or is
`blocked`; any other wait is a question.

- Approve and Deny show on the open card of a permission request, with
  `feed.enabled` on. Approve types `feed.approveAnswer` (default `1`, no Enter: Claude Code's Yes)
  and Deny types `feed.denyAnswer` (default Esc, no Enter: cancels any Claude Code menu), through
  the same `queue.answer` the answer buttons use, with `as: "approved" | "denied"`. They need
  `feed.enabled`, not `answers.enabled`.
- Approve also shows on the closed row (see Answer from the closed row). When the plugin
  knows which call it is for, Approve is refused once the pane waits on something else, and a call
  takes one Approve.
- Paired-host cards get them when they get the answer buttons, with the same checks (see Answer from
  the panel), and Jump only until then. Host `terminal.sendText` reaches no paired host,
  so these go out with `orca terminal send --environment`. A local pane with no terminal id gets no Approve or Deny either.
- Resolved (collapsed, near the bottom): when a blocked or waiting agent leaves the line, it moves
  to the top of "Resolved" with when and how: "approved / denied / replied in panel" (a panel
  button or reply sent for it in the last 2 minutes; Take recommended reads "replied in panel"), "terminal closed" (its terminal or workspace
  went away), "answered in the terminal" (its workspace was the focused one when it went on), or
  "agent went on by itself" (otherwise). Orca does not say who typed into a terminal, so the last
  two go by focus. The worker keeps the last `feed.historySize` (default 30) in memory; a restart
  clears them.
- Rules (see Approve and deny rules): a request an approve rule answered reads "auto-approved by
  a rule". A call a deny rule refused never waits on you, so it goes straight to "Resolved" as
  "denied by a rule". The "auto-approved: ..." notes the worker sends for a minute after an
  approve rule pressed its button also show in Resolved, until the history has that request.
- `feed.enabled: false` hides Approve, Deny and Resolved; permission cards get the answer buttons
  instead.
- `src/feed.ts` builds the items, moves the ones that left into the history, and picks how each
  was resolved (pure, unit-tested); the worker keeps the feed and posts `feed.changed` when it
  changes.

## Snooze and pin

The open card has a Snooze button (pause icon) and a Pin button (star icon, filled in accent
while pinned). A pinned card also shows a "★ pinned" badge. In the status bar, a pause
icon on the "Auto" item means auto jump is off.

- Snooze hides the agent from the line for `snooze.minutes` (default 10). A snoozed agent does
  not count in the badge, and the shortcut and auto jump skip it. It shows in the panel's
  collapsed "Snoozed" section with the time left and an Unsnooze button. The snooze ends early
  when the agent changes state: it went back to work by itself, or asked something new (its
  state or the time it entered that state changed).
- Pin puts the agent at the front of the line. Pinned agents go first, oldest first among them,
  then everyone else in the usual order. The pin ends when the agent leaves the line or you
  unpin it.

Snoozes and pins live in the worker's memory only: a worker restart (an Orca restart, a plugin
reload, or Orca restarting the worker after a file in the plugin folder changes) clears them.
`snooze.enabled` and `pin.enabled` in the config file hide the buttons and clear what is held.
`src/holds.ts` holds the rules (pure, unit-tested); `src/worker.ts` holds the state and the timer
that brings an agent back when its snooze runs out; the panel sends `queue.hold`.

## Wait-time stats

The worker records every wait: a pane entering the line until it leaves it (you answered it, its
terminal closed, its workspace or paired host went away), or until it moves to another resting
state (`waiting` to `done` ends one wait and starts the next). Each finished wait is
added to its day's totals.

- Waits go to the plugin's storage (`orca.storage`, capability `storage:own`) under one key per
  local day, `stats.<YYYY-MM-DD>`. A wait that crosses midnight counts on the day it ended.
- A day is stored as totals, not as a list, so its figures are right however many waits it holds: the
  count, the total and longest wait, the total per agent title, and how many waits of each session
  type fell in each duration bucket. Titles are cut at 100 characters, and a day keeps the 400 agents
  with the largest totals, so the top 3 is exact up to 400 agents a day. That keeps a day under Orca's
  limit of 262,144 bytes per stored value.
- Days stored by older builds, as a list of at most 500 waits, still read. A day that had already
  dropped waits stays short of them.
- Days older than `stats.days` (default 7, today included) are deleted after each write.
- Waits still open when the worker stops are not recorded.
- The "Today" part of the panel's collapsed More section shows the number of waits that ended today, the average
  and longest wait, and the 3 agents that waited longest in total. It reads storage itself and
  updates when today's key changes; just after midnight it shows yesterday until the next wait
  ends.
- "Last 7 days by type", folded under Today, is a table with one row per session type: waits, median,
  90% (9 in 10 waits were this long or shorter) and the share that ended within 1 minute. The median
  and the 90% figure come from the duration buckets and are within 2.2% of the true wait; waits under
  a second count as one second. The count and the 1 minute share are exact. Waits stored before
  session types were kept are in the "Unknown" row; a type since removed from config.json goes by its
  id. With `stats.days` under 7 it covers the days kept, and its name says so.
- `stats.enabled: false` in the client config stops recording and hides both parts; stored days
  stay until they expire.
- `src/stats.ts` holds the wait detection, day keys, the totals, expiry, the summary and the week by type (pure,
  unit-tested).
- Adding `storage:own` changes what the plugin asks for, so Orca asks to approve it again on the
  next load.

## Context and cache (off by default)

`agentStats.command` in config.json names a program (with arguments, run with no shell) that prints
the Agent Cards stats contract v1: a JSON array, one object per agent, with `handle` (its Orca
terminal handle), `contextLeftPct` and `cacheExpiresAt` (epoch seconds), and optionally `contextUsed`,
`contextWindow` and `compactWindow`. The full table is in orca-agent-cards `docs/CONTRACTS.md`.

- Needs you, Working and Idle rows then show "67% 42m": percent of the context window left, and time
  until the prompt cache goes cold ("cold" after). The tooltip and the hover card spell both out.
- Under 400 px wide, a Needs you row with figures drops the word for its state; the dot's color still shows it.
- The context turns amber at 15% left or less, counted to `compactWindow` when the source gives it;
  the cache turns amber in its last 10 minutes.
- An agent the source does not list shows nothing extra (often Codex, and every paired-host pane).
- The program runs every `agentStats.pollSeconds` (15), only while a panel is in view (or a session
  type has `coldAlert` on), one run at a time, and is stopped after `agentStats.timeoutSeconds` (20). When it fails, rows keep their last
  figures and a line under the lists says why. The line, jumps and answers never wait on it.
- `src/agentstats.ts` parses and joins (pure; a copy of Agent Cards' `contract.ts`), `src/orcacli.ts`
  runs the program. Figures travel in their own `agentStats.changed` event, so they never repost the line.

**Cache going cold** (off by default): turn on `coldAlert` for a session type (column A in
the grid) and an idle agent of that type gets one desktop notice when its prompt cache has
`agentStats.coldAlertMinutes` (10) left, with the panel open or closed. One notice per cache window: a
turn that warms the cache, or the cache going cold, arms it again. Working and asking agents get none
(asking ones have the long-wait notice), nor do agents whose cache never lasts longer than the limit.
`notify.quietHours` holds these back; `notify.enabled` does not. A worker restart forgets which panes
were already alerted. `src/coldalert.ts` holds the rule (pure).

## Session types

`categories` in config.json sorts panes into session types. Each row has an `id`, an optional
`label`, a `match` and the `controls` it changes. The first row that matches a pane wins; panes no
row matches get `categoryDefaults` (the `other` row), and every row starts from those defaults.

`match` lists globs (`*` is any run; everything else is literal, case-insensitive) under `titles`,
`workspaces`, `paths`, `projects`, `agents` and `hosts`, plus `dispatched: true` for panes started
by an orchestration task. A pane matches a row when any one list matches.

| Control | Default | What it does |
|---|---|---|
| `queue` | `true` | In the jump line and the panel's list. |
| `count` | `true` | Counted in the needs you, working and idle items. |
| `autoJump` | `true` | Auto jump may jump to it. |
| `autoForm` | `false` | Auto-form may answer its forms. |
| `notify` | `true` | Long-wait notifications. |
| `approveRules` | `true` | Approve rules may answer it (deny rules always apply). |
| `statusItem` | `false` | Counted in the Bots item. |
| `coldAlert` | `false` | A notice before an idle pane's prompt cache goes cold (see Context and cache). |
| `priority` | `0` | Ties in jump order: higher first. |
| `notifyAfterMinutes` | `null` | Overrides `notify.afterMinutes` for its panes. |

One row is built in: `bot` (titles `structured-agent-session-*`, or `dispatched`), out of the line
and the counts, with `statusItem` on. A config row with id `bot` adds its globs and controls to it,
and `enabled: false` turns it off. The needs you item's hover adds "+N hidden" for asking panes a
type keeps out of the line.

### The grid in settings

The Session types section draws the types as a grid: one row per type in match order, Everything
else (the `other` row, `categoryDefaults`) pinned last, and the eight on/off controls as columns
(Q in line, C counted, J auto jump, F auto-form, N notify, R approve rules, S own
status item, A cold cache alert). A cell the same as Everything else is faded; one the type changes is drawn in full.
A column whose global switch is off (auto jump, auto-form, notifications, approve rules)
is hatched with a note that it has no effect now. Auto jump on with In line off gets
a warning ring ("Needs In line").

Click a type to edit it: label, id, Enabled, one chip list per match field with an example to type
(`*-review`, `feature-*`, `~/work/*`), agents from a pick list, "Dispatched tasks only", priority
(-10 to 10) and notify after ("same as Notifications" or minutes). Up and down buttons reorder;
Add type, Duplicate and Delete (asks first) change the list. The built-in `bot` row can be switched
off or extended, never deleted; its built-in globs show as fixed chips. Everything else edits the
defaults.

Edits go to a draft. A bar at the bottom counts the unsaved changes and problems, with Discard and
Save; Save sends one `config.set` with `categories` and `categoryDefaults` (the `bot` row is saved as
what changed over the built-in). Back with unsaved changes asks first. "Who lands where" under the
grid lists the open panes with the type each lands in under the draft, and "was X" for panes the
draft moves, from the worker request `categories.preview` (it classifies, writes nothing). Pure
parts: `src/html/types-draft.ts` (draft, patch, problems) and `landings` in `src/categories.ts`.

The old `autoForm.workspaces` and `autoForm.blockWorkspaces` keys are read as two rows (blocked
first) and logged, so an old file keeps working. `src/categories.ts` holds the rules (pure,
unit-tested).

## Arrow row and button grid

Under Jump to next and Enter, top to bottom:

- **Arrow row**: four small buttons, ← ↑ ↓ →, that send the arrow keys' raw bytes (`ESC [D`, `ESC [A`,
  `ESC [B`, `ESC [C`).
- **Target line**: "Keys go to lead · PROJ-1" (pane title and workspace) when the buttons are on, with
  " (auto jump)" when auto jump chose the pane, or why they are off: "Jump to a pane first", "Focus
  moved to reviewer; jump or click back to enable". Right after a jump it reads "Jump to lead: checking
  that it has focus…" (or "Auto jump to lead: …") until a focus read names that pane, for at most
  400 ms. The line also shows when only Enter is on.
- **Button grid**: your own buttons from `panel.buttons`, 3x3 per page. More than 9 page with the
  side arrows (full-height tap zones), the dots under the grid, or Left/Right while the grid has
  focus. Arrows and dots hide with one page; the grid hides with no buttons.

**The gate.** Enter, the arrows and every grid button are on only while the pane your last jump
opened (any source: Jump to next, a card's Jump, the shortcut, auto jump) is the
focused terminal. Before any jump they are off. Click into another terminal and they turn off; jump
again, or click back into that pane, and they turn on. Presses always go to that pane. Clicking the
panel itself does not count as a focus move. The worker checks the gate again at each press and
refuses with a note, so a stale panel cannot type into the wrong pane. Each press also names the
terminal the panel showed; when a jump changed the target since the panel drew, the worker refuses
with "The target changed to X; check it and press again". A focus read that fails turns the gate off. `allowTerminalSend` false
and a paired-host pane refuse as for Enter. Each press logs `button: <label> -> <title>`,
`arrow: Up -> <title>` or the refusal.

How focus is read: Orca's plugin API names the focused workspace and its terminals but not the
focused pane, so the worker runs `orca terminal list --include-visual-layouts --json` (the same CLI
the Enter fallback uses; no new permission) and takes the focused workspace's active tab, then that
tab's active pane. It reads on each `workspace.changed`, right after each jump, at each press, and
every 1.5 s while a panel is visible after a jump. Limits: the floating terminal is never the
target, and with split tab groups the first group whose active pane is in the focused workspace wins.

**Button types** (`panel.buttons`, edited in the gear's Buttons section with draft, Apply and Discard):

| type | value | Enter after |
| --- | --- | --- |
| `key` | a combo: `Esc`, `Ctrl+C`, `Shift+Tab`, `Up`, `Enter`, `Tab`, `F5`, `Alt+B`... sent as raw bytes. Combos with no terminal code (`Cmd+...`, `Ctrl+Shift+C`, `Ctrl+1`) are refused, and the editor says why. The editor's Record button reads a key press. | never |
| `skill` | text such as `/ship `, typed into the input | `enter`, default false |
| `prompt` | free text, typed like an alias | `enter`, default true |

Each button also has a `label` (1 to 24 characters) and an optional `color` (`#rgb` or `#rrggbb`).
At most 63. Bad entries are left out, one problem each. A sample list:

```jsonc
"panel": {
  "buttons": [
    { "label": "Esc", "type": "key", "value": "Esc" },
    { "label": "Stop", "type": "key", "value": "Ctrl+C", "color": "#e5484d" },
    { "label": "Mode", "type": "key", "value": "Shift+Tab" },
    { "label": "Yes", "type": "key", "value": "1" },
    { "label": "Ship", "type": "skill", "value": "/ship " },
    { "label": "Review", "type": "skill", "value": "/code-review", "enter": true },
    { "label": "Go on", "type": "prompt", "value": "keep going" },
    { "label": "Tests", "type": "prompt", "value": "run the tests and fix what fails" },
    { "label": "Wrap up", "type": "prompt", "value": "/handoff-end", "enter": true }
  ]
}
```

`panel.show` switches each piece (all on by default; also in the gear's Panel section): `enter`,
`arrows`, `buttons` (the grid) and `target` (the line; it shows only with the arrows or the grid).

## Safety and timing knobs

| Key | Type | Default | What it does |
|---|---|---|---|
| `allowTerminalSend` | boolean | `true` | Master switch for typing into panes: answer buttons, the reply box, Approve and Deny, Take recommended, approve rules, and auto-form's Esc and message. `false`: each is refused with a note, and a delayed form is left for you. |
| `autoJump.debounceMs` | int, 200 to 10000 | `1500` | How long an answered pane must keep working before auto jump moves on. |
| `autoJump.cooldownMs` | int, 0 to 60000 | `3000` | No auto jump within this long of the previous one. |
| `autoJump.staleMinutes` | int, 1 to 240 | `10` | An armed pane no one answered for this long is let go. |
| `jump.duplicatePressMs` | int, 0 to 2000 | `400` | A second jump press inside this window is ignored. |
| `jump.order` | `"oldest"` or `"quick"` | `"oldest"` | `quick` puts permission requests first, then forms, then free-text questions (see Jump order). |
| `notify.quietHours` | `{ from: "HH:MM", to: "HH:MM" }` or `null` | `null` | No notifications inside this local window (it may run past midnight); a wait that comes due inside it notifies when it ends. |
| `autoForm.dryRun` | boolean | `false` | Auto-form checks and logs every form, even with its switch off, and answers nothing. A form it would answer is logged with `dryRun: true`, decision `left-for-mike`; forms that came in with the switch off have `switchOn: false` (see Dry run in Settings view). |
| `autoForm.activeHours` | `{ from, to }` or `null` | `null` | Auto-form answers only inside this local window. |
| `autoForm.perWorkspaceHour` | int 0 to 100, or `null` | `null` | A per-workspace hourly limit beside `autoForm.perHour`. |
| `categories`, `categoryDefaults` | see Session types | `[]`, the `other` row | Session types. |

The settings view lists these keys, plus a read-only Permissions group: each capability the
plugin holds and which switches gate it (`permissions.get`).

## Panel theme

`panel.theme` sets the panel's colours. `accentUsage` is `"sparse"` (the default: Jump buttons,
the Needs you header, waiting dots) or `"full"` (also the brand, waiting state labels, card labels, key hints, note and card borders, and button hovers).
`dark` and `light` each take `accent` plus optional `bg`, `surface`, `raise`, `line`,
`lineStrong`, `text` and `muted` as `#rrggbb`. A grey left out (or `null`) follows Orca's theme.
Only `accent` has a built-in default: `#7c5cff` dark, `#6941e0` light. Hover shades are mixed
from the accent. `src/html/theme.ts` holds the rules.

### Theme editor and saved themes

The gear's Theme section edits a draft; nothing changes until you press Apply.

- A strip of cards: the presets Default (fixed built-in greys), Follow Orca (every color null, so
  the greys come from Orca's theme) and Ember (orange `#ff4f00` accent, sparse), then your saved
  themes, and Import. Clicking a card loads it into the draft. The card in use has a dot; a
  `panel.theme` that matches no card shows as "Custom (not saved)". A file with a `panel.theme` and
  no `panel.themeName` works as it is: `panel.theme` is what the panel draws.
- Editor: a Dark / Light tab, the accent, Accent use (Sparse / Full), and the seven greys under
  "Advanced greys". Each color is a swatch plus a hex box; empty means built-in. A bad hex turns
  the row red and stays out of the draft. A changed color shows a reset back to the card's value.
- Live preview: a small panel drawn with the draft. "Whole panel" paints the real panel with the
  draft too, until you leave the gear; nothing is written.
- Bar: Discard, Save as (a name, 1 to 40 characters, not a preset's; an existing saved name is
  replaced) and Apply. Apply writes `panel.theme` and `panel.themeName` in one `config.set`.
- Copy JSON puts `{ name, accentUsage, dark, light }` on the clipboard (only set colors). Import
  takes the same shape, checks it with the config's own rules, shows the first problem, and loads
  it into the draft. Delete (saved themes only) asks first.
- Back with a draft nobody applied asks "Leave and drop them?".

| Key | Type | Default | What it does |
|---|---|---|---|
| `panel.themes` | array of `{ name, accentUsage?, dark?, light? }`, at most 30, names unique | `[]` | Themes kept by name. Colors left out are null. A bad theme is skipped and logged. |
| `panel.themeName` | string or `null` | `null` | Which preset or saved theme `panel.theme` came from. A label only; colors always come from `panel.theme`. |

Pure parts: `src/html/themes.ts` (presets, matching, import and export, the draft); the view is
`src/html/theme-editor.ts`, plugged in as `SECTION_BLOCKS.theme`.

## Update button

The worker checks `origin/main` 15 s after it starts and every 30 min after that (`git fetch` in
the plugin's own folder, found from `src/update.ts`'s path). When `BUILD` in `src/build.ts` there is
newer, you get one desktop notification and the header shows a button beside the gear:

- **Update 0.9.x**: the manifest still needs the same approval, so pressing fast-forwards the folder
  to the commit that was checked (`git merge --ff-only`) and runs `orca plugin dev reload`. Orca
  restarts the worker on the new files, and its first check sends "Next Agent updated to 0.9.x".
  It refuses when the folder isn't on `main` or has uncommitted changes.
- **0.9.x available**: the new manifest changes its `version`, adds capabilities, or changes the
  execution level, commands, keybindings, panels, status bar items, hooks or events. Orca wants a new
  approval for any of those, and after a merge it would stop the plugin until someone approves, so
  the button doesn't merge. Pressing it says what changed. Update by hand: `git pull`, then
  `orca plugin enable local.next-agent` prints the fingerprint to approve.

**Reload button**: the round arrow beside the gear, always shown. It checks `origin/main`
at once. A newer version goes the same way as the Update button, with the same refusals. With nothing
newer, or GitHub out of reach, it restarts the plugin on the files already here (`orca plugin dev reload`,
then `orca plugin restart`, since a reload alone leaves the worker running when no file changed).

**Releasing:** count up `BUILD` in `src/build.ts` with every release. Leave `orca-plugin.json`'s
`version` alone unless access, commands, shortcuts, panels or status bar items change, because Orca
asks for re-approval whenever that version changes (tested: the same code went pending under a new
manifest version and kept running under the old one). Settings and description changes don't need approval. The
check never passes `--approve`.

## Client config

`~/.orca-next-agent/config.json` (in your home folder) turns parts of the plugin on
and off. The worker
writes it with every default on first run, reads it at every start, and applies a change as soon
as you save it (no reload). Leave a key out to keep its default. A wrong type, a value outside its
allowed list, or an unknown key keeps the default for that key and is logged (`orca plugin logs
local.next-agent`); a broken file never stops the plugin.
`.orca-next-agent/config.example.jsonc` in this folder lists every option with its type, allowed values and
default.

| Key | Type | Default | What it does |
|---|---|---|---|
| `version` | `1` | `1` | Shape of the file, for later migrations. |
| `statusBar.needsYou` | boolean | `true` | Show the bell item (how many agents need you). |
| `statusBar.autoJump` | boolean | `true` | Show the "Auto" item. Auto jump itself keeps working. |
| `statusBar.working` | boolean | `true` | Show the activity item (how many agents are working). |
| `statusBar.idle` | boolean | `true` | Show the check item (how many agents finished and sit idle). |
| `panel.enabled` | boolean | `true` | Show the list in the sidebar panel. Orca cannot remove a panel at runtime, so when `false` the panel only says it is turned off, and the worker stops sending it rows. |
| `panel.groupBy` | `"none"`, `"workspace"` or `"project"` | `"workspace"` | Group the panel's list by workspace, by project, or not at all. The panel's Group by menu writes this key. |
| `panel.buttons` | array of `{ label, type, value, enter?, color? }`, at most 63 | `[]` | The button grid (see Arrow row and button grid). Bad entries are left out, one problem each. |
| `panel.show` | `{ enter, arrows, buttons, target, ticker }`, booleans | all `true` | Which pieces of the bar to draw. Enter off: Jump to next takes the whole row. `ticker`: the event ticker under the tabs. |
| `panel.layout` | `"top"` or `"bottom"` | `"top"` | Where the bar sits; `"bottom"` mirrors the panel (see Bar at the bottom). |
| `pendingTool.enabled` | boolean | `true` | Show the tool call each agent is waiting to run on its panel card (see Pending tool call). Off also hides Approve and Take recommended on closed rows. |
| `notify.enabled` | boolean | `true` | Send desktop notifications for long waits (see Notifications). |
| `notify.afterMinutes` | number, at least 1 | `10` | Minutes an agent waits before its notification. |
| `notify.onFirst` | boolean | `false` | Also notify when the line goes from empty to one agent. |
| `snooze.enabled` | boolean | `true` | Show the panel's Snooze buttons. `false` clears every snooze. |
| `snooze.minutes` | number, at least 1 | `10` | How many minutes a snooze lasts. |
| `pin.enabled` | boolean | `true` | Show the panel's Pin buttons. `false` clears every pin. |
| `preview.enabled` | boolean | `true` | Show the last lines of each waiting agent's terminal in the panel (see Terminal preview). |
| `preview.lines` | number, 1 to 60 | `12` | How many lines the preview shows with `preview.cleanup` off; with it on, the open card shows the full prompt, which always holds at least these lines (see Full prompt). Out of range is clamped and a fraction rounded (both logged). |
| `stats.enabled` | boolean | `true` | Count every wait and show "Today" and "Last 7 days by type" in the panel (see Wait-time stats). |
| `stats.days` | number, at least 1 | `7` | How many days of waits to keep, today included. |
| `agentStats.command` | array of strings | `[]` | Program and arguments that print context and cache figures (see Context and cache). Empty: none. |
| `agentStats.pollSeconds` | number, 5 to 600 | `15` | Seconds between reads while a panel is in view or cold alerts are on. |
| `agentStats.timeoutSeconds` | number, 1 to 120 | `20` | The program is stopped after this long. |
| `agentStats.coldAlertMinutes` | number, 1 to 55 | `10` | Cache left when an idle agent of a type with `coldAlert` on gets its notice. |
| `resume.enabled` | boolean | `true` | Keep agents whose terminal closed while they waited, with Resume and Dismiss in the panel (see Stalled agents). |
| `resume.keepMinutes` | number, at least 1 | `60` | Minutes a stalled agent stays in the panel. |
| `answers.enabled` | boolean | `true` | Show answer buttons (and the reply box) on the open card of a local agent (see Answer from the panel). Also gates Take recommended on closed form rows. |
| `answers.buttons` | array of `{ label: string; text: string; enter: boolean }` | Yes `1`, Yes, always `2`, No Esc, none with Enter | The buttons, in order. `text` is typed as is; `enter: true` presses Enter after it. Not an array, or one bad item, keeps the default list (logged). |
| `answers.reply` | boolean | `true` | Show a text box that types its text and presses Enter. |
| `rules.enabled` | boolean | `false` | Apply `rules.list` (see Approve and deny rules). |
| `rules.list` | array of `{ action: "approve" \| "deny"; agent?: string; tool: string; match?: string; reason?: string; answer?: string }` | `[]` | Approve and deny rules; deny wins. A bad rule or invalid `match` regex is logged and skipped. |
| `feed.enabled` | boolean | `true` | Show Approve and Deny on permission requests, and the Resolved section (see Approve, Deny and Resolved). `false`: neither, and the worker refuses those buttons. |
| `feed.historySize` | number, 0 to 200 | `30` | How many resolved requests the feed keeps, in worker memory. |
| `feed.approveAnswer` | `{ text: string; enter: boolean }` | `1`, no Enter | What Approve types (Claude Code's Yes). |
| `feed.denyAnswer` | `{ text: string; enter: boolean }` | Esc, no Enter | What Deny types (cancels any Claude Code menu). |
| `preview.cleanup` | boolean | `true` | Drop agent chrome from the preview; a finished turn shows the agent's last message (see Readable previews). |

More keys are described above: Session types, Safety and timing knobs (it also has
`autoForm.dryRun`, `autoForm.activeHours` and `autoForm.perWorkspaceHour`), Panel theme, and, for
`autoForm.allow` and `autoForm.denySessions`, Settings view. The rest of the `autoForm` block:

| Key | Type | Default | What it does |
|---|---|---|---|
| `autoForm.agents` | array of strings | `["claude"]` | Agents whose forms may be answered. |
| `autoForm.denyWords` | array of strings | the built-in words | A form with one of these words, or a common form of it, anywhere in it is left for you. A list here replaces the built-in one. Also keeps Take recommended off a form, with auto-form on or off. |
| `autoForm.delayMinutes` | number, at least 0 | `5` | Wait this long before answering, so you can answer first. After it, a form still open is cancelled with Esc and the picks are typed as one `[auto-form]` message. `0` refuses the form at once, with the picks as the reason. |
| `autoForm.perHour` | int, 0 to 100 | `10` | At most this many answers an hour across all panes. `0` never answers. |
| `autoForm.log.enabled` | boolean | `true` | Write the decision log (see Decisions tab). |
| `autoForm.log.path` | string | `~/.orca-next-agent/auto-form.jsonl` | Where the decision log goes. |

`includeDone`, `autoNext`, `shortcuts` and `autoForm` stay in Orca Settings; the file holds the rest.

The worker logs the path at start (`config: <path>`).
`src/config.ts` holds the shape, the defaults and the parser (pure, unit-tested);
`src/config-files.ts` reads, writes and watches the file. Panels read the config with `config.get`
and hear `config.changed`.

The file is outside the plugin folder on purpose. Orca hashes every file in the plugin folder
except `.git` (`orca plugin inspect .` changed from `1bc17b60…` to `c0236bcf…` when only a
`config.json` there changed), the approval fingerprint is bound to that hash, and an installed
plugin's worker re-hashes its folder at start and refuses to run on "content hash mismatch"
(Orca 1.4.308's bundle). No ignore file or files list excludes a file from the hash. A `config.json`
in `plugin/.orca-next-agent/` is not read. The worker watches the home folder
(`fs.watch`, 200 ms debounce, stopped in `deactivate`), so a save applies without a reload.

## Notifications

When an agent has waited `notify.afterMinutes` (10 by default), Orca shows a desktop notification
(host `notifications.show`, capability `notifications:show`). The title names the agent and its
state ("PROJ-1 is blocked"); the body says how long and where ("Waiting for you for 10 min in
my-app", or "in paired host DevServer"). It comes once per wait: a wait starts when a pane joins
the line and ends when it leaves, so a pane that changes from waiting to blocked keeps its wait,
and one that leaves and comes back starts a new one. With `notify.onFirst` on, the plugin also
notifies when the line goes from empty to one agent ("Now waiting for you in ..."); this can fire
at start when exactly one agent is already waiting. Done panes count only when `includeDone` is on.

`src/notify.ts` holds these rules (pure, unit-tested with a fake clock); `src/worker.ts` checks
after every change to the line and keeps one timer for the next pane due, cleared in `deactivate`.
Orca decides how the notification looks and whether the OS shows it; the worker logs `delivered`.

## Stalled agents

When the terminal of an agent in line disappears (closed tab, crash), the worker drops it from the
line as before, and with `resume.enabled` on it keeps the agent in the panel's "Stalled" warning box at the top
when Orca gave it a session id (`sessionId` on `agent.status.changed`, host API 1.8, or on
`agents.list`). Each entry shows how long ago it was lost, a Resume button and a Dismiss button.
Resume calls host `agent.resume` with the workspace, the agent kind and the session id; it needs
the `agent:launch` capability ("Start and resume agents in your workspaces"). When Orca answers
`started: false`, the panel says the agent already runs in another pane. Either way the entry goes.

Status events do not name the agent kind, so when a pane joins the line without one the worker
asks `agents.list` for its workspace once. An agent whose kind Orca never named, or one
`agent.resume` does not take, gets Dismiss only. Stalled agents are not in the jump line and do
not count in the badge. They leave after `resume.keepMinutes` (60 by default), when a status event
names their session again, or on Resume or Dismiss. The worker notices closed terminals on a
press and on every 5 s poll.

`src/stalled.ts` holds these rules (pure, unit-tested); `src/worker.ts` makes the calls and
answers the panel's `stalled.get`, `stalled.resume` and `stalled.dismiss`, and posts
`stalled.changed`.

## Jump log

Every jump writes one JSON line to `~/.orca-next-agent/jumps.jsonl` (next to config.json):
`{ts, source, event, from, to, title, state, waitedMs, sessionType, queue}`. `waitedMs` is how long the
agent had waited and `sessionType` the id of its session type; a Back to a pane that is not in line
has neither. `source` says what asked for it: `key`
(the shortcut), `palette` (the `next` command, which the palette and the needs-you status bar item
share), `panel-next` (the panel's Jump to next), `panel-jump` (a card's Jump) or `auto`. A Back is
`event: "back"`, with source `key`, `palette` or `panel-back`. A second
"jump to next" press within 400 ms of the last one, from any source, is ignored and written as
`event: "duplicate"` with `afterMs` and the `previous` source; a card's Jump and auto jumps never
count as duplicates. A "jump to next" press less than 1 s after an auto jump landed (or
while that jump landed) is ignored the same way, with `previous` `auto`: the auto jump
already showed who is next, and the press would move past it. Turning auto jump or auto-form on or off also
writes a line, `{ts, event: "toggle", feature: "auto-jump" | "auto-form", on, source}`, with `source`
`key`, `palette` (the palette or the status bar item; Orca runs the same command for both and does
not say which), `settings` (the switch in Orca Settings or the panel) or `auto-off` (turned off
because auto jump was turned off). Lines from 0.9.31 and older may also hold `source` or `previous`
`idle`, and the toggle features `idle-pickup` and `pause-all`.

Every wait that ends writes `{ts, event: "wait", key, state, sessionType, waitedMs, how}`, also with
`stats.enabled` off. `key` is the pane, as `to` in a jump line. `how` is what the Resolved list
says, or that nothing says:

| `how` | Means |
|---|---|
| `approved`, `denied`, `replied` | Approve, Deny or a reply from the panel in the last 2 minutes; Take recommended counts as `replied` |
| `rule-approved` | an approve rule answered it |
| `auto-form` | delayed auto-form cancelled its form |
| `terminal` | it left while its workspace was the focused one |
| `self` | it left while you were in another workspace |
| `closed` | its terminal closed or its workspace was removed |
| `state-changed` | the pane went straight on to another wait (such as `blocked` to `waiting`) |
| `unknown` | nothing says: it is on a paired host and the panel did not answer it, its host went away, or finished turns stopped being counted |

A press in the panel that acts on an agent, a file or the plugin, and has no jump or toggle line,
writes `{ts, event: "action", name}`: the name only, never the pane, the text or the key. Names:
`approve`, `deny`, `reply`, `take` (Take recommended), `answer` (an answer button, or a reply with
`feed.enabled` off), `enter`, `button` (the grid), `arrow`, `snooze`, `unsnooze`, `pin`, `unpin`,
`pane-jump` (a Working or Idle row), `refresh-preview`, `resume`, `dismiss-stalled`, `open-file`,
`settings` (a write to config.json) and `update` (the Update and Reload buttons). A press that was
refused is written too.

The file rolls over to `jumps.jsonl.1` at 1 MB. About 300 waits and 270 jumps a day make 600 to 800
lines, around 120 KB, so the two files together hold one to two weeks. `orca plugin logs` also gets a
`jump: <source> <from> -> <to>` line and a `Jumped to <title> (<state>) via <source>` line, but keeps
only about 200 lines.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca (asks for approval); Ctrl-C unloads it
```

Settings (Orca Settings, under the plugin): `includeDone`, `autoNext`, `shortcuts`,
`autoForm`. Everything else: `~/.orca-next-agent/config.json` (see Client config).

### Typings and the approval

Keep `.orca/` (typings from `orca plugin types`) out of this folder. `orca plugin dev load` writes
typings into `plugin/.orca/` after it hashes the folder for the approval. The worker then fails its
integrity check ("content hash mismatch") and Orca marks it errored. To fix it, move `plugin/.orca/`
out of the folder, then:

```sh
orca plugin enable local.next-agent --approve <fingerprint>
orca plugin restart local.next-agent
```

Don't run `dev load` again while the plugin is loaded. To get typings for `tsc`, run
`orca plugin types` and move them out again before Orca reloads.

### Plugin page images

`images/` holds what the plugin page in Orca shows (Settings > Plugins > Next Agent). The manifest
names each file: `icon`, `cover` and `screenshots` in `orca-plugin.json`, each screenshot with
`alt`, `caption` and `theme`. A test in `src/manifest.test.ts` fails when a named file is missing.

| File | Size | Orca's limit |
|---|---|---|
| `icon.png` | 256×256 | square, at least 128 px, at most 256 KB |
| `cover.png` | 1600×1000 | at least 800×500, at most 1 MB |
| `screenshot-01-queue.png` … `screenshot-06-settings.png` | 2560×1600 | at most 6, each at least 1280×800 and at most 1.5 MB, 8 MB together |

The images use demo data only: no real workspace or session names, because the repo is public.
Screenshots 01 to 05 use the dark theme, 06 the light theme.

They are drawn from the real panel code, not from a live Orca (`orca plugin shot` would show your
own sessions). To render them again after the panel changes:

1. Bundle the panel, from this folder:
   `bun build src/html/panel.ts --format=iife --outfile=../tools/page-images/panel.js`. It must be
   an IIFE, because module scripts do not load from `file://`.
2. Render: `python3 ../tools/page-images/gen.py <out dir>` for all images, or name some:
   `python3 ../tools/page-images/gen.py <out dir> cover 03-decisions`. It needs Google Chrome and
   macOS `sips`. `frame.html` supplies the demo sessions and a stand-in `window.orca`; `gen.py`
   holds the headlines and draws 400 px wide panels on a 1280×800 page at
   `--force-device-scale-factor=2`.
3. Copy the PNG files to `images/`, then run `orca plugin validate .` and `orca plugin test .`.

The harness lives in `tools/page-images/`, outside the plugin folder, so it stays out of the
plugin's content hash.

Image files count toward the folder's content hash, like every file here.
