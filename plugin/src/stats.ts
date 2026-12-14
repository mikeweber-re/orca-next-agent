// Wait-time stats: every finished wait (a pane entering the line until it leaves it), stored per day,
// and today's summary for the panel. Pure: no Orca calls (src/worker.ts writes, src/html/panel.ts reads).
import { entryKey, type Queue, type Waiting } from './queue'

/** One finished wait. Plain JSON, as it sits in `orca.storage`. */
export type Wait = {
  readonly title: string
  /** The workspace id (local panes) or the paired host id; null when Orca named neither. */
  readonly workspace: string | null
  readonly state: Waiting['state']
  readonly start: number
  readonly end: number
  readonly duration: number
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
/** Most waits kept per day; older ones of that day drop first. */
export const MAX_PER_DAY = 500

const pad = (n: number): string => String(n).padStart(2, '0')

/** The local day `ms` falls on, as `YYYY-MM-DD`. */
export const dayOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A wait is stored under, and counted on, the day it ended. */
export const storageKey = (ms: number): string => `${KEY_PREFIX}${dayOf(ms)}`

/** True when a pane's successor in the line is the same wait still going (same pane, same state). */
const continues = (w: Waiting, after: Queue): boolean => {
  const next =
    after.get(entryKey(w)) ??
    (w.remote
      ? undefined
      : [...after.values()].find((n) => !n.remote && (n.paneKey === w.paneKey || (w.terminalId !== undefined && n.terminalId === w.terminalId))))
  return next !== undefined && next.state === w.state
}

/** The waits that ended between two lines: panes that left, or moved to another resting state. */
export const finishedWaits = (before: Queue, after: Queue, now: number): Wait[] =>
  [...before.values()]
    .filter((w) => !continues(w, after))
    .map((w) => ({
      title: w.title ?? w.paneKey,
      workspace: w.workspaceListId ?? w.workspaceId ?? w.remote?.hostId ?? null,
      state: w.state,
      start: w.since,
      end: now,
      duration: Math.max(0, now - w.since)
    }))

/** Waits grouped by the storage key of the day each ended. */
export const byDay = (waits: readonly Wait[]): ReadonlyMap<string, readonly Wait[]> =>
  waits.reduce((days, w) => {
    const key = storageKey(w.end)
    return new Map([...days, [key, [...(days.get(key) ?? []), w]]])
  }, new Map<string, readonly Wait[]>())

/** A day's waits with new ones added, capped at `MAX_PER_DAY`. */
export const addWaits = (day: readonly Wait[], waits: readonly Wait[]): Wait[] => [...day, ...waits].slice(-MAX_PER_DAY)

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

/** What storage holds for a day; anything that is not a wait is skipped. */
export const parseWaits = (raw: unknown): Wait[] => (Array.isArray(raw) ? raw.filter(isWait) : [])

/** Stats keys older than the last `days` days (today counts as one). */
export const expiredKeys = (keys: readonly string[], now: number, days: number): string[] => {
  const first = new Date(now)
  first.setDate(first.getDate() - (days - 1))
  const oldest = dayOf(first.getTime())
  return keys.filter((k) => k.startsWith(KEY_PREFIX) && k.slice(KEY_PREFIX.length) < oldest)
}

/** The summary of the waits that ended on `day` (`YYYY-MM-DD`). */
export const aggregate = (waits: readonly Wait[], day: string): DayStats => {
  const today = waits.filter((w) => dayOf(w.end) === day)
  const total = today.reduce((sum, w) => sum + w.duration, 0)
  const perAgent = today.reduce((m, w) => new Map([...m, [w.title, (m.get(w.title) ?? 0) + w.duration]]), new Map<string, number>())
  return {
    count: today.length,
    averageMs: today.length === 0 ? 0 : Math.round(total / today.length),
    longestMs: today.reduce((max, w) => Math.max(max, w.duration), 0),
    top: [...perAgent]
      .map(([title, totalMs]) => ({ title, totalMs }))
      .sort((a, b) => b.totalMs - a.totalMs)
      .slice(0, 3)
  }
}

/** "45s", "4m 12s", "1h 3m". */
export const formatDuration = (ms: number): string => {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}
