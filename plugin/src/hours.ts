// Local-time windows ("HH:MM" to "HH:MM") for autoForm.activeHours and notify.quietHours. Pure.

/** A daily window in local time. `from` after `to` runs past midnight ("22:00" to "07:00"). */
export type Hours = { readonly from: string; readonly to: string }

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Minutes after midnight for "HH:MM", or null when it is not one. */
export const toMinutes = (text: string): number | null => {
  const m = HHMM.exec(text.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** Why `value` is not a usable window, or null. */
export const hoursProblem = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'expected { from: "HH:MM", to: "HH:MM" } or null'
  const { from, to, ...rest } = value as Record<string, unknown>
  const extra = Object.keys(rest)[0]
  if (extra) return `${extra}: unknown key`
  if (typeof from !== 'string' || toMinutes(from) === null) return `from: expected "HH:MM" (00:00 to 23:59), got ${JSON.stringify(from)}`
  if (typeof to !== 'string' || toMinutes(to) === null) return `to: expected "HH:MM" (00:00 to 23:59), got ${JSON.stringify(to)}`
  return null
}

/** Minutes after local midnight at `now` (ms). */
export const localMinutes = (now: number): number => {
  const d = new Date(now)
  return d.getHours() * 60 + d.getMinutes()
}

/** Whether `now` falls inside the window. `from` equal to `to` is the whole day. */
export const inHours = (hours: Hours, now: number): boolean => {
  const from = toMinutes(hours.from) ?? 0
  const to = toMinutes(hours.to) ?? 0
  const at = localMinutes(now)
  if (from === to) return true
  return from < to ? at >= from && at < to : at >= from || at < to
}

/** Milliseconds from `now` until the window ends (0 when outside it). Used to wake a check when quiet hours end. */
export const msUntilEnd = (hours: Hours, now: number): number => {
  if (!inHours(hours, now)) return 0
  const to = toMinutes(hours.to) ?? 0
  const d = new Date(now)
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(to / 60), to % 60, 0, 0).getTime()
  return end > now ? end - now : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, Math.floor(to / 60), to % 60, 0, 0).getTime() - now
}

export const hoursText = (hours: Hours): string => `${hours.from}-${hours.to}`
