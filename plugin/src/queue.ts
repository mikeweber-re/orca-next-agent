// The list of agents waiting on a person, and which one to jump to next. Pure: no Orca calls.

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'
type RestState = Exclude<AgentState, 'working'>

export type Waiting = {
  readonly paneKey: string
  readonly workspaceId: string | null
  readonly terminalId: string | undefined
  readonly title: string | undefined
  readonly state: RestState
  /** When the agent entered this state (ms). Oldest goes first. */
  readonly since: number
}

/** Keyed by terminal id when Orca names one, else by pane key (see `entryKey`). */
export type Queue = ReadonlyMap<string, Waiting>

export type StatusEvent = {
  readonly workspaceId: string | null
  readonly paneKey: string
  readonly terminalId?: string
  readonly title?: string
  readonly state: AgentState
  readonly receivedAt: number
  readonly mainAgent?: { readonly state: AgentState; readonly stateStartedAt: number }
}

/** One row of the host's `agents.list`, for the agents already waiting when the plugin starts. */
export type ListedAgent = {
  readonly terminalId: string | null
  readonly title: string | null
  readonly state: AgentState
  readonly stateStartedAt: number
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

export const entryKey = (w: Waiting): string => keyOf(w.paneKey, w.terminalId)

export const applyEvent = (queue: Queue, event: StatusEvent, includeDone: boolean): Queue => {
  const key = keyOf(event.paneKey, event.terminalId)
  const prior = queue.get(key) ?? [...queue.values()].find((w) => w.paneKey === event.paneKey)
  // One entry per pane: drop any older entry for this pane or terminal before adding the new one.
  const next = new Map([...queue].filter(([k, w]) => k !== key && w.paneKey !== event.paneKey))
  const { state, since } = effectiveState(event)
  if (!needsYou(state, includeDone)) return next
  next.set(key, {
    paneKey: event.paneKey,
    workspaceId: event.workspaceId ?? prior?.workspaceId ?? null,
    terminalId: event.terminalId ?? prior?.terminalId,
    title: event.title ?? prior?.title,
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
      terminalId: a.terminalId,
      title: a.title ?? undefined,
      state: a.state,
      since: a.stateStartedAt
    })
  })
  return next
}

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

export const ordered = (queue: Queue): readonly Waiting[] =>
  [...queue.values()].sort((a, b) => RANK[a.state] - RANK[b.state] || a.since - b.since)

/** The first in line, or the one after the pane jumped to last, so repeated presses cycle. */
export const pickNext = (queue: Queue, lastKey: string | null): Waiting | null => {
  const list = ordered(queue)
  if (list.length === 0) return null
  const at = lastKey === null ? -1 : list.findIndex((w) => entryKey(w) === lastKey)
  return list[(at + 1) % list.length] ?? null
}

export const summary = (queue: Queue): { count: number; asking: number } => {
  const list = [...queue.values()]
  return { count: list.length, asking: list.filter((w) => w.state !== 'done').length }
}
