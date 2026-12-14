// The HTML panel (spike, T239): the queue in an isolated frame, drawn by src/html/view.ts and styled
// by src/html/style.ts. Orca wraps this module in a generated page and gives it the global `orca`.
import type { KeyHintsPayload, PanelLine } from '../protocol'
import type { PaneLists } from '../panes'
import { actionOf, INITIAL_VIEW, renderPanel, runAction, type Bridge, type ViewState } from './view'
import { PANEL_CSS } from './style'

/** Ages on screen move on without a worker post. */
const TICK_MS = 15_000

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.append(style)

const root = document.createElement('div')
document.body.append(root)

let view: ViewState = { ...INITIAL_VIEW, now: Date.now() }

// NOTE: redraws the whole panel on each change. Fine for a few dozen rows; a keyed DOM patch
// (or keeping the hovered row's card open across redraws) is the upgrade for the full rewrite.
const draw = (): void => {
  root.innerHTML = renderPanel(view)
}

const setView = (patch: Partial<ViewState>): void => {
  view = { ...view, ...patch, now: Date.now() }
  draw()
}

const bridge = orca.plugin as unknown as Bridge

root.addEventListener('click', (event) => {
  const target = (event.target as Element | null)?.closest<HTMLElement>('[data-act]')
  const action = target ? actionOf(target.dataset) : null
  if (!action) return
  void runAction(action, bridge).then((note) => setView({ note }))
})

orca.plugin.on('queue.changed', (line: PanelLine) => setView({ line }))
orca.plugin.on('panes.changed', (panes: PaneLists) => setView({ panes }))
orca.plugin.on('keys.changed', ({ keys }: KeyHintsPayload) => setView({ keys }))

const load = async (): Promise<void> => {
  try {
    const [line, panes, { keys }] = await Promise.all([orca.plugin.request('queue.get'), orca.plugin.request('panes.get'), orca.plugin.request('keys.get')])
    setView({ line, panes, keys })
  } catch (error) {
    setView({ line: { rows: [], snoozed: [] }, note: `Could not reach the worker (${error instanceof Error ? error.message : String(error)})` })
  }
}

setInterval(() => setView({}), TICK_MS)
draw()
void load()
