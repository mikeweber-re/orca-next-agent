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
  readonly idleQuietMs: number
  readonly idleCooldownMs: number
}

export const DEFAULT_TIMING: Timing = {
  debounceMs: DEBOUNCE_MS,
  cooldownMs: COOLDOWN_MS,
  staleMs: STALE_MS,
  idleQuietMs: 20_000,
  idleCooldownMs: 60_000
}

/** `autoJump` in config.json as the ms values these functions take. */
export const timingOf = (c: {
  readonly idleQuietSeconds: number
  readonly idleCooldownSeconds: number
  readonly debounceMs: number
  readonly cooldownMs: number
  readonly staleMinutes: number
}): Timing => ({
  debounceMs: c.debounceMs,
  cooldownMs: c.cooldownMs,
  staleMs: c.staleMinutes * 60_000,
  idleQuietMs: c.idleQuietSeconds * 1000,
  idleCooldownMs: c.idleCooldownSeconds * 1000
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
  /** pauseAll is on: nothing automatic runs. */
  readonly paused?: boolean
}

// NOTE: no workspace check here. Orca reports only the main window's focus (`workspace.readContext`),
// so a pane jumped to in a popped-out window always looks like "another workspace" and auto jump
// never fired from one. A real move in the main window still lets go of the pane through `onFocus`.
export const decideFire = ({ on, armed, now, lastJumpAt, timing = DEFAULT_TIMING, paused = false }: FireInput): Fire => {
  if (paused) return { kind: 'skip', reason: 'paused (pauseAll)' }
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

// Idle pickup (setting `autoJumpWhenIdle`, off by default). Auto jump only moves on from the armed
// pane, so with nothing armed a new waiting agent just raised the badge. Idle pickup jumps to it when
// you look idle. Orca has no keystroke or mouse signal, so "idle" is a guess from what it does report:
// no focus move (`workspace.changed`) for a while, and nothing in the focused workspace working or
// asking. It can still jump while you read or type in a plain shell or editor tab; Orca can't see that.

/** No `workspace.changed` for this long before an idle pickup (default of autoJump.idleQuietSeconds). */
export const IDLE_QUIET_MS = DEFAULT_TIMING.idleQuietMs
/** No idle pickup within this long of the last jump (default of autoJump.idleCooldownSeconds). */
export const IDLE_COOLDOWN_MS = DEFAULT_TIMING.idleCooldownMs
/** The new pane must still wait this long after it started: skips flickers and forms auto-form answers. */
export const IDLE_DEBOUNCE_MS = 2_000

export const isAsking = (state: AgentState): boolean => ASKING.has(state)

export type IdleInput = {
  readonly on: boolean
  readonly whenIdle: boolean
  readonly armed: Armed | null
  readonly now: number
  readonly lastJumpAt: number
  /** The last `workspace.changed`. */
  readonly lastFocusAt: number
  /** Each pane's state in the workspace you have in front of you (the main window's). */
  readonly focusedStates: readonly AgentState[]
  /** The new pane is still in line, asking and not snoozed. */
  readonly stillWaiting: boolean
  readonly timing?: Timing
  /** pauseAll is on. */
  readonly paused?: boolean
  /** The new pane's session type allows idle pickup (src/categories.ts); absent counts as yes. */
  readonly typeAllows?: boolean
}

export type IdlePickup = { kind: 'go'; quietMs: number } | { kind: 'skip'; reason: string }

const seconds = (ms: number): number => Math.round(ms / 1000)

export const decideIdlePickup = (input: IdleInput): IdlePickup => {
  const { now } = input
  const timing = input.timing ?? DEFAULT_TIMING
  const skip = (reason: string): IdlePickup => ({ kind: 'skip', reason })
  if (input.paused) return skip('paused (pauseAll)')
  if (!input.on) return skip('auto jump is off')
  if (!input.whenIdle) return skip('idle pickup is off')
  if (input.typeAllows === false) return skip('its session type has idlePickup off')
  // A stale armed pane is as good as let go; the jump arms the new one.
  if (input.armed !== null && !isStale(input.armed, now, timing.staleMs)) return skip(`${input.armed.key} is armed`)
  if (!input.stillWaiting) return skip('it no longer waits')
  const quietMs = now - input.lastFocusAt
  if (quietMs < timing.idleQuietMs) return skip(`you moved ${seconds(quietMs)} s ago`)
  const sinceJump = now - input.lastJumpAt
  if (sinceJump < timing.idleCooldownMs) return skip(`last jump ${seconds(sinceJump)} s ago`)
  if (input.focusedStates.includes('working')) return skip('a pane in front of you is working')
  if (input.focusedStates.some(isAsking)) return skip('a pane in front of you is asking')
  return { kind: 'go', quietMs }
}
