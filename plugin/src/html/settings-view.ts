// The settings view behind the gear: every field in src/html/settings.ts, the shortcuts in use, and
// buttons that open config.json and the logs. Plain functions of props, like src/html/view.ts.
import type { KeyHints } from '../keys'
import type { PanelFile } from '../protocol'
import type { Action } from './actions'
import { listText, parseInput, patchAt, SETTING_GROUPS, SHORTCUTS_FIELD, valueOf, type SettingField } from './settings'
import type { Msg, PanelState } from './state'
import { html, icon, type VNode } from './ui'

/** What the settings view calls; src/html/panel.ts supplies them. */
export type SettingsOn = {
  readonly msg: (msg: Msg) => void
  readonly act: (action: Action) => void
  /** Puts text on the clipboard (the frame's job). */
  readonly copy: (text: string) => void
}

type ChangeEvent = { readonly currentTarget: { readonly value: string } }

/** Where Orca keeps its own key settings: commands.run has no action that opens them (Orca 1.4.310). */
export const SHORTCUTS_PATH = 'Orca Settings > Shortcuts'

const write = (field: SettingField, value: unknown, on: SettingsOn): void => {
  if (field.source.kind === 'orca') {
    if (typeof value === 'boolean') on.act({ kind: 'setting', key: field.source.key, value })
  } else on.act({ kind: 'config', patch: patchAt(field.source.path, value as never) })
}

const rangeText = (field: SettingField): string =>
  field.control === 'number' ? (field.max === undefined ? `${field.min} or more` : `${field.min} to ${field.max}`) : ''

/** Reads a typed value and writes it, or says why not. */
const commit = (field: SettingField, raw: string, on: SettingsOn): void => {
  const value = parseInput(field, raw)
  if (value === null) on.msg({ type: 'note', note: `${field.label}: needs a ${field.control === 'number' && field.int ? 'whole number' : 'number'}, ${rangeText(field)}` })
  else write(field, value, on)
}

const Control = ({ field, state, on }: { field: SettingField; state: PanelState; on: SettingsOn }): VNode => {
  const value = valueOf(field, state.config, state.orcaSettings)
  switch (field.control) {
    case 'bool':
      return html`<button
        class=${`na-switch na-switch--bare${value === true ? ' is-on' : ''}`}
        role="switch"
        aria-checked=${value === true ? 'true' : 'false'}
        aria-label=${field.label}
        onClick=${() => write(field, value !== true, on)}
      ><span class="na-switch-knob" aria-hidden="true"></span></button>`
    case 'number':
      return html`<input
        class="na-input na-input--num"
        type="number"
        aria-label=${field.label}
        min=${field.min}
        max=${field.max}
        step=${field.int ? 1 : 'any'}
        value=${String(value)}
        onChange=${(event: ChangeEvent) => commit(field, event.currentTarget.value, on)}
      />`
    case 'select':
      return html`<select class="na-input" aria-label=${field.label} value=${value} onChange=${(event: ChangeEvent) => commit(field, event.currentTarget.value, on)}>
        ${field.options.map((o) => html`<option key=${o.value} value=${o.value} selected=${o.value === value}>${o.label}</option>`)}
      </select>`
    case 'list':
      return html`<input
        class="na-input"
        type="text"
        aria-label=${field.label}
        value=${listText(value as readonly string[])}
        onChange=${(event: ChangeEvent) => commit(field, event.currentTarget.value, on)}
      />`
  }
}

/** One line: the label (cut with an ellipsis, the hint in its tooltip) and the control. */
const FieldRow = ({ field, state, on }: { field: SettingField; state: PanelState; on: SettingsOn }): VNode => html`
  <li key=${field.id} class=${`na-field na-field--${field.control}`} data-field=${field.id}>
    <span class="na-field-label" title=${field.hint ? `${field.label}: ${field.hint}` : field.label}>${field.label}</span>
    ${Control({ field, state, on })}
  </li>
`

const Group = ({ id, label, open, on, body }: { id: string; label: string; open: boolean; on: SettingsOn; body: () => unknown }): VNode => html`
  <section class=${`na-section na-fold${open ? ' is-open' : ''}`} data-group=${id}>
    <button class="na-head na-fold-head" aria-expanded=${open ? 'true' : 'false'} onClick=${() => on.msg({ type: 'toggle-group', id })}>
      ${icon('chevron', 'na-icon na-fold-chev')}<span class="na-head-label">${label}</span>
    </button>
    ${open && html`<div class="na-fold-body">${body()}</div>`}
  </section>
`

const KEY_ROWS: readonly (readonly [keyof KeyHints, string])[] = [
  ['next', 'Jump to next'],
  ['toggleAuto', 'Auto jump'],
  ['toggleAutoForm', 'Auto-form']
]

const Shortcuts = ({ state, on }: { state: PanelState; on: SettingsOn }): VNode => html`
  <ul class="na-list">
    ${FieldRow({ field: SHORTCUTS_FIELD, state, on })}
    ${KEY_ROWS.map(
      ([name, label]) => html`<li key=${name} class="na-field">
        <span class="na-field-label">${label}</span>
        <kbd class="na-kbd">${state.keys?.[name] ?? 'none'}</kbd>
      </li>`
    )}
    <li class="na-field na-field--hint"><span class="na-muted na-field-label" title=${`Change keys in ${SHORTCUTS_PATH}`}>Change keys in ${SHORTCUTS_PATH}</span></li>
  </ul>
`

const FILES: readonly (readonly [PanelFile, string])[] = [
  ['config', 'config.json'],
  ['jumps', 'Jump log'],
  ['autoFormLog', 'Auto-form log']
]

const Files = ({ state, on }: { state: PanelState; on: SettingsOn }): VNode => html`
  <div class="na-files">
    <ul class="na-list">
      ${FILES.map(
        ([file, label]) => html`<li key=${file} class="na-field">
          <span class="na-field-label">${label}</span>
          <button class="na-btn" aria-label=${`Open ${label}`} onClick=${() => on.act({ kind: 'open-file', file })}>${icon('file')}Open</button>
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
  </div>
`

export const SettingsView = ({ state, on, note }: { state: PanelState; on: SettingsOn; note: VNode | null }): VNode => {
  const isOpen = (id: string): boolean => state.groups.includes(id)
  return html`<div class="na-root na-settings">
    <header class="na-bar">
      <button class="na-icon-btn" aria-label="Back to the queue" title="Back" onClick=${() => on.msg({ type: 'view', view: 'queue' })}>${icon('back')}</button>
      <span class="na-brand">Settings</span>
    </header>
    ${note}
    ${SETTING_GROUPS.map((group) =>
      Group({ id: group.id, label: group.label, open: isOpen(group.id), on, body: () => html`<ul class="na-list">${group.fields.map((field) => FieldRow({ field, state, on }))}</ul>` })
    )}
    ${Group({ id: 'shortcuts', label: 'Shortcuts', open: isOpen('shortcuts'), on, body: () => Shortcuts({ state, on }) })}
    ${Group({ id: 'files', label: 'Files', open: isOpen('files'), on, body: () => Files({ state, on }) })}
  </div>`
}
