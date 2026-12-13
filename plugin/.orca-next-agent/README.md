# .orca-next-agent

Documentation for the Next Agent client config (since 0.5.0). The live file is not here.

- `~/.orca-next-agent/config.json` (in your home folder): the file the plugin reads. The worker
  writes it with every default on first run (when it is missing), then reads it on every start
  and again whenever it changes (no plugin reload). Edit it to change an option; leave a key out
  to keep its default. Plain JSON. A key with a wrong type, a value outside its allowed list, or an
  unknown key keeps the default, and the problem lands in `orca plugin logs local.next-agent`.
- `config.example.jsonc` (this folder): every option with its type, allowed values and default.
  Documentation only; the plugin does not read it.

Why the home folder (since 0.5.1): Orca hashes every file in the plugin folder for its approval,
and an installed plugin whose files changed stops with "content hash mismatch" until it is
approved again. A config file written or edited inside the plugin folder would do that.

`includeDone`, `autoNext` and `shortcuts` live in Orca Settings (under the plugin), not here.
The log line `config: <path>` at start says which file the worker uses.
