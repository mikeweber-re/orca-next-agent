# Next Agent

One shortcut (`Cmd+Shift+U`) jumps to the agent pane that has waited longest for you. Blocked
permission prompts go first, then agents asking a question, then finished turns (a setting turns
those off). Press again to cycle. A status bar item shows how many agents need you; click it to jump.

- `src/queue.ts`: the waiting list and the pick order. Pure, unit-tested.
- `src/worker.ts`: listens to `agent.status.changed`, updates the status bar, runs the command.
  The plugin API can open a workspace but not focus a pane, so the worker runs
  `orca terminal switch --terminal <id>` and falls back to `workspace.open`.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca (asks for approval); Ctrl-C unloads it
```

Settings (Orca Settings, under the plugin): `includeDone`, `focusPane`, `orcaCli`.
