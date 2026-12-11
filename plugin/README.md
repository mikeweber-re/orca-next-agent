# Next Agent

One shortcut (`Cmd+Shift+U`) jumps to the agent pane that has waited longest for you. Agents
waiting on you (Orca's `blocked` or `waiting`) go first, oldest first; finished turns (`done`) come
after them only when the `includeDone` setting is on (off by default). Press again to cycle. A
status bar item shows how many agents need you; click it to jump.

Every agent provider Orca tracks (Claude, Codex, Gemini, others) goes through the same rules: the
queue reads Orca's state, never the provider name. Agents on paired Orca hosts (a paired Orca
server, any number of them) count in the same badge and are jump targets like local ones (since
0.2.2).

- `src/queue.ts`: the waiting list and the pick order. Pure, unit-tested.
- `src/worker.ts`: listens to `agent.status.changed`, updates the status bar, runs the command.
  At start it reads the agents already waiting (`workspace.list` + `agents.list`). On each press it
  drops panes whose terminal is gone (`terminal.list`), then brings the pane's workspace, tab and
  pane forward with Orca's runtime `terminal.reveal`.
- Paired hosts: Orca sends no `agent.status.changed` events for them and the host API does not
  list them. Every 30 s the worker reads which paired hosts this Orca knows (the local runtime's
  `agent.list` reports them in `hostScope.omittedHostIds`, as `runtime:<environment id>`). Every
  5 s it polls each host's `agent.list`; each poll replaces that host's entries. A host that fails
  is polled again with backoff (up to 2 min) and drops out of the line after 2 failed polls in a
  row; a host Orca no longer lists drops out at the next read. A press waits at most 250 ms for a
  poll. Its panes are revealed with `terminal.reveal` and `executionHostId: "runtime:<id>"`, as
  Orca's CLI does; there is no host-call fallback for them.
- `src/reveal.ts`: the runtime calls (tab reveal, paired hosts, remote agent lists). Host API 1.10 has no call that activates a tab: host
  `terminal.focus` (and `orca terminal switch`) focuses the pane inside its tab but leaves another
  workspace or tab on screen. So the worker loads Orca's own CLI RuntimeClient once at start
  (Orca internals, 1.4.301) and calls `terminal.show` then `terminal.reveal`. If that fails it
  falls back to host `workspace.open`, then host `terminal.focus`. Each step is logged.

## Auto jump (since 0.3.0)

Off by default. Turn it on or off with `Cmd+Shift+Alt+U`, by clicking the "Auto: on/off" status
bar item, or with the `autoNext` switch in Orca Settings. The choice is saved and changes at once,
no reload.

When it is on, each jump (by key, click or auto) arms the pane it brought forward. When that pane
goes from asking (`blocked` or `waiting`) to `working` and stays working for 1.5 s, the plugin
jumps to the next agent in line. That switch is the sign you answered it: the plugin API has no
keystroke or focused-pane event.

It does nothing when:

- the pane flips back to resting within 1.5 s (a flicker; it stays armed for your real answer);
- you moved to another workspace since the jump, or its terminal closed (it lets go of the pane);
- the pane was `done`, not asking (a message waking an idle agent is not an answer);
- no one else is waiting (the item shows "no one else waiting" and lets go);
- the pane got no answer for 10 min.

Within 3 s of the previous jump it waits out the rest of the 3 s, then jumps. Paired-host panes
work the same way; their state comes from the 5 s poll, so the jump can come up to about 5 s
after you answer. `src/auto.ts` holds these rules (pure, unit-tested); `src/worker.ts` holds the
armed pane and its timer.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca (asks for approval); Ctrl-C unloads it
```

Settings (Orca Settings, under the plugin): `includeDone`, `autoNext`.

Keep `.orca/` (typings from `orca plugin types`) out of this folder; see the top README.
