# Changelog

Newest first. From 0.9.21 the version is `BUILD` in `plugin/src/build.ts`; before that it was the
`version` in `plugin/orca-plugin.json`. How things work today is in [plugin/README.md](plugin/README.md).

## Unreleased

No manifest change, so no new approval.

### Changed

- The Auto and Form switches read "Auto on" or "Auto off" and "Form on" or "Form off". A line under them
  says what Auto does now. The Idle head's tooltip and the Idle status bar tooltip say that Idle is a list
  of finished agents and that auto jump never jumps to them.
- The target line reads "Keys go to <pane> · <workspace>", with "(auto jump)" after an auto jump, and
  shows when only Enter is on. Right after a jump it reads "Jump to <pane>: checking that it has focus…"
  in place of "Focus moved to <old pane>".
- Decisions: an entry names the pane (tab title) with the repo, workspace, session type and agent, and
  says what happened as a sentence: "Left for you: auto-form is off for this session type (other)" in
  place of "LEFT FOR MIKE" and "session type other has autoForm off". New lines in `auto-form.jsonl`
  carry `title`, `project` and `type`; older lines still read. Auto-form events name the pane too.

### Fixed

- Enter, the arrows and the grid buttons name the terminal the panel showed. When a jump changed the
  target between the panel's draw and the press, the worker refuses ("The target changed to X; check it
  and press again"). Before, the press went to the new pane while the panel named the old one.
- A focus read that fails turns Enter, the arrows and the grid off. Before, the pane the last good read
  named still counted.
- A pane whose agent ended while its terminal stayed open leaves Working and Idle. Before, it stayed
  under Idle until the terminal closed. The worker asks `agents.list` every 30 s and on a pane jump.
- A Working or Idle pane on a paired host that stopped answering is marked "not confirmed".

## 0.9.32 (2026-12-23)

The manifest version is now 0.9.32, so Orca asks for approval again: a command and two Orca settings
were removed.

Going back to 0.9.31: it cannot read days stored in the new stats format, so the wait-time stats for
those days start over.

### Added

- Jump order: `jump.order` set to `quick` puts permission requests first, then forms, then free-text
  questions. An agent that has waited `notify.afterMinutes` goes ahead of them. Oldest first stays the
  default.
- The auto-form dry run (`autoForm.dryRun`) also works with auto-form off. It checks and logs every form
  and answers none, so you can see what auto-form would do before you turn it on.
- Answer from the closed row: Approve on a permission request, and Take recommended on a Claude Code form
  where every question has one recommended option. Both answer only the call the row shows.
- "Last 7 days by type" in the panel's More section: waits, median, 90% and the share within 1 minute, per
  session type.
- The jump log (`jumps.jsonl`) also records how long each jump's agent had waited, how each wait ended,
  and each panel action by name only.

### Changed

- Auto jump passes over an agent that started waiting under 5 seconds ago while an older one is in line.
  When everyone is that new, it waits until the first has waited 5 seconds.
- Wait-time stats are stored as totals per day, not as a list of at most 500 waits, so a busy day counts
  every wait. Days stored by older builds still read.

### Fixed

- Turning the dry run on now also stops a form that auto-form was already waiting to answer.
- Panel answers (Approve, Deny, answer buttons and replies) reach agents in any workspace, not only the
  focused one. They are checked again right before the text is sent, and a send that may have arrived is
  not repeated.
- Auto-form types its message once, even when the send is slow and a late state event comes in.
- Turning auto-form off after it closed a form, but before it typed the picks, shows a notice.
- A jump from the Working or Idle list cancels a pending auto jump.

### Removed

- **Pause all**: the `pauseAll` switch, the "Pause all" palette command and the amber "Paused" state. If
  you had it on when you updated, that pause is gone: auto jump, auto-form and approve rules follow their
  own switches again (`autoNext`, `autoForm`, `rules.enabled`). To stop them, turn auto jump off (that
  also turns auto-form off), and set `rules.enabled` to `false` for approve rules.
- **When idle** (idle pickup): the `autoJumpWhenIdle` switch, the panel's Idle switch,
  `autoJump.idleQuietSeconds`, `autoJump.idleCooldownSeconds` and the session type control `idlePickup`.
  Auto jump now moves on only from a pane you answered.
- **`feed.defaultTab`**: it did nothing since 0.6.0.

An older config.json that still holds these keys loads as before: they are ignored without a log line,
and every other setting and session type stays. You can delete them.

## 0.9.31 (2026-12-23)

- Jump back: a "Back to <pane>" row, a shortcut (`Cmd+Shift+Y` on macOS, `Ctrl+Shift+K` everywhere) and a
  palette command return to the pane a jump left, one step per press.
- The manifest version moves from 0.9.20 to 0.9.31, so Orca asks for approval again.

## 0.9.30 (2026-12-22)

- With `autoForm.denySessions` set, only the session name from the stats program clears a pane. A title
  can only deny.

## 0.9.29 (2026-12-22)

- `autoForm.denySessions` names sessions whose forms always go to you, checked before every other rule.

## 0.9.28 (2026-12-22)

- Answer a paired host's agent from its card. The plugin asks that host again before it sends.

## 0.9.27 (2026-12-22)

- `autoForm.allow` names the question headers auto-form may answer.
- The Decisions tab counts why forms were left for you.

## 0.9.26 (2026-12-22)

- One notice before an idle agent's prompt cache goes cold, per session type (`coldAlert`), off by
  default.

## 0.9.25 (2026-12-22)

- Context and prompt cache left on Needs you, Working and Idle rows, from a stats program named in
  `agentStats.command`.

## 0.9.24 (2026-12-22)

- Reload button in the panel header: takes a newer version from GitHub when there is one, then restarts
  the plugin.

## 0.9.23 (2026-12-22)

- A provider mark (Claude, Codex, Antigravity, Gemini, else a letter) before each agent's title.

## 0.9.22 (2026-12-22)

- Paired hosts join the Working and Idle lists (with Jump), session types and idle pickup.
- Hosts saved in Orca are found too, not only the ones the runtime names.
- One small line per paired host with its last answer. Hosts show by their saved name.

## 0.9.21 (2026-12-19)

- The plugin checks GitHub for a newer version, sends one desktop notice and shows an Update button in
  the panel header.
- Releases count up `BUILD` in `plugin/src/build.ts`. The manifest stays at 0.9.20, because Orca asks for
  approval again whenever its version changes.

## 0.9.20 (2026-12-17)

- The bottom layout keeps the bar's own rows in their usual order; only the list mirrors.

## 0.9.19 (2026-12-17)

- Live event feed: an Events tab, and a ticker on Queue (`panel.show.ticker`), for jumps, toggles,
  auto-form decisions, rules and resolved requests.
- The jump log also records idle pickup toggles, and Pause all changed in Orca Settings or the panel.

## 0.9.18 (2026-12-17)

- Queue and Decisions tabs. Decisions lists the auto-form decision log, newest first, with filter chips.

## 0.9.17 (2026-12-17)

- Optional layout with the bar at the bottom (`panel.layout`).

## 0.9.16 (2026-12-16)

- Agent rows look like raised cards that sink when pressed.

## 0.9.15 (2026-12-16)

- Turning auto jump off also turns idle pickup and auto-form off.
- Idle and Form switches beside Auto in the panel.

## 0.9.14 (2026-12-16)

- Enter stays on after a jump that landed on a terminal with the same title.

## 0.9.13 (2026-12-16)

- A jump to an orphaned terminal counts as failed, and then tries the one live terminal with the same
  title.
- A jump from the Working or Idle list drops closed terminals first.
- The pane is revealed again 700 ms after a local jump, unless a newer jump came first.

## 0.9.12 (2026-12-14)

- Arrow row, target line and your own button grid (`panel.buttons`), with an editor in the settings and
  `panel.show` to hide each piece.
- Enter, the arrows and the grid are on only while the last jump's pane has focus.
- The panel's brand reads "Orca Next Agent".

## 0.9.11 (2026-12-14)

- Enter button: presses Enter in the last jump's pane. The bar has three rows.

## 0.9.10 (2026-12-14)

- The bar has two rows: brand and gear, then the badge, Auto and Jump to next.

## 0.9.9 (2026-12-14)

- A "jump to next" press that races an auto jump is ignored, so it no longer moves past the agent that
  was just shown. Auto jump can no longer jump twice.
- Each "Jumped to" log line names its source.

## 0.9.8 (2026-12-14)

Includes the work numbered 0.9.6, which has no commit of its own.

- Session types are edited in a grid, as a draft you save, with a preview of where each open pane lands.
- The built-in deny words are generic. Words for your own tools go in `autoForm.denyWords`.

## 0.9.7 (2026-12-14)

- Theme editor with presets, a live preview, saved themes (`panel.themes`, `panel.themeName`), and JSON
  import and export.

## 0.9.5 (2026-12-14)

- One schema draws the settings view: defaults and ranges on each row, errors under the row, reset, and a
  search box.

## 0.9.4 (2026-12-14)

- Session types (`categories`, `categoryDefaults`) decide per kind of pane what the plugin may do. They
  replace `autoForm.workspaces` and `autoForm.blockWorkspaces`, which are still read.
- Bots count in the status bar.
- Pause all: one switch stops everything automatic.
- Safety and timing options: `allowTerminalSend`, `autoJump.*`, `jump.duplicatePressMs`,
  `notify.quietHours`, `autoForm.dryRun`, `autoForm.activeHours`, `autoForm.perWorkspaceHour`.
- Panel theme (`panel.theme`) and a read-only Permissions list.
- The settings view opens config and log files through a hard link in the focused workspace.

## 0.9.3 (2026-12-14)

- The panel's greys follow Orca's theme.

## 0.9.2 (2026-12-14)

- New panel colors, with the accent used sparingly.

## 0.9.1 (2026-12-14)

- Shorter status bar hovers that name no panes.
- Clicking Working or Idle opens the panel at that section.

## 0.9.0 (2026-12-14)

- The HTML panel replaces the components panel: one-line rows, Working and Idle lists, hover cards,
  keyboard moves, and a settings view behind a gear.

## 0.8.4 (2026-12-14)

- Every shortcut can be changed in Orca Settings > Shortcuts, and the hints follow.
- Auto-form gets a shortcut: `Cmd+Shift+Alt+F` or `Ctrl+Shift+Alt+F`.

## 0.8.3 (2026-12-14)

- Panel cards start closed, with one-line rows.

## 0.8.2 (2026-12-14)

- Shortcut hints name the keys of your platform.

## 0.8.1 (2026-12-14)

- "Next Agent (HTML preview)": an HTML panel beside the components panel, with Working and Idle rows.

## 0.8.0 (2026-12-14)

- Status bar items led by icons: the counts first, then the Auto and Form toggles. The Working hover
  splits the count by provider.

## 0.7.2 (2026-12-14)

- Auto-form waits first (`autoForm.delayMinutes`, 5 by default), then cancels the form with Esc and types
  one `[auto-form]` message with the picks.
- Decision log (`autoForm.log`), with one notice the first time auto-form is on.

## 0.7.1 (2026-12-14)

- When idle: auto jump also picks up a new waiting agent when you look idle. Off by default.
- The jump log records auto jump and auto-form toggles.

## 0.7.0 (2026-12-14)

- Auto-form answers forms where every question has one Recommended option. Off by default.
- Separate status bar items for Auto, needs you, working and idle (`statusBar.working`,
  `statusBar.idle`).
- Jump log in `~/.orca-next-agent/jumps.jsonl`. A second press within 400 ms is ignored.
- Tighter panel cards with a larger Jump.

## 0.6.1 (2026-12-14)

- Auto jump works from popped-out cards.

## 0.6.0 (2026-12-14)

- The panel is one list of compact cards with the controls on top. The Feed and Line tabs are gone, and
  `feed.defaultTab` does nothing.
- The open card shows the agent's whole last message.
- Pin uses a star icon; the Auto status bar item uses play and stop.

## 0.5.14 (2026-12-13)

- Tests type-check again. No change in behavior.

## 0.5.13 (2026-12-13)

- Approval feed: Approve and Deny on permission requests, and a Resolved list (`feed.*`), in a Feed tab
  beside the Line tab.

## 0.5.12 (2026-12-13)

- Approve and deny rules for tool calls (`rules.*`). Off by default.

## 0.5.11 (2026-12-13)

- Answer buttons and a reply box on each local agent's card (`answers.*`). Adds the `terminal:send`
  capability.

## 0.5.10 (2026-12-13)

- Previews show the agent's message without Claude Code's screen frame (`preview.cleanup`).

## 0.5.9 (2026-12-13)

- The panel groups the line by workspace or project (`panel.groupBy`).

## 0.5.8 (2026-12-13)

- Resume an agent whose terminal closed while it waited (`resume.*`). Adds the `agent:launch` capability.

## 0.5.7 (2026-12-13)

- Wait-time stats, with today's numbers in the panel (`stats.*`). Adds the `storage:own` capability.

## 0.5.6 (2026-12-13)

- Panel cards show the last lines of each waiting agent's terminal (`preview.*`), paired hosts included.
  Adds the `terminal:read` capability.

## 0.5.5 (2026-12-13)

- Snooze an agent out of the line, or pin it to the front (`snooze.*`, `pin.enabled`).

## 0.5.4 (2026-12-13)

- README fix: the config table is in one piece again.

## 0.5.3 (2026-12-13)

- Desktop notification when an agent has waited too long (`notify.*`). Adds the `notifications:show`
  capability.

## 0.5.2 (2026-12-13)

- Panel rows show the tool call each agent wants to run (`pendingTool.enabled`).

## 0.5.1 (2026-12-13)

- The config file moves from the plugin folder to `~/.orca-next-agent/config.json`, so an edit never
  changes the plugin's approved files. The old file is not read.

## 0.5.0 (2026-12-13)

- Config file that turns the status bar items and the panel on and off, applied when you save it.

## 0.4.0 (2026-12-13)

- Sidebar panel: everyone in line with their wait time, click to jump, and the auto jump switch.

## 0.3.3 (2026-12-13)

- Fix: auto jump no longer lets go of the pane right after the jump.

## 0.3.2 (2026-12-11)

- The `shortcuts` setting turns the keys off.

## 0.3.1 (2026-12-11)

- `Ctrl+Shift+U` and `Ctrl+Shift+Alt+U` work on every platform, beside the `Cmd` keys on macOS.

## 0.3.0 (2026-12-11)

- Auto jump after you answer, with a toggle key, a status bar item and a setting. Off by default.

## 0.2.2 (2026-12-11)

- Agents on paired Orca hosts count and can be jumped to.

## 0.2.1 (2026-12-09)

- A jump brings the pane's workspace and tab forward, through Orca's runtime `terminal.reveal`.

## 0.2.0 (2026-12-09)

- Agents already waiting at start are in the line. Asking agents go first, oldest first.

## 0.1.0 (2026-12-09)

- First version: a shortcut and a status bar count. The repo also held a trial script that read Orca's
  private status database; it has since been removed.
