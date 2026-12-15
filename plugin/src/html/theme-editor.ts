// The gear's Theme section: a strip of presets and saved themes, an editor for the draft, a live
// preview, import and export, and a sticky bar with Discard, Save as and Apply. Nothing is written
// until Apply (panel.theme and panel.themeName), Save as or Delete (panel.themes). Plain functions of
// props; the draft lives in PanelState.themeUi and every step is worked out in src/html/themes.ts.
import type { SavedTheme } from '../config'
import type { SettingsCtx } from './settings-view'
import { buttonsDirty, typesDirty } from './state'
import {
  activeName,
  allThemes,
  applyPatch,
  baseColor,
  changeCount,
  checkSaveName,
  colorEdit,
  deletePatch,
  exportJson,
  isDirty,
  isPreset,
  KEY_LABELS,
  loadImport,
  parseImport,
  pick,
  PRESETS,
  previewVars,
  resetColor,
  savePatch,
  setColor,
  setUsage,
  stripes,
  uiOf,
  type ThemeKey,
  type ThemeMode,
  type ThemeUi
} from './themes'
import { html, icon, type VNode } from './ui'

type TextEvent = { readonly currentTarget: { readonly value: string } }
type KeyEvent = TextEvent & { readonly key: string; readonly preventDefault: () => void }

/** The state ids Apply and Save as report on (as settings rows do: "Saved", or the worker's message). */
export const APPLY_ID = 'theme'
export const SAVED_ID = 'theme:saved'
/** The Advanced greys fold, kept open with the other folds. */
export const GREYS_ID = 'theme:greys'

const KEY_HELP: Readonly<Record<ThemeKey, string>> = {
  accent: 'Jump buttons, waiting dots, switches, focus.',
  bg: 'Behind everything.',
  surface: 'Rows and cards.',
  raise: 'Hovered and open rows.',
  line: 'Borders and dividers.',
  lineStrong: 'Borders that stand out.',
  text: 'Main text.',
  muted: 'Ages, help and other quiet text.'
}

const GREYS: readonly ThemeKey[] = ['bg', 'surface', 'raise', 'line', 'lineStrong', 'text', 'muted']

type Ed = { readonly ctx: SettingsCtx; readonly ui: ThemeUi; readonly set: (ui: ThemeUi | null) => void }

const low = (v: string | null): string | null => (v === null ? null : v.toLowerCase())

// --- Strip ---

const Card = ({ ctx, ui, set }: Ed, theme: SavedTheme, inUse: boolean): VNode => {
  const [a, b, c] = stripes(theme)
  const picked = ui.base !== null && ui.base.toLowerCase() === theme.name.toLowerCase()
  const preset = PRESETS.find((p) => p.name === theme.name)
  return html`<button
    key=${theme.name}
    class=${`na-preset${picked ? ' is-on' : ''}`}
    aria-label=${`Theme ${theme.name}`}
    aria-pressed=${picked ? 'true' : 'false'}
    onClick=${() => set(pick(ui, theme))}
  >
    <span class="na-sw3" aria-hidden="true"><i style=${`background:${a}`}></i><i style=${`background:${b}`}></i><i style=${`background:${c}`}></i></span>
    <span class="na-preset-name">${theme.name}${inUse && html`<em class="na-preset-dot" title="In use"></em>`}</span>
    <small class="na-preset-note">${inUse ? 'in use' : (preset?.note ?? 'saved')}</small>
  </button>`
}

const Strip = (ed: Ed): VNode => {
  const { config } = ed.ctx.state
  const active = activeName(config)
  return html`<div class="na-presets" role="group" aria-label="Themes">
    ${allThemes(config).map((t) => Card(ed, t, active !== null && active.toLowerCase() === t.name.toLowerCase()))}
    <button class="na-preset is-add" aria-label="Import a theme" onClick=${() => ed.set({ ...ed.ui, importing: ed.ui.importing ?? '' })}>Import</button>
  </div>`
}

/** Under the strip: which theme is in use, what the draft started from, Copy JSON and Delete. */
const Tools = ({ ctx, ui, set }: Ed): VNode => {
  const { config } = ctx.state
  const active = activeName(config)
  const saved = ui.base !== null && !isPreset(ui.base) && config.panel.themes.some((t) => t.name.toLowerCase() === ui.base?.toLowerCase())
  const name = ui.base ?? ui.suggest ?? 'My theme'
  return html`<div class="na-theme-tools">
    <p class="na-field-help">
      In use: <b>${active ?? 'Custom (not saved)'}</b>.${ui.base !== null && ui.base !== active ? html` Editing: <b>${ui.base}</b>.` : null}
    </p>
    <div class="na-theme-btns">
      <button class="na-btn" aria-label="Copy theme JSON" onClick=${() => ctx.on.copy(exportJson(name, ui.theme))}>${icon('copy')}Copy JSON</button>
      ${saved && html`<button class="na-btn na-btn--ghost na-btn--danger" aria-label=${`Delete ${ui.base}`} onClick=${() => set({ ...ui, confirmDelete: ui.base })}>${icon('close')}Delete</button>`}
    </div>
    ${ui.confirmDelete !== null &&
    html`<div class="na-confirm" role="alertdialog" aria-label="Confirm delete">
      <span>Delete "${ui.confirmDelete}"? If it is in use its colors stay.</span>
      <button class="na-btn na-btn--ghost" onClick=${() => set({ ...ui, confirmDelete: null })}>Cancel</button>
      <button
        class="na-btn na-btn--deny"
        aria-label=${`Yes, delete ${ui.confirmDelete}`}
        onClick=${() => {
          const gone = ui.confirmDelete as string
          ctx.on.act({ kind: 'config', patch: deletePatch(config, gone), field: SAVED_ID })
          set({ ...ui, confirmDelete: null, base: ui.base?.toLowerCase() === gone.toLowerCase() ? null : ui.base })
        }}
      >Delete</button>
    </div>`}
  </div>`
}

const ImportBox = ({ ui, set }: Ed): VNode | null => {
  if (ui.importing === null) return null
  const text = ui.importing
  const read = text.trim() === '' ? null : parseImport(text)
  return html`<div class="na-import">
    <p class="na-sub-head">Import theme</p>
    <textarea
      class="na-input na-import-box"
      aria-label="Theme JSON"
      rows="5"
      placeholder=${'{ "name": "Dusk", "dark": { "accent": "#9b7bff" } }'}
      value=${text}
      onInput=${(e: TextEvent) => set({ ...ui, importing: e.currentTarget.value })}
    ></textarea>
    ${read && (read.ok ? html`<p class="na-field-ok" role="status">${read.summary}</p>` : html`<p class="na-field-err" role="alert">${icon('warning')}${read.message}</p>`)}
    <div class="na-theme-btns">
      <button class="na-btn na-btn--ghost" onClick=${() => set({ ...ui, importing: null })}>Cancel</button>
      <button class="na-btn" aria-label="Load imported theme" disabled=${!read?.ok} onClick=${() => read?.ok && set(loadImport(ui, read.theme))}>Load into editor</button>
    </div>
  </div>`
}

// --- Editor ---

const ColorRow = ({ ctx, ui, set }: Ed, mode: ThemeMode, key: ThemeKey): VNode => {
  const value = ui.theme[mode][key]
  const edit = colorEdit(ui, mode, key)
  const base = baseColor(ui, mode, key, ctx.state.config)
  const changed = low(value) !== low(base)
  const label = KEY_LABELS[key]
  const hex = value ?? ''
  const cls = ['na-field', 'na-field--color', changed ? 'is-changed' : '', edit ? 'is-error' : ''].filter(Boolean).join(' ')
  return html`<li key=${`${mode}.${key}`} class=${cls} data-theme-key=${key}>
    <div class="na-field-line">
      <span class="na-field-label">${label}</span>
      ${changed && html`<button class="na-reset" aria-label=${`Reset ${label}`} title=${`Back to ${base ?? 'built-in'}`} onClick=${() => set(resetColor(ui, mode, key, ctx.state.config))}>${icon('refresh')}</button>`}
      <span class="na-color">
        <span class=${`na-swatch${hex === '' ? ' is-builtin' : ''}`} style=${hex ? `background:${hex}` : ''}>
          <input type="color" aria-label=${`${label}: pick`} value=${hex.length === 7 ? hex : '#000000'} onInput=${(e: TextEvent) => set(setColor(ui, mode, key, e.currentTarget.value))} />
        </span>
        <input
          class=${`na-input na-hex${edit ? ' is-bad' : ''}`}
          type="text"
          aria-label=${label}
          aria-invalid=${edit ? 'true' : 'false'}
          placeholder="Built-in"
          value=${edit?.raw ?? hex}
          onInput=${(e: TextEvent) => set(setColor(ui, mode, key, e.currentTarget.value))}
        />
      </span>
    </div>
    <p class="na-field-help"><span>${KEY_HELP[key]}</span> <span class="na-field-def">${ui.base ?? 'Applied'}: ${base ?? 'built-in'}.</span></p>
    ${edit && html`<p class="na-field-err" role="alert">${icon('warning')}${edit.error} Not in the draft yet.</p>`}
  </li>`
}

const Seg = <T extends string>(label: string, options: readonly (readonly [T, string])[], value: T, choose: (v: T) => void): VNode => html`<span class="na-seg" role="radiogroup" aria-label=${label}>
  ${options.map(([v, text]) => html`<button key=${v} class=${`na-seg-btn${v === value ? ' is-on' : ''}`} role="radio" aria-checked=${v === value ? 'true' : 'false'} onClick=${() => v !== value && choose(v)}>${text}</button>`)}
</span>`

const Editor = (ed: Ed): VNode => {
  const { ctx, ui, set } = ed
  const greysOpen = ctx.state.groups.includes(GREYS_ID)
  const greysSet = GREYS.filter((k) => ui.theme[ui.mode][k] !== null).length
  return html`<div class="na-theme-editor">
    <div class="na-field-line na-theme-mode">
      <span class="na-field-label">Colors for</span>
      ${Seg<ThemeMode>('Mode', [['dark', 'Dark'], ['light', 'Light']], ui.mode, (mode) => set({ ...ui, mode }))}
    </div>
    <ul class="na-list na-fields">
      ${ColorRow(ed, ui.mode, 'accent')}
      <li class="na-field na-field--select">
        <div class="na-field-line">
          <span class="na-field-label">Accent use</span>
          ${Seg('Accent use', [['sparse', 'Sparse'], ['full', 'Full']], ui.theme.accentUsage, (usage) => set(setUsage(ui, usage)))}
        </div>
        <p class="na-field-help">Sparse: key actions only. Full: also titles, borders and hovers. Both modes.</p>
      </li>
    </ul>
    <button class="na-adv" aria-expanded=${greysOpen ? 'true' : 'false'} onClick=${() => ctx.on.msg({ type: 'toggle-group', id: GREYS_ID })}>
      ${icon('chevron', 'na-icon na-fold-chev')}${`Advanced greys (${greysSet} of ${GREYS.length} set)`}
    </button>
    ${greysOpen && html`<ul class="na-list na-fields">${GREYS.map((k) => ColorRow(ed, ui.mode, k))}</ul>`}
  </div>`
}

/** A mini panel drawn with the draft's colors for the chosen mode. */
const Preview = ({ ui, set }: Ed): VNode => html`<div class="na-theme-preview-wrap">
  <div class="na-field-line">
    <span class="na-field-label na-muted">Live preview (${ui.mode})</span>
    <span class="na-muted">Whole panel</span>
    <button
      class=${`na-switch na-switch--bare${ui.whole ? ' is-on' : ''}`}
      role="switch"
      aria-checked=${ui.whole ? 'true' : 'false'}
      aria-label="Preview on the whole panel"
      onClick=${() => set({ ...ui, whole: !ui.whole })}
    ><span class="na-switch-knob" aria-hidden="true"></span></button>
  </div>
  <div class=${`na-tpreview${ui.theme.accentUsage === 'full' ? ' is-full' : ''}`} data-preview-mode=${ui.mode} style=${previewVars(ui.theme, ui.mode)} aria-hidden="true">
    <div class="na-tp-head"><span class="na-tp-brand">Orca Next Agent</span></div>
    <div class="na-tp-actions"><span class="na-tp-btn">Jump to next</span><span class="na-tp-outline">Enter</span></div>
    <div class="na-tp-sec">Needs you · 2</div>
    <div class="na-tp-row is-hover"><span class="na-tp-dot"></span><b>api-review</b><small>waiting 3m</small><span class="na-tp-btn">Jump</span></div>
    <div class="na-tp-row"><span class="na-tp-dot"></span><b>feature-login</b><small>waiting 1m</small><span class="na-tp-ghost">Jump</span></div>
    <div class="na-tp-sec is-muted">Working · 1</div>
    <div class="na-tp-row"><span class="na-tp-dot is-work"></span><b>docs-pass</b><small>working</small><span class="na-tp-switch"><i></i></span></div>
  </div>
</div>`

// --- Save bar ---

const SaveAs = ({ ctx, ui, set }: Ed): VNode => {
  const { config } = ctx.state
  const typed = ui.saveAs ?? ''
  const check = checkSaveName(typed, config.panel.themes)
  const save = (): void => {
    if (!check.ok) return
    const theme: SavedTheme = { ...ui.theme, name: check.name }
    ctx.on.act({ kind: 'config', patch: savePatch(config.panel.themes, theme), field: SAVED_ID })
    set({ ...ui, saveAs: null, base: check.name, suggest: null })
  }
  return html`<div class="na-savebar-ask">
    <div class="na-field-line">
      <input
        class=${`na-input na-theme-name${typed !== '' && !check.ok ? ' is-bad' : ''}`}
        type="text"
        aria-label="Theme name"
        placeholder="Name this theme"
        maxlength="40"
        value=${typed}
        onInput=${(e: TextEvent) => set({ ...ui, saveAs: e.currentTarget.value })}
        onKeyDown=${(e: KeyEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape') set({ ...ui, saveAs: null })
        }}
      />
      <button class="na-btn na-btn--ghost" onClick=${() => set({ ...ui, saveAs: null })}>Cancel</button>
      <button class="na-btn na-btn--primary" aria-label="Save theme" disabled=${!check.ok} onClick=${save}>Save</button>
    </div>
    ${typed !== '' && !check.ok && html`<p class="na-field-err" role="alert">${icon('warning')}${check.message}</p>`}
    ${check.ok && check.replaces && html`<p class="na-field-help">Replaces the saved theme "${check.name}".</p>`}
  </div>`
}

const Bar = (ed: Ed): VNode => {
  const { ctx, ui, set } = ed
  const { state } = ctx
  const dirty = isDirty(state.themeUi, state.config)
  const n = changeCount(ui.theme, state.config.panel.theme)
  const blocked = Object.keys(ui.edits).length > 0
  const result = [APPLY_ID, SAVED_ID].flatMap((id) => {
    const error = state.edits[id]?.error
    if (error) return [html`<p key=${id} class="na-field-err" role="alert">${icon('warning')}${error}</p>`]
    return state.saved.includes(id) ? [html`<p key=${id} class="na-field-ok" role="status">${id === APPLY_ID ? 'Applied' : 'Saved'}</p>`] : []
  })
  return html`<div class="na-savebar" data-theme-bar>
    ${ui.saveAs !== null
      ? SaveAs(ed)
      : html`<div class="na-field-line">
          <span class="na-savebar-text">${dirty ? html`<i class="na-savebar-dot"></i>${`${n} change${n === 1 ? '' : 's'} not applied`}` : 'Nothing to apply'}</span>
          ${dirty && html`<button class="na-btn na-btn--ghost" aria-label="Discard theme changes" onClick=${() => set(null)}>Discard</button>`}
          <button class="na-btn" aria-label="Save theme as" disabled=${blocked} onClick=${() => set({ ...ui, saveAs: ui.suggest ?? (ui.base && !isPreset(ui.base) ? ui.base : '') })}>Save as…</button>
          <button
            class="na-btn na-btn--primary"
            aria-label="Apply theme"
            disabled=${!dirty || blocked}
            onClick=${() => ctx.on.act({ kind: 'config', patch: applyPatch(ui.theme, ui.base, state.config), field: APPLY_ID })}
          >Apply</button>
        </div>`}
    ${blocked && html`<p class="na-field-help">Fix the red box first.</p>`}
    ${result}
  </div>`
}

/** The Theme section (SECTION_BLOCKS.theme in src/html/settings-view.ts). */
export const ThemeBlock = (ctx: SettingsCtx): VNode => {
  const ui = uiOf(ctx.state.themeUi, ctx.state.config)
  const ed: Ed = { ctx, ui, set: (next) => ctx.on.msg({ type: 'theme-ui', ui: next }) }
  return html`<div class="na-theme">
    ${Strip(ed)}
    ${Tools(ed)}
    ${ImportBox(ed)}
    ${Editor(ed)}
    ${Preview(ed)}
    ${Bar(ed)}
  </div>`
}

/** Shown under the settings header when Back is pressed with theme changes not applied. */
export const LeaveNote = (ctx: SettingsCtx): VNode | null => {
  const ui = ctx.state.themeUi
  if (!ui?.leaving) return null
  return html`<div class="na-confirm na-leave" role="alertdialog" aria-label="Unapplied theme">
    <span>Theme changes are not applied. Leave and drop them?</span>
    <button class="na-btn na-btn--ghost" onClick=${() => ctx.on.msg({ type: 'theme-ui', ui: { ...ui, leaving: false } })}>Keep editing</button>
    <button class="na-btn na-btn--deny" aria-label="Discard and leave" onClick=${() => ctx.on.msg({ type: 'view', view: 'queue' })}>Discard</button>
  </div>`
}

/**
 * Back from the gear: straight to the queue, unless the theme draft has changes nobody applied, or
 * the session types grid has unsaved ones (its save bar asks; src/html/types-view.ts).
 */
export const leave = (ctx: SettingsCtx): void => {
  const ui = ctx.state.themeUi
  if (ui && !ui.leaving && isDirty(ui, ctx.state.config)) ctx.on.msg({ type: 'theme-ui', ui: { ...ui, leaving: true } })
  else if (typesDirty(ctx.state) > 0) ctx.on.msg({ type: 'cat-confirm', confirm: { kind: 'leave' } })
  else if (buttonsDirty(ctx.state) > 0) ctx.on.msg({ type: 'btn-confirm', confirm: { kind: 'leave' } })
  else ctx.on.msg({ type: 'view', view: 'queue' })
}
