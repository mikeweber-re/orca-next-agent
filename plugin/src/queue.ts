// The list of agents waiting on a person, and which one to jump to next. Pure: no Orca calls.

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type Waiting = {
  readonly paneKey: string
  readonly workspaceId: string | null
  readonly terminalId: string | undefined
  readonly title: string | undefined
  readonly state: Exclude<AgentState, 'working'>
  /** When the agent entered this state (ms). Oldest goes first. */
  readonly since: number
}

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

/** Blocked (a permission prompt) beats waiting (asked a question) beats done (turn ended). */
const RANK: Record<Waiting['state'], number> = { blocked: 0, waiting: 1, done: 2 }

export const needsYou = (state: AgentState, includeDone: boolean): state is Waiting['state'] =>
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

export const applyEvent = (queue: Queue, event: StatusEvent, includeDone: boolean): Queue => {
  const next = new Map(queue)
  const { state, since } = effectiveState(event)
  if (!needsYou(state, includeDone)) {
    next.delete(event.paneKey)
    return next
  }
  const prior = queue.get(event.paneKey)
  next.set(event.paneKey, {
    paneKey: event.paneKey,
    workspaceId: event.workspaceId,
    terminalId: event.terminalId ?? prior?.terminalId,
    title: event.title ?? prior?.title,
    state,
    // A repeat of the same state keeps its place in line.
    since: prior && prior.state === state ? Math.min(prior.since, since) : since
  })
  return next
}

export const dropWorkspace = (queue: Queue, workspaceId: string): Queue =>
  new Map([...queue].filter(([, w]) => w.workspaceId !== workspaceId))

/** Drops panes whose terminal Orca no longer lists (closed tabs, restarted agents). Panes with no terminal id stay. */
export const keepLive = (queue: Queue, live: ReadonlySet<string>): Queue =>
  new Map([...queue].filter(([, w]) => w.terminalId === undefined || live.has(w.terminalId)))

export const ordered = (queue: Queue): readonly Waiting[] =>
  [...queue.values()].sort((a, b) => RANK[a.state] - RANK[b.state] || a.since - b.since)

/** The first in line, or the one after the pane jumped to last, so repeated presses cycle. */
export const pickNext = (queue: Queue, lastPaneKey: string | null): Waiting | null => {
  const list = ordered(queue)
  if (list.length === 0) return null
  const at = lastPaneKey === null ? -1 : list.findIndex((w) => w.paneKey === lastPaneKey)
  return list[(at + 1) % list.length] ?? null
}

export const summary = (queue: Queue): { count: number; blocked: number } => {
  const list = [...queue.values()]
  return { count: list.length, blocked: list.filter((w) => w.state === 'blocked').length }
}
