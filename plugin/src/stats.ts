// Wait-time stats: every finished wait (a pane entering the line until it leaves it), summed per day,
// and today's summary for the panel. Pure: no Orca calls (src/worker.ts writes, src/html/panel.ts reads).
//
// A day is stored as running totals, not as a list of waits, so it is right however many waits it
// holds and stays small: Orca refuses a storage value over 262,144 bytes.
import { entryKey, type Queue, type Waiting } from './queue'

/** One finished wait. Older builds stored a day as a list of these. */
export type Wait = {
  readonly title: string
  /** The session type's id; absent when it is not known. */
  readonly type?: string
  /** The workspace id (local panes) or the paired host id; null when Orca named neither. */
  readonly workspace: string | null
  readonly state: Waiting['state']
  readonly start: number
  readonly end: number
  readonly duration: number
}

/**
 * How many waits fell in each duration bucket, by `bucketOf`; empty buckets are left out. Buckets are
 * 16 to a doubling, so a percentile read from them is within 2.2% of the true wait.
 */
export type Histogram = Readonly<Record<string, number>>

/** One day's finished waits, summed. Plain JSON, as it sits in `orca.storage`. */
export type DayTotals = {
  readonly v: 2
  readonly count: number
  readonly totalMs: number
  readonly longestMs: number
  /** Total wait per agent title; at most `MAX_AGENTS_PER_DAY`, the smallest totals drop first. */
  readonly agents: Readonly<Record<string, number>>
  /** Wait durations per session type id; `NO_TYPE` holds the waits stored without one. */
  readonly types: Readonly<Record<string, Histogram>>
}

export type DayStats = {
  readonly count: number
  readonly averageMs: number
  readonly longestMs: number
  /** The agents with the most waiting in total, longest first, at most 3. */
  readonly top: readonly { readonly title: string; readonly totalMs: number }[]
}

/** Storage keys are `stats.<YYYY-MM-DD>`, one per local day. */
export const KEY_PREFIX = 'stats.'
/** Most agent titles kept per day, and characters kept of each: at worst about 170 KB, under Orca's limit. */
export const MAX_AGENTS_PER_DAY = 400
export const MAX_TITLE = 100
/** The `types` key for waits with no known session type; config.json refuses an empty id. */
export const NO_TYPE = ''

export const EMPTY_DAY: DayTotals = { v: 2, count: 0, totalMs: 0, longestMs: 0, agents: {}, types: {} }

const MINUTE = 60_000
const PER_DOUBLING = 16

/**
 * The bucket a wait falls in: bucket k holds waits over 1 min x 2^((k-1)/16), up to 1 min x 2^(k/16).
 * One minute is an edge, so buckets up to 0 are exactly the waits of a minute or less. Waits under a
 * second count as one second.
 */
export const bucketOf = (ms: number): number => Math.ceil(PER_DOUBLING * Math.log2(Math.max(1_000, ms) / MINUTE))

const pad = (n: number): string => String(n).padStart(2, '0')

/** The local day `ms` falls on, as `YYYY-MM-DD`. */
export const dayOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A wait is stored under, and counted on, the day it ended. */
export const storageKey = (ms: number): string => `${KEY_PREFIX}${dayOf(ms)}`

/** The same pane in a later line, under its old key or a new one. */
const successor = (w: Waiting, after: Queue): Waiting | undefined =>
  after.get(entryKey(w)) ??
  (w.remote
    ? undefined
    : [...after.values()].find((n) => !n.remote && (n.paneKey === w.paneKey || (w.terminalId !== undefined && n.terminalId === w.terminalId))))

/** A wait that ended, the pane as it last waited, and the pane's next wait when it moved straight to another resting state. */
export type Finished = { readonly wait: Wait & { readonly type: string }; readonly pane: Waiting; readonly next: Waiting | undefined }

/** The waits that ended between two lines: panes that left, or moved to another resting state. `typeId` names a pane's session type. */
export const finishedWaits = (before: Queue, after: Queue, now: number, typeId: (w: Waiting) => string): Finished[] =>
  [...before.values()].flatMap((pane) => {
    const next = successor(pane, after)
    // Same pane, same state: the wait still goes on.
    if (next?.state === pane.state) return []
    const wait = {
      title: pane.title ?? pane.paneKey,
      type: typeId(pane),
      workspace: pane.workspaceListId ?? pane.workspaceId ?? pane.remote?.hostId ?? null,
      state: pane.state,
      start: pane.since,
      end: now,
      duration: Math.max(0, now - pane.since)
    }
    return [{ wait, pane, next }]
  })

/** Waits grouped by the storage key of the day each ended. */
export const byDay = (waits: readonly Wait[]): ReadonlyMap<string, readonly Wait[]> =>
  waits.reduce((days, w) => {
    const key = storageKey(w.end)
    return new Map([...days, [key, [...(days.get(key) ?? []), w]]])
  }, new Map<string, readonly Wait[]>())

const bump = (counts: Readonly<Record<string, number>>, key: string, by: number): Record<string, number> => ({ ...counts, [key]: (Object.prototype.hasOwnProperty.call(counts, key) ? counts[key]! : 0) + by })

const cutTitle = (title: string): string => [...title].slice(0, MAX_TITLE).join('')

/** The agents with the largest totals, when there are more than a day keeps. */
const capAgents = (agents: Readonly<Record<string, number>>): Readonly<Record<string, number>> => {
  const all = Object.entries(agents)
  return all.length <= MAX_AGENTS_PER_DAY ? agents : Object.fromEntries(all.sort(([, a], [, b]) => b - a).slice(0, MAX_AGENTS_PER_DAY))
}

const addWait = (day: DayTotals, w: Wait): DayTotals => {
  const type = w.type ?? NO_TYPE
  return {
    v: 2,
    count: day.count + 1,
    totalMs: day.totalMs + w.duration,
    longestMs: Math.max(day.longestMs, w.duration),
    agents: bump(day.agents, cutTitle(w.title), w.duration),
    types: { ...day.types, [type]: bump(day.types[type] ?? {}, String(bucketOf(w.duration)), 1) }
  }
}

/** A day's totals with new waits added. */
export const addWaits = (day: DayTotals, waits: readonly Wait[]): DayTotals => {
  const next = waits.reduce(addWait, day)
  return { ...next, agents: capAgents(next.agents) }
}

const STATES: readonly unknown[] = ['blocked', 'waiting', 'done']

const isWait = (value: unknown): value is Wait => {
  if (typeof value !== 'object' || value === null) return false
  const w = value as Readonly<Record<string, unknown>>
  return (
    typeof w.title === 'string' &&
    (typeof w.workspace === 'string' || w.workspace === null) &&
    STATES.includes(w.state) &&
    [w.start, w.end, w.duration].every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

const isCounts = (value: unknown): value is Readonly<Record<string, number>> => isRecord(value) && Object.values(value).every(isAmount)

const isDayTotals = (value: unknown): value is DayTotals =>
  isRecord(value) &&
  value.v === 2 &&
  [value.count, value.totalMs, value.longestMs].every(isAmount) &&
  isCounts(value.agents) &&
  isRecord(value.types) &&
  Object.values(value.types).every(isCounts)

/**
 * What storage holds for a day. A list of waits (older builds, at most the day's newest 500) is
 * summed, skipping anything that is not a wait; anything else is an empty day.
 */
export const parseDay = (raw: unknown): DayTotals =>
  Array.isArray(raw) ? addWaits(EMPTY_DAY, raw.filter(isWait)) : isDayTotals(raw) ? raw : EMPTY_DAY

/** Stats keys older than the last `days` days (today counts as one). */
export const expiredKeys = (keys: readonly string[], now: number, days: number): string[] => {
  const first = new Date(now)
  first.setDate(first.getDate() - (days - 1))
  const oldest = dayOf(first.getTime())
  return keys.filter((k) => k.startsWith(KEY_PREFIX) && k.slice(KEY_PREFIX.length) < oldest)
}

/** A day's summary for the panel. */
export const summarize = (day: DayTotals): DayStats => ({
  count: day.count,
  averageMs: day.count === 0 ? 0 : Math.round(day.totalMs / day.count),
  longestMs: day.longestMs,
  top: Object.entries(day.agents)
    .map(([title, totalMs]) => ({ title, totalMs }))
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 3)
})

/** Days in the panel's wait report, today included. */
export const WEEK_DAYS = 7

/** The storage keys of the last `WEEK_DAYS` local days, today first. */
export const weekKeys = (now: number): string[] =>
  Array.from({ length: WEEK_DAYS }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    return storageKey(d.getTime())
  })

/** One session type's waits over the report's days. */
export type TypeWaits = {
  /** The session type's id, or `NO_TYPE`. */
  readonly type: string
  readonly count: number
  /** Within 2.2% of the true wait (see `Histogram`). */
  readonly medianMs: number
  readonly p90Ms: number
  /** Exact: the share, 0 to 1, that ended within a minute. */
  readonly withinMinute: number
}

/** The middle of a bucket, on the scale the buckets are even on. */
const bucketMs = (bucket: number): number => MINUTE * 2 ** ((bucket - 0.5) / PER_DOUBLING)

/** The wait that `share` of the waits are no longer than (nearest rank). `buckets` is sorted and not empty. */
const percentile = (buckets: readonly (readonly [number, number])[], count: number, share: number): number => {
  const rank = Math.ceil(count * share)
  let seen = 0
  for (const [bucket, waits] of buckets) {
    seen += waits
    if (seen >= rank) return bucketMs(bucket)
  }
  return 0
}

const typeWaits = (type: string, histogram: Histogram): TypeWaits => {
  const buckets = Object.entries(histogram)
    .map(([bucket, waits]) => [Number(bucket), waits] as const)
    .sort(([a], [b]) => a - b)
  const sum = (some: readonly (readonly [number, number])[]): number => some.reduce((n, [, waits]) => n + waits, 0)
  const count = sum(buckets)
  return {
    type,
    count,
    medianMs: percentile(buckets, count, 0.5),
    p90Ms: percentile(buckets, count, 0.9),
    withinMinute: count === 0 ? 0 : sum(buckets.filter(([bucket]) => bucket <= 0)) / count
  }
}

/** Waits per session type over several days: most waits first, those with no known type last. */
export const waitsByType = (days: readonly DayTotals[]): TypeWaits[] => {
  const types = new Map<string, Histogram>()
  for (const [type, histogram] of days.flatMap((day) => Object.entries(day.types)))
    types.set(type, Object.entries(histogram).reduce((all, [bucket, waits]) => bump(all, bucket, waits), types.get(type) ?? {}))
  return [...types]
    .map(([type, histogram]) => typeWaits(type, histogram))
    .filter((t) => t.count > 0)
    .sort((a, b) => Number(a.type === NO_TYPE) - Number(b.type === NO_TYPE) || b.count - a.count)
}

/** "45s", "4m 12s", "1h 3m". */
export const formatDuration = (ms: number): string => {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

/** `formatDuration` without the seconds from 10 minutes up ("25m"): the report's figures are not that exact, and its columns are narrow. */
export const roughDuration = (ms: number): string => (ms >= 10 * MINUTE && ms < 60 * MINUTE ? `${Math.floor(ms / MINUTE)}m` : formatDuration(ms))
