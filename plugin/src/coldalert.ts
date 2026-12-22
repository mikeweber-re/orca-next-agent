// Going-cold alerts: one desktop notice when an idle agent's prompt cache is about to go cold, for
// session types with `coldAlert` on. Pure: no Orca calls; src/worker.ts gathers the panes after each
// stats read and holds `alerted`.
import type { Notice } from './notify'
import { formatWait } from './notify'

/** An agent with a known cache end. */
export type CachedPane = {
  readonly key: string
  readonly title: string
  /** The workspace's name, when known. */
  readonly place?: string
  /** When the cache goes cold (ms). */
  readonly expiresAt: number
  /** How long the cache lasts after a turn (ms), when the source says. */
  readonly ttlMs?: number
  /** Idle, and its session type has `coldAlert` on. A working or asking agent is never alerted about. */
  readonly watched: boolean
}

export type ColdPlan = {
  readonly due: readonly CachedPane[]
  /** `alerted` for the next check. A pane leaves it once its cache is refreshed or cold, so each window gets one notice. */
  readonly alerted: ReadonlySet<string>
}

export const planCold = (panes: readonly CachedPane[], alerted: ReadonlySet<string>, now: number, limitMs: number): ColdPlan => {
  const low = panes.filter((p) => p.expiresAt > now && p.expiresAt - now <= limitMs)
  // A cache that never lasts longer than the limit would alert after every turn: leave those out.
  const due = low.filter((p) => p.watched && !alerted.has(p.key) && (p.ttlMs === undefined || p.ttlMs > limitMs))
  return { due, alerted: new Set([...low.filter((p) => alerted.has(p.key)), ...due].map((p) => p.key)) }
}

export const coldNotice = (pane: CachedPane, now: number): Notice => ({
  title: `${pane.title}: cache goes cold in ${formatWait(Math.max(60_000, pane.expiresAt - now))}`,
  body: `Idle${pane.place ? ` in ${pane.place}` : ''}. Send it something to keep the cache warm.`
})
