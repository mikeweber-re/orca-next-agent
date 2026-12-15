// The Buttons section in the settings view (SECTION_BLOCKS.buttons in src/html/settings-view.ts): one
// row per `panel.buttons` entry with up/down, an editor under the open row (label, type, key recorder
// or text plus "Press Enter after", optional color), delete with a confirm, and "+ Add button". Edits
// go to a draft (src/html/buttons-draft.ts) until Apply sends one `config.set` patch. Plain functions
// of props, like src/html/types-view.ts.
import { BUTTON_LABEL_MAX, BUTTON_TYPE_LABEL, BUTTON_TYPES, BUTTONS_MAX, type ButtonType } from '../buttons'
import { comboFromPress, type KeyPress } from '../keybytes'
import { buttonProblems, buttonsFrom, buttonsPatch, rowSummary, type ButtonEdit, type ButtonRow, type ButtonsDraft } from './buttons-draft'
import type { SettingsCtx } from './settings-view'
import { BUTTONS_FIELD, buttonsDirty, type PanelState } from './state'
import { html, icon, type VNode } from './ui'

type TextEvent = { readonly currentTarget: { readonly value: string } }
type KeyEvent = TextEvent & KeyPress & { readonly preventDefault: () => void; readonly stopPropagation?: () => void }

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** The draft the section draws: the unsaved one, else config.json as it is. */
export const shownButtons = (state: Pick<PanelState, 'btnDraft' | 'config'>): ButtonsDraft => state.btnDraft ?? buttonsFrom(state.config)

/** What the text box is for, by type. */
const TEXT_HINT: Readonly<Record<Exclude<ButtonType, 'key'>, string>> = { skill: 'e.g. /ship ', prompt: 'Text to type into the pane' }

const edit = (ctx: SettingsCtx, e: ButtonEdit): void => ctx.on.msg({ type: 'btn-edit', edit: e })

const KeyBox = (row: ButtonRow, index: number, ctx: SettingsCtx): VNode => {
  const recording = ctx.state.btnRecording === index
  const onKey = (e: KeyEvent): void => {
    if (!recording) return
    const combo = comboFromPress(e)
    // A bare modifier press: the person is still holding keys.
    if (combo === null) return
    e.preventDefault()
    e.stopPropagation?.()
    edit(ctx, { kind: 'value', index, value: combo })
  }
  return html`<div class="na-field-line">
    <span class="na-field-label">Key</span>
    <input
      class=${`na-input na-bkey${recording ? ' is-rec' : ''}`}
      type="text"
      aria-label=${`${row.label}: key`}
      placeholder=${recording ? 'Press the keys…' : 'e.g. Ctrl+C'}
      value=${row.value}
      onInput=${(e: TextEvent) => !recording && edit(ctx, { kind: 'value', index, value: e.currentTarget.value })}
      onKeyDown=${onKey}
    />
    <button
      class=${`na-btn na-brec${recording ? ' is-on' : ''}`}
      aria-pressed=${recording ? 'true' : 'false'}
      aria-label=${recording ? `${row.label}: stop recording` : `${row.label}: record a key`}
      onClick=${() => ctx.on.msg({ type: 'btn-record', index: recording ? null : index })}
    >${recording ? 'Stop' : 'Record'}</button>
  </div>`
}

const TextBox = (row: ButtonRow & { type: Exclude<ButtonType, 'key'> }, index: number, ctx: SettingsCtx): VNode => html`<div class="na-trule">
    <span class="na-tk">${row.type === 'skill' ? 'Skill text' : 'Prompt text'}</span>
    ${row.type === 'prompt'
      ? html`<textarea class="na-input na-btext" aria-label=${`${row.label}: text`} placeholder=${TEXT_HINT.prompt} value=${row.value} onInput=${(e: TextEvent) => edit(ctx, { kind: 'value', index, value: e.currentTarget.value })}></textarea>`
      : html`<input class="na-input na-mono" type="text" aria-label=${`${row.label}: text`} placeholder=${TEXT_HINT.skill} value=${row.value} onInput=${(e: TextEvent) => edit(ctx, { kind: 'value', index, value: e.currentTarget.value })} />`}
    <label class="na-check">
      <input type="checkbox" aria-label=${`${row.label}: press Enter after`} checked=${row.enter} onChange=${() => edit(ctx, { kind: 'enter', index, enter: !row.enter })} />
      <span>Press Enter after</span>
    </label>
  </div>`

const ColorBox = (row: ButtonRow, index: number, ctx: SettingsCtx): VNode => {
  const hex = row.color ?? ''
  const key = `btn:${index}:color`
  const typed = ctx.state.edits[key]
  return html`<div class="na-field-line">
    <span class="na-field-label">Color</span>
    <span class="na-color">
      <span class=${`na-swatch${hex === '' ? ' is-builtin' : ''}`} style=${hex ? `background:${hex}` : ''}>
        <input type="color" aria-label=${`${row.label}: pick color`} value=${hex.length === 7 ? hex : '#000000'} onInput=${(e: TextEvent) => edit(ctx, { kind: 'color', index, color: e.currentTarget.value })} />
      </span>
      <input
        class=${`na-input na-hex${typed?.error ? ' is-bad' : ''}`}
        type="text"
        aria-label=${`${row.label}: color`}
        placeholder="panel's own"
        value=${typed?.raw ?? hex}
        onInput=${(e: TextEvent) => {
          const raw = e.currentTarget.value.trim()
          if (raw === '') {
            ctx.on.msg({ type: 'field-clear', id: key })
            edit(ctx, { kind: 'color', index, color: null })
          } else if (HEX.test(raw)) {
            ctx.on.msg({ type: 'field-clear', id: key })
            edit(ctx, { kind: 'color', index, color: raw })
          } else ctx.on.msg({ type: 'field-edit', id: key, raw, error: 'Use #rgb or #rrggbb.' })
        }}
      />
      ${hex !== '' && html`<button class="na-btn na-btn--ghost" aria-label=${`${row.label}: clear color`} onClick=${() => edit(ctx, { kind: 'color', index, color: null })}>Clear</button>`}
    </span>
  </div>`
}

const Editor = (row: ButtonRow, index: number, problems: readonly string[], ctx: SettingsCtx): VNode => {
  const confirm = ctx.state.btnConfirm
  const asking = confirm?.kind === 'delete' && confirm.index === index
  return html`<div class="na-texp" data-button-editor=${index}>
    ${problems.map((p) => html`<p class="na-field-err" role="alert">${icon('warning')}${p}</p>`)}
    <div class="na-field-line">
      <span class="na-field-label">Label</span>
      <input class="na-input na-tinput" type="text" maxlength=${BUTTON_LABEL_MAX} aria-label=${`${row.label}: label`} value=${row.label} onInput=${(e: TextEvent) => edit(ctx, { kind: 'label', index, label: e.currentTarget.value })} />
    </div>
    <div class="na-field-line">
      <span class="na-field-label">Type</span>
      <span class="na-seg" role="radiogroup" aria-label=${`${row.label}: type`}>
        ${BUTTON_TYPES.map(
          (t) => html`<button key=${t} class=${`na-seg-btn${t === row.type ? ' is-on' : ''}`} role="radio" aria-checked=${t === row.type ? 'true' : 'false'} onClick=${() => t !== row.type && edit(ctx, { kind: 'type', index, type: t })}>${BUTTON_TYPE_LABEL[t]}</button>`
        )}
      </span>
    </div>
    ${row.type === 'key' ? KeyBox(row, index, ctx) : TextBox(row as ButtonRow & { type: Exclude<ButtonType, 'key'> }, index, ctx)}
    ${row.type === 'key' && html`<p class="na-field-help">Sent as raw terminal bytes. Cmd combos and some Ctrl+Shift combos have no terminal encoding, so they are refused.</p>`}
    ${ColorBox(row, index, ctx)}
    <div class="na-texp-actions">
      ${asking
        ? html`<span class="na-muted">${`Delete ${row.label}?`}</span>
            <button class="na-btn na-btn--ghost" onClick=${() => ctx.on.msg({ type: 'btn-confirm', confirm: null })}>Keep</button>
            <button class="na-btn na-btn--deny" aria-label=${`Yes, delete ${row.label}`} onClick=${() => edit(ctx, { kind: 'delete', index })}>Delete</button>`
        : html`<button class="na-btn na-btn--deny" aria-label=${`Delete ${row.label}`} onClick=${() => ctx.on.msg({ type: 'btn-confirm', confirm: { kind: 'delete', index } })}>Delete</button>`}
    </div>
  </div>`
}

const Row = (row: ButtonRow, index: number, count: number, problems: readonly string[], ctx: SettingsCtx): VNode => {
  const open = ctx.state.btnOpen === index
  const move = (by: -1 | 1) => (): void => edit(ctx, { kind: 'move', index, by })
  return html`<div key=${index} class=${`na-brow${open ? ' is-open' : ''}`} data-button=${index}>
    <span class="na-tmove">
      <button class="na-tmove-btn" aria-label=${`Move ${row.label} up`} disabled=${index === 0} onClick=${move(-1)}>▲</button>
      <button class="na-tmove-btn" aria-label=${`Move ${row.label} down`} disabled=${index === count - 1} onClick=${move(1)}>▼</button>
    </span>
    <button class="na-brow-main" aria-expanded=${open ? 'true' : 'false'} aria-label=${`Edit ${row.label}`} onClick=${() => ctx.on.msg({ type: 'btn-open', index })}>
      <span class="na-brow-swatch" style=${row.color ? `background:${row.color}` : ''} aria-hidden="true"></span>
      <span class="na-brow-label">${row.label || '(no label)'}</span>
      <span class="na-tchip">${BUTTON_TYPE_LABEL[row.type]}</span>
      <span class="na-brow-sum">${rowSummary(row)}</span>
      ${problems.length > 0 && html`<span class="na-tbad" title=${problems.join(' ')}>${icon('warning')}</span>`}
    </button>
  </div>`
}

/** The button list, the open row's editor and "+ Add button". */
export const ButtonsBlock = (ctx: SettingsCtx): VNode => {
  const draft = shownButtons(ctx.state)
  const problems = buttonProblems(draft)
  const open = ctx.state.btnOpen
  return html`<div class="na-btns">
    ${draft.length === 0 && html`<p class="na-muted">No buttons yet. The grid stays hidden until you add one.</p>`}
    ${draft.map((row, i) => html`${Row(row, i, draft.length, problems[i] ?? [], ctx)}${open === i ? Editor(row, i, problems[i] ?? [], ctx) : null}`)}
    <div class="na-field-line na-tfoot">
      <button class="na-btn" aria-label="Add a button" disabled=${draft.length >= BUTTONS_MAX} onClick=${() => edit(ctx, { kind: 'add' })}>+ Add button</button>
      <span class="na-field-help na-tfaded">${draft.length > 9 ? `${Math.ceil(draft.length / 9)} pages of 9` : ''}</span>
    </div>
  </div>`
}

/**
 * The sticky Apply / Discard bar while the Buttons draft holds unsaved changes, and the "leave
 * without applying?" question. Drawn by the settings view itself, so a closed section still shows it.
 */
export const ButtonsBar = (ctx: SettingsCtx): VNode | null => {
  const { state, on } = ctx
  const dirty = buttonsDirty(state)
  const error = state.edits[BUTTONS_FIELD]?.error ?? null
  const justSaved = state.saved.includes(BUTTONS_FIELD)
  if (dirty === 0 && !justSaved && error === null) return null
  if (dirty === 0) return html`<div class="na-tbar" role="status"><span class="na-tbar-text">Buttons saved.</span></div>`
  const draft = shownButtons(state)
  const problems = Object.values(buttonProblems(draft)).reduce((n, list) => n + list.length, 0)
  const leaving = state.btnConfirm?.kind === 'leave'
  const apply = (): void => {
    on.msg({ type: 'btn-save' })
    on.act({ kind: 'config', patch: buttonsPatch(draft), field: BUTTONS_FIELD })
  }
  const changes = `${dirty} unsaved ${dirty === 1 ? 'change' : 'changes'}`
  return html`<div class=${`na-tbar${leaving ? ' is-asking' : ''}`} role="region" aria-label="Unsaved buttons">
    ${leaving
      ? html`<span class="na-tbar-text">Leave with ${changes} to buttons?</span>
          <button class="na-btn na-btn--ghost" onClick=${() => on.msg({ type: 'btn-confirm', confirm: null })}>Keep editing</button>
          <button class="na-btn na-btn--deny" onClick=${() => on.msg({ type: 'view', view: 'queue', force: true })}>Discard and leave</button>`
      : html`<span class="na-tbar-text"><i class="na-tbar-dot" aria-hidden="true"></i>Buttons: ${changes}${problems > 0 ? ` · ${problems} ${problems === 1 ? 'problem' : 'problems'}` : ''}${error ? html`<span class="na-tbar-err">${error}</span>` : null}</span>
          <button class="na-btn na-btn--ghost" aria-label="Discard button changes" onClick=${() => on.msg({ type: 'btn-discard' })}>Discard</button>
          <button class="na-btn na-btn--primary" aria-label="Apply buttons" disabled=${problems > 0 || state.btnSaving} onClick=${apply}>${state.btnSaving ? 'Applying...' : 'Apply'}</button>`}
  </div>`
}
