// Snooze and pin: per-agent holds on the line. Pure: no Orca calls. The worker keeps `Holds` in
// memory only, so a worker restart clears them.

import type { Queue, Waiting } from './queue'

/** A snoozed agent: hidden until `until`, or until its entry changes state (`state`/`since` differ). */
export type Snooze = { readonly until: number; readonly state: Waiting['state']; readonly since: number }

export type Holds = {
  /** Keyed by queue entry key (`entryKey`). */
  readonly snoozed: ReadonlyMap<string, Snooze>
  readonly pinned: ReadonlySet<string>
}

export const NO_HOLDS: Holds = { snoozed: new Map(), pinned: new Set() }

/** Hides `key` for `minutes`. A key not in line is left alone. */
export const snooze = (holds: Holds, queue: Queue, key: string, now: number, minutes: number): Holds => {
  const w = queue.get(key)
  if (!w) return holds
  return { ...holds, snoozed: new Map([...holds.snoozed, [key, { until: now + minutes * 60_000, state: w.state, since: w.since }]]) }
}

export const unsnooze = (holds: Holds, key: string): Holds => ({
  ...holds,
  snoozed: new Map([...holds.snoozed].filter(([k]) => k !== key))
})

/** Pins `key` to the front of the line. A key not in line is left alone. */
export const pin = (holds: Holds, queue: Queue, key: string): Holds =>
  queue.has(key) ? { ...holds, pinned: new Set([...holds.pinned, key]) } : holds

export const unpin = (holds: Holds, key: string): Holds => ({
  ...holds,
  pinned: new Set([...holds.pinned].filter((k) => k !== key))
})

/** Whether a snooze still holds: not expired, and the agent is still in line in the state it was snoozed in. */
const holding = (s: Snooze, w: Waiting | undefined, now: number): boolean =>
  now < s.until && w !== undefined && w.state === s.state && w.since === s.since

/**
 * Drops holds that ended: snoozes that expired or whose agent changed state (answered itself, or
 * asked something new), and pins whose agent left the line.
 */
export const prune = (holds: Holds, queue: Queue, now: number): Holds => ({
  snoozed: new Map([...holds.snoozed].filter(([k, s]) => holding(s, queue.get(k), now))),
  pinned: new Set([...holds.pinned].filter((k) => queue.has(k)))
})

/** The line without snoozed agents: what the badge counts and the shortcut and auto jump pick from. */
export const awake = (queue: Queue, holds: Holds, now: number): Queue =>
  new Map([...queue].filter(([k, w]) => !(holds.snoozed.has(k) && holding(holds.snoozed.get(k) as Snooze, w, now))))

/** Snoozed agents still in line, soonest back first. */
export const asleep = (queue: Queue, holds: Holds, now: number): readonly (Waiting & { readonly key: string; readonly until: number })[] =>
  [...holds.snoozed]
    .flatMap(([key, s]) => {
      const w = queue.get(key)
      return holding(s, w, now) && w ? [{ ...w, key, until: s.until }] : []
    })
    .sort((a, b) => a.until - b.until)

/** When the next snooze runs out, or null when none is running. */
export const nextExpiry = (holds: Holds): number | null =>
  holds.snoozed.size === 0 ? null : Math.min(...[...holds.snoozed.values()].map((s) => s.until))
