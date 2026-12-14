// The HTML panel's markup and actions. Pure: builds strings and reads data attributes, so node tests
// cover it without a DOM. src/html/panel.ts puts the string on screen and runs the actions.
import type { PanelLine, PanelRow } from '../protocol'
import { NO_PANES, type PaneLists, type PaneRow } from '../panes'
import { withKey, type KeyHints } from '../keys'

export type ViewState = {
  /** null until the worker first answers. */
  readonly line: PanelLine | null
  readonly panes: PaneLists
  /** What the last action said when it did not simply work. */
  readonly note: string | null
  /** This machine's shortcut names, as the worker sends them; null while the shortcuts are off or unknown. */
  readonly keys: KeyHints | null
  readonly now: number
}

export const INITIAL_VIEW: ViewState = { line: null, panes: NO_PANES, note: null, keys: null, now: 0 }

/** What a press asks the worker to do. */
export type Action =
  | { readonly kind: 'next' }
  | { readonly kind: 'jump-line'; readonly key: string }
  | { readonly kind: 'jump-pane'; readonly key: string }
  | { readonly kind: 'dismiss' }

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Escapes text for HTML content and quoted attributes. Every worker string goes through it. */
export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)

/** "40s", "4m", "2h", "3d". */
export const ago = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

const jumpButton = (kind: 'line' | 'pane', key: string, title: string, primary: boolean): string =>
  `<button class="na-jump${primary ? ' na-jump--next' : ''}" data-act="jump-${kind}" data-key="${esc(key)}" aria-label="Jump to ${esc(title)}">Jump</button>`

/** The hover card: everything the dense row leaves out. Shown on row hover or keyboard focus. */
const lineCard = (row: PanelRow): string => {
  const facts = [
    row.workspace ? `<div><span>workspace</span>${esc(row.workspace)}</div>` : '',
    row.project ? `<div><span>project</span>${esc(row.project)}</div>` : '',
    row.host ? `<div><span>host</span>${esc(row.host)}</div>` : ''
  ].join('')
  const pending = row.pending ? `<div class="na-card-label">wants to run</div><code>${esc(row.pendingFull ?? row.pending)}</code>` : ''
  const said = row.prompt ?? row.preview
  const ask = said ? `<div class="na-card-label">last message</div><pre>${esc(said)}</pre>` : ''
  const body = facts + pending + ask
  return body ? `<div class="na-card" role="tooltip">${body}</div>` : ''
}

const lineRow = (row: PanelRow, index: number, now: number): string => {
  const meta = [row.workspace, row.host ? `on ${row.host}` : undefined].filter(Boolean).join(' · ')
  return `<li class="na-row na-row--${row.state}" tabindex="0">
  <span class="na-dot" aria-hidden="true"></span>
  <span class="na-main"><span class="na-title">${row.pinned ? '<span class="na-pin" title="pinned">★</span>' : ''}${esc(row.title)}</span>${meta ? `<span class="na-meta">${esc(meta)}</span>` : ''}</span>
  <span class="na-state">${row.state}</span>
  <span class="na-age">${ago(now - row.since)}</span>
  ${jumpButton('line', row.key, row.title, index === 0)}
  ${lineCard(row)}
</li>`
}

const paneRow = (row: PaneRow, now: number): string => {
  const meta = [row.agent, row.workspace].filter(Boolean).join(' · ')
  return `<li class="na-row na-row--${row.state}" tabindex="0">
  <span class="na-dot" aria-hidden="true"></span>
  <span class="na-main"><span class="na-title">${esc(row.title)}</span>${meta ? `<span class="na-meta">${esc(meta)}</span>` : ''}</span>
  <span class="na-state">${row.state}</span>
  <span class="na-age">${row.since !== undefined ? ago(now - row.since) : ''}</span>
  ${jumpButton('pane', row.key, row.title, false)}
</li>`
}

const section = (id: string, label: string, count: number, rows: string, empty: string): string =>
  `<section class="na-section" data-section="${id}">
  <h2 class="na-head"><span>${label}</span><span class="na-count">${count}</span></h2>
  ${count > 0 ? `<ul class="na-list">${rows}</ul>` : `<p class="na-empty">${empty}</p>`}
</section>`

/** The whole panel as one HTML string. */
export const renderPanel = ({ line, panes, note, keys, now }: ViewState): string => {
  if (line === null) return `<div class="na-root"><p class="na-empty">Loading…</p></div>`
  const needs = line.rows
  const bar = `<header class="na-bar">
  <span class="na-brand">NEXT AGENT</span>
  <button class="na-next" data-act="next" title="${esc(withKey('Jump to next', keys?.next))}"${needs.length === 0 ? ' disabled' : ''}>Jump to next</button>
</header>`
  const warn = note ? `<div class="na-note" role="status"><span>${esc(note)}</span><button data-act="dismiss" aria-label="Dismiss">×</button></div>` : ''
  return `<div class="na-root">${bar}${warn}
${section('needs', 'Needs you', needs.length, needs.map((r, i) => lineRow(r, i, now)).join(''), 'No agent needs you')}
${section('working', 'Working', panes.working.length, panes.working.map((r) => paneRow(r, now)).join(''), 'Nobody working')}
${section('idle', 'Idle', panes.idle.length, panes.idle.map((r) => paneRow(r, now)).join(''), 'Nobody idle')}
</div>`
}

/** The action a pressed element's data attributes name, or null for anything else. */
export const actionOf = (data: { readonly act?: string; readonly key?: string }): Action | null => {
  switch (data.act) {
    case 'next':
      return { kind: 'next' }
    case 'dismiss':
      return { kind: 'dismiss' }
    case 'jump-line':
      return data.key ? { kind: 'jump-line', key: data.key } : null
    case 'jump-pane':
      return data.key ? { kind: 'jump-pane', key: data.key } : null
    default:
      return null
  }
}

/** The worker bridge the actions use: `orca.plugin` in the frame, a fake in tests. */
export type Bridge = {
  request(name: 'queue.next'): Promise<{ message: string }>
  request(name: 'queue.jump' | 'panes.jump', input: { key: string }): Promise<{ message: string }>
}

/** Messages that mean the action worked; anything else shows as a note. */
const WORKED = /^Jumped to /

/** Runs an action through the bridge and answers the note to show (null: none). */
export const runAction = async (action: Action, bridge: Bridge): Promise<string | null> => {
  if (action.kind === 'dismiss') return null
  try {
    const { message } =
      action.kind === 'next'
        ? await bridge.request('queue.next')
        : await bridge.request(action.kind === 'jump-line' ? 'queue.jump' : 'panes.jump', { key: action.key })
    return WORKED.test(message) ? null : message
  } catch (error) {
    return `The worker did not answer (${error instanceof Error ? error.message : String(error)})`
  }
}
