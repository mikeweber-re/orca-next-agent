// The live event feed: what the plugin just did, kept in a small ring in worker memory for the panel's
// Events tab and ticker. Pure: each event comes from a record the worker already writes (a jump log
// line, a decision log line, a resolved request) or an approve rule's press, so no decision is made twice.
import { RESOLUTION_LABEL, type ResolvedItem } from './feed'
import type { FormLogRecord } from './formlog'
import type { JumpSource, LogRecord, ToggleRecord, ToggleSource } from './jumplog'

/** How many events the worker keeps (newest first); older ones drop off. */
export const EVENTS_CAP = 200

export const EVENT_KINDS = ['jump', 'auto-jump', 'idle-jump', 'form-answered', 'form-left', 'form-cancelled', 'toggle', 'rule', 'resolved'] as const
export type EventKind = (typeof EVENT_KINDS)[number]

/** An event before the worker numbers it. */
export type EventDraft = {
  readonly ts: number
  readonly kind: EventKind
  readonly text: string
  /** The plugin did it by itself (auto jump, idle pickup, auto-form, rules, the kill switch). */
  readonly auto: boolean
  /** The queue key it is about, when there is one. */
  readonly key?: string
}

/** One event as the panel gets it; `id` grows by one per event, so the panel can tell new ones. */
export type PanelEvent = EventDraft & { readonly id: number }

/** Adds the newest event in front, keeping at most `cap`. */
export const pushEvent = (ring: readonly PanelEvent[], event: PanelEvent, cap: number = EVENTS_CAP): readonly PanelEvent[] => [event, ...ring].slice(0, Math.max(0, cap))

const JUMP_SOURCE_TEXT: Readonly<Record<JumpSource, string>> = {
  key: 'shortcut',
  palette: 'palette or status bar',
  'panel-next': 'panel Jump to next',
  'panel-jump': "a card's Jump",
  'panel-back': 'panel Back',
  auto: 'auto jump',
  idle: 'idle pickup'
}

const FEATURE_TEXT: Readonly<Record<ToggleRecord['feature'], string>> = {
  'auto-jump': 'Auto jump',
  'idle-pickup': 'Idle pickup',
  'auto-form': 'Auto-form',
  'pause-all': 'Pause all'
}

const TOGGLE_SOURCE_TEXT: Readonly<Record<ToggleSource, string>> = {
  key: 'shortcut',
  palette: 'palette or status bar',
  settings: 'settings or panel',
  'auto-off': 'auto jump turned off'
}

/** The event for a jump log line: a jump or a toggle. Ignored presses (`duplicate`), ended waits (`fromResolved` has those) and panel actions are not events. */
export const fromJumpLog = (record: LogRecord): EventDraft | null => {
  if (record.event === 'wait' || record.event === 'action') return null
  if (record.event === 'toggle') {
    return {
      ts: record.ts,
      kind: 'toggle',
      text: `${FEATURE_TEXT[record.feature]} ${record.on ? 'on' : 'off'} (${TOGGLE_SOURCE_TEXT[record.source]})`,
      auto: record.source === 'auto-off'
    }
  }
  if (record.event === 'duplicate') return null
  const title = record.title ?? record.to ?? 'an agent'
  const key = record.to !== null ? { key: record.to } : {}
  if (record.event === 'back') return { ts: record.ts, kind: 'jump', text: `Back to ${title} (${JUMP_SOURCE_TEXT[record.source]})`, auto: false, ...key }
  if (record.source === 'auto') return { ts: record.ts, kind: 'auto-jump', text: `Auto jump to ${title}`, auto: true, ...key }
  if (record.source === 'idle') return { ts: record.ts, kind: 'idle-jump', text: `Idle pickup: ${title}`, auto: true, ...key }
  return { ts: record.ts, kind: 'jump', text: `Jumped to ${title} (${JUMP_SOURCE_TEXT[record.source]})`, auto: false, ...key }
}

/** The event for a jump to a working or idle pane from the panel (the jump log has no line for these). */
export const fromPaneJump = (ts: number, title: string, key: string): EventDraft => ({ ts, kind: 'jump', text: `Jumped to ${title} (Working or Idle list)`, auto: false, key })

/** The event for a decision log line. */
export const fromFormLog = (record: FormLogRecord): EventDraft => {
  const who = record.workspace ?? record.agent
  const dry = record.dryRun ? 'Dry run: ' : ''
  const picks = record.questions.flatMap((q) => (q.pick === null ? [] : [q.pick])).join(', ')
  const key = record.terminal !== null ? { key: record.terminal } : {}
  switch (record.decision) {
    case 'answered':
      return { ts: record.ts, kind: 'form-answered', text: `${dry}Auto-form answered ${who}${picks ? `: ${picks}` : ''}`, auto: true, ...key }
    case 'left-for-mike':
      return { ts: record.ts, kind: 'form-left', text: `${dry}Auto-form left ${who} for you: ${record.why}`, auto: true, ...key }
    case 'cancelled-pending':
      return { ts: record.ts, kind: 'form-cancelled', text: `${dry}Auto-form stopped waiting on ${who}: ${record.why}`, auto: true, ...key }
  }
}

/** The event for an approve rule that pressed an answer by itself. */
export const fromRuleApproval = (ts: number, title: string, summary: string, answer: string, key?: string): EventDraft => ({
  ts,
  kind: 'rule',
  text: `Approve rule pressed ${answer} for ${title}: ${summary}`,
  auto: true,
  ...(key !== undefined ? { key } : {})
})

/**
 * The event for a request that left the line. Auto-form answers and approve rule presses have their
 * own events already, so they give none here; a deny rule's refusal is a rule event.
 */
export const fromResolved = (item: ResolvedItem): EventDraft | null => {
  if (item.how === 'auto-form' || item.how === 'rule-approved') return null
  if (item.how === 'rule-denied') return { ts: item.at, kind: 'rule', text: `Deny rule refused ${item.title}: ${item.wants}`, auto: true, key: item.key }
  return { ts: item.at, kind: 'resolved', text: `${item.title}: ${RESOLUTION_LABEL[item.how]}`, auto: false, key: item.key }
}

const resolvedId = (item: ResolvedItem): string => `${item.key}:${item.at}:${item.how}`

/** History items (newest first) that were not in the last history seen, oldest first. */
export const newResolved = (seen: readonly ResolvedItem[], history: readonly ResolvedItem[]): readonly ResolvedItem[] => {
  const known = new Set(seen.map(resolvedId))
  return history.filter((item) => !known.has(resolvedId(item))).reverse()
}
