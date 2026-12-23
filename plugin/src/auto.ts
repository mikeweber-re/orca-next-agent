// Auto jump: after you answer the agent the plugin put in front of you, move on to the next one.
// Pure: no Orca calls. The worker holds the state and the timer.
//
// The plugin API has no keystroke or focused-pane signal, so the trigger is a proxy: the pane the
// plugin last jumped to (the armed pane) goes from asking (blocked or waiting) to working and stays
// working for `DEBOUNCE_MS`. That is what happens right after you answer it.

import type { AgentState, Queue, Waiting } from './queue'

/** How long the armed pane must stay working before the jump: a shorter flicker does not count. */
export const DEBOUNCE_MS = 1_500
/** No auto jump within this long of the previous jump (manual or auto); a due jump waits instead. */
export const COOLDOWN_MS = 3_000
/** An armed pane no one answered for this long is let go. */
export const STALE_MS = 10 * 60_000
/** An agent that started waiting this recently may carry on by itself: auto jump goes to one that has waited longer. */
export const FRESH_MS = 5_000

/** States that mean the pane is asking you something. Only these arm a pane: a done pane woken by a message is not an answer. */
const ASKING: ReadonlySet<AgentState> = new Set<AgentState>(['blocked', 'waiting'])
export const isAsking = (state: AgentState): boolean => ASKING.has(state)

/** The pane the plugin last put in front of you. */
export type Armed = {
  /** The pane's queue key (`entryKey`). */
  readonly key: string
  readonly paneKey: string
  readonly terminalId: string | undefined
  /** Set for a paired host's pane, whose states come from polls, not events. */
  readonly hostId: string | undefined
  /**
   * The workspace you were in when it was armed, as `workspace.changed` names it. `undefined`
   * until known (a paired host's pane, or an event without `workspaceListId`): it is learned from
   * the first focus report after the jump.
   */
  readonly workspaceId: string | null | undefined
  /** Its last resting state. Only blocked or waiting lets a switch to working start the timer. */
  readonly priorState: AgentState
  readonly at: number
}

export const arm = (target: Waiting, key: string, now: number): Armed => ({
  key,
  paneKey: target.paneKey,
  terminalId: target.terminalId,
  hostId: target.remote?.hostId,
  // Compared with `workspace.changed`, so it must be the list id: a status
  // event's `workspaceId` never matches those, which let go of every pane right after the jump.
  workspaceId: target.remote ? undefined : target.workspaceListId,
  priorState: target.state,
  at: now
})

/** The timings config.json can tune (`autoJump`). Every field defaults to the constant above it. */
export type Timing = {
  readonly debounceMs: number
  readonly cooldownMs: number
  readonly staleMs: number
}

export const DEFAULT_TIMING: Timing = {
  debounceMs: DEBOUNCE_MS,
  cooldownMs: COOLDOWN_MS,
  staleMs: STALE_MS
}

/** `autoJump` in config.json as the ms values these functions take. */
export const timingOf = (c: {
  readonly debounceMs: number
  readonly cooldownMs: number
  readonly staleMinutes: number
}): Timing => ({
  debounceMs: c.debounceMs,
  cooldownMs: c.cooldownMs,
  staleMs: c.staleMinutes * 60_000
})

export const isStale = (armed: Armed, now: number, staleMs: number = STALE_MS): boolean => now - armed.at > staleMs

/** Whether a local status event is about the armed pane. Matches on terminal id or pane key. */
export const isArmedLocal = (armed: Armed, event: { paneKey: string; terminalId?: string }): boolean =>
  armed.hostId === undefined &&
  ((armed.terminalId !== undefined && event.terminalId === armed.terminalId) || event.paneKey === armed.paneKey)

/**
 * What a new state for the armed pane means:
 * - `start`: it went from asking to working; start the timer.
 * - `cancel`: it rests again (a flicker, or a new question); stop the timer and remember the state.
 * - `none`: nothing to do (working again while the timer runs, or working after a done turn).
 */
export type Step = { kind: 'start' } | { kind: 'cancel'; priorState: AgentState } | { kind: 'none' }

export const step = (armed: Armed, state: AgentState): Step => {
  if (state !== 'working') return { kind: 'cancel', priorState: state }
  return ASKING.has(armed.priorState) ? { kind: 'start' } : { kind: 'none' }
}

/** What to do when the timer fires. */
export type Fire =
  | { kind: 'go' }
  | { kind: 'wait'; ms: number }
  | { kind: 'skip'; reason: string }

export type FireInput = {
  readonly on: boolean
  readonly armed: Armed
  readonly now: number
  readonly lastJumpAt: number
  readonly timing?: Timing
}

// NOTE: no workspace check here. Orca reports only the main window's focus (`workspace.readContext`),
// so a pane jumped to in a popped-out window always looks like "another workspace" and auto jump
// never fired from one. A real move in the main window still lets go of the pane through `onFocus`.
export const decideFire = ({ on, armed, now, lastJumpAt, timing = DEFAULT_TIMING }: FireInput): Fire => {
  if (!on) return { kind: 'skip', reason: 'auto jump is off' }
  if (isStale(armed, now, timing.staleMs)) return { kind: 'skip', reason: 'armed pane is stale' }
  const since = now - lastJumpAt
  return since < timing.cooldownMs ? { kind: 'wait', ms: timing.cooldownMs - since } : { kind: 'go' }
}

/** The agents auto jump may pick from now, or how long until the first of them has waited `FRESH_MS`. */
export type Settled = { kind: 'pick'; from: Queue } | { kind: 'wait'; ms: number }

/**
 * Leaves out agents that started waiting under `FRESH_MS` ago. When all are that fresh, waits for the
 * oldest, never longer than `FRESH_MS`. A start time ahead of this clock (a paired host's clock may
 * be) says nothing about freshness, so that agent counts as settled.
 */
export const settled = (others: Queue, now: number): Settled => {
  const age = (w: Waiting): number => (w.since > now ? FRESH_MS : now - w.since)
  const from: Queue = new Map([...others].filter(([, w]) => age(w) >= FRESH_MS))
  if (from.size > 0 || others.size === 0) return { kind: 'pick', from }
  return { kind: 'wait', ms: FRESH_MS - Math.max(...[...others.values()].map(age)) }
}

/**
 * Whether a focus report (`workspace.changed`) lets the armed pane go: you moved to another
 * workspace, or its terminal closed. A pane whose workspace is not known yet learns it here.
 */
export type Focus = { kind: 'keep' } | { kind: 'learn'; workspaceId: string | null } | { kind: 'disarm'; reason: string }

export const onFocus = (
  armed: Armed,
  context: { workspaceId: string | null; terminalIds: readonly string[] }
): Focus => {
  if (armed.workspaceId === undefined) return { kind: 'learn', workspaceId: context.workspaceId }
  if (armed.workspaceId !== context.workspaceId) return { kind: 'disarm', reason: 'you moved to another workspace' }
  // An empty list is read as "not reported", not as "every terminal closed".
  if (armed.terminalId !== undefined && context.terminalIds.length > 0 && !context.terminalIds.includes(armed.terminalId)) {
    return { kind: 'disarm', reason: 'its terminal closed' }
  }
  return { kind: 'keep' }
}
