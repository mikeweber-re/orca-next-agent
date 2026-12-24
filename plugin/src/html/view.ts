// The HTML panel's components. Each is a plain function of its props (no hooks, no DOM), so node
// tests expand them (src/html/testing.ts). src/html/panel.ts renders `Panel` and wires the handlers.
import type { RowStats } from '../agentstats'
import type { UpdateState } from '../update'
import { GROUP_BY, type Config } from '../config'
import type { BackState } from '../back'
import { enterTitle, type EnterState } from '../enter'
import type { FeedItem } from '../feed'
import { groupRows } from '../grouping'
import { shortKey, withKey, type KeyHints } from '../keys'
import type { PaneRow } from '../panes'
import type { HostRow, PanelRow, SnoozedRow, StalledRow } from '../protocol'
import { typeLabel } from '../categories'
import { formatDuration, NO_TYPE, roughDuration, WEEK_DAYS, type DayStats, type TypeWaits } from '../stats'
import type { Action } from './actions'
import {
  ago,
  answerAction,
  answerChoices,
  GROUP_LABEL,
  holdIcons,
  hostStatus,
  isLate,
  needYou,
  offersReply,
  placeOf,
  promptView,
  resolvedEntries,
  rowAnswer,
  rowPlace,
  statsProblem,
  statsView,
  summaryOf,
  type HoldIcon,
  type ResolvedEntry,
  type RowAnswer,
  type StatsView
} from './model'
import { openKey, type Msg, type PanelState, type Section, type Tab } from './state'
import { isDryLine } from '../decisions'
import type { FormLogRecord } from '../formlog'
import type { PanelEvent } from '../events'
import { EVENT_ICON, tickerEvents } from './events'
import {
  clockTime,
  DECISION_FILTERS,
  DECISION_LABEL,
  decisionKey,
  decisionPlace,
  decisionTitle,
  FILTER_LABEL,
  filterCounts,
  filterDecisions,
  leftTally,
  questionLine,
  resultLine,
  whyLine,
  type DecisionFilter
} from './decisions'
import { SettingsView } from './settings-view'
import { ArrowRow, ButtonGrid, TargetLine } from './grid-view'
import type { ButtonTarget } from '../focus'
import type { PanelButton } from '../buttons'
import type { PanelShow } from '../config'
import { providerMark } from './provider'
import { html, icon, type VNode } from './ui'

/** What the components call; src/html/panel.ts supplies them. */
export type On = {
  readonly msg: (msg: Msg) => void
  readonly act: (action: Action) => void
  /** A pointer entered a closed row: the frame measures whether its hover card opens upward. */
  readonly hover: (key: string, row: Element) => void
  /** Puts text on the clipboard. */
  readonly copy: (text: string) => void
}

type Pressed = { readonly stopPropagation?: () => void }

/** A press on a button inside a row must not also open or close the row. */
const only =
  (run: () => void) =>
  (event?: Pressed): void => {
    event?.stopPropagation?.()
    run()
  }

type InputEvent = { readonly currentTarget: { readonly value: string } }
type KeyEvent = InputEvent & { readonly key: string; readonly isComposing?: boolean; readonly stopPropagation?: () => void }

// --- Top bar, note, stalled ---

type TopBarProps = {
  readonly update: UpdateState | null
  readonly count: number | null
  readonly auto: boolean
  /** Auto-form (`autoForm`), the Orca setting beside Auto. */
  readonly form: boolean
  readonly enter: EnterState
  readonly back: BackState
  readonly keys: KeyHints | null
  readonly buttons: readonly PanelButton[]
  readonly target: ButtonTarget
  readonly page: number
  readonly show: PanelShow
  readonly on: On
}

/**
 * Three rows: brand and gear; the badge and Auto; then the two big buttons, Jump to next and Enter (Jump to next
 * alone, full width, when `panel.show.enter` is off), with the Back row above them once a jump left a pane. Under
 * them the arrow row, the target line and the grid, each switched by `panel.show`.
 */
const TopBar = ({ update, count, auto, form, enter, back, keys, buttons, target, page, show, on }: TopBarProps): VNode => {
  const grid = show.buttons && buttons.length > 0
  return html`
  <header class="na-bar na-bar--stack">
    <div class="na-bar-row na-bar-title">
      <span class="na-brand">Orca Next Agent</span>
      ${UpdateButton({ update, on })}
      ${ReloadButton({ update, on })}
      ${Gear({ on })}
    </div>
    <div class="na-bar-row na-bar-controls">
      ${count !== null && html`<span class=${`na-badge${count > 0 ? ' na-badge--hot' : ''}`} title=${needYou(count)}>${needYou(count)}</span>`}
      <button
        class=${`na-switch${auto ? ' is-on' : ''}`}
        role="switch"
        aria-checked=${auto ? 'true' : 'false'}
        aria-label="Auto jump"
        title=${withKey(autoLine(auto), keys?.toggleAuto)}
        onClick=${() => on.act({ kind: 'auto', on: !auto })}
      ><span class="na-switch-knob" aria-hidden="true"></span>Auto ${onOff(auto)}</button>
      ${Switch({
        on: form,
        label: 'Form',
        name: 'Auto-form',
        tip: withKey('Auto-form: answers forms with their recommended option', keys?.toggleAutoForm),
        press: () => on.act({ kind: 'setting', key: 'autoForm', value: !form })
      })}
    </div>
    <p class=${`na-auto-line${auto ? ' is-on' : ''}`}>${autoLine(auto)}</p>
    ${BackRow({ back, keys, on })}
    <div class=${`na-bar-row na-bar-actions${show.enter ? '' : ' is-solo'}`}>
      <button class="na-next na-big" disabled=${!count} title=${withKey('Jump to next', keys?.next)} onClick=${() => on.act({ kind: 'next' })}>${icon('next')}Jump to next</button>
      ${show.enter && html`<button class="na-enter na-big" disabled=${!enter.ok} title=${enterTitle(enter)} aria-label=${enterTitle(enter)} onClick=${() => on.act({ kind: 'enter', shown: enter.ok ? enter.terminalId : null })}>${icon('enter')}Enter</button>`}
    </div>
    ${show.arrows && ArrowRow({ target, on })}
    ${show.target && (show.enter || show.arrows || grid) && TargetLine({ target })}
    ${grid && ButtonGrid({ buttons, target, page, on })}
  </header>
`
}

const onOff = (on: boolean): string => (on ? 'on' : 'off')

/** What Auto does now, in words: the switch's color is not the only sign. */
export const autoLine = (on: boolean): string =>
  on
    ? 'Auto is on: after you answer the agent a jump brought you to, it moves you to the next one that waits.'
    : 'Auto is off: nothing moves you. Use Jump to next.'

/** Returns to the pane the last jump left, by name. Not there until a jump left one. */
const BackRow = ({ back, keys, on }: { back: BackState; keys: KeyHints | null; on: On }): VNode | null => {
  if (!back) return null
  const tip = withKey(`Back to ${back.title}`, keys?.back)
  return html`<button class="na-back" title=${tip} aria-label=${tip} onClick=${() => on.act({ kind: 'back' })}>
    ${icon('back')}<span class="na-back-label">Back to <b>${back.title}</b></span>
    ${back.workspace && html`<span class="na-back-place">${back.workspace}</span>`}
    ${keys?.back && html`<kbd class="na-kbd">${shortKey(keys.back)}</kbd>`}
  </button>`
}

type SwitchProps = { readonly on: boolean; readonly label: string; readonly name: string; readonly tip: string; readonly press: () => void }

/** A small switch beside Auto. */
const Switch = ({ on, label, name, tip, press }: SwitchProps): VNode =>
  html`<button
    class=${`na-switch na-switch--small${on ? ' is-on' : ''}`}
    role="switch"
    aria-checked=${on ? 'true' : 'false'}
    aria-label=${name}
    title=${tip}
    onClick=${press}
  ><span class="na-switch-knob" aria-hidden="true"></span>${label} ${onOff(on)}</button>`

/**
 * Shown only when origin/main is newer (or an update is under way or failed). `available`: pressing
 * fast-forwards the folder. `manual`: the new version needs approval, so pressing says how instead.
 */
export const updateLabel = (update: UpdateState | null): { readonly text: string; readonly tip: string; readonly busy: boolean } | null => {
  if (!update) return null
  switch (update.kind) {
    case 'available':
      return { text: `Update ${update.latest}`, tip: `Update Next Agent from ${update.current} to ${update.latest} (git fast-forward; the plugin restarts)`, busy: false }
    case 'manual':
      return { text: `${update.latest} available`, tip: `${update.latest} changes ${update.changes.join(', ')}: update from a terminal and approve the new grants`, busy: false }
    case 'updating':
      return { text: `Updating to ${update.latest}…`, tip: 'Waiting for Orca to restart the plugin', busy: true }
    case 'failed':
      return { text: 'Update failed', tip: `${update.why}. Press to try again.`, busy: false }
    default:
      return null
  }
}

const UpdateButton = ({ update, on }: { update: UpdateState | null; on: On }): VNode | null => {
  const label = updateLabel(update)
  return label
    ? html`<button class=${`na-update${update?.kind === 'available' ? ' is-ready' : ''}`} disabled=${label.busy} title=${label.tip} aria-label=${label.tip} onClick=${() => on.act({ kind: 'update' })}>${label.text}</button>`
    : null
}

/** Always there: pulls a newer version from GitHub when there is one, then reloads the plugin. */
const ReloadButton = ({ update, on }: { update: UpdateState | null; on: On }): VNode =>
  html`<button class="na-icon-btn na-reload" aria-label="Update and reload" title="Update and reload: get the latest version from GitHub, then restart the plugin" disabled=${update?.kind === 'updating'} onClick=${() => on.act({ kind: 'update-reload' })}>${icon('refresh')}</button>`

const Gear = ({ on }: { on: On }): VNode =>
  html`<button class="na-icon-btn na-gear" aria-label="Settings" title="Settings" onClick=${() => on.msg({ type: 'view', view: 'settings' })}>${icon('gear')}</button>`

const Note = ({ note, on }: { note: string | null; on: On }): VNode | null =>
  note === null
    ? null
    : html`<div class="na-note" role="status">
        <span class="na-note-text">${note}</span>
        <button class="na-icon-btn" aria-label="Dismiss message" title="Dismiss" onClick=${() => on.msg({ type: 'note', note: null })}>${icon('close')}</button>
      </div>`

/** Agents whose terminal closed while they waited: they need you, so they sit at the top. */
const Stalled = ({ lost, now, on }: { lost: readonly StalledRow[]; now: number; on: On }): VNode | null =>
  lost.length === 0
    ? null
    : html`<section class="na-stalled" aria-label="Stalled agents">
        <h2 class="na-head na-stalled-head">${icon('warning')}<span class="na-head-label">Stalled</span><span class="na-count">${lost.length}</span></h2>
        <ul class="na-list">
          ${lost.map(
            (one) => html`<li key=${one.key} class="na-line">
              <span class="na-title" title=${one.title}>${one.title}</span>
              <span class="na-meta">${one.resumable ? 'Terminal closed' : "Terminal closed, can't resume"}</span>
              <span class="na-age">${ago(now - one.lostAt)}</span>
              ${one.resumable && html`<button class="na-btn" aria-label=${`Resume ${one.title}`} onClick=${() => on.act({ kind: 'resume', key: one.key })}>Resume</button>`}
              <button class="na-btn na-btn--ghost" aria-label=${`Dismiss ${one.title}`} onClick=${() => on.act({ kind: 'dismiss-stalled', key: one.key })}>Dismiss</button>
            </li>`
          )}
        </ul>
      </section>`

// --- The line: rows, hover cards, open cards ---

/** What a row needs beyond itself. */
type RowContext = {
  readonly config: Config
  readonly item: FeedItem | undefined
  /** Its context and cache figures; null when the stats source has none for it. */
  readonly stats: StatsView | null
  readonly isOpen: boolean
  /** First in line: "Jump to next" picks it. Its Jump is the filled one. */
  readonly isTop: boolean
  readonly full: boolean
  readonly draft: string
  readonly flipUp: boolean
  readonly keys: KeyHints | null
  readonly now: number
  readonly on: On
}

/** "67% · 42m": context left, then cache time left. Takes no column when there are no figures. */
const StatsChip = ({ stats }: { stats: StatsView }): VNode => {
  const tip = [stats.contextText && `Context: ${stats.contextText}`, stats.cacheText && `Prompt cache: ${stats.cacheText}`].filter(Boolean).join('\n')
  return html`<span class="na-stats" title=${tip}>
    ${stats.context && html`<span class=${`na-stat${stats.contextLow ? ' is-low' : ''}`}>${stats.context}</span>`}
    ${stats.cache && html`<span class=${`na-stat${stats.cacheLow ? ' is-low' : ''}`}>${stats.cache}</span>`}
  </span>`
}

/** The hover card: everything the one-line row leaves out. Shows on hover or keyboard focus while the row is closed. */
const HoverCard = ({ row, stats }: { row: PanelRow; stats: StatsView | null }): VNode | null => {
  const facts = (
    [['workspace', row.workspace], ['project', row.project], ['host', row.host], ['context', stats?.contextText], ['cache', stats?.cacheText]] as const
  ).filter((fact): fact is readonly [string, string] => Boolean(fact[1]))
  const said = row.prompt ?? row.preview
  if (facts.length === 0 && !row.pending && !said) return null
  return html`<div class="na-card" role="tooltip">
    ${facts.map(([label, value]) => html`<div class="na-fact" key=${label}><span class="na-fact-label">${label}</span><span class="na-fact-value">${value}</span></div>`)}
    ${row.pending && html`<div class="na-card-label">wants to run</div>`}
    ${row.pending && html`<pre class="na-code">${row.pendingFull ?? row.pending}</pre>`}
    ${said && html`<div class="na-card-label">last message</div>`}
    ${said && html`<pre class="na-code">${said}</pre>`}
  </div>`
}

const Prompt = ({ row, context }: { row: PanelRow; context: RowContext }): VNode | null => {
  const view = promptView(row, context.config)
  switch (view.kind) {
    case 'none':
      return null
    case 'unreadable':
      return html`<p class="na-muted">Can't read this terminal</p>`
    case 'empty':
      return html`<p class="na-muted">Nothing here yet</p>`
    case 'text':
      return html`<div class="na-prompt-wrap">
        ${view.finished && html`<p class="na-muted">finished, last message</p>`}
        <pre class=${`na-code na-prompt${context.full ? ' is-full' : ''}`} aria-label=${view.label} tabindex="0">${view.text}</pre>
        ${view.long &&
        html`<button class="na-btn na-btn--ghost" onClick=${only(() => context.on.msg({ type: 'toggle-full', key: row.key }))}>${context.full ? 'Show less' : 'Show all'}</button>`}
      </div>`
  }
}

const holdLabel = (name: HoldIcon, row: PanelRow, config: Config): { readonly label: string; readonly tip: string } =>
  name === 'refresh'
    ? { label: `Read ${row.title} again`, tip: 'Refresh' }
    : name === 'pin'
      ? row.pinned
        ? { label: `Unpin ${row.title}`, tip: 'Unpin' }
        : { label: `Pin ${row.title}`, tip: 'Pin' }
      : { label: `Snooze ${row.title} for ${config.snooze.minutes} min`, tip: `Snooze ${config.snooze.minutes}m` }

const holdAction = (name: HoldIcon, row: PanelRow): Action =>
  name === 'refresh' ? { kind: 'refresh', key: row.key } : { kind: 'hold', key: row.key, action: name === 'pin' ? (row.pinned ? 'unpin' : 'pin') : 'snooze' }

const HOLD_ICON = { refresh: 'refresh', pin: 'star', snooze: 'pause' } as const

/** The open card's body: the pending call, what it asks, the answer buttons, the icons and the reply box. */
const CardBody = ({ row, context }: { row: PanelRow; context: RowContext }): VNode => {
  const { config, item, on } = context
  const prompt = Prompt({ row, context })
  const send = (text: string): void => on.act({ kind: 'reply', key: row.key, text, ...(config.feed.enabled ? { as: 'replied' as const } : {}) })
  return html`<div class="na-body">
    ${row.pending &&
    html`<div class="na-pending">
      ${prompt !== null && html`<div class="na-card-label">Wants to run</div>`}
      <pre class="na-code">${row.pendingFull ?? row.pending}</pre>
    </div>`}
    ${prompt}
    <div class="na-actions">
      <div class="na-answers">
        ${answerChoices(row, config, item).map(
          (choice) => html`<button
            key=${choice.id}
            class=${`na-btn na-btn--${choice.tone}`}
            title=${choice.tooltip}
            onClick=${only(() => on.act(answerAction(row.key, choice)))}
          >${choice.label}</button>`
        )}
      </div>
      <div class="na-holds">
        ${holdIcons(config).map((name) => {
          const { label, tip } = holdLabel(name, row, config)
          return html`<button
            key=${name}
            class=${`na-icon-btn${name === 'pin' && row.pinned ? ' is-on' : ''}`}
            aria-label=${label}
            title=${tip}
            onClick=${only(() => on.act(holdAction(name, row)))}
          >${icon(HOLD_ICON[name])}</button>`
        })}
      </div>
    </div>
    ${offersReply(row, config, item) &&
    html`<input
      class="na-reply"
      type="text"
      aria-label=${`Reply to ${row.title}`}
      placeholder="Reply, then Enter"
      value=${context.draft}
      onClick=${only(() => undefined)}
      onInput=${(event: InputEvent) => on.msg({ type: 'draft', key: row.key, text: event.currentTarget.value })}
      onKeyDown=${(event: KeyEvent) => {
        event.stopPropagation?.()
        if (event.key === 'Enter' && !event.isComposing) send(event.currentTarget.value)
      }}
    />`}
  </div>`
}

/** Approve or Take recommended on a closed row. Left of Jump, so Jump stays where it is. */
const RowAnswerButton = ({ row, answer, on }: { row: PanelRow; answer: RowAnswer; on: On }): VNode =>
  html`<button class=${`na-rowans na-rowans--${answer.tone}`} aria-label=${`${answer.label}: ${row.title}`} title=${answer.tooltip} onClick=${only(() => on.act(answer.action))}>
    <span class="na-rowans-long">${answer.label}</span><span class="na-rowans-short">${answer.short}</span>
  </button>`

/**
 * One agent in line. Closed: one line (state dot, title, badge, wait, its answer button when it has
 * one, Jump, chevron) that never wraps, a muted line with the place and the form's question or pending call, and a hover card.
 * Open (one card at a time, all closed when the panel opens): the body under the line.
 */
const LineRow = ({ row, context }: { row: PanelRow; context: RowContext }): VNode => {
  const { config, stats, isOpen, isTop, now, on } = context
  const place = rowPlace(row, config.panel.groupBy)
  const summary = isOpen ? null : summaryOf(row)
  const answer = isOpen ? null : rowAnswer(row, config, context.item)
  const picks = answer?.picks ? `→ ${answer.picks}` : null
  const late = isLate(row, config, now)
  const age = ago(now - row.since)
  const toggle = (): void => on.msg({ type: 'toggle-card', key: row.key })
  const classes = ['na-item', `na-item--${row.state}`, isOpen ? 'is-open' : '', context.flipUp ? 'is-flip' : ''].filter(Boolean).join(' ')
  const jumpTip = isTop ? withKey(`Jump to ${row.title}`, context.keys?.next) : `Jump to ${row.title}`
  return html`<li key=${row.key} class=${classes}>
    <div
      class=${`na-row${stats ? ' has-stats' : ''}${answer ? ' has-answer' : ''}`}
      tabindex="0"
      data-nav="line"
      data-key=${row.key}
      aria-expanded=${isOpen ? 'true' : 'false'}
      aria-label=${`${row.title}, ${row.state}${row.pinned ? ', pinned' : ''}, ${age}`}
      onClick=${toggle}
      onMouseEnter=${(event: { currentTarget: Element }) => (isOpen ? undefined : on.hover(row.key, event.currentTarget))}
    >
      <span class="na-dot" aria-hidden="true"></span>
      <span class="na-title" title=${row.title}>${providerMark(row.agent)}${row.pinned && html`<span class="na-pin" aria-hidden="true">★</span>`}${row.title}</span>
      ${stats && StatsChip({ stats })}
      <span class="na-state">${row.state}</span>
      <span class=${`na-age${late ? ' is-late' : ''}`} title=${late ? `Waiting ${age}, past ${config.notify.afterMinutes} min` : `Waiting ${age}`}>${age}</span>
      ${answer && RowAnswerButton({ row, answer, on })}
      <button class=${`na-jump${isTop ? ' na-jump--next' : ''}`} aria-label=${`Jump to ${row.title}`} title=${jumpTip} onClick=${only(() => on.act({ kind: 'jump-line', key: row.key }))}>Jump</button>
      <button
        class="na-chev"
        aria-label=${isOpen ? `Close ${row.title}` : `Open ${row.title}`}
        aria-expanded=${isOpen ? 'true' : 'false'}
        title=${isOpen ? 'Close' : 'Open'}
        onClick=${only(toggle)}
      >${icon('chevron')}</button>
    </div>
    ${(place || summary) &&
    html`<div class="na-sub" title=${[place, summary, picks].filter(Boolean).join(' · ')}>
      ${place && html`<span class="na-sub-place">${place}</span>`}
      ${summary && html`<span class="na-sub-call">${summary}</span>`}
      ${picks && html`<span class="na-sub-pick">${picks}</span>`}
    </div>`}
    ${!isOpen && HoverCard({ row, stats })}
    ${isOpen && CardBody({ row, context })}
  </li>`
}

/** A group header: one line, the label cut with an ellipsis, the count always shown. */
const GroupHead = ({ label, count }: { label: string; count: number }): VNode =>
  html`<h3 class="na-group" title=${`${label} (${count})`}><span class="na-group-label">${label}</span><span class="na-count">${count}</span></h3>`

const Line = ({ state, on }: { state: PanelState; on: On }): VNode => {
  const { line, config, feed, keys, now, full, drafts, flipUp, agentStats } = state
  const rows = line?.rows ?? []
  const items = new Map((config.feed.enabled ? (feed?.items ?? []) : []).map((item) => [item.key, item]))
  const open = openKey(state)
  const top = rows[0]?.key
  const rowOf = (row: PanelRow): VNode =>
    LineRow({
      row,
      context: {
        config,
        item: items.get(row.key),
        stats: statsView(agentStats.byKey[row.key], now),
        isOpen: row.key === open,
        isTop: row.key === top,
        full: full.includes(row.key),
        draft: drafts[row.key] ?? '',
        flipUp: flipUp === row.key,
        keys,
        now,
        on
      }
    })
  const body =
    line === null
      ? html`<div class="na-skeleton" aria-label="Loading who is waiting"><span></span><span></span></div>`
      : rows.length === 0
        ? html`<p class="na-empty">${icon('check')}No agent needs you</p>`
        : groupRows(rows, config.panel.groupBy, config.jump.order).map(
            (group) => html`<div key=${group.key} class="na-groupbox">
              ${config.panel.groupBy !== 'none' && GroupHead({ label: group.label, count: group.rows.length })}
              <ul class="na-list">${group.rows.map(rowOf)}</ul>
            </div>`
          )
  return html`<section class=${`na-section na-section--needs${state.flash?.section === 'needs' ? ' is-flash' : ''}`} data-section="needs" aria-label="Needs you">
    <h2 class="na-head"><span class="na-head-label">Needs you</span><span class="na-count">${rows.length}</span></h2>
    ${body}
  </section>`
}

// --- Folding sections: Working, Idle, Snoozed, Resolved, More ---

/** Idle is a list, not a switch: nothing jumps to these panes by itself. */
export const IDLE_TIP = 'Idle: agents that finished and ask nothing. Auto never jumps to them.'


type FoldProps = {
  readonly id: Section
  readonly label: string
  /** Says what the section holds, as its head's tooltip. */
  readonly tip?: string
  readonly count?: number
  readonly open: boolean
  /** Lit orange for a moment after a status bar click asked for it. */
  readonly flash?: boolean
  readonly on: On
  readonly body: () => VNode
}

/** A section that folds; its body is only built while open. */
const Fold = ({ id, label, tip, count, open, flash, on, body }: FoldProps): VNode => html`
  <section class=${`na-section na-fold${open ? ' is-open' : ''}${flash ? ' is-flash' : ''}`} data-section=${id}>
    <button class="na-head na-fold-head" aria-expanded=${open ? 'true' : 'false'} title=${tip} onClick=${() => on.msg({ type: 'toggle-section', section: id })}>
      ${icon('chevron', 'na-icon na-fold-chev')}<span class="na-head-label">${label}</span>${count !== undefined && html`<span class="na-count">${count}</span>`}
    </button>
    ${open && html`<div class="na-fold-body">${body()}</div>`}
  </section>
`

const PaneLine = ({ row, stats, now, on, unconfirmed }: { row: PaneRow; stats: StatsView | null; now: number; on: On; unconfirmed: boolean }): VNode => {
  const meta = [unconfirmed && 'not confirmed', row.agent, row.workspace, row.host && `on ${row.host}`].filter(Boolean).join(' · ')
  const tip = unconfirmed ? `${meta}\n${row.host} stopped answering: this is its last known state` : meta
  return html`<li key=${row.key} class=${`na-item na-item--${row.state}${unconfirmed ? ' is-unconfirmed' : ''}`}>
    <div class=${`na-row na-row--pane${stats ? ' has-stats' : ''}`} tabindex="0" data-nav="pane" data-key=${row.key} aria-label=${`${row.title}, ${row.state}${meta ? `, ${meta}` : ''}`}>
      <span class="na-dot" aria-hidden="true"></span>
      <span class="na-title" title=${row.title}>${providerMark(row.agent)}${row.title}</span>
      <span class="na-meta" title=${tip}>${meta}</span>
      ${stats && StatsChip({ stats })}
      <span class="na-age">${row.since !== undefined ? ago(now - row.since) : ''}</span>
      <button class="na-jump" aria-label=${`Jump to ${row.title}`} title=${`Jump to ${row.title}`} onClick=${only(() => on.act({ kind: 'jump-pane', key: row.key }))}>Jump</button>
    </div>
  </li>`
}

type PaneListProps = { rows: readonly PaneRow[]; stats: Readonly<Record<string, RowStats>>; hosts: readonly HostRow[]; now: number; on: On; empty: string }

/** Working or idle panes. A pane on a paired host that stopped answering is marked: its state is the last one known. */
const PaneList = ({ rows, stats, hosts, now, on, empty }: PaneListProps): VNode => {
  const silent = new Set(hosts.filter((h) => h.failing).map((h) => h.name))
  return rows.length === 0
    ? html`<p class="na-empty">${empty}</p>`
    : html`<ul class="na-list">${rows.map((row) => PaneLine({ row, stats: statsView(stats[row.key], now), now, on, unconfirmed: row.host !== undefined && silent.has(row.host) }))}</ul>`
}

/** One small line per paired host; nothing without any. */
const HostLines = ({ hosts, now }: { hosts: readonly HostRow[]; now: number }): VNode | null =>
  hosts.length === 0
    ? null
    : html`<ul class="na-hosts" aria-label="Paired hosts">
        ${hosts.map((host) => {
          const status = hostStatus(host, now)
          return html`<li key=${host.id} class=${`na-host${host.failing ? ' is-failing' : ''}`} title=${`${host.name} (${host.id}): ${status}`}>
            <span class="na-host-name">${host.name}</span>
            <span class="na-host-status">${status}</span>
          </li>`
        })}
      </ul>`

const SnoozedList = ({ rows, now, on }: { rows: readonly SnoozedRow[]; now: number; on: On }): VNode => html`
  <ul class="na-list" aria-label="Snoozed agents">
    ${rows.map((row) => {
      const meta = [row.state, placeOf(row)].filter(Boolean).join(', ')
      return html`<li key=${row.key} class="na-line">
        ${icon('pause')}
        <span class="na-title" title=${row.title}>${providerMark(row.agent)}${row.title}</span>
        <span class="na-meta" title=${meta}>${meta}</span>
        <span class="na-age" title="Snooze left">${ago(row.until - now)} left</span>
        <button class="na-btn" aria-label=${`Unsnooze ${row.title}`} onClick=${() => on.act({ kind: 'hold', key: row.key, action: 'unsnooze' })}>Unsnooze</button>
      </li>`
    })}
  </ul>
`

const ResolvedList = ({ entries, now }: { entries: readonly ResolvedEntry[]; now: number }): VNode => html`
  <ul class="na-list" aria-label="Resolved requests">
    ${entries.map(
      (entry) => html`<li key=${entry.key} class=${`na-line na-line--${entry.icon}`}>
        ${icon(entry.icon)}
        <span class="na-title" title=${entry.title}>${providerMark(entry.agent)}${entry.title}</span>
        <span class="na-meta" title=${entry.description}>${entry.description}</span>
        <span class="na-age">${ago(now - entry.at)}</span>
      </li>`
    )}
  </ul>
`

const Today = ({ stats }: { stats: DayStats | null }): VNode => {
  const body =
    stats === null
      ? html`<div class="na-skeleton" aria-label="Loading today's waits"><span></span></div>`
      : stats.count === 0
        ? html`<p class="na-muted">No finished waits today</p>`
        : html`<dl class="na-kv">
            <dt>Waits</dt><dd>${stats.count}</dd>
            <dt>Average wait</dt><dd>${formatDuration(stats.averageMs)}</dd>
            <dt>Longest wait</dt><dd>${formatDuration(stats.longestMs)}</dd>
            ${stats.top.map((agent) => [
              html`<dt key=${`t:${agent.title}`} class="na-kv-agent" title=${agent.title}>${agent.title}</dt>`,
              html`<dd key=${`d:${agent.title}`}>${formatDuration(agent.totalMs)}</dd>`
            ])}
          </dl>`
  return html`<div class="na-today"><h3 class="na-sub-head">Today</h3>${body}</div>`
}

/** Waits by session type over the last days. */
const Week = ({ week, config }: { week: readonly TypeWaits[] | null; config: Config }): VNode => {
  if (week === null) return html`<div class="na-skeleton" aria-label="Loading waits by session type"><span></span></div>`
  if (week.length === 0) return html`<p class="na-muted">No finished waits yet</p>`
  return html`<table class="na-week" aria-label="Waits by session type">
    <thead><tr>
      <th scope="col">Type</th>
      <th scope="col">Waits</th>
      <th scope="col" title="Half the waits were this long or shorter (within 2.2%)">Median</th>
      <th scope="col" title="9 in 10 waits were this long or shorter (within 2.2%)">90%</th>
      <th scope="col" title="Share of waits that ended within 1 minute">≤1m</th>
    </tr></thead>
    <tbody>${week.map((row) => {
      const label = row.type === NO_TYPE ? 'Unknown' : typeLabel(row.type, config.categories)
      return html`<tr key=${row.type}>
        <th scope="row" title=${row.type === NO_TYPE ? 'Waits stored before session types were kept' : label}>${label}</th>
        <td>${row.count}</td>
        <td>${roughDuration(row.medianMs)}</td>
        <td>${roughDuration(row.p90Ms)}</td>
        <td>${`${Math.round(row.withinMinute * 100)}%`}</td>
      </tr>`
    })}</tbody>
  </table>`
}

/** The report covers the days kept, at most a week. */
const weekLabel = (daysKept: number): string => {
  const days = Math.min(WEEK_DAYS, Math.ceil(daysKept))
  return days === 1 ? 'Today by type' : `Last ${days} days by type`
}

const More = ({ state, on }: { state: PanelState; on: On }): VNode => html`
  <div class="na-more">
    ${state.config.stats.enabled && Today({ stats: state.today })}
    ${state.config.stats.enabled &&
    Fold({
      id: 'week',
      label: weekLabel(state.config.stats.days),
      open: state.sections.includes('week'),
      on,
      body: () => Week({ week: state.week, config: state.config })
    })}
    <label class="na-select">
      <span>Group by</span>
      <select value=${state.config.panel.groupBy} onChange=${(event: InputEvent) => on.act({ kind: 'group-by', value: event.currentTarget.value })}>
        ${GROUP_BY.map((value) => html`<option key=${value} value=${value} selected=${value === state.config.panel.groupBy}>${GROUP_LABEL[value]}</option>`)}
      </select>
    </label>
  </div>
`

// --- Tabs: Queue, Decisions, Events ---

const TAB_LABEL: Readonly<Record<Tab, string>> = { queue: 'Queue', decisions: 'Decisions', events: 'Events' }

/** The tabs under the bar (just above it in the bottom layout). */
const Tabs = ({ tab, on }: { tab: Tab; on: On }): VNode => html`
  <nav class="na-tabs" role="tablist" aria-label="Panel tabs">
    ${(Object.keys(TAB_LABEL) as Tab[]).map(
      (id) => html`<button
        key=${id}
        class=${`na-tab${id === tab ? ' is-on' : ''}`}
        role="tab"
        aria-selected=${id === tab ? 'true' : 'false'}
        onClick=${() => on.msg({ type: 'tab', tab: id })}
      >${TAB_LABEL[id]}</button>`
    )}
  </nav>
`

// --- Decisions: the auto-form decision log ---

const DecisionEntry = ({ entry, open, now, on }: { entry: FormLogRecord; open: boolean; now: number; on: On }): VNode => {
  const key = decisionKey(entry)
  const title = decisionTitle(entry)
  const why = whyLine(entry)
  const place = decisionPlace(entry)
  const toggle = (): void => on.msg({ type: 'toggle-decision', key })
  return html`<li key=${key} class=${`na-dec na-dec--${entry.decision}${open ? ' is-open' : ''}`}>
    <button class="na-dec-head" aria-expanded=${open ? 'true' : 'false'} aria-label=${`${title}, ${DECISION_LABEL[entry.decision]}${isDryLine(entry) ? ', dry run' : ''}, ${clockTime(entry.ts)}`} onClick=${toggle}>
      <span class="na-dec-line">
        <span class="na-dec-time" title=${new Date(entry.ts).toLocaleString()}>${clockTime(entry.ts)}</span>
        <span class="na-title" title=${title}>${title}</span>
        ${isDryLine(entry) && html`<span class="na-dec-dry" title=${`autoForm.dryRun was on${entry.switchOn === false ? ' and Auto-form was off' : ''}: nothing was answered`}>dry run</span>`}
        <span class="na-age">${ago(now - entry.ts)}</span>
      </span>
      ${place !== '' && html`<span class="na-dec-place" title=${place}>${place}</span>`}
      ${!open && entry.questions.map((q, i) => html`<span key=${i} class="na-dec-q" title=${questionLine(q)}>${questionLine(q)}</span>`)}
      <span class="na-dec-result" title=${resultLine(entry)}><b class="na-dec-what">${DECISION_LABEL[entry.decision]}</b>${why !== null && `: ${why}`}</span>
    </button>
    ${open &&
    html`<div class="na-dec-body">
      ${entry.questions.map(
        (q, i) => html`<div key=${i} class="na-dec-full">
          <div class="na-card-label">${q.header || 'Question'}</div>
          <p class="na-dec-text">${q.text}</p>
          <ul class="na-dec-opts">
            ${q.options.map((o, j) => html`<li key=${j} class=${o === q.pick ? 'is-pick' : ''}>${o === q.pick ? icon('check') : html`<span class="na-dec-bullet" aria-hidden="true"></span>`}<span>${o}</span></li>`)}
          </ul>
        </div>`
      )}
      <p class="na-muted">${[entry.workspace, entry.terminal, entry.why !== '' && entry.why !== why ? `logged as "${entry.why}"` : null, `waited ${formatDuration(entry.waitedMs)}`, entry.path, entry.switchOn === false ? 'Auto-form was off' : null].filter(Boolean).join(' · ')}</p>
    </div>`}
  </li>`
}

/** The Decisions tab: the auto-form log, newest first, with filter chips; a press shows an entry in full. */
const Decisions = ({ state, on }: { state: PanelState; on: On }): VNode => {
  const payload = state.decisions
  const entries = payload?.entries ?? []
  const counts = filterCounts(entries)
  const shown = filterDecisions(entries, state.decisionFilter)
  const tally = leftTally(entries).map(([why, n]) => `${why} ${n}`).join(' · ')
  const hint = 'Controlled by the Decision log setting (Settings > Auto-form).'
  const body =
    payload === null
      ? html`<div class="na-skeleton" aria-label="Loading decisions"><span></span><span></span></div>`
      : entries.length === 0
        ? html`<div class="na-empty-box">
            <p class="na-empty">${payload.enabled ? 'No auto-form decisions yet' : 'The decision log is off'}</p>
            <p class="na-muted">${hint}</p>
          </div>`
        : shown.length === 0
          ? html`<p class="na-empty">None match this filter</p>`
          : html`<ul class="na-list na-decs" aria-label="Auto-form decisions">${shown.map((entry) => DecisionEntry({ entry, open: state.decisionOpen === decisionKey(entry), now: state.now, on }))}</ul>`
  return html`<section class="na-section na-decisions" aria-label="Decisions">
    <div class="na-chips" role="group" aria-label="Filter decisions">
      ${DECISION_FILTERS.map(
        (id: DecisionFilter) => html`<button
          key=${id}
          class=${`na-chip${id === state.decisionFilter ? ' is-on' : ''}`}
          aria-pressed=${id === state.decisionFilter ? 'true' : 'false'}
          onClick=${() => on.msg({ type: 'decision-filter', filter: id })}
        >${FILTER_LABEL[id]}<span class="na-count">${counts[id]}</span></button>`
      )}
    </div>
    ${tally !== '' && html`<p class="na-muted na-dec-tally" title="Why the forms in this list were left for you">Why left: ${tally}</p>`}
    ${payload !== null && entries.length > 0 && !payload.enabled && html`<p class="na-muted">The decision log is off; these are older lines. ${hint}</p>`}
    ${body}
  </section>`
}

// --- Events: the live event feed, and its ticker on the Queue tab ---

const EventLine = ({ event, now, fresh }: { event: PanelEvent; now: number; fresh: boolean }): VNode =>
  html`<li key=${event.id} class=${`na-ev na-ev--${event.kind}${event.auto ? ' is-auto' : ''}${fresh ? ' is-new' : ''}`}>
    ${icon(EVENT_ICON[event.kind])}
    <span class="na-ev-text" title=${event.text}>${event.text}</span>
    ${event.auto && html`<span class="na-ev-auto" title="The plugin did this by itself">auto</span>`}
    <span class="na-age" title=${new Date(event.ts).toLocaleString()}>${ago(now - event.ts)}</span>
  </li>`

/** The Events tab: what the plugin did lately, newest first; events that arrive while it is open slide in. */
const Events = ({ state }: { state: PanelState }): VNode => {
  const events = state.events
  const body =
    events === null
      ? html`<div class="na-skeleton" aria-label="Loading events"><span></span><span></span></div>`
      : events.length === 0
        ? html`<div class="na-empty-box">
            <p class="na-empty">No events yet</p>
            <p class="na-muted">Jumps, switches, auto-form decisions, rules and answered requests show here as they happen.</p>
          </div>`
        : html`<ul class="na-list na-evs" aria-label="Recent events">${events.map((event) => EventLine({ event, now: state.now, fresh: state.liveFrom !== null && event.id > state.liveFrom }))}</ul>`
  return html`<section class="na-section na-events" aria-label="Events">${body}</section>`
}

/** Two lines under the tabs with the newest events for a few seconds each; a press opens the Events tab. */
const Ticker = ({ state, on }: { state: PanelState; on: On }): VNode | null => {
  const shown = tickerEvents(state.events ?? [], state.now)
  if (shown.length === 0) return null
  return html`<button class="na-ticker" aria-label="Recent events, open the Events tab" title="Open the Events tab" onClick=${() => on.msg({ type: 'tab', tab: 'events' })}>
    ${shown.map(
      (event) => html`<span key=${event.id} class=${`na-ticker-item na-ev--${event.kind}${event.auto ? ' is-auto' : ''}`}>
        ${icon(EVENT_ICON[event.kind])}<span class="na-ev-text">${event.text}</span>
      </span>`
    )}
  </button>`
}

/** The whole panel. */
export const Panel = ({ state, on }: { state: PanelState; on: On }): VNode => {
  const { config, line, panes, now, sections } = state
  if (state.view === 'settings') return SettingsView({ state, on, note: Note({ note: state.note, on }) })
  // Orca cannot remove a manifest panel at runtime, so a turned-off panel says so instead.
  if (!config.panel.enabled) {
    return html`<div class="na-root"><div class="na-off">
      <p class="na-off-title">Next Agent panel is turned off</p>
      <p class="na-muted">Turn on panel.enabled in config.json, or in Settings</p>
      ${Gear({ on })}
    </div></div>`
  }
  const isOpen = (section: Section): boolean => sections.includes(section)
  const problem = statsProblem(state.agentStats, now)
  const snoozed = config.snooze.enabled ? (line?.snoozed ?? []) : []
  const resolved = resolvedEntries(config.feed.enabled ? (state.feed?.history ?? []) : [], line?.autoApproved ?? [])
  const fold = (id: Section, label: string, count: number | undefined, body: () => VNode, tip?: string): VNode =>
    Fold({ id, label, ...(tip !== undefined ? { tip } : {}), ...(count !== undefined ? { count } : {}), open: isOpen(id), flash: state.flash?.section === id, on, body })
  // The bottom layout keeps this DOM order and mirrors it with CSS (src/html/style.ts, `.na-root--bottom`).
  return html`<div class=${config.panel.layout === 'bottom' ? 'na-root na-root--bottom' : 'na-root'}>
    ${TopBar({ update: state.update, count: line === null ? null : line.rows.length, auto: state.auto, form: state.orcaSettings.autoForm === true, enter: state.enter, back: state.back, keys: state.keys, buttons: config.panel.buttons, target: state.buttons, page: state.gridPage, show: config.panel.show, on })}
    ${Tabs({ tab: state.tab, on })}
    ${state.tab === 'queue' && config.panel.show.ticker && Ticker({ state, on })}
    ${Note({ note: state.note, on })}
    ${state.tab === 'decisions'
      ? Decisions({ state, on })
      : state.tab === 'events'
        ? Events({ state })
        : [
          Stalled({ lost: state.stalled, now, on }),
          Line({ state, on }),
          fold('working', 'Working', panes.working.length, () => PaneList({ rows: panes.working, stats: state.agentStats.byKey, hosts: state.hosts, now, on, empty: 'Nobody working' })),
          fold('idle', 'Idle', panes.idle.length, () => PaneList({ rows: panes.idle, stats: state.agentStats.byKey, hosts: state.hosts, now, on, empty: 'Nobody idle' }), IDLE_TIP),
          snoozed.length > 0 && fold('snoozed', 'Snoozed', snoozed.length, () => SnoozedList({ rows: snoozed, now, on })),
          resolved.length > 0 && fold('resolved', 'Resolved', resolved.length, () => ResolvedList({ entries: resolved, now })),
          fold('more', 'More', undefined, () => More({ state, on })),
          HostLines({ hosts: state.hosts, now }),
          problem !== null && html`<p class="na-muted na-stats-problem" title=${problem}>${problem}</p>`
        ]}
  </div>`
}
