// Is the right sidebar showing one of our panels? Orca gives a plugin no sidebar state, and
// `sidebar.right.toggle` hides an open sidebar, so the panels tell the worker when the person can
// see them (`panel.visible`; the HTML panel checks its own frame, see `frameVisible`). A panel repeats it while it stays
// visible, so one that closed without saying so drops out after `SEEN_TTL_MS`. Pure.

/** A panel re-reports every `HEARTBEAT_MS` while visible; the worker trusts a report this long. */
export const HEARTBEAT_MS = 30_000
export const SEEN_TTL_MS = 70_000

/** Panel id to when it last said it was visible (ms). */
export type Seen = ReadonlyMap<string, number>

export const reportVisible = (seen: Seen, panelId: string, visible: boolean, now: number): Seen =>
  visible ? new Map([...seen, [panelId, now]]) : new Map([...seen].filter(([id]) => id !== panelId))

/** True when some panel said it was visible within `SEEN_TTL_MS`. */
export const panelShown = (seen: Seen, now: number): boolean => [...seen.values()].some((at) => now - at <= SEEN_TTL_MS)

/**
 * The HTML panel's own guess at "the person can see me": the page is visible and the frame has a
 * size. A frame hidden with display:none keeps `visibilityState` "visible" but measures 0 by 0.
 */
export const frameVisible = (visibilityState: string, width: number, height: number): boolean =>
  visibilityState === 'visible' && width > 0 && height > 0

/** Send on a change, and repeat `true` every `HEARTBEAT_MS`. `last` null: nothing sent yet. */
export const shouldReport = (last: boolean | null, visible: boolean, sentAt: number, now: number): boolean =>
  visible !== last || (visible && now - sentAt >= HEARTBEAT_MS)
