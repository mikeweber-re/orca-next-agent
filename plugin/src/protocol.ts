// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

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
}

declare module 'orca' {
  interface PluginRequests {
    /** Everyone in line, in jump order. */
    'queue.get': { output: { rows: PanelRow[] } }
    /** Jumps to the pane with this key; answers what happened. */
    'queue.jump': { input: { key: string }; output: { message: string } }
    /** Same as the `next` command. */
    'queue.next': { output: { message: string } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when who is in line, or their state, changes. */
    'queue.changed': { rows: PanelRow[] }
  }
}
