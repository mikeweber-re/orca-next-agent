// The HTML panel's state and how each message changes it. Pure: src/html/panel.ts holds the state in
// a reducer and feeds it the worker's posts, the person's presses and a clock tick.
import { DEFAULT_CONFIG, type Config } from '../config'
import type { Feed } from '../feed'
import type { KeyHints } from '../keys'
import { NO_PANES, type PaneLists } from '../panes'
import type { PanelLine, PanelSection, StalledRow } from '../protocol'
import type { DayStats } from '../stats'

/** The folding sections under the line. Each starts closed every time the panel opens. */
export const SECTIONS = ['working', 'idle', 'snoozed', 'resolved', 'more'] as const
export type Section = (typeof SECTIONS)[number]

export type PanelState = {
  /** null until the worker first answers. */
  readonly line: PanelLine | null
  readonly panes: PaneLists
  /** Agents whose terminal closed while they waited. */
  readonly stalled: readonly StalledRow[]
  /** null until the worker first answers. */
  readonly feed: Feed | null
  /** `~/.orca-next-agent/config.json`; the defaults until the worker answers. */
  readonly config: Config
  /** This machine's shortcut names; null while the shortcuts are off or unknown. */
  readonly keys: KeyHints | null
  /** The `autoNext` setting. */
  readonly auto: boolean
  /** Today's waits, summed; null until read. */
  readonly today: DayStats | null
  /** What the last action said when it did not simply work. */
  readonly note: string | null
  /** The open card's key, one at a time; null: every card closed, which is how each open of the panel starts. */
  readonly open: string | null
  /** Cards whose prompt shows in full. */
  readonly full: readonly string[]
  /** What each card's reply box holds, by queue key. */
  readonly drafts: Readonly<Record<string, string>>
  /** Open sections. */
  readonly sections: readonly Section[]
  /** The queue, or the settings view behind the gear. */
  readonly view: 'queue' | 'settings'
  /** The plugin's Orca settings (`orca.settings.get()`); empty until read. */
  readonly orcaSettings: Readonly<Record<string, unknown>>
  /** Open groups in the settings view; all closed each time the view opens. */
  readonly groups: readonly string[]
  /** A file Orca would not open: its path, shown with Copy. */
  readonly file: { readonly path: string; readonly message: string } | null
  /** The row whose hover card opens upward (it sits near the frame's bottom). */
  readonly flipUp: string | null
  /** The section a Working or Idle status bar click asked for (`panel.focusSection`), lit orange for a moment. */
  /** `n` counts the clicks, so a second click on the same section scrolls and lights it again. */
  readonly flash: { readonly section: PanelSection; readonly n: number } | null
  readonly now: number
}

export const initialState = (now: number): PanelState => ({
  line: null,
  panes: NO_PANES,
  stalled: [],
  feed: null,
  config: DEFAULT_CONFIG,
  keys: null,
  auto: false,
  today: null,
  note: null,
  open: null,
  full: [],
  drafts: {},
  sections: [],
  view: 'queue',
  orcaSettings: {},
  groups: [],
  file: null,
  flipUp: null,
  flash: null,
  now
})

export type Msg =
  | { readonly type: 'line'; readonly line: PanelLine }
  | { readonly type: 'panes'; readonly panes: PaneLists }
  | { readonly type: 'stalled'; readonly stalled: readonly StalledRow[] }
  | { readonly type: 'feed'; readonly feed: Feed }
  | { readonly type: 'config'; readonly config: Config }
  | { readonly type: 'keys'; readonly keys: KeyHints | null }
  | { readonly type: 'auto'; readonly on: boolean }
  | { readonly type: 'today'; readonly today: DayStats }
  | { readonly type: 'note'; readonly note: string | null }
  | { readonly type: 'toggle-card'; readonly key: string }
  | { readonly type: 'toggle-full'; readonly key: string }
  | { readonly type: 'draft'; readonly key: string; readonly text: string }
  | { readonly type: 'toggle-section'; readonly section: Section }
  | { readonly type: 'flip'; readonly key: string | null }
  | { readonly type: 'view'; readonly view: 'queue' | 'settings' }
  | { readonly type: 'settings'; readonly values: Readonly<Record<string, unknown>> }
  | { readonly type: 'setting'; readonly key: string; readonly value: unknown }
  | { readonly type: 'toggle-group'; readonly id: string }
  | { readonly type: 'file'; readonly file: { readonly path: string; readonly message: string } | null }
  | { readonly type: 'focus-section'; readonly section: PanelSection }
  | { readonly type: 'flash-done' }
  | { readonly type: 'tick'; readonly now: number }

const toggle = <T>(list: readonly T[], item: T): readonly T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

export const reduce = (state: PanelState, msg: Msg): PanelState => {
  switch (msg.type) {
    case 'line':
      return { ...state, line: msg.line }
    case 'panes':
      return { ...state, panes: msg.panes }
    case 'stalled':
      return { ...state, stalled: msg.stalled }
    case 'feed':
      return { ...state, feed: msg.feed }
    case 'config':
      return { ...state, config: msg.config }
    case 'keys':
      return { ...state, keys: msg.keys }
    case 'auto':
      return { ...state, auto: msg.on, orcaSettings: { ...state.orcaSettings, autoNext: msg.on } }
    case 'today':
      return { ...state, today: msg.today }
    case 'note':
      return { ...state, note: msg.note }
    case 'toggle-card':
      return { ...state, open: state.open === msg.key ? null : msg.key }
    case 'toggle-full':
      return { ...state, full: toggle(state.full, msg.key) }
    case 'draft':
      return { ...state, drafts: { ...state.drafts, [msg.key]: msg.text } }
    case 'toggle-section':
      return { ...state, sections: toggle(state.sections, msg.section) }
    case 'flip':
      return state.flipUp === msg.key ? state : { ...state, flipUp: msg.key }
    case 'view':
      return { ...state, view: msg.view, groups: [], file: null }
    case 'settings':
      return { ...state, orcaSettings: msg.values, auto: msg.values.autoNext === true }
    case 'setting':
      return { ...state, orcaSettings: { ...state.orcaSettings, [msg.key]: msg.value }, ...(msg.key === 'autoNext' ? { auto: msg.value === true } : {}) }
    case 'toggle-group':
      return { ...state, groups: toggle(state.groups, msg.id) }
    case 'file':
      return { ...state, file: msg.file }
    case 'focus-section':
      // Back to the queue, with that section open (needs never folds), and lit until `flash-done`.
      return {
        ...state,
        view: 'queue',
        groups: [],
        file: null,
        sections: msg.section === 'needs' || state.sections.includes(msg.section) ? state.sections : [...state.sections, msg.section],
        flash: { section: msg.section, n: (state.flash?.n ?? 0) + 1 }
      }
    case 'flash-done':
      return state.flash === null ? state : { ...state, flash: null }
    case 'tick':
      return { ...state, now: msg.now }
  }
}

/** The open card's key while it is still in line, else null (a card that left closes). */
export const openKey = (state: Pick<PanelState, 'open' | 'line'>): string | null =>
  state.open !== null && (state.line?.rows ?? []).some((row) => row.key === state.open) ? state.open : null
