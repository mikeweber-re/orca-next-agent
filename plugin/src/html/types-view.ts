// The session types grid in the settings view (SECTION_BLOCKS.categories in src/html/settings-view.ts):
// one row per type in match order, the eight on/off controls as columns, Everything else pinned last,
// a row editor for the match lists, and "Who lands where" under it. Edits go to a draft
// (src/html/types-draft.ts) until Save sends one `config.set` patch. Plain functions of props.
import { BOT_ID, BUILTIN_BOT, OTHER_ID, OTHER_LABEL, type Controls } from '../categories'
import { fieldById, SETTINGS_SCHEMA, type SchemaField } from '../settings-schema'
import { RESUMABLE } from '../stalled'
import { addChips, valueOf } from './fields'
import type { SettingsCtx } from './settings-view'
import { TYPES_FIELD, typesDirty, type PanelState } from './state'
import {
  cellWarning,
  draftFrom,
  draftProblems,
  effective,
  inherited,
  matchSummary,
  PRIORITY_MAX,
  PRIORITY_MIN,
  toPatch,
  type BoolControl,
  type MatchList,
  type TypeRow,
  type TypesDraft
} from './types-draft'
import { html, icon, type VNode } from './ui'

type TextEvent = { readonly currentTarget: { readonly value: string } }
type KeyEvent = TextEvent & { readonly key: string; readonly preventDefault: () => void }

/** The grid's columns, in order: the control, its one-letter head and its name. */
export const COLUMNS: readonly (readonly [BoolControl, string, string])[] = [
  ['queue', 'Q', 'In line'],
  ['count', 'C', 'Counted'],
  ['autoJump', 'J', 'Auto jump'],
  ['idlePickup', 'I', 'Idle pickup'],
  ['autoForm', 'F', 'Auto-form'],
  ['notify', 'N', 'Notify'],
  ['approveRules', 'R', 'Approve rules'],
  ['statusItem', 'S', 'Own status item'],
  ['coldAlert', 'A', 'Alert before the cache goes cold']
]

/** Match lists with what to type in each; agents are picked from a list instead. */
const GLOB_LISTS: readonly (readonly [Exclude<MatchList, 'agents'>, string, string])[] = [
  ['titles', 'Titles', 'e.g. *-review'],
  ['workspaces', 'Workspaces', 'e.g. feature-*'],
  ['paths', 'Paths', 'e.g. ~/work/*'],
  ['projects', 'Projects', 'e.g. my-app'],
  ['hosts', 'Hosts', 'local, paired, or a host id']
]

/** How many panes "Who lands where" shows before "Show all". */
export const LANDS_SHOWN = 8

const categoriesField = (): Extract<SchemaField, { kind: 'categories' }> => {
  const field = SETTINGS_SCHEMA.flatMap((g) => g.fields).find((f) => f.kind === 'categories')
  if (!field || field.kind !== 'categories') throw new Error('no categories field')
  return field
}

/** The global switch that masters a column, when it is off now (the column is hatched). */
export const offColumns = (state: Pick<PanelState, 'config' | 'orcaSettings'>): ReadonlyMap<BoolControl, string> => {
  const masters = categoriesField().masters
  return new Map(
    COLUMNS.flatMap(([key]) => {
      const ref = masters[key]
      if (!ref) return []
      const master = fieldById(ref.slice(ref.indexOf(':') + 1))
      return valueOf(master, state.config, state.orcaSettings) === true ? [] : [[key, master.label] as const]
    })
  )
}

/** The draft the grid draws: the unsaved one, else config.json as it is. */
export const shownDraft = (state: Pick<PanelState, 'types' | 'config'>): TypesDraft => state.types ?? draftFrom(state.config)

const chipKey = (row: string, list: string): string => `cat:${row}:${list}`

// --- Grid ---

const Cell = (row: TypeRow | null, key: BoolControl, name: string, draft: TypesDraft, off: string | undefined, ctx: SettingsCtx): VNode => {
  const id = row?.id ?? OTHER_ID
  const label = row?.label ?? OTHER_LABEL
  const on = effective(row, draft.defaults)[key]
  const faded = row !== null && inherited(row, key, draft.defaults)
  const warn = cellWarning(row, key, draft.defaults)
  const title = [name, faded ? 'same as Everything else' : '', off ? `${off} is off globally` : '', warn ?? ''].filter(Boolean).join('; ')
  const cls = ['na-tcell', on ? 'is-on' : '', faded ? 'is-inh' : '', warn ? 'is-warn' : '', off ? 'is-hatch' : ''].filter(Boolean).join(' ')
  return html`<button
    key=${key}
    class=${cls}
    role="checkbox"
    aria-checked=${on ? 'true' : 'false'}
    aria-label=${`${label}: ${name}`}
    title=${title}
    data-col=${key}
    onClick=${() => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'cell', row: id, key, value: !on } })}
  ><span class="na-cb" aria-hidden="true"></span></button>`
}

const RowHead = (row: TypeRow | null, index: number, count: number, problems: readonly string[], ctx: SettingsCtx): VNode => {
  const id = row?.id ?? OTHER_ID
  const label = row?.label ?? OTHER_LABEL
  const open = ctx.state.typesOpen === id
  const move = (by: -1 | 1) => (): void => ctx.on.msg({ type: 'cat-move', id, by })
  return html`<div class="na-thead-cell">
    ${row
      ? html`<span class="na-tmove">
          <button class="na-tmove-btn" aria-label=${`Move ${label} up`} disabled=${index === 0} onClick=${move(-1)}>▲</button>
          <button class="na-tmove-btn" aria-label=${`Move ${label} down`} disabled=${index === count - 1} onClick=${move(1)}>▼</button>
        </span>`
      : html`<span class="na-tmove"></span>`}
    <button class="na-tname-btn" aria-expanded=${open ? 'true' : 'false'} aria-label=${`Edit ${label}`} onClick=${() => ctx.on.msg({ type: 'cat-open', id })}>
      <span class="na-tname">
        <span class=${row && !row.enabled ? 'is-struck' : ''}>${label}</span>
        ${row?.id === BOT_ID && html`<span class="na-tag">built-in</span>`}
        ${row && !row.enabled && html`<span class="na-tag">off</span>`}
        ${problems.length > 0 && html`<span class="na-tbad" title=${problems.join(' ')}>${icon('warning')}</span>`}
      </span>
      <span class="na-tmatch">${row ? matchSummary(row.match) : 'no match · base for all'}</span>
    </button>
  </div>`
}

const GridRow = (row: TypeRow | null, index: number, draft: TypesDraft, offs: ReadonlyMap<BoolControl, string>, problems: readonly string[], ctx: SettingsCtx): VNode => {
  const id = row?.id ?? OTHER_ID
  const open = ctx.state.typesOpen === id
  return html`<div key=${id} class=${`na-trow${open ? ' is-open' : ''}${row === null ? ' is-other' : ''}`} data-type=${id}>
    ${RowHead(row, index, draft.rows.length, problems, ctx)}
    ${COLUMNS.map(([key, , name]) => Cell(row, key, name, draft, offs.get(key), ctx))}
  </div>`
}

// --- Row editor ---

const GlobChips = (row: TypeRow, list: Exclude<MatchList, 'agents'>, name: string, example: string, ctx: SettingsCtx): VNode => {
  const globs = row.match[list] ?? []
  const fixed = row.id === BOT_ID ? (BUILTIN_BOT.match?.[list] ?? []) : []
  const key = chipKey(row.id, list)
  const edit = ctx.state.edits[key]
  const set = (next: readonly string[]): void => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'list', row: row.id, field: list, list: next } })
  const add = (typed: string): void => {
    const added = addChips(globs, typed)
    if (added.ok) {
      set(added.value as string[])
      ctx.on.msg({ type: 'field-clear', id: key })
    } else ctx.on.msg({ type: 'field-edit', id: key, raw: typed, error: added.message })
  }
  return html`<div key=${list} class="na-trule">
    <span class="na-tk">${name}</span>
    <div class="na-chips">
      ${globs.map((g) =>
        fixed.includes(g)
          ? html`<span key=${g} class="na-chip is-fixed" title="Built in">${g}</span>`
          : html`<span key=${g} class="na-chip">${g}<button class="na-chip-x" aria-label=${`Remove ${g} from ${name}`} onClick=${() => set(globs.filter((x) => x !== g))}>${icon('close')}</button></span>`
      )}
      <input
        class=${`na-input na-chip-in${edit?.error ? ' is-bad' : ''}`}
        type="text"
        aria-label=${`Add to ${name}`}
        placeholder=${example}
        value=${edit?.raw ?? ''}
        onInput=${(e: TextEvent) => (e.currentTarget.value.includes(',') ? add(e.currentTarget.value) : ctx.on.msg({ type: 'field-edit', id: key, raw: e.currentTarget.value, error: null }))}
        onKeyDown=${(e: KeyEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            add(e.currentTarget.value)
          } else if (e.key === 'Escape') ctx.on.msg({ type: 'field-clear', id: key })
        }}
      />
    </div>
    ${edit?.error && html`<p class="na-field-err" role="alert">${icon('warning')}${edit.error}</p>`}
  </div>`
}

const AgentPicks = (row: TypeRow, ctx: SettingsCtx): VNode => {
  const chosen = row.match.agents ?? []
  const set = (next: readonly string[]): void => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'list', row: row.id, field: 'agents', list: next } })
  const rest = RESUMABLE.filter((a) => !chosen.includes(a))
  return html`<div class="na-trule">
    <span class="na-tk">Agents</span>
    <div class="na-chips">
      ${chosen.map((a) => html`<span key=${a} class="na-chip is-on">${a}<button class="na-chip-x" aria-label=${`Remove ${a} from Agents`} onClick=${() => set(chosen.filter((x) => x !== a))}>${icon('close')}</button></span>`)}
      <select class="na-input na-chip-add" aria-label="Add to Agents" onChange=${(e: TextEvent) => e.currentTarget.value && set([...chosen, e.currentTarget.value])}>
        <option value="" selected>Add an agent</option>
        ${rest.map((a) => html`<option key=${a} value=${a}>${a}</option>`)}
      </select>
    </div>
  </div>`
}

const MiniSwitch = (label: string, on: boolean, flip: () => void): VNode => html`<button
  class=${`na-switch na-switch--bare${on ? ' is-on' : ''}`}
  role="switch"
  aria-checked=${on ? 'true' : 'false'}
  aria-label=${label}
  onClick=${flip}
><span class="na-switch-knob" aria-hidden="true"></span></button>`

/** A whole number in range from what was typed, else null. */
export const readWhole = (raw: string, min: number, max: number): number | null => {
  const n = Number(raw.trim())
  return raw.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null
}

const Stepper = (label: string, value: number, min: number, max: number, unit: string | null, ghost: boolean, key: string, set: (n: number) => void, ctx: SettingsCtx): VNode => {
  const edit = ctx.state.edits[key]
  const step = (by: 1 | -1) => (): void => {
    const next = Math.min(max, Math.max(min, value + by))
    if (next !== value) set(next)
  }
  return html`<span class=${`na-num${edit?.error ? ' is-bad' : ''}${ghost ? ' is-ghost' : ''}`}>
    <button class="na-step" aria-label=${`${label}: less`} disabled=${ghost} onClick=${step(-1)}>-</button>
    <input
      class="na-num-input"
      type="text"
      inputmode="numeric"
      aria-label=${label}
      disabled=${ghost}
      value=${edit?.raw ?? String(value)}
      onInput=${(e: TextEvent) => {
        const raw = e.currentTarget.value
        ctx.on.msg({ type: 'field-edit', id: key, raw, error: readWhole(raw, min, max) === null ? `Needs a whole number, ${min} to ${max}.` : null })
      }}
      onChange=${(e: TextEvent) => {
        const n = readWhole(e.currentTarget.value, min, max)
        if (n === null) return
        ctx.on.msg({ type: 'field-clear', id: key })
        if (n !== value) set(n)
      }}
      onKeyDown=${(e: KeyEvent) => e.key === 'Escape' && ctx.on.msg({ type: 'field-clear', id: key })}
    />
    ${unit && html`<span class="na-unit">${unit}</span>`}
    <button class="na-step" aria-label=${`${label}: more`} disabled=${ghost} onClick=${step(1)}>+</button>
  </span>`
}

/** Priority and Notify after: on a type, or on Everything else (the defaults). */
const Numbers = (row: TypeRow | null, draft: TypesDraft, ctx: SettingsCtx): VNode => {
  const id = row?.id ?? OTHER_ID
  const c: Controls = effective(row, draft.defaults)
  const notifyAfter = ctx.state.config.notify.afterMinutes
  const same = c.notifyAfterMinutes === null
  const priorityKey = `cat:${id}:priority`
  const notifyKey = `cat:${id}:notify`
  return html`<div class="na-tnums">
    <div class="na-field-line">
      <span class="na-field-label">Priority</span>
      ${Stepper(`${row?.label ?? OTHER_LABEL}: priority`, c.priority, PRIORITY_MIN, PRIORITY_MAX, null, false, priorityKey, (n) => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'priority', row: id, priority: n } }), ctx)}
    </div>
    <p class="na-field-help">Higher goes first on ties in the line. ${PRIORITY_MIN} to ${PRIORITY_MAX}.</p>
    ${ctx.state.edits[priorityKey]?.error && html`<p class="na-field-err" role="alert">${icon('warning')}${ctx.state.edits[priorityKey]?.error}</p>`}
    <div class="na-inherit">
      <label class="na-check">
        <input
          type="checkbox"
          aria-label=${`${row?.label ?? OTHER_LABEL}: notify after same as Notifications`}
          checked=${same}
          onChange=${() => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'notify-after', row: id, minutes: same ? Math.max(1, Math.round(notifyAfter)) : null } })}
        />
        <span>Notify after: same as Notifications</span>
      </label>
      ${Stepper(`${row?.label ?? OTHER_LABEL}: notify after`, same ? Math.round(notifyAfter) : (c.notifyAfterMinutes ?? 1), 1, 1440, 'min', same, notifyKey, (n) => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'notify-after', row: id, minutes: n } }), ctx)}
    </div>
  </div>`
}

const rowWarnings = (row: TypeRow | null, draft: TypesDraft): string[] => {
  const c = effective(row, draft.defaults)
  const out = COLUMNS.flatMap(([key, , name]) => (cellWarning(row, key, draft.defaults) ? [`${name} is on but In line is off, so it never reaches these panes.`] : []))
  if (row && matchSummary(row.match) === 'matches nothing yet') out.push('No match field yet: this type catches no pane.')
  if (c.statusItem && !c.count && row === null) out.push('Own status item is on for Everything else: every pane gets counted there.')
  return out
}

const Editor = (row: TypeRow | null, draft: TypesDraft, problems: readonly string[], ctx: SettingsCtx): VNode => {
  const id = row?.id ?? OTHER_ID
  const label = row?.label ?? OTHER_LABEL
  const confirm = ctx.state.typesConfirm
  const asking = confirm?.kind === 'delete' && confirm.row === id
  const edit = (e: Parameters<typeof ctx.on.msg>[0]): void => ctx.on.msg(e)
  return html`<div class="na-texp" data-editor=${id}>
    ${rowWarnings(row, draft).map((w) => html`<p class="na-field-warn">${icon('warning')}${w}</p>`)}
    ${problems.map((p) => html`<p class="na-field-err" role="alert">${icon('warning')}${p}</p>`)}
    ${row === null
      ? html`<p class="na-field-help">What every pane no type matches gets, and where every type starts. Faded cells in the rows above are the same as here.</p>`
      : html`
          <div class="na-field-line">
            <span class="na-field-label">Label</span>
            <input class="na-input na-tinput" type="text" aria-label=${`${label}: label`} value=${row.label} onInput=${(e: TextEvent) => edit({ type: 'cat-edit', edit: { kind: 'label', row: id, label: e.currentTarget.value } })} />
          </div>
          ${row.id !== BOT_ID &&
          html`<div class="na-field-line">
            <span class="na-field-label">Id</span>
            <input class="na-input na-tinput na-mono" type="text" aria-label=${`${label}: id`} value=${row.id} onChange=${(e: TextEvent) => edit({ type: 'cat-edit', edit: { kind: 'id', row: id, id: e.currentTarget.value } })} />
          </div>`}
          <div class="na-field-line">
            <span class="na-field-label">Enabled</span>
            ${MiniSwitch(`${label}: enabled`, row.enabled, () => edit({ type: 'cat-edit', edit: { kind: 'enabled', row: id, enabled: !row.enabled } }))}
          </div>
          ${GLOB_LISTS.map(([list, name, example]) => GlobChips(row, list, name, example, ctx))}
          ${AgentPicks(row, ctx)}
          <div class="na-field-line">
            <span class="na-field-label">Dispatched tasks only</span>
            ${MiniSwitch(`${label}: dispatched tasks`, row.match.dispatched === true, () => edit({ type: 'cat-edit', edit: { kind: 'dispatched', row: id, on: row.match.dispatched !== true } }))}
          </div>
          <p class="na-field-help">Any field may match. <code>*</code> matches any run of text. Case does not matter.</p>
        `}
    ${Numbers(row, draft, ctx)}
    ${row !== null &&
    html`<div class="na-texp-actions">
      ${asking
        ? html`<span class="na-muted">${`Delete ${label}?`}</span>
            <button class="na-btn na-btn--ghost" onClick=${() => edit({ type: 'cat-confirm', confirm: null })}>Keep</button>
            <button class="na-btn na-btn--deny" aria-label=${`Yes, delete ${label}`} onClick=${() => edit({ type: 'cat-edit', edit: { kind: 'delete', row: id } })}>Delete</button>`
        : html`<button class="na-btn na-btn--ghost" aria-label=${`Duplicate ${label}`} onClick=${() => edit({ type: 'cat-edit', edit: { kind: 'duplicate', row: id } })}>Duplicate</button>
            ${row.id === BOT_ID
              ? html`<span class="na-muted na-tnote">Built in: switch it off instead of deleting.</span>`
              : html`<button class="na-btn na-btn--deny" aria-label=${`Delete ${label}`} onClick=${() => edit({ type: 'cat-confirm', confirm: { kind: 'delete', row: id } })}>Delete</button>`}`}
    </div>`}
  </div>`
}

// --- Who lands where ---

const Lands = ({ state, on }: SettingsCtx): VNode => {
  const panes = state.typesPreview
  const all = state.groups.includes('categories:lands')
  const shown = panes ? (all ? panes : panes.slice(0, LANDS_SHOWN)) : []
  const moved = panes ? panes.filter((p) => p.was).length : 0
  return html`<div class="na-lands">
    <p class="na-tsub">Who lands where<span class="na-count">${panes ? `${panes.length} panes${moved > 0 ? `, ${moved} move` : ''}` : ''}</span></p>
    ${panes === null
      ? html`<p class="na-muted">Reading panes...</p>`
      : panes.length === 0
        ? html`<p class="na-muted">No panes open.</p>`
        : html`<ul class="na-list na-lands-list">
            ${shown.map(
              (p) => html`<li key=${p.key} class="na-land" data-pane=${p.key}>
                <span class="na-land-pane">${p.title}</span>
                <span class="na-tchip">${p.label}</span>
                ${p.was && html`<span class="na-land-was">was ${p.was.label}</span>`}
              </li>`
            )}
          </ul>`}
    ${panes && panes.length > LANDS_SHOWN &&
    html`<button class="na-link" aria-expanded=${all ? 'true' : 'false'} onClick=${() => on.msg({ type: 'toggle-group', id: 'categories:lands' })}>${all ? 'Show fewer' : `Show all ${panes.length}`}</button>`}
  </div>`
}

// --- Block and bar ---

/** The grid, its legend and notes, and "Who lands where". */
export const TypesBlock = (ctx: SettingsCtx): VNode => {
  const draft = shownDraft(ctx.state)
  const offs = offColumns(ctx.state)
  const problems = draftProblems(draft)
  const open = ctx.state.typesOpen
  const rows = [...draft.rows.map((r, i) => ({ row: r as TypeRow | null, i })), { row: null, i: draft.rows.length }]
  return html`<div class="na-types">
    <p class="na-legend">${COLUMNS.map(([key, letter, name]) => html`<span key=${key}><b>${letter}</b> ${name}</span>`)}</p>
    <div class="na-tgrid" role="grid" aria-label="Session types">
      <div class="na-trow na-trow--head">
        <span class="na-thead-cell na-thead-label">Type</span>
        ${COLUMNS.map(([key, letter, name]) => html`<span key=${key} class=${`na-th${offs.has(key) ? ' is-hatch' : ''}`} title=${offs.has(key) ? `${name}: ${offs.get(key)} is off globally` : name}>${letter}${offs.has(key) ? html`<small>off</small>` : null}</span>`)}
      </div>
      ${rows.map(({ row, i }) => {
        const id = row?.id ?? OTHER_ID
        const rowProblems = problems[id] ?? []
        return html`${GridRow(row, i, draft, offs, rowProblems, ctx)}${open === id ? Editor(row, draft, rowProblems, ctx) : null}`
      })}
    </div>
    <div class="na-field-line na-tfoot">
      <button class="na-btn" aria-label="Add a session type" onClick=${() => ctx.on.msg({ type: 'cat-edit', edit: { kind: 'add' } })}>+ Add type</button>
      <span class="na-field-help na-tfaded">Faded = same as Everything else</span>
    </div>
    ${[...offs].map(([key, master]) => html`<p key=${key} class="na-field-help">Column ${COLUMNS.find(([k]) => k === key)?.[1]} has no effect now: ${master} is off globally.</p>`)}
    ${Lands(ctx)}
  </div>`
}

/**
 * The sticky Save / Discard bar while the grid holds unsaved changes, and the "leave without
 * saving?" question. Drawn by the settings view itself, so a closed section still shows it.
 */
export const TypesBar = (ctx: SettingsCtx): VNode | null => {
  const { state, on } = ctx
  const dirty = typesDirty(state)
  const error = state.edits[TYPES_FIELD]?.error ?? null
  const justSaved = state.saved.includes(TYPES_FIELD)
  if (dirty === 0 && !justSaved && error === null) return null
  if (dirty === 0) return html`<div class="na-tbar" role="status"><span class="na-tbar-text">Session types saved.</span></div>`
  const draft = shownDraft(state)
  const problems = Object.values(draftProblems(draft)).reduce((n, list) => n + list.length, 0)
  const leaving = state.typesConfirm?.kind === 'leave'
  const save = (): void => {
    on.msg({ type: 'cat-save' })
    on.act({ kind: 'config', patch: toPatch(draft), field: TYPES_FIELD })
  }
  return html`<div class=${`na-tbar${leaving ? ' is-asking' : ''}`} role="region" aria-label="Unsaved session types">
    ${leaving
      ? html`<span class="na-tbar-text">Leave with ${dirty} unsaved ${dirty === 1 ? 'change' : 'changes'} to session types?</span>
          <button class="na-btn na-btn--ghost" onClick=${() => on.msg({ type: 'cat-confirm', confirm: null })}>Keep editing</button>
          <button class="na-btn na-btn--deny" onClick=${() => on.msg({ type: 'view', view: 'queue', force: true })}>Discard and leave</button>`
      : html`<span class="na-tbar-text"><i class="na-tbar-dot" aria-hidden="true"></i>${dirty} unsaved ${dirty === 1 ? 'change' : 'changes'}${problems > 0 ? ` · ${problems} ${problems === 1 ? 'problem' : 'problems'}` : ''}${error ? html`<span class="na-tbar-err">${error}</span>` : null}</span>
          <button class="na-btn na-btn--ghost" onClick=${() => on.msg({ type: 'cat-discard' })}>Discard</button>
          <button class="na-btn na-btn--primary" aria-label="Save session types" disabled=${problems > 0 || state.typesSaving} onClick=${save}>${state.typesSaving ? 'Saving...' : 'Save'}</button>`}
  </div>`
}

/** The preview request for a draft (panel.ts sends it while the section is open). */
export const previewAction = (state: Pick<PanelState, 'types' | 'config'>): { kind: 'types-preview'; categories: readonly unknown[]; categoryDefaults: Controls } => {
  const patch = toPatch(shownDraft(state))
  return { kind: 'types-preview', categories: patch.categories, categoryDefaults: patch.categoryDefaults }
}
