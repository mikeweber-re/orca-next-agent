# Next Agent

One shortcut (`Cmd+Shift+U`) jumps to the agent pane that has waited longest for you. Agents
waiting on you (Orca's `blocked` or `waiting`) go first, oldest first; finished turns (`done`) come
after them only when the `includeDone` setting is on (off by default). Press again to cycle. A
status bar item shows how many agents need you; click it to jump.

- `src/queue.ts`: the waiting list and the pick order. Pure, unit-tested.
- `src/worker.ts`: listens to `agent.status.changed`, updates the status bar, runs the command.
  At start it reads the agents already waiting (`workspace.list` + `agents.list`). On each press it
  drops panes whose terminal is gone (`terminal.list`), then focuses the pane with the host's
  `terminal.focus` (Orca 1.4.301, host API 1.10), falling back to `workspace.open`. No CLI calls.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca (asks for approval); Ctrl-C unloads it
```

Settings (Orca Settings, under the plugin): `includeDone`.

Keep `.orca/` (typings from `orca plugin types`) out of this folder; see the top README.
