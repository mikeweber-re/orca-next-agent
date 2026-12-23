// The list of agents waiting on a person, and which one to jump to next. Pure: no Orca calls.

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'
type RestState = Exclude<AgentState, 'working'>

export type Waiting = {
  readonly paneKey: string
  readonly workspaceId: string | null
  /**
   * The id `workspace.list`, `workspace.readContext` and `workspace.changed` give the pane's
   * workspace. Status events name it `workspaceListId`; their `workspaceId` is a different string.
   */
  readonly workspaceListId?: string
  readonly terminalId: string | undefined
  readonly title: string | undefined
  readonly state: RestState
  /** When the agent entered this state (ms). Oldest goes first. */
  readonly since: number
  /** Set for a pane on a paired host (another Orca runtime); absent for this machine's panes. */
  readonly remote?: RemotePane
  /** The agent's session, what host `agent.resume` takes (status events from host API 1.8, `agents.list`). */
  readonly sessionId?: string
  /** The agent kind (claude, codex, ...), from `agents.list`; status events do not say. */
  readonly agent?: string
  /** What a paired host calls the pane's workspace and repository; absent for this machine's panes. */
  readonly labels?: RemoteLabels
  /** A paired pane's `updatedAt` in its host's last list; absent for this machine's panes. */
  readonly updatedAt?: number
}

/** The workspace and repository names in a paired host's `agent.list` row. */
export type RemoteLabels = { readonly workspace?: string; readonly repo?: string }

/** Where a pane on a paired host lives, as that host's `agent.list` and the desktop's `terminal.reveal` name it. */
export type RemotePane = {
  /** Orca's execution host id, `runtime:<encoded environment id>`. */
  readonly hostId: string
  readonly worktreeId: string
  readonly tabId: string
  readonly leafId: string | null
}

/** One row of a runtime's `agent.list` (the fields Next Agent uses). */
export type RuntimeAgent = {
  readonly paneKey: string
  readonly worktreeId: string | null
  /** The provider (claude, codex, gemini, ...). Informational: the queue goes by state only. */
  readonly agent?: string | null
  readonly title?: string | null
  readonly state: AgentState
  readonly updatedAt: number
  /** The workspace's name on that host. */
  readonly workspace?: string | null
  /** The repository's name on that host. */
  readonly repo?: string | null
}

/** Keyed by terminal id when Orca names one, else by pane key; host and pane key for paired hosts (see `entryKey`). */
export type Queue = ReadonlyMap<string, Waiting>

export type StatusEvent = {
  readonly workspaceId: string | null
  readonly workspaceListId?: string
  readonly paneKey: string
  readonly terminalId?: string
  readonly title?: string
  readonly state: AgentState
  readonly receivedAt: number
  readonly mainAgent?: { readonly state: AgentState; readonly stateStartedAt: number }
  readonly sessionId?: string
}

/** One row of the host's `agents.list`, for the agents already waiting when the plugin starts. */
export type ListedAgent = {
  readonly terminalId: string | null
  readonly title: string | null
  readonly state: AgentState
  readonly stateStartedAt: number
  readonly agent?: string | null
  readonly sessionId?: string | null
}

/**
 * Orca says `blocked` and `waiting` both mean the agent needs a person (which one shows depends on the
 * agent), so they share the front of the line. Finished turns (done) come after them.
 */
const RANK: Record<RestState, number> = { blocked: 0, waiting: 0, done: 1 }

export const needsYou = (state: AgentState, includeDone: boolean): state is RestState =>
  state === 'blocked' || state === 'waiting' || (state === 'done' && includeDone)

/**
 * A pane needs you only when nothing in it is working: the main agent and the pane both. A subagent
 * finishing inside a working turn is not a stop, and a pane still busy after its main turn ended
 * (background work) is not waiting either. When both rest, the main agent's state and start time win.
 */
export const effectiveState = (event: StatusEvent): { state: AgentState; since: number } => {
  if (event.state === 'working' || event.mainAgent?.state === 'working') {
    return { state: 'working', since: event.receivedAt }
  }
  return event.mainAgent
    ? { state: event.mainAgent.state, since: event.mainAgent.stateStartedAt }
    : { state: event.state, since: event.receivedAt }
}

const keyOf = (paneKey: string, terminalId: string | undefined): string => terminalId ?? paneKey

export const entryKey = (w: Waiting): string => (w.remote ? remoteKey(w.remote.hostId, w.paneKey) : keyOf(w.paneKey, w.terminalId))

export const applyEvent = (queue: Queue, event: StatusEvent, includeDone: boolean): Queue => {
  const key = keyOf(event.paneKey, event.terminalId)
  const samePane = (w: Waiting): boolean => w.remote === undefined && w.paneKey === event.paneKey
  const prior = queue.get(key) ?? [...queue.values()].find(samePane)
  // One entry per pane: drop any older entry for this pane or terminal before adding the new one.
  // Events come from this machine only, so a paired host's pane with the same key stays.
  const next = new Map([...queue].filter(([k, w]) => k !== key && !samePane(w)))
  const { state, since } = effectiveState(event)
  if (!needsYou(state, includeDone)) return next
  next.set(key, {
    paneKey: event.paneKey,
    workspaceId: event.workspaceId ?? prior?.workspaceId ?? null,
    workspaceListId: event.workspaceListId ?? prior?.workspaceListId,
    terminalId: event.terminalId ?? prior?.terminalId,
    title: event.title ?? prior?.title,
    sessionId: event.sessionId ?? prior?.sessionId,
    agent: prior?.agent,
    state,
    // A repeat of the same state keeps its place in line.
    since: prior && prior.state === state ? Math.min(prior.since, since) : since
  })
  return next
}

/** Adds agents `agents.list` reports as waiting. Panes the queue already holds keep their entry: events are newer. */
export const seed = (queue: Queue, workspaceId: string, agents: readonly ListedAgent[], includeDone: boolean): Queue => {
  const next = new Map(queue)
  agents.forEach((a) => {
    if (a.terminalId === null || next.has(a.terminalId) || !needsYou(a.state, includeDone)) return
    next.set(a.terminalId, {
      paneKey: `seed:${a.terminalId}`,
      workspaceId,
      // `workspace.list` ids are the ones focus reports use.
      workspaceListId: workspaceId,
      terminalId: a.terminalId,
      title: a.title ?? undefined,
      state: a.state,
      since: a.stateStartedAt,
      sessionId: a.sessionId ?? undefined,
      agent: a.agent ?? undefined
    })
  })
  return next
}

/** Fills in the agent kind and session `agents.list` gives for panes already in line (events carry no kind). */
export const learnAgents = (queue: Queue, agents: readonly ListedAgent[]): Queue =>
  new Map(
    [...queue].map(([key, w]) => {
      const listed = w.remote ? undefined : agents.find((a) => a.terminalId !== null && a.terminalId === w.terminalId)
      return [
        key,
        listed ? { ...w, agent: w.agent ?? listed.agent ?? undefined, sessionId: w.sessionId ?? listed.sessionId ?? undefined } : w
      ]
    })
  )

/** A `tab:leaf` pane key split into its tab and leaf. */
export const splitPaneKey = (paneKey: string): { tabId: string; leafId: string | null } => {
  const at = paneKey.indexOf(':')
  return at < 0 ? { tabId: paneKey, leafId: null } : { tabId: paneKey.slice(0, at), leafId: paneKey.slice(at + 1) || null }
}

/** Queue key of a paired host's pane: the host id keeps panes on different hosts apart. */
export const remoteKey = (hostId: string, paneKey: string): string => `${hostId}|${paneKey}`

export const labelsOf = (a: RuntimeAgent): RemoteLabels => ({
  ...(a.workspace ? { workspace: a.workspace } : {}),
  ...(a.repo ? { repo: a.repo } : {})
})

/** The path in a worktree id (`<repo id>::<path>`), or null when it has none. */
export const worktreePath = (worktreeId: string): string | null => {
  const at = worktreeId.indexOf('::')
  return at < 0 ? null : worktreeId.slice(at + 2) || null
}

/**
 * Replaces one paired host's entries with what its `agent.list` reports now. There are no events for
 * paired hosts, so each poll is the whole truth for that host: panes it no longer lists, or lists as
 * working, leave the line. A pane still in the same state keeps its place. Other hosts and this
 * machine's panes are untouched.
 */
export const replaceHost = (queue: Queue, hostId: string, agents: readonly RuntimeAgent[], includeDone: boolean): Queue => {
  const onHost = (w: Waiting): boolean => w.remote?.hostId === hostId
  const next = new Map([...queue].filter(([, w]) => !onHost(w)))
  agents.forEach((a) => {
    if (a.worktreeId === null || !needsYou(a.state, includeDone)) return
    const key = remoteKey(hostId, a.paneKey)
    const prior = queue.get(key)
    const kept = next.get(key)
    // The same pane listed twice: keep the older entry.
    if (kept && kept.since <= a.updatedAt) return
    next.set(key, {
      paneKey: a.paneKey,
      workspaceId: null,
      terminalId: undefined,
      title: a.title ?? undefined,
      state: a.state,
      since: prior && prior.state === a.state ? Math.min(prior.since, a.updatedAt) : a.updatedAt,
      remote: { hostId, worktreeId: a.worktreeId, ...splitPaneKey(a.paneKey) },
      agent: a.agent ?? undefined,
      labels: labelsOf(a),
      updatedAt: a.updatedAt
    })
  })
  return next
}

/** Drops panes on paired hosts Orca no longer lists. This machine's panes stay. */
export const keepHosts = (queue: Queue, hostIds: ReadonlySet<string>): Queue =>
  new Map([...queue].filter(([, w]) => w.remote === undefined || hostIds.has(w.remote.hostId)))

/** Drops entries the current settings no longer count (done, after `includeDone` was turned off). */
export const keepCounted = (queue: Queue, includeDone: boolean): Queue =>
  new Map([...queue].filter(([, w]) => needsYou(w.state, includeDone)))

export const dropWorkspace = (queue: Queue, workspaceId: string): Queue =>
  new Map([...queue].filter(([, w]) => w.workspaceId !== workspaceId))

/**
 * Drops panes in `workspaceId` whose terminal Orca no longer lists (closed tabs, restarted agents).
 * Panes in other workspaces, and panes with no terminal id, stay.
 */
export const keepLive = (queue: Queue, workspaceId: string, live: ReadonlySet<string>): Queue =>
  new Map(
    [...queue].filter(([, w]) => w.workspaceId !== workspaceId || w.terminalId === undefined || live.has(w.terminalId))
  )

/** A pane's session-type priority (src/categories.ts); higher goes first among equal ranks. */
export type PriorityOf = (w: Waiting) => number

/** A pane's place among equal priorities (src/order.ts); lower goes first. The same for all: oldest first. */
export type PlaceOf = (w: Waiting) => number

/** Jump order: pinned entries first (keys in `pinned`), then asking before done, priority, place; oldest first within each. */
export const ordered = (queue: Queue, pinned: ReadonlySet<string> = new Set(), priority: PriorityOf = () => 0, place: PlaceOf = () => 0): readonly Waiting[] => {
  const rank = (w: Waiting): number => (pinned.has(entryKey(w)) ? -1 : RANK[w.state])
  return [...queue.values()].sort((a, b) => rank(a) - rank(b) || priority(b) - priority(a) || place(a) - place(b) || a.since - b.since)
}

/** The first in line, or the one after the pane jumped to last, so repeated presses cycle. */
export const pickNext = (queue: Queue, lastKey: string | null, pinned: ReadonlySet<string> = new Set(), priority: PriorityOf = () => 0, place: PlaceOf = () => 0): Waiting | null => {
  const list = ordered(queue, pinned, priority, place)
  if (list.length === 0) return null
  const at = lastKey === null ? -1 : list.findIndex((w) => entryKey(w) === lastKey)
  return list[(at + 1) % list.length] ?? null
}

export const summary = (queue: Queue): { count: number; asking: number } => {
  const list = [...queue.values()]
  return { count: list.length, asking: list.filter((w) => w.state !== 'done').length }
}
