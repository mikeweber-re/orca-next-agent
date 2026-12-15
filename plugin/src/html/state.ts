// The HTML panel's state and how each message changes it. Pure: src/html/panel.ts holds the state in
// a reducer and feeds it the worker's posts, the person's presses and a clock tick.
import { DEFAULT_CONFIG, type Config } from '../config'
import { NO_TARGET, type EnterState } from '../enter'
import type { Feed } from '../feed'
import type { KeyHints } from '../keys'
import { NO_PANES, type PaneLists } from '../panes'
import type { PanelLine, PanelSection, StalledRow, TypePreviewRow } from '../protocol'
import type { DayStats } from '../stats'
import type { ThemeUi } from './themes'
import { applyEdit, changeCount, draftFrom, moveRow, type TypeEdit, type TypesDraft } from './types-draft'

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
  /** Where the Enter button presses Enter (the last jump's pane), or why it cannot. */
  readonly enter: EnterState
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
  /** Open groups in the settings view (and `<group>:advanced` folds); kept for the session. */
  readonly groups: readonly string[]
  /** The settings view's search box. */
  readonly search: string
  /** Settings rows mid-edit: the text in the box, and why it is not saved (null: fine so far). */
  readonly edits: Readonly<Record<string, FieldEdit>>
  /** Settings rows that just saved, showing "Saved" until `saved-done`. */
  readonly saved: readonly string[]
  /** A file Orca would not open: its path, shown with Copy. */
  readonly file: { readonly path: string; readonly message: string } | null
  /** The row whose hover card opens upward (it sits near the frame's bottom). */
  readonly flipUp: string | null
  /** The section a Working or Idle status bar click asked for (`panel.focusSection`), lit orange for a moment. */
  /** `n` counts the clicks, so a second click on the same section scrolls and lights it again. */
  readonly flash: { readonly section: PanelSection; readonly n: number } | null
  /** The theme editor's draft and boxes (src/html/themes.ts); null until it is touched, and after each visit. */
  readonly themeUi: ThemeUi | null
  /** The session types grid's unsaved draft; null: the grid shows config.json as it is. */
  readonly types: TypesDraft | null
  /** The grid row whose editor is open (a type id, or `other`). */
  readonly typesOpen: string | null
  /** Who lands where under the draft (worker `categories.preview`); null until asked. */
  readonly typesPreview: readonly TypePreviewRow[] | null
  /** An inline question the grid is asking: leave with unsaved changes, or delete a type. */
  readonly typesConfirm: TypesConfirm | null
  /** A Save is on its way to the worker. */
  readonly typesSaving: boolean
  readonly now: number
}

export type TypesConfirm = { readonly kind: 'leave' } | { readonly kind: 'delete'; readonly row: string }

/** The settings row id the grid's Save reports under (`field-saved`, `field-error`). */
export const TYPES_FIELD = 'categories'

/** A settings row mid-edit: `raw` is what the box shows instead of the saved value. */
export type FieldEdit = { readonly raw: string; readonly error: string | null }

export const initialState = (now: number): PanelState => ({
  line: null,
  panes: NO_PANES,
  stalled: [],
  feed: null,
  config: DEFAULT_CONFIG,
  keys: null,
  auto: false,
  enter: NO_TARGET,
  today: null,
  note: null,
  open: null,
  full: [],
  drafts: {},
  sections: [],
  view: 'queue',
  orcaSettings: {},
  groups: [],
  search: '',
  edits: {},
  saved: [],
  file: null,
  flipUp: null,
  flash: null,
  themeUi: null,
  types: null,
  typesOpen: null,
  typesPreview: null,
  typesConfirm: null,
  typesSaving: false,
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
  | { readonly type: 'enter'; readonly enter: EnterState }
  | { readonly type: 'today'; readonly today: DayStats }
  | { readonly type: 'note'; readonly note: string | null }
  | { readonly type: 'toggle-card'; readonly key: string }
  | { readonly type: 'toggle-full'; readonly key: string }
  | { readonly type: 'draft'; readonly key: string; readonly text: string }
  | { readonly type: 'toggle-section'; readonly section: Section }
  | { readonly type: 'flip'; readonly key: string | null }
  /** `force`: leave even with an unsaved session types draft (else the grid asks first). */
  | { readonly type: 'view'; readonly view: 'queue' | 'settings'; readonly force?: true }
  | { readonly type: 'settings'; readonly values: Readonly<Record<string, unknown>> }
  | { readonly type: 'setting'; readonly key: string; readonly value: unknown }
  | { readonly type: 'toggle-group'; readonly id: string }
  | { readonly type: 'search'; readonly text: string }
  /** A settings box's text, and why it cannot be saved yet (null: it can). */
  | { readonly type: 'field-edit'; readonly id: string; readonly raw: string; readonly error: string | null }
  /** Puts the saved value back in a box (Escape). */
  | { readonly type: 'field-clear'; readonly id: string }
  | { readonly type: 'field-saved'; readonly id: string }
  /** The worker refused a row's write: the message shows under that row. */
  | { readonly type: 'field-error'; readonly id: string; readonly message: string }
  | { readonly type: 'saved-done'; readonly id: string }
  | { readonly type: 'file'; readonly file: { readonly path: string; readonly message: string } | null }
  | { readonly type: 'focus-section'; readonly section: PanelSection }
  | { readonly type: 'flash-done' }
  /** The theme editor's next state (src/html/themes.ts works it out); null drops the draft. */
  | { readonly type: 'theme-ui'; readonly ui: ThemeUi | null }
  | { readonly type: 'tick'; readonly now: number }
  /** Session types grid: one edit to the draft (starts one from config.json if none). */
  | { readonly type: 'cat-edit'; readonly edit: TypeEdit }
  | { readonly type: 'cat-move'; readonly id: string; readonly by: -1 | 1 }
  /** The draft went to the worker; `field-saved` / `field-error` for TYPES_FIELD answer it. */
  | { readonly type: 'cat-save' }
  | { readonly type: 'cat-discard' }
  | { readonly type: 'cat-open'; readonly id: string | null }
  | { readonly type: 'cat-preview'; readonly panes: readonly TypePreviewRow[] }
  | { readonly type: 'cat-confirm'; readonly confirm: TypesConfirm | null }

const without = <T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

/** How many unsaved changes the session types draft holds (0 with no draft). */
export const typesDirty = (state: Pick<PanelState, 'types' | 'config'>): number => (state.types ? changeCount(state.types, draftFrom(state.config)) : 0)

const draftOf = (state: PanelState): TypesDraft => state.types ?? draftFrom(state.config)

const withoutPrefix = <T>(record: Readonly<Record<string, T>>, prefix: string): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => !k.startsWith(prefix)))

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
    case 'enter':
      return { ...state, enter: msg.enter }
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
      if (msg.view === 'queue' && state.view === 'settings' && !msg.force && typesDirty(state) > 0) return { ...state, typesConfirm: { kind: 'leave' } }
      // Open groups stay open for the session; edits and the search start fresh on each visit.
      return { ...state, view: msg.view, search: '', edits: {}, saved: [], file: null, themeUi: null, typesConfirm: null, ...(msg.force ? { types: null, typesSaving: false } : {}) }
    case 'settings':
      return { ...state, orcaSettings: msg.values, auto: msg.values.autoNext === true }
    case 'setting':
      return { ...state, orcaSettings: { ...state.orcaSettings, [msg.key]: msg.value }, ...(msg.key === 'autoNext' ? { auto: msg.value === true } : {}) }
    case 'toggle-group':
      return { ...state, groups: toggle(state.groups, msg.id) }
    case 'search':
      return { ...state, search: msg.text }
    case 'field-edit':
      return { ...state, edits: { ...state.edits, [msg.id]: { raw: msg.raw, error: msg.error } }, saved: state.saved.filter((id) => id !== msg.id) }
    case 'field-clear':
      return { ...state, edits: without(state.edits, msg.id) }
    case 'field-saved':
      if (msg.id === TYPES_FIELD) return { ...state, types: null, typesSaving: false, edits: withoutPrefix(without(state.edits, msg.id), 'cat:'), saved: [...state.saved.filter((id) => id !== msg.id), msg.id] }
      return { ...state, edits: without(state.edits, msg.id), saved: [...state.saved.filter((id) => id !== msg.id), msg.id] }
    case 'field-error':
      if (msg.id === TYPES_FIELD) return { ...state, typesSaving: false, edits: { ...state.edits, [msg.id]: { raw: '', error: msg.message } } }
      return { ...state, edits: { ...state.edits, [msg.id]: { raw: state.edits[msg.id]?.raw ?? '', error: msg.message } }, saved: state.saved.filter((id) => id !== msg.id) }
    case 'saved-done':
      return state.saved.includes(msg.id) ? { ...state, saved: state.saved.filter((id) => id !== msg.id) } : state
    case 'file':
      return { ...state, file: msg.file }
    case 'focus-section':
      // Back to the queue, with that section open (needs never folds), and lit until `flash-done`.
      return {
        ...state,
        view: 'queue',
        search: '',
        edits: {},
        saved: [],
        file: null,
        themeUi: null,
        sections: msg.section === 'needs' || state.sections.includes(msg.section) ? state.sections : [...state.sections, msg.section],
        flash: { section: msg.section, n: (state.flash?.n ?? 0) + 1 }
      }
    case 'flash-done':
      return state.flash === null ? state : { ...state, flash: null }
    case 'theme-ui':
      return { ...state, themeUi: msg.ui }
    case 'tick':
      return { ...state, now: msg.now }
    case 'cat-edit': {
      const next = applyEdit(draftOf(state), msg.edit)
      // An id change carries the open editor and its chip boxes along with the row.
      const renamed = msg.edit.kind === 'id' && state.typesOpen === msg.edit.row && next !== draftOf(state) ? msg.edit.id.trim() : state.typesOpen
      const added = msg.edit.kind === 'add' || msg.edit.kind === 'duplicate' ? (next.rows.find((r) => !draftOf(state).rows.some((o) => o.id === r.id))?.id ?? state.typesOpen) : renamed
      const deleted = msg.edit.kind === 'delete'
      return {
        ...state,
        types: next,
        typesOpen: deleted && state.typesOpen === msg.edit.row ? null : added,
        typesConfirm: deleted ? null : state.typesConfirm,
        edits: without(state.edits, TYPES_FIELD)
      }
    }
    case 'cat-move':
      return { ...state, types: moveRow(draftOf(state), msg.id, msg.by) }
    case 'cat-save':
      return { ...state, typesSaving: true, edits: without(state.edits, TYPES_FIELD) }
    case 'cat-discard':
      return { ...state, types: null, typesConfirm: null, typesSaving: false, edits: withoutPrefix(without(state.edits, TYPES_FIELD), 'cat:') }
    case 'cat-open':
      return { ...state, typesOpen: state.typesOpen === msg.id ? null : msg.id, typesConfirm: null }
    case 'cat-preview':
      return { ...state, typesPreview: msg.panes }
    case 'cat-confirm':
      return { ...state, typesConfirm: msg.confirm }
  }
}

/** The open card's key while it is still in line, else null (a card that left closes). */
export const openKey = (state: Pick<PanelState, 'open' | 'line'>): string | null =>
  state.open !== null && (state.line?.rows ?? []).some((row) => row.key === state.open) ? state.open : null
