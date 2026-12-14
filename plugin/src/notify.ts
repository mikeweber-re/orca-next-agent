// Desktop notifications for long waits. Pure: no Orca calls. The worker holds `notified` and the timer.
//
// A wait is one stay in the line: it starts when a pane joins and ends when it leaves. A pane that
// changes state inside the line (waiting to blocked) is the same wait; one that leaves and comes
// back starts a new one.

import type { Config } from './config'
import { entryKey, ordered, type Queue, type Waiting } from './queue'

export type NotifySettings = Config['notify']

export type Notice = { readonly title: string; readonly body: string }

export type NotifyInput = {
  readonly settings: NotifySettings
  readonly queue: Queue
  /** How many were in line at the previous check. */
  readonly previousCount: number
  /** Queue keys already notified for their current wait. */
  readonly notified: ReadonlySet<string>
  readonly now: number
  /** Inside notify.quietHours: ms until they end. Nothing is sent; the next check runs then. */
  readonly quietForMs?: number | null
  /** A pane's wait before its notice, when its session type overrides notify.afterMinutes. */
  readonly afterMsOf?: (w: Waiting) => number | null
}

export type NotifyPlan = {
  /** The panes to notify about now, oldest first, with whether this is the "first in line" notice. */
  readonly due: readonly { readonly pane: Waiting; readonly first: boolean }[]
  /** `notified` for the next check: panes that left the line are forgotten, panes notified now are added. */
  readonly notified: ReadonlySet<string>
  /** Milliseconds until the next pane passes `afterMinutes`, or null when none is pending. */
  readonly nextInMs: number | null
}

const afterMs = (settings: NotifySettings): number => settings.afterMinutes * 60_000

export const planNotify = ({ settings, queue, previousCount, notified, now, quietForMs = null, afterMsOf = () => null }: NotifyInput): NotifyPlan => {
  const inLine = ordered(queue)
  const stillHere = new Set([...notified].filter((key) => queue.has(key)))
  if (!settings.enabled) return { due: [], notified: stillHere, nextInMs: null }
  // Quiet hours: nothing now, and no pane is marked notified, so long waits get their notice after.
  if (quietForMs !== null && quietForMs > 0) return { due: [], notified: stillHere, nextInMs: inLine.length > 0 ? quietForMs + 1 : null }
  const limitOf = (w: Waiting): number => afterMsOf(w) ?? afterMs(settings)
  const pending = inLine.filter((w) => !stillHere.has(entryKey(w)))
  const long = pending.filter((w) => now - w.since >= limitOf(w))
  const firstOne = settings.onFirst && previousCount === 0 && inLine.length === 1 && long.length === 0 ? inLine : []
  const waits = pending.filter((w) => now - w.since < limitOf(w)).map((w) => w.since + limitOf(w) - now)
  return {
    due: [...firstOne.map((pane) => ({ pane, first: true })), ...long.map((pane) => ({ pane, first: false }))],
    notified: new Set([...stillHere, ...long.map(entryKey)]),
    nextInMs: waits.length > 0 ? Math.min(...waits) : null
  }
}

/** "12 min", "1 h 5 min". */
export const formatWait = (ms: number): string => {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
}

/** Title names the agent and its state; body says how long and where. `place` is the workspace name or host. */
export const noticeText = (pane: Waiting, first: boolean, place: string, now: number): Notice => ({
  title: `${pane.title ?? pane.paneKey} is ${pane.state}`,
  body: `${first ? 'Now waiting for you' : `Waiting for you for ${formatWait(now - pane.since)}`} in ${place}`
})
