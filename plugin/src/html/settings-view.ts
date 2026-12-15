// The settings view behind the gear: it draws src/settings-schema.ts, section by section, with a
// search box. Each row: label and control, a help line with the default and range, a reset when the
// value differs, its own error and "Saved". Plain functions of props, like src/html/view.ts; the
// per-row edit state lives in src/html/state.ts. Custom sections (shortcuts, files, and later the
// session types grid and the theme editor) plug in through SECTION_BLOCKS.
import type { KeyHints } from '../keys'
import type { Hours } from '../hours'
import type { PanelFile } from '../protocol'
import { SETTINGS_SCHEMA, type SchemaField, type SchemaGroup } from '../settings-schema'
import type { Action } from './actions'
import { addChips, checkInput, defaultText, hoursText, isDefault, matches, offMaster, patchAt, removeChip, stepped, valueOf } from './fields'
import type { Msg, PanelState } from './state'
import { leave, LeaveNote, ThemeBlock } from './theme-editor'
import { html, icon, type VNode } from './ui'

/** What the settings view calls; src/html/panel.ts supplies them. */
export type SettingsOn = {
  readonly msg: (msg: Msg) => void
  readonly act: (action: Action) => void
  /** Puts text on the clipboard (the frame's job). */
  readonly copy: (text: string) => void
}

/** What every row and block draws from. */
export type SettingsCtx = { readonly state: PanelState; readonly on: SettingsOn }

type TextEvent = { readonly currentTarget: { readonly value: string } }
type KeyEvent = TextEvent & { readonly key: string; readonly preventDefault: () => void }

/** Where Orca keeps its own key settings: commands.run has no action that opens them (Orca 1.4.310). */
export const SHORTCUTS_PATH = 'Orca Settings > Shortcuts'

/** A window to start from when the person turns an hours field on. */
const FIRST_WINDOW: Hours = { from: '09:00', to: '18:00' }

// --- Writing ---

/** Saves a checked value: an Orca setting or one config.json path. The row shows "Saved" or the refusal. */
const write = (field: SchemaField, value: unknown, on: SettingsOn): void => {
  if (field.source.kind === 'orca') {
    if (typeof value === 'boolean') on.act({ kind: 'setting', key: field.source.key, value, field: field.id })
  } else on.act({ kind: 'config', patch: patchAt(field.source.path, value), field: field.id })
}

/** Back to the default: an Orca setting gets its manifest default; a config.json key is removed. */
const reset = (field: SchemaField, on: SettingsOn): void => {
  on.msg({ type: 'field-clear', id: field.id })
  if (field.source.kind === 'orca') {
    if (typeof field.default === 'boolean') on.act({ kind: 'setting', key: field.source.key, value: field.default, field: field.id })
  } else on.act({ kind: 'unset', path: field.source.path, field: field.id })
}

/** Checks what was typed; good and different: saved; good and the same: the box goes back; bad: the error stays. */
const commit = (field: SchemaField, raw: unknown, shown: string, saved: unknown, on: SettingsOn): void => {
  const checked = checkInput(field, raw)
  if (!checked.ok) on.msg({ type: 'field-edit', id: field.id, raw: shown, error: checked.message })
  else if (JSON.stringify(checked.value) === JSON.stringify(saved)) on.msg({ type: 'field-clear', id: field.id })
  else write(field, checked.value, on)
}

/** As the person types: the box keeps the text and says at once when it cannot be saved. */
const typing = (field: SchemaField, raw: unknown, shown: string, on: SettingsOn): void => {
  const checked = checkInput(field, raw)
  on.msg({ type: 'field-edit', id: field.id, raw: shown, error: checked.ok ? null : checked.message })
}

const escape = (field: SchemaField, on: SettingsOn) => (event: KeyEvent): void => {
  if (event.key === 'Escape') on.msg({ type: 'field-clear', id: field.id })
}

// --- Controls ---

type Ctl = { readonly field: SchemaField; readonly value: unknown; readonly off: boolean; readonly ctx: SettingsCtx }

const Switch = ({ field, value, off, ctx }: Ctl, label: string = field.label, flip: () => void = () => write(field, value !== true, ctx.on)): VNode => html`<button
  class=${`na-switch na-switch--bare${value === true ? ' is-on' : ''}`}
  role="switch"
  aria-checked=${value === true ? 'true' : 'false'}
  aria-label=${label}
  disabled=${off}
  onClick=${flip}
><span class="na-switch-knob" aria-hidden="true"></span></button>`

/** A number box with - and + buttons and the unit inside the box. */
const NumberBox = ({ field, value, off, ctx }: Ctl, ghost: boolean = false): VNode => {
  const edit = ctx.state.edits[field.id]
  const shown = edit?.raw ?? (typeof value === 'number' ? String(value) : '')
  const unit = 'unit' in field ? field.unit : undefined
  const step = (by: 1 | -1) => (): void => {
    const typed = edit && edit.error === null ? Number(edit.raw) : value
    const next = stepped(field, typed, by)
    if (next !== null && next !== value) write(field, next, ctx.on)
  }
  const locked = off || ghost
  return html`<span class=${`na-num${edit?.error ? ' is-bad' : ''}${ghost ? ' is-ghost' : ''}`}>
    <button class="na-step" aria-label=${`${field.label}: less`} disabled=${locked} onClick=${step(-1)}>-</button>
    <input
      class="na-num-input"
      type="text"
      inputmode="decimal"
      aria-label=${field.label}
      aria-invalid=${edit?.error ? 'true' : 'false'}
      disabled=${locked}
      value=${shown}
      onInput=${(e: TextEvent) => typing(field, e.currentTarget.value, e.currentTarget.value, ctx.on)}
      onChange=${(e: TextEvent) => commit(field, e.currentTarget.value, e.currentTarget.value, value, ctx.on)}
      onKeyDown=${escape(field, ctx.on)}
    />
    ${unit && html`<span class="na-unit">${unit}</span>`}
    <button class="na-step" aria-label=${`${field.label}: more`} disabled=${locked} onClick=${step(1)}>+</button>
  </span>`
}

const Select = ({ field, value, off, ctx }: Ctl): VNode | null => {
  if (field.kind !== 'select') return null
  const label = (o: string): string => field.optionLabels?.[o] ?? o
  if (field.options.length <= 3) {
    return html`<span class="na-seg" role="radiogroup" aria-label=${field.label}>
      ${field.options.map(
        (o) => html`<button key=${o} class=${`na-seg-btn${o === value ? ' is-on' : ''}`} role="radio" aria-checked=${o === value ? 'true' : 'false'} disabled=${off} onClick=${() => o !== value && write(field, o, ctx.on)}>${label(o)}</button>`
      )}
    </span>`
  }
  return html`<select class="na-input na-select-box" aria-label=${field.label} disabled=${off} onChange=${(e: TextEvent) => commit(field, e.currentTarget.value, e.currentTarget.value, value, ctx.on)}>
    ${field.options.map((o) => html`<option key=${o} value=${o} selected=${o === value}>${label(o)}</option>`)}
  </select>`
}

const ColorBox = ({ field, value, off, ctx }: Ctl): VNode => {
  const edit = ctx.state.edits[field.id]
  const hex = typeof value === 'string' ? value : ''
  const shown = edit?.raw ?? hex
  return html`<span class="na-color">
    <span class=${`na-swatch${hex === '' ? ' is-builtin' : ''}`} style=${hex ? `background:${hex}` : ''}>
      <input type="color" aria-label=${`${field.label}: pick`} disabled=${off} value=${hex.length === 7 ? hex : '#000000'} onChange=${(e: TextEvent) => write(field, e.currentTarget.value, ctx.on)} />
    </span>
    <input
      class=${`na-input na-hex${edit?.error ? ' is-bad' : ''}`}
      type="text"
      aria-label=${field.label}
      placeholder="Built-in"
      disabled=${off}
      value=${shown}
      onInput=${(e: TextEvent) => typing(field, e.currentTarget.value, e.currentTarget.value, ctx.on)}
      onChange=${(e: TextEvent) => commit(field, e.currentTarget.value, e.currentTarget.value, value, ctx.on)}
      onKeyDown=${escape(field, ctx.on)}
    />
  </span>`
}

/** The control on the label's line; wide controls (chips, hours, inherit) draw under it instead. */
const InlineControl = (c: Ctl): VNode | null => {
  switch (c.field.kind) {
    case 'bool':
      return Switch(c)
    case 'int':
    case 'number':
      return NumberBox(c)
    case 'select':
      return Select(c)
    case 'color':
      return ColorBox(c)
    case 'hours':
      return Switch({ ...c, value: c.value !== null }, `${c.field.label}: set a window`, () => write(c.field, c.value === null ? FIRST_WINDOW : null, c.ctx.on))
    case 'strings':
      return html`<span class="na-muted na-chip-count">${Array.isArray(c.value) ? c.value.length : 0}</span>`
    default:
      return null
  }
}

const HoursRow = ({ field, value, off, ctx }: Ctl): VNode | null => {
  if (value === null || typeof value !== 'object') return null
  const hours = value as Hours
  const set = (key: 'from' | 'to') => (e: TextEvent): void => commit(field, { ...hours, [key]: e.currentTarget.value }, e.currentTarget.value, hours, ctx.on)
  return html`<div class="na-hours">
    <input class="na-input na-time" type="time" aria-label=${`${field.label}: from`} disabled=${off} value=${hours.from} onChange=${set('from')} />
    <span class="na-muted">to</span>
    <input class="na-input na-time" type="time" aria-label=${`${field.label}: to`} disabled=${off} value=${hours.to} onChange=${set('to')} />
    <span class="na-muted na-hours-read">${hoursText(hours)}</span>
  </div>`
}

const InheritRow = (c: Ctl): VNode | null => {
  const { field, value, off, ctx } = c
  if (field.kind !== 'intOrNull') return null
  const inherited = field.inherits ? valueOf({ ...field, source: { kind: 'config', path: field.inherits } }, ctx.state.config, ctx.state.orcaSettings) : field.min
  const same = value === null
  return html`<div class="na-inherit">
    <label class="na-check">
      <input type="checkbox" aria-label=${field.nullMeans} checked=${same} disabled=${off} onChange=${() => write(field, same ? (typeof inherited === 'number' ? inherited : field.min) : null, ctx.on)} />
      <span>${field.nullMeans}</span>
    </label>
    ${NumberBox({ ...c, value: same ? inherited : value }, same)}
  </div>`
}

const AgentChips = ({ field, value, off, ctx }: Ctl): VNode | null => {
  if (field.kind !== 'enumList') return null
  const chosen = Array.isArray(value) ? (value as string[]) : []
  const rest = field.options.filter((o) => !chosen.includes(o))
  const loud = chosen.some((c) => !(field.quiet ?? []).includes(c))
  return html`<div class="na-chips-wrap">
    <div class="na-chips">
      ${chosen.map(
        (c) => html`<span key=${c} class="na-chip is-on">${c}<button class="na-chip-x" aria-label=${`Remove ${c}`} disabled=${off} onClick=${() => write(field, chosen.filter((x) => x !== c), ctx.on)}>${icon('close')}</button></span>`
      )}
      <select class="na-input na-chip-add" aria-label=${`Add to ${field.label}`} disabled=${off} onChange=${(e: TextEvent) => e.currentTarget.value && write(field, [...chosen, e.currentTarget.value], ctx.on)}>
        <option value="" selected>Add an agent</option>
        ${rest.map((o) => html`<option key=${o} value=${o}>${o}</option>`)}
      </select>
    </div>
    ${chosen.length === 0 && html`<p class="na-field-warn">${icon('warning')}None picked: auto-form answers no agent.</p>`}
    ${loud && field.warning && html`<p class="na-field-warn">${icon('warning')}${field.warning}</p>`}
  </div>`
}

const WordChips = ({ field, value, off, ctx }: Ctl): VNode | null => {
  if (field.kind !== 'strings') return null
  const list = Array.isArray(value) ? (value as string[]) : []
  const builtin = (field.builtin ?? []).map((b) => b.toLowerCase())
  const mine = list.filter((w) => !builtin.includes(w.toLowerCase()))
  const fixed = list.filter((w) => builtin.includes(w.toLowerCase()))
  const showFixed = ctx.state.groups.includes(`${field.id}:builtin`)
  const edit = ctx.state.edits[field.id]
  const add = (typed: string): void => {
    const added = addChips(list, typed)
    if (added.ok) write(field, added.value, ctx.on)
    else ctx.on.msg({ type: 'field-edit', id: field.id, raw: typed, error: added.message })
  }
  const remove = (chip: string) => (): void => {
    const left = removeChip(field, list, chip)
    if (left.ok) write(field, left.value, ctx.on)
    else ctx.on.msg({ type: 'field-edit', id: field.id, raw: edit?.raw ?? '', error: left.message })
  }
  return html`<div class="na-chips-wrap">
    <div class="na-chips">
      ${mine.map((w) => html`<span key=${w} class="na-chip">${w}<button class="na-chip-x" aria-label=${`Remove ${w}`} disabled=${off} onClick=${remove(w)}>${icon('close')}</button></span>`)}
      <input
        class="na-input na-chip-in"
        type="text"
        aria-label=${`Add to ${field.label}`}
        placeholder=${field.example ? `e.g. ${field.example}` : 'Add'}
        disabled=${off}
        value=${edit?.raw ?? ''}
        onInput=${(e: TextEvent) => (e.currentTarget.value.includes(',') ? add(e.currentTarget.value) : ctx.on.msg({ type: 'field-edit', id: field.id, raw: e.currentTarget.value, error: null }))}
        onKeyDown=${(e: KeyEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            add(e.currentTarget.value)
          } else if (e.key === 'Escape') ctx.on.msg({ type: 'field-clear', id: field.id })
        }}
      />
    </div>
    ${fixed.length > 0 &&
    html`<button class="na-link" aria-expanded=${showFixed ? 'true' : 'false'} onClick=${() => ctx.on.msg({ type: 'toggle-group', id: `${field.id}:builtin` })}>
      ${showFixed ? 'Hide' : 'Show'} ${fixed.length} built-in
    </button>`}
    ${showFixed && html`<div class="na-chips">${fixed.map((w) => html`<span key=${w} class="na-chip is-fixed" title="Built in">${w}</span>`)}</div>`}
  </div>`
}

const WideControl = (c: Ctl): VNode | null => {
  switch (c.field.kind) {
    case 'hours':
      return HoursRow(c)
    case 'intOrNull':
      return InheritRow(c)
    case 'enumList':
      return AgentChips(c)
    case 'strings':
      return WordChips(c)
    default:
      return null
  }
}

// --- Rows ---

const RuleRow = (field: SchemaField): VNode => html`<li key=${field.id} class="na-field na-field--rule" data-field=${field.id}>
  <p class="na-lock">${field.default as string} <span class="na-field-def">${field.help}</span></p>
</li>`

/** One field: label, control and reset on the first line; help, default and range under it; then its error or "Saved". */
export const FieldRow = (field: SchemaField, ctx: SettingsCtx): VNode => {
  if (field.kind === 'rule') return RuleRow(field)
  const { state, on } = ctx
  const value = valueOf(field, state.config, state.orcaSettings)
  const master = offMaster(field, state.config, state.orcaSettings)
  const off = master !== null
  const edit = state.edits[field.id]
  const changed = !isDefault(field, value)
  const banner = field.kind === 'bool' && field.banner === true
  const c: Ctl = { field, value, off, ctx }
  const cls = [
    'na-field',
    `na-field--${field.kind}`,
    banner ? 'na-field--banner' : '',
    banner && value === true ? 'is-danger' : '',
    changed ? 'is-changed' : '',
    edit?.error ? 'is-error' : '',
    off ? 'is-off' : ''
  ].filter(Boolean)
  return html`<li key=${field.id} class=${cls.join(' ')} data-field=${field.id}>
    <div class="na-field-line">
      <span class="na-field-label">${field.label}</span>
      ${field.open && html`<button class="na-link" aria-label=${`${field.open.label} (${field.label})`} onClick=${() => on.act({ kind: 'open-file', file: field.open?.file as PanelFile })}>${field.open.label}</button>`}
      ${changed && html`<button class="na-reset" aria-label=${`Reset ${field.label}`} title=${`Reset: ${defaultText(field)}`} disabled=${off} onClick=${() => reset(field, on)}>${icon('refresh')}</button>`}
      ${InlineControl(c)}
    </div>
    ${WideControl(c)}
    <p class="na-field-help">
      ${off
        ? html`<span>Off: turn on ${master?.label} first.</span>`
        : html`<span>${field.help}</span>${field.example && field.kind !== 'strings' && field.kind !== 'color' ? html` <span>Example: <code>${field.example}</code>.</span>` : null} <span class="na-field-def">${defaultText(field)}</span>`}
    </p>
    ${edit?.error && html`<p class="na-field-err" role="alert">${icon('warning')}${edit.error}${field.kind === 'int' || field.kind === 'number' || field.kind === 'color' ? ' Not saved; Esc puts it back.' : ''}</p>`}
    ${state.saved.includes(field.id) && html`<p class="na-field-ok" role="status">Saved</p>`}
  </li>`
}

// --- Sections ---

const KEY_ROWS: readonly (readonly [keyof KeyHints, string])[] = [
  ['next', 'Jump to next'],
  ['toggleAuto', 'Auto jump'],
  ['toggleAutoForm', 'Auto-form']
]

const ShortcutsBlock = ({ state, on }: SettingsCtx): VNode => html`<ul class="na-list">
  ${KEY_ROWS.map(
    ([name, label]) => html`<li key=${name} class="na-field na-field--key"><div class="na-field-line">
      <span class="na-field-label">${label}</span>
      <kbd class="na-kbd">${state.keys?.[name] ?? 'none'}</kbd>
    </div></li>`
  )}
  <li class="na-field na-field--hint"><div class="na-field-line">
    <span class="na-muted na-field-label">Change keys in ${SHORTCUTS_PATH}</span>
    <button class="na-btn" aria-label="Copy where to change keys" onClick=${() => on.copy(SHORTCUTS_PATH)}>${icon('copy')}Copy</button>
  </div></li>
</ul>`

const FILES: readonly (readonly [PanelFile, string, string])[] = [
  ['config', 'config.json', 'Everything here, plus what lives only in the file: answer buttons, approve and deny rules, feed answers, the log path.'],
  ['jumps', 'Jump log', 'One line per jump, with why it happened.'],
  ['autoFormLog', 'Auto-form log', 'One line per form auto-form saw.']
]

const FilesBlock = ({ state, on }: SettingsCtx): VNode => html`<div class="na-files">
  <ul class="na-list">
    ${FILES.map(
      ([file, label, what]) => html`<li key=${file} class="na-field">
        <div class="na-field-line">
          <span class="na-field-label">${label}</span>
          <button class="na-btn" aria-label=${`Open ${label}`} onClick=${() => on.act({ kind: 'open-file', file })}>${icon('file')}Open</button>
        </div>
        <p class="na-field-help">${what}</p>
      </li>`
    )}
  </ul>
  ${state.file &&
  html`<div class="na-path" role="status">
    <p class="na-muted">${state.file.message}</p>
    <div class="na-path-row">
      <input class="na-input" type="text" readonly aria-label="File path" value=${state.file.path} />
      <button class="na-btn" aria-label="Copy path" onClick=${() => on.copy(state.file?.path ?? '')}>${icon('copy')}Copy</button>
    </div>
  </div>`}
</div>`

/** Until the session types grid lands: where the types live, with a way to open the file. */
const CategoriesBlock = ({ on }: SettingsCtx): VNode => html`<div class="na-field na-field--hint">
  <p class="na-field-help">Edit <code>categories</code> in config.json for now. Any field may match; <code>*</code> matches any run of text.</p>
  <button class="na-btn" aria-label="Open config.json (session types)" onClick=${() => on.act({ kind: 'open-file', file: 'config' })}>${icon('file')}Open config.json</button>
</div>`

/**
 * Custom drawings for sections with a `block` (src/settings-schema.ts). `after: true` draws the
 * section's rows first, then the block. The session types grid and the theme editor plug in here.
 */
export type SectionBlock = { readonly draw: (ctx: SettingsCtx) => VNode; readonly after?: true; readonly replacesRows?: true }

export const SECTION_BLOCKS: Readonly<Partial<Record<NonNullable<SchemaGroup['block']>, SectionBlock>>> = {
  categories: { draw: CategoriesBlock, replacesRows: true },
  shortcuts: { draw: ShortcutsBlock, after: true },
  files: { draw: FilesBlock, after: true },
  theme: { draw: ThemeBlock, replacesRows: true }
}

const countText = (basic: number, advanced: number): string => (advanced > 0 ? `${basic} + ${advanced} advanced` : basic > 0 ? String(basic) : '')

const Section = (group: SchemaGroup, ctx: SettingsCtx): VNode | null => {
  const { state, on } = ctx
  const query = state.search.trim()
  const groupHit = query !== '' && [group.label, group.intro].some((t) => t.toLowerCase().includes(query.toLowerCase()))
  const block = group.block ? SECTION_BLOCKS[group.block] : undefined
  const fields = block?.replacesRows ? [] : group.fields.filter((f) => groupHit || matches(f, query))
  // A block that replaces its rows still answers a search for the fields it draws.
  const blockHit = block?.replacesRows === true && query !== '' && group.fields.some((f) => matches(f, query))
  if (query !== '' && fields.length === 0 && !groupHit && !blockHit) return null
  const open = query !== '' || state.groups.includes(group.id)
  const basic = fields.filter((f) => !f.advanced)
  const advanced = fields.filter((f) => f.advanced)
  const advOpen = query !== '' || state.groups.includes(`${group.id}:advanced`)
  return html`<section key=${group.id} class=${`na-section na-fold${open ? ' is-open' : ''}`} data-group=${group.id}>
    <button class="na-head na-fold-head" aria-expanded=${open ? 'true' : 'false'} onClick=${() => on.msg({ type: 'toggle-group', id: group.id })}>
      ${icon('chevron', 'na-icon na-fold-chev')}<span class="na-head-label">${group.label}</span><span class="na-count">${countText(basic.length, advanced.length)}</span>
    </button>
    ${open &&
    html`<div class="na-fold-body">
      <p class="na-intro">${group.intro}</p>
      ${basic.length > 0 && html`<ul class="na-list na-fields">${basic.map((f) => FieldRow(f, ctx))}</ul>`}
      ${advanced.length > 0 &&
      html`<button class="na-adv" aria-expanded=${advOpen ? 'true' : 'false'} onClick=${() => on.msg({ type: 'toggle-group', id: `${group.id}:advanced` })}>
        ${icon('chevron', 'na-icon na-fold-chev')}Advanced
      </button>`}
      ${advanced.length > 0 && advOpen && html`<ul class="na-list na-fields">${advanced.map((f) => FieldRow(f, ctx))}</ul>`}
      ${block && block.draw(ctx)}
    </div>`}
  </section>`
}

export const SettingsView = ({ state, on, note }: { state: PanelState; on: SettingsOn; note: VNode | null }): VNode => {
  const ctx: SettingsCtx = { state, on }
  const sections = SETTINGS_SCHEMA.map((g) => Section(g, ctx))
  const none = state.search.trim() !== '' && sections.every((s) => s === null)
  return html`<div class="na-root na-settings">
    <header class="na-bar">
      <button class="na-icon-btn" aria-label="Back to the queue" title="Back" onClick=${() => leave(ctx)}>${icon('back')}</button>
      <span class="na-brand">Settings</span>
    </header>
    ${LeaveNote(ctx)}
    <input
      class="na-input na-search"
      type="search"
      aria-label="Search settings"
      placeholder="Search settings"
      value=${state.search}
      onInput=${(e: TextEvent) => on.msg({ type: 'search', text: e.currentTarget.value })}
      onKeyDown=${(e: KeyEvent) => e.key === 'Escape' && on.msg({ type: 'search', text: '' })}
    />
    ${note}
    ${sections}
    ${none && html`<p class="na-muted na-no-hit">${`No setting matches "${state.search.trim()}".`}</p>`}
  </div>`
}
