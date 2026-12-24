// Panes that are not in line: who is working and who sits idle, for the HTML panel. Pure: no Orca calls.
import { labelsOf, remoteKey, splitPaneKey, type AgentState, type RemoteLabels, type RemotePane, type RuntimeAgent } from './queue'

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

/** What the worker remembers about each pane on a paired host, from its last poll (keyed by `remoteKey`). */
export type RemotePaneState = PaneState & {
  readonly hostId: string
  readonly paneKey: string
  /** Where to reveal it; null when the host named no workspace. */
  readonly remote: RemotePane | null
  readonly labels: RemoteLabels
}

/**
 * One poll of a paired host as pane states. `workspaceId` is the host's worktree id. A pane still in
 * the state `before` held keeps its start time; a pane listed twice keeps the older row.
 */
export const remotePaneStates = (
  hostId: string,
  agents: readonly RuntimeAgent[],
  before: ReadonlyMap<string, RemotePaneState> = new Map()
): ReadonlyMap<string, RemotePaneState> =>
  agents.reduce<Map<string, RemotePaneState>>((acc, a) => {
    const key = remoteKey(hostId, a.paneKey)
    const kept = acc.get(key)
    if (kept?.since !== undefined && kept.since <= a.updatedAt) return acc
    const prior = before.get(key)
    return acc.set(key, {
      state: a.state,
      workspaceId: a.worktreeId,
      since: prior?.since !== undefined && prior.state === a.state ? Math.min(prior.since, a.updatedAt) : a.updatedAt,
      ...(a.title ? { title: a.title } : {}),
      ...(a.agent ? { agent: a.agent } : {}),
      hostId,
      paneKey: a.paneKey,
      remote: a.worktreeId === null ? null : { hostId, worktreeId: a.worktreeId, ...splitPaneKey(a.paneKey) },
      labels: labelsOf(a)
    })
  }, new Map())

/**
 * Drops the panes of `workspaceId` whose agent Orca no longer lists. Orca sends no event when an
 * agent ends, so a pane whose terminal stays open would otherwise keep its last state. A pane that
 * changed state after `settledBefore` stays: the list may be older than its event. When the list
 * names an agent without a terminal, nothing can be matched and every pane stays.
 */
export const keepListedAgents = <S extends PaneState>(
  states: ReadonlyMap<string, S>,
  workspaceId: string,
  agents: readonly { readonly terminalId: string | null }[],
  settledBefore: number
): ReadonlyMap<string, S> => {
  if (agents.some((a) => a.terminalId === null)) return states
  const listed = new Set(agents.map((a) => a.terminalId))
  return new Map([...states].filter(([key, s]) => s.workspaceId !== workspaceId || listed.has(key) || (s.since ?? 0) > settledBefore))
}

/** One working or idle pane, as the HTML panel draws it. */
export type PaneRow = {
  readonly key: string
  readonly title: string
  readonly state: 'working' | 'idle'
  readonly since?: number
  readonly agent?: string
  readonly workspace?: string
  /** The paired host's name, or its id when it has none; absent for this machine. */
  readonly host?: string
}

export type PaneLists = { readonly working: readonly PaneRow[]; readonly idle: readonly PaneRow[] }

export const NO_PANES: PaneLists = { working: [], idle: [] }

/**
 * Working panes, then idle ones (done and not in line), each oldest first, titled by the pane's
 * title or its key. `workspaceName` maps a workspace id to its name when known; a paired pane falls
 * back to its host's own name for the workspace. `kindOf` names a pane's agent kind when its state does not.
 */
export const toPaneLists = (
  states: ReadonlyMap<string, PaneState | RemotePaneState>,
  inLine: ReadonlySet<string>,
  workspaceName: (id: string) => string | undefined = () => undefined,
  hostName: (id: string) => string = (id) => id,
  kindOf: (key: string) => string | undefined = () => undefined
): PaneLists => {
  const rows = [...states]
    .filter(([key, s]) => s.state === 'working' || (s.state === 'done' && !inLine.has(key)))
    .map(([key, s]): PaneRow => {
      const far = 'hostId' in s ? s : null
      const workspace = (s.workspaceId ? workspaceName(s.workspaceId) : undefined) ?? far?.labels.workspace
      const agent = s.agent ?? kindOf(key)
      return {
        key,
        title: s.title ?? far?.paneKey ?? key,
        state: s.state === 'working' ? 'working' : 'idle',
        ...(s.since !== undefined ? { since: s.since } : {}),
        ...(agent ? { agent } : {}),
        ...(workspace ? { workspace } : {}),
        ...(far ? { host: hostName(far.hostId) } : {})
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
