// Panes that are not in line: who is working and who sits idle, for the HTML panel. Pure: no Orca calls.
import type { AgentState } from './queue'

/** What the worker remembers about each local pane (keyed by terminal id, else pane key). */
export type PaneState = {
  readonly state: AgentState
  readonly workspaceId: string | null
  readonly title?: string
  /** The agent kind (claude, codex, ...), when `agents.list` said. */
  readonly agent?: string
  /** When the pane entered this state (ms). */
  readonly since?: number
}

/** One working or idle pane, as the HTML panel draws it. */
export type PaneRow = {
  readonly key: string
  readonly title: string
  readonly state: 'working' | 'idle'
  readonly since?: number
  readonly agent?: string
  readonly workspace?: string
}

export type PaneLists = { readonly working: readonly PaneRow[]; readonly idle: readonly PaneRow[] }

export const NO_PANES: PaneLists = { working: [], idle: [] }

/**
 * Working panes, then idle ones (done and not in line), each oldest first, titled by the pane's
 * title or its key. `workspaceName` maps a workspace id to its name when known.
 */
export const toPaneLists = (
  states: ReadonlyMap<string, PaneState>,
  inLine: ReadonlySet<string>,
  workspaceName: (id: string) => string | undefined = () => undefined
): PaneLists => {
  const rows = [...states]
    .filter(([key, s]) => s.state === 'working' || (s.state === 'done' && !inLine.has(key)))
    .map(([key, s]): PaneRow => {
      const workspace = s.workspaceId ? workspaceName(s.workspaceId) : undefined
      return {
        key,
        title: s.title ?? key,
        state: s.state === 'working' ? 'working' : 'idle',
        ...(s.since !== undefined ? { since: s.since } : {}),
        ...(s.agent ? { agent: s.agent } : {}),
        ...(workspace ? { workspace } : {})
      }
    })
    .sort((a, b) => (a.since ?? 0) - (b.since ?? 0))
  return { working: rows.filter((r) => r.state === 'working'), idle: rows.filter((r) => r.state === 'idle') }
}

/** Keeps what the worker already knew (title, agent) when a later event leaves it out. */
export const mergePaneState = (before: PaneState | undefined, next: PaneState): PaneState => ({
  ...next,
  ...(next.title === undefined && before?.title !== undefined ? { title: before.title } : {}),
  ...(next.agent === undefined && before?.agent !== undefined ? { agent: before.agent } : {}),
  ...(next.since === undefined && before?.since !== undefined && before.state === next.state ? { since: before.since } : {})
})
