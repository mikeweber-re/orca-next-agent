// The "quick answers first" jump order (`jump.order`). Pure: src/worker.ts gives it the pending tool
// calls and the time, and src/queue.ts sorts with the place it answers. "Oldest first" gives every
// agent the same place, so the wait time decides alone.
import type { JumpOrder } from './config'
import type { PendingCalls } from './pending'
import type { PlaceOf, Queue, Waiting } from './queue'

/** What an agent waits for, quickest to answer first. */
export type AskKind = 'permission' | 'form' | 'text' | 'done'

const PLACE: Record<AskKind | 'late', number> = { late: 0, permission: 1, form: 2, text: 3, done: 4 }

const FORM_TOOL = 'AskUserQuestion'
/** Longest delay a Node timer takes; a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * Goes by the tool call the agent announced and has not finished. Only this machine's terminals
 * report calls, so a paired host's agent, or one asking with no known call, counts as free text.
 */
export const askKind = (w: Waiting, pending: PendingCalls): AskKind => {
  if (w.state === 'done') return 'done'
  const call = w.remote || w.terminalId === undefined ? undefined : pending.get(w.terminalId)
  if (!call) return 'text'
  return call.summary === FORM_TOOL || call.summary.startsWith(`${FORM_TOOL} `) ? 'form' : 'permission'
}

export type OrderInput = {
  readonly order: JumpOrder
  readonly pending: PendingCalls
  /** `notify.afterMinutes`: an agent asking for this long goes ahead of the quick groups. Counts with notifications off too. */
  readonly afterMinutes: number
  readonly now: number
}

/** Each agent's place at `now`. A finished turn stays last however old: jumping to it does not take it out of line. */
export const placeIn = ({ order, pending, afterMinutes, now }: OrderInput): PlaceOf => {
  if (order === 'oldest') return () => 0
  return (w) => {
    const late = w.state !== 'done' && now - w.since >= afterMinutes * 60_000
    return PLACE[late ? 'late' : askKind(w, pending)]
  }
}

/** Milliseconds until the next asking agent has waited `afterMinutes` and moves up; null when none will. */
export const nextLateMs = (queue: Queue, { order, afterMinutes, now }: Omit<OrderInput, 'pending'>): number | null => {
  if (order === 'oldest') return null
  const left = [...queue.values()].filter((w) => w.state !== 'done').map((w) => w.since + afterMinutes * 60_000 - now).filter((ms) => ms > 0)
  return left.length === 0 ? null : Math.min(...left, MAX_TIMER_MS)
}
