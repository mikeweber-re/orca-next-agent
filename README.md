# Next Agent

An [Orca](https://github.com/stablyai/orca) plugin. One key jumps you to the agent pane that has waited
longest for you. Press it again for the next one.

![The Next Agent panel with agents in line](plugin/images/cover.png)

## What it does

- **Jump to the next agent.** Agents that ask you something come first, the longest wait first
  (or quick answers first, if you choose that). Every
  agent Orca tracks counts (Claude, Codex, Gemini and others), and so do agents on paired Orca hosts.
- **Status bar counts.** How many agents need you, are working, or sit idle, and switches for auto jump
  and auto-form.
- **Sidebar panel.** Everyone in line with their wait time and what they ask. Jump, answer, approve,
  deny, snooze or pin from there. Simple waits take one click on the row: Approve, or Take recommended
  for a form with one recommended option per question.
- **Auto jump** (off by default). After you answer one agent, it takes you to the next.
- **Auto-form** (off by default). Answers a question form when every question has exactly one option
  marked Recommended. You choose which kinds of session it may answer.
- **Approve and deny rules** (off by default). Your own rules refuse matching tool calls (Claude Code
  only) or press Yes for them.
- **Notifications and stats.** A desktop notice when an agent has waited 10 minutes, today's wait
  times, and a 7-day table by session type.

[plugin/README.md](plugin/README.md) covers every feature, setting and default.

## Install

You need Orca 1.4.301 or later, with plugins turned on (Orca Settings > Plugins).

1. Clone this repo to a place where it can stay. Orca runs the plugin from this folder.

   ```sh
   git clone https://github.com/mikeweber-re/orca-next-agent.git
   ```

2. Load the plugin. The first time, Orca stops and lists the access it asks for, with a fingerprint.

   ```sh
   orca plugin dev load orca-next-agent/plugin
   ```

3. Read the list. If you agree, approve it with that fingerprint.

   ```sh
   orca plugin dev load orca-next-agent/plugin --approve <fingerprint>
   ```

The plugin runs as a trusted worker, so it is not sandboxed. It can read agents, workspaces and
terminals, type into terminals, resume agents and send notifications. `allowTerminalSend: false` in the
config stops all typing into terminals.

If Orca reports "content hash mismatch", see
[Typings and the approval](plugin/README.md#typings-and-the-approval).

Stay on the `main` branch to use the panel's [Update button](plugin/README.md#update-button). Orca asks
for approval again when an update changes the access, commands or shortcuts.

## Main keys

| Key | macOS | Linux, Windows |
|---|---|---|
| Jump to the next agent | `Cmd+Shift+U` | `Ctrl+Shift+U` |
| Jump back | `Cmd+Shift+Y` | `Ctrl+Shift+K` |
| Auto jump on or off | `Cmd+Shift+Alt+U` | `Ctrl+Shift+Alt+U` |
| Auto-form on or off | `Cmd+Shift+Alt+F` | `Ctrl+Shift+Alt+F` |

The `Ctrl` keys work on macOS too. Change or clear any key in Orca Settings > Shortcuts (search "Next
Agent"). On Linux, IBus can take `Ctrl+Shift+U` first; see
[When a terminal pane has focus](plugin/README.md#when-a-terminal-pane-has-focus).

## Settings

The gear in the panel changes nearly everything. The main switches are Orca settings; the rest is saved
in `~/.orca-next-agent/config.json` (see [Client config](plugin/README.md#client-config)).

## More

- [plugin/README.md](plugin/README.md): how everything works, and how to develop it
- [CHANGELOG.md](CHANGELOG.md): what changed in each version
- [LICENSE](LICENSE): MIT
