# Next Agent

One shortcut (`Cmd+Shift+U`) jumps to the agent pane that has waited longest for you. Agents
waiting on you (Orca's `blocked` or `waiting`) go first, oldest first; finished turns (`done`) come
after them only when the `includeDone` setting is on (off by default). Press again to cycle. A
status bar item shows how many agents need you; click it to jump.

- `src/queue.ts`: the waiting list and the pick order. Pure, unit-tested.
- `src/worker.ts`: listens to `agent.status.changed`, updates the status bar, runs the command.
  At start it reads the agents already waiting (`workspace.list` + `agents.list`). On each press it
  drops panes whose terminal is gone (`terminal.list`), then brings the pane's workspace, tab and
  pane forward with Orca's runtime `terminal.reveal`.
- `src/reveal.ts`: that tab reveal. Host API 1.10 has no call that activates a tab: host
  `terminal.focus` (and `orca terminal switch`) focuses the pane inside its tab but leaves another
  workspace or tab on screen. So the worker loads Orca's own CLI RuntimeClient once at start
  (Orca internals, 1.4.301) and calls `terminal.show` then `terminal.reveal`. If that fails it
  falls back to host `workspace.open`, then host `terminal.focus`. Each step is logged.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca (asks for approval); Ctrl-C unloads it
```

Settings (Orca Settings, under the plugin): `includeDone`.

Keep `.orca/` (typings from `orca plugin types`) out of this folder; see the top README.
