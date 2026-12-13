# .orca-next-agent

The Next Agent client config (since 0.5.0).

- `config.json`: the file the plugin reads. The worker writes it with every default on first run
  (when it is missing), then reads it on every start and again whenever it changes (no plugin
  reload). Edit it to change an option; leave a key out to keep its default. Plain JSON. It is
  gitignored. A key with a wrong type, a value outside its allowed list, or an unknown key keeps
  the default, and the problem lands in `orca plugin logs local.next-agent`.
- `config.example.jsonc`: every option with its type, allowed values and default. Documentation
  only; the plugin does not read it.

`includeDone`, `autoNext` and `shortcuts` live in Orca Settings (under the plugin), not here.

When the worker can't find the plugin folder, it uses `~/.orca-next-agent/config.json` instead.
The log line `config: <path> (...)` at start says which file it uses.
