# orca-next-agent

Two trials of one idea: a key that jumps Orca to the next agent pane that needs you.
Trial status (2026-11-10): the plugin is loaded in Orca as a development folder and running.
The script is not bound to anything.

| | `plugin/` | `script/next-agent` |
|---|---|---|
| Source of status | Orca's `agent.status.changed` events (supported API) | Orca's private `last-status.db` (can break on an update) |
| Shortcut | Built in: `Ctrl+Shift+U` everywhere, also `Cmd+Shift+U` on macOS (since 0.3.1), plus a status bar counter; the `shortcuts` setting turns the keys off (since 0.3.2); change or clear any key in Orca Settings > Shortcuts (hints follow since 0.8.4) | Bind it yourself (macOS Shortcuts, "Run Shell Script") |
| Pane focus | runtime `terminal.reveal` (workspace, tab, pane; since 0.2.1), else `workspace.open` + host `terminal.focus` | `orca terminal switch` (focuses the pane, does not bring its tab forward) |
| Sees agents already waiting at start | Yes (`agents.list` at start, since 0.2.0) | Yes |
| Agents on paired Orca hosts | Yes: polled every 5 s, same badge, revealed with the host id (since 0.2.2); in the Working and Idle lists, session types and idle pickup, with a status line per host (since 0.9.22) | No |
| Auto jump after you answer | Yes, off by default; `Ctrl+Shift+Alt+U` (or `Cmd+Shift+Alt+U` on macOS) or the status bar item toggles it (since 0.3.0) | No |
| Sidebar panel | Yes: everyone in line with wait time, click to jump, auto jump switch (since 0.4.0); one list of compact cards with state badges, one card open at a time, controls in a bar at the top (since 0.6.0); an HTML panel with one-line rows, working and idle lists, hover cards, keyboard moves and a settings view (since 0.9.0) | No |
| Pending tool call | Yes: each panel card shows what its agent wants to run ("Bash `git push --force`"), from the `agent.tool.before` hook; not for SSH/WSL agents | No |
| Wait-time stats | Yes: every wait is stored for 7 days; a collapsed "Today" panel section shows the count, average and longest wait, and the 3 agents that waited longest | No |
| Panel groups | Yes: by workspace (default) or project, a count per group, oldest group first; a menu in the panel saves the choice to the config file (since 0.5.9) | No |
| Client config file | Yes: `~/.orca-next-agent/config.json` turns the status bar items and the panel on and off, applied on save (since 0.5.0; in the home folder since 0.5.1) | No |
| Desktop notifications | Yes: once per wait after an agent has waited 10 min (`notify.afterMinutes`), optionally when the line goes from empty to one (since 0.5.3) | No |
| Snooze and pin | Yes: panel buttons snooze an agent out of the line for `snooze.minutes` (default 10) or pin it to the front; kept in memory only (since 0.5.5) | No |
| Terminal preview in the panel | Yes: the last lines of each waiting agent's terminal under its card, paired hosts included, with a refresh button; `preview.enabled` and `preview.lines` in the config (since 0.5.6) | No |
| Resume a lost agent | Yes: an agent whose terminal closed while it waited stays in the panel's Stalled section for 60 min (`resume.keepMinutes`) with Resume (host `agent.resume`) and Dismiss (since 0.5.8) | No |
| Readable previews | Yes: the preview drops Claude Code's input box, status and footer lines, spinners and key hints, and a finished turn shows the agent's last message, marked "finished"; `preview.cleanup` in the config (since 0.5.10) | No |
| Answer from the panel | Yes: Yes / Yes, always / No buttons and a reply box on each local agent's card type into its terminal (`answers.*` in the config); not for paired-host agents (since 0.5.11) | No |
| Approve and deny rules | Yes, off by default: `rules.list` in the config refuses matching tool calls (Claude Code only) and presses Yes when a matching call's pane asks; the panel shows each "auto-approved: ..." (since 0.5.12) | No |
| Approval feed | Yes: permission requests get Approve and Deny, and a collapsed "Resolved" list says how each request ended (`feed.*` in the config); paired hosts get Jump only (since 0.5.13; a Feed tab until 0.6.0, part of the one list since) | No |
| Full prompt | Yes: the open card shows the agent's whole last message (up to 200 lines), with Show all for long ones (since 0.6.0) | No |
| Setup | `orca plugin dev watch plugin` (approval prompt) | none |

## Trial

Script, list only (switches nothing):

```sh
script/next-agent --list            # every waiting pane, finished turns included
script/next-agent --list --no-done  # only blocked or waiting agents
script/next-agent [--no-done]       # switch to the next one; repeat to cycle
```

Plugin: `orca plugin dev watch plugin`, approve the access it lists, then press `Ctrl+Shift+U` (or `Cmd+Shift+U` on macOS).

## Open questions for the trial

1. ~~Does `orca terminal switch` focus the exact split pane, or only bring its tab forward?~~ It
   focuses the pane inside its tab and does not bring the workspace or tab forward (1.4.301).
2. ~~Is the plugin event's `terminalId` the same handle the CLI takes?~~ Yes: events carry `term_...`.
3. Is "done" (turn ended) useful, or just noise from idle roles? Today 8 of 8 waiting panes were
   done-state roles.
4. Can a trusted worker run `orca` through `child_process`? If not, the plugin only opens the
   workspace.

## Gotcha: `.orca/` breaks the approval

`orca plugin dev load` writes typings into `plugin/.orca/` *after* it hashes the folder for the
approval. The worker then fails its integrity check ("content hash mismatch") and Orca marks it
errored. Fix: move `plugin/.orca/` out of the folder, then `orca plugin enable local.next-agent
--approve <fingerprint>` and `orca plugin restart local.next-agent`. Don't re-run `dev load` while
the plugin is loaded; to get typings for `tsc`, run `orca plugin types` and move them out again
before Orca reloads. (A backup of the typings sits in the session scratchpad.)
