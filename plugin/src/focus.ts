// Where Enter and the button grid type: the pane the last jump opened, and only while that pane is
// the terminal that has focus in Orca (the gate, `gateState`). Pure: src/worker.ts reads Orca and
// keeps the jump target and the focused pane.
//
// The plugin API names the focused workspace and its terminals (`workspace.changed`), but not which
// pane in it has focus. Orca's CLI does: `orca terminal list --json --include-visual-layouts` gives
// each workspace's tab tree with its active tab and active pane. Clicking the panel moves keyboard
// focus into the sidebar but leaves that active pane as it was, so the target holds while the grid
// is pressed.

import { enterState, type EnterState, type JumpTarget } from './enter'

/** The pane presses go to. */
export type FocusTarget = {
  readonly terminalId: string
  /** The pane's title (its tab title when the pane has none). */
  readonly title: string
  /** The workspace's name. */
  readonly workspace: string
  /** Auto jump opened this pane. */
  readonly auto?: boolean
}

/** What the grid shows: on, with where presses go, or off and why. */
export type ButtonTarget = { readonly ok: true; readonly target: FocusTarget } | { readonly ok: false; readonly why: string }

export const NO_FOCUS: ButtonTarget = { ok: false, why: 'Jump to a pane first' }

/** The line above the grid. */
export const targetLine = (state: ButtonTarget): string =>
  state.ok ? `Keys go to ${state.target.title}${state.target.workspace ? ` · ${state.target.workspace}` : ''}${state.target.auto ? ' (auto jump)' : ''}` : state.why

/** Why a press is refused when the panel showed another target than the gate has now (`shown`: the terminal it showed). */
export const shownMismatch = (state: ButtonTarget, shown: string | null | undefined): string | null =>
  state.ok && shown != null && shown !== state.target.terminalId ? `The target changed to ${state.target.title}; check it and press again` : null

/**
 * The gate for Enter and the grid. On only while the last jump's pane (any source: Jump to next, a
 * card's Jump, the key, auto jump) is the focused terminal; the target is then that pane.
 * `focus` is the focused terminal as last read (null: none known yet), `focusWhy` why it is unknown.
 * Before any jump, or with focus on another terminal, it is off and says why. `settling`: a jump is
 * still moving Orca, so a focus read that names another pane (or none yet) is not yet a "focus moved".
 */
export const gateState = (
  jump: JumpTarget | null,
  live: (terminalId: string) => boolean,
  focus: FocusTarget | null,
  focusWhy: string | null,
  settling = false
): ButtonTarget => {
  const enter = enterState(jump, live)
  if (!enter.ok || !jump?.terminalId) return { ok: false, why: enter.ok ? `Orca named no terminal for ${enter.title}` : enter.why }
  if (settling && (focus ? focus.terminalId !== jump.terminalId : focusWhy === null)) return { ok: false, why: `${jump.auto ? 'Auto jump' : 'Jump'} to ${jump.title}: checking that it has focus…` }
  if (!focus) return { ok: false, why: focusWhy ?? `Click into ${jump.title} to enable` }
  if (focus.terminalId !== jump.terminalId) return { ok: false, why: `Focus moved to ${focus.title}; jump or click back to enable` }
  return { ok: true, target: { terminalId: jump.terminalId, title: jump.title, workspace: focus.workspace, ...(jump.auto ? { auto: true } : {}) } }
}

/** The Enter button's state from the gate. */
export const enterFromGate = (gate: ButtonTarget): EnterState => (gate.ok ? { ok: true, title: gate.target.title, terminalId: gate.target.terminalId } : { ok: false, why: gate.why })

/** One terminal pane in a tab's tree, as the CLI's layout names it. */
type LayoutPane = { readonly handle: string; readonly leafId: string | null; readonly title: string | null; readonly active: boolean }

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** Every terminal pane under a node, whatever splits hold them (the tree's shape is Orca's; read loosely). */
const panesUnder = (node: unknown): LayoutPane[] => {
  if (Array.isArray(node)) return node.flatMap(panesUnder)
  if (!isObject(node)) return []
  const handle = node.type === 'terminal' ? str(node.handle) : null
  const self: LayoutPane[] = handle ? [{ handle, leafId: str(node.leafId), title: str(node.paneTitle) ?? str(node.title), active: node.active === true }] : []
  const children = Object.entries(node)
    .filter(([key, value]) => key !== 'handle' && (Array.isArray(value) || isObject(value)))
    .flatMap(([, value]) => panesUnder(value))
  return [...self, ...children]
}

/** The tab groups in a layout's tree (a split of groups holds more than one). */
const groupsUnder = (node: unknown): Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap(groupsUnder)
  if (!isObject(node)) return []
  const self = node.type === 'group' && Array.isArray(node.tabs) ? [node] : []
  const children = Object.entries(node)
    .filter(([key, value]) => key !== 'tabs' && (Array.isArray(value) || isObject(value)))
    .flatMap(([, value]) => groupsUnder(value))
  return [...self, ...children]
}

/** The active pane of one group: its active tab, then that tab's active leaf (else the pane marked active, else its only pane). */
const activeInGroup = (group: Readonly<Record<string, unknown>>): (LayoutPane & { readonly tabTitle: string | null }) | null => {
  const tabs = (group.tabs as unknown[]).filter(isObject)
  const tab = tabs.find((t) => t.tabId === group.activeTabId) ?? (tabs.length === 1 ? tabs[0] : undefined)
  if (!tab) return null
  const panes = panesUnder(tab.panes)
  const pane = panes.find((p) => p.leafId !== null && p.leafId === tab.activeLeafId) ?? panes.find((p) => p.active) ?? (panes.length === 1 ? panes[0] : undefined)
  return pane ? { ...pane, tabTitle: str(tab.title) } : null
}

/**
 * The focused pane of the focused workspace, from the CLI's `visualLayouts`: the layout that holds one
 * of `terminalIds` (the focused workspace's, from `workspace.changed`), then its active pane. With more
 * than one tab group (a split of groups), the first whose active pane is one of `terminalIds`. Null:
 * no layout holds them (a paired host's workspace, or Orca has not drawn it yet).
 */
export const activePane = (layouts: unknown, terminalIds: readonly string[]): { readonly terminalId: string; readonly title: string | null } | null => {
  if (!Array.isArray(layouts) || terminalIds.length === 0) return null
  const ids = new Set(terminalIds)
  const layout = layouts.filter(isObject).find((l) => panesUnder(l.root).some((p) => ids.has(p.handle)))
  if (!layout) return null
  const picks = groupsUnder(layout.root)
    .map(activeInGroup)
    .filter((p): p is NonNullable<typeof p> => p !== null && ids.has(p.handle))
  const pick = picks[0]
  return pick ? { terminalId: pick.handle, title: pick.title ?? pick.tabTitle } : null
}

/** The CLI's JSON answer to its `visualLayouts`, or why it had none. */
export const layoutsOf = (stdout: string): { readonly ok: true; readonly layouts: unknown } | { readonly ok: false; readonly why: string } => {
  try {
    const parsed: unknown = JSON.parse(stdout)
    if (!isObject(parsed)) return { ok: false, why: 'orca CLI: not a JSON object' }
    if (parsed.ok === false) return { ok: false, why: `orca CLI: ${isObject(parsed.error) ? String(parsed.error.message ?? parsed.error.code) : 'failed'}` }
    const result = isObject(parsed.result) ? parsed.result : parsed
    return Array.isArray(result.visualLayouts) ? { ok: true, layouts: result.visualLayouts } : { ok: false, why: 'orca CLI: no visualLayouts in its answer' }
  } catch (error) {
    return { ok: false, why: `orca CLI: bad JSON (${error instanceof Error ? error.message : String(error)})` }
  }
}

/** Every terminal any layout lists, so a target whose terminal closed can be told apart. */
export const allTerminals = (layouts: unknown): readonly string[] => (Array.isArray(layouts) ? layouts.filter(isObject).flatMap((l) => panesUnder(l.root).map((p) => p.handle)) : [])
