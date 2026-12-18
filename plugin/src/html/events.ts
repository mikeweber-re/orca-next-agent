// What the Events tab and the ticker show of the live event feed (src/events.ts). Pure, so node
// tests cover merging, the ticker window and the icons; src/html/view.ts draws them.
import { EVENTS_CAP, type EventKind, type PanelEvent } from '../events'
import type { IconName } from './ui'

/** How long an event stays in the ticker (its CSS animation runs this long too). */
export const TICKER_MS = 8_000
/** The ticker's lines. */
export const TICKER_LINES = 2

export const EVENT_ICON: Readonly<Record<EventKind, IconName>> = {
  jump: 'next',
  'auto-jump': 'zap',
  'idle-jump': 'clock',
  'form-answered': 'file',
  'form-left': 'warning',
  'form-cancelled': 'close',
  toggle: 'toggle',
  rule: 'shield',
  resolved: 'check'
}

/** Events from both lists, newest first, each once (by id), at most EVENTS_CAP. */
export const mergeEvents = (current: readonly PanelEvent[], incoming: readonly PanelEvent[]): readonly PanelEvent[] => {
  const byId = new Map([...current, ...incoming].map((event) => [event.id, event]))
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, EVENTS_CAP)
}

/** The highest id in a list, or 0. */
export const lastId = (events: readonly PanelEvent[]): number => events.reduce((max, event) => Math.max(max, event.id), 0)

/** What the ticker shows now: the newest events from the last TICKER_MS, at most TICKER_LINES. Empty: the ticker hides. */
export const tickerEvents = (events: readonly PanelEvent[], now: number, windowMs: number = TICKER_MS): readonly PanelEvent[] =>
  events.filter((event) => now - event.ts < windowMs).slice(0, TICKER_LINES)
