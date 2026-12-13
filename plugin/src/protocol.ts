// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Config } from './config'

/** One agent in line, as the panel draws it. */
export type PanelRow = {
  /** The queue's entry key; `queue.jump` takes it. */
  readonly key: string
  readonly title: string
  readonly state: 'blocked' | 'waiting' | 'done'
  /** When the agent entered this state (ms). */
  readonly since: number
  /** The paired host's id, absent for this machine. */
  readonly host?: string
  /** The tool call the agent is waiting to run, e.g. "Bash `git push --force`" (see src/pending.ts). */
  readonly pending?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Everyone in line, in jump order. */
    'queue.get': { output: { rows: PanelRow[] } }
    /** Jumps to the pane with this key; answers what happened. */
    'queue.jump': { input: { key: string }; output: { message: string } }
    /** Same as the `next` command. */
    'queue.next': { output: { message: string } }
    /** The client config in use (`~/.orca-next-agent/config.json` over the defaults). */
    'config.get': { output: Config }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when who is in line, or their state, changes. */
    'queue.changed': { rows: PanelRow[] }
    /** Posted to every open panel when `config.json` changes. */
    'config.changed': Config
  }
}
