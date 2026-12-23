// Jump back: the panes you were in when each jump took you away, oldest first, so Back can return to
// them one at a time. Pure: src/worker.ts reads which pane has focus before a jump and moves Orca.
import type { RemotePane } from './queue'

/** A pane a jump left. */
export type BackEntry = {
  /** Its local terminal id, or a paired host's queue key. */
  readonly key: string
  readonly title: string
  /** The workspace's name; '' when unknown. */
  readonly workspace: string
  /** The focused workspace's id, for the fallback when its tab will not reveal; null on a paired host. */
  readonly workspaceId: string | null
  /** Set for a paired host's pane. */
  readonly remote: RemotePane | null
}

/** What the panel's Back row shows; null: nothing to go back to, so no row. */
export type BackState = { readonly title: string; readonly workspace: string } | null

/** How many panes Back remembers. */
export const TRAIL_MAX = 20

/** Adds the pane a jump to `to` leaves. A jump to the pane you are in, or a second one from the same pane, adds nothing. */
export const leave = (trail: readonly BackEntry[], from: BackEntry | null, to: string): readonly BackEntry[] =>
  from === null || from.key === to || trail.at(-1)?.key === from.key ? trail : [...trail, from].slice(-TRAIL_MAX)

/** The newest pane that is not the one in front of you, and the trail left once you are there. */
export const stepBack = (trail: readonly BackEntry[], current: string | null): { readonly entry: BackEntry; readonly rest: readonly BackEntry[] } | null => {
  const at = trail.reduce((last, entry, i) => (entry.key !== current ? i : last), -1)
  const entry = trail[at]
  return entry ? { entry, rest: trail.slice(0, at) } : null
}

export const backState = (trail: readonly BackEntry[], current: string | null): BackState => {
  const step = stepBack(trail, current)
  return step ? { title: step.entry.title, workspace: step.entry.workspace } : null
}
