// What the HTML panel shows, worked out from the worker's data. Pure: no DOM, no Orca calls, so node
// tests cover every rule here. src/html/view.ts draws it.
import type { AgentStatsPayload, RowStats } from '../agentstats'
import type { AnswerButton, Config, GroupBy, PanelLayout, TypedAnswer } from '../config'
import { GROUP_BY } from '../config'
import { kindOf, RESOLUTION_LABEL, type FeedItem, type PanelAnswerKind, type ResolvedItem } from '../feed'
import type { AutoApprovedRow, HostRow, PanelRow } from '../protocol'
import { FORM_TOOL } from '../rowanswer'
import type { Action } from './actions'

/** "40s", "4m", "2h", "3d". */
export const ago = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

export const needYou = (count: number): string => `${count} need${count === 1 ? 's' : ''} you`

/** Where the agent runs: its paired host, else its workspace. */
export const placeOf = (row: Pick<PanelRow, 'host' | 'workspace'>): string | undefined => (row.host ? `on ${row.host}` : row.workspace)

/**
 * Grouped by workspace, the group header already names the place, so the row does not; a paired pane
 * under a workspace's name still says its host.
 */
export const rowPlace = (row: PanelRow, groupBy: GroupBy): string | undefined =>
  groupBy === 'workspace' && !(row.host && row.workspace) ? undefined : placeOf(row)

/** "answered 4s ago", or that the host is failing and when it last answered. */
export const hostStatus = (host: HostRow, now: number): string => {
  const last = host.answeredAt === null ? null : `answered ${ago(now - host.answeredAt)} ago`
  if (host.failing) return last === null ? 'failing, never answered' : `failing, last ${last}`
  return last ?? 'not asked yet'
}

/** The prompt cache counts as nearly cold with this much left. */
const CACHE_LOW_MS = 10 * 60_000
/** The context counts as low at this percent left, of the size the agent compacts at when the source says it. */
const CONTEXT_LOW_PCT = 15

const tokens = (n: number): string => (n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

export type StatsView = {
  /** "67%", or null when the source gave none. */
  readonly context: string | null
  /** "42m" left, "cold", or null. */
  readonly cache: string | null
  readonly contextLow: boolean
  readonly cacheLow: boolean
  /** Both in words, for the tooltip and the row's label. */
  readonly contextText: string | null
  readonly cacheText: string | null
}

/** An agent's context and cache figures as its row shows them; null when there are none. */
export const statsView = (stats: RowStats | undefined, now: number): StatsView | null => {
  if (!stats) return null
  const { contextLeftPct: pct, contextUsed, contextWindow, compactWindow, cacheExpiresAt } = stats
  const left = cacheExpiresAt === undefined ? null : cacheExpiresAt - now
  const room = compactWindow && contextUsed !== undefined ? 100 - (contextUsed / compactWindow) * 100 : pct
  const context = pct === undefined ? null : `${Math.round(pct)}%`
  const cache = left === null ? null : left > 0 ? ago(left) : 'cold'
  if (context === null && cache === null) return null
  const used = contextUsed !== undefined && contextWindow !== undefined ? `${tokens(contextUsed)} of ${tokens(contextWindow)} used` : null
  const detail = [used, compactWindow !== undefined ? `compacts at ${tokens(compactWindow)}` : null].filter(Boolean).join(', ')
  return {
    context,
    cache,
    contextLow: room !== undefined && room <= CONTEXT_LOW_PCT,
    cacheLow: left !== null && left > 0 && left <= CACHE_LOW_MS,
    contextText: context === null ? null : `${context} left${detail ? ` (${detail})` : ''}`,
    cacheText: cache === null ? null : left !== null && left > 0 ? `${cache} left` : 'cold'
  }
}

/** The line under the lists while the stats source fails; null while it works or there is none. */
export const statsProblem = (payload: AgentStatsPayload, now: number): string | null =>
  payload.error === null ? null : `Context and cache: ${payload.error}${payload.readAt === null ? '' : `; figures are ${ago(now - payload.readAt)} old`}`

/** The wait time turns amber once it passes `notify.afterMinutes` (with notifications on). */
export const isLate = (row: Pick<PanelRow, 'since'>, config: Config, now: number): boolean =>
  config.notify.enabled && now - row.since >= config.notify.afterMinutes * 60_000

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const QUESTION = /"question"\s*:\s*"((?:[^"\\]|\\.)*)/

/** A JSON string body, unescaped; a cut-off escape at the end is dropped. */
const unescape = (body: string): string => {
  try {
    return JSON.parse(`"${body}"`) as string
  } catch {
    return body.replace(/\\$/, '').replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ')
  }
}

/**
 * The first question of a pending question form (`AskUserQuestion`), one line; null for any other
 * call. Reads the whole call when the worker sent it, else the cut summary.
 */
export const formQuestion = (row: Pick<PanelRow, 'pending' | 'pendingFull'>): string | null => {
  const call = row.pendingFull ?? row.pending
  if (!call?.startsWith(FORM_TOOL)) return null
  const json = call.slice(FORM_TOOL.length).trim()
  try {
    const parsed = JSON.parse(json) as { questions?: readonly { question?: unknown }[] }
    const first = parsed.questions?.[0]?.question
    if (typeof first === 'string' && first.trim() !== '') return oneLine(first)
  } catch {
    // A cut summary is not valid JSON; the pattern below still finds the first question.
  }
  const match = QUESTION.exec(json)
  const text = match ? oneLine(unescape(match[1] ?? '')) : ''
  return text === '' ? null : text
}

/** The one line under a closed row: the form's first question, else the pending call. */
export const summaryOf = (row: Pick<PanelRow, 'pending' | 'pendingFull'>): string | null => formQuestion(row) ?? row.pending ?? null

/** Prompts longer than this many lines get Show all; shorter ones fit the small box. */
export const SHORT_PROMPT_LINES = 8

export type PromptView =
  /** Previews are off, or the terminal was not read yet. */
  | { readonly kind: 'none' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'text'; readonly text: string; readonly label: string; readonly finished: boolean; readonly long: boolean }

/** What the open card shows of what the agent asks: its last message when read, else the terminal's last lines. */
export const promptView = (row: PanelRow, config: Config): PromptView => {
  if (!config.preview.enabled || row.preview === undefined) return { kind: 'none' }
  if (row.preview === null) return { kind: 'unreadable' }
  const text = row.prompt ?? row.preview
  if (text === '') return { kind: 'empty' }
  const finished = row.state === 'done' && config.preview.cleanup
  const label = finished ? `Last message of ${row.title}, finished` : row.prompt !== undefined ? `Last message of ${row.title}` : `Last lines of ${row.title}`
  return { kind: 'text', text, label, finished, long: text.split('\n').length > SHORT_PROMPT_LINES }
}

/** One answer button on an open card. */
export type AnswerChoice = {
  readonly id: string
  readonly label: string
  readonly answer: TypedAnswer
  /** Approve, Deny: the Resolved list says how it ended. */
  readonly as?: PanelAnswerKind
  /** The call it answers, when the worker named it: the press is refused once the pane waits on something else. */
  readonly callId?: string
  readonly tone: 'approve' | 'deny' | 'plain'
  readonly tooltip: string
}

/** Whether an answer can reach the pane: a paired host's when the worker says so, this machine's with a terminal. */
const reachable = (row: PanelRow, item: FeedItem | undefined): boolean => (row.host ? row.answerable === true : (item?.local ?? true))

/** Approve and Deny show for a permission request that can be answered, with the feed on. */
export const offersApproval = (row: PanelRow, config: Config, item: FeedItem | undefined): boolean =>
  config.feed.enabled && kindOf(row) === 'permission' && reachable(row, item)

/** Answer buttons that do not type the same thing as Approve or Deny. */
const extraButtons = (buttons: readonly AnswerButton[], approve: TypedAnswer, deny: TypedAnswer): readonly AnswerButton[] =>
  buttons.filter((button) => ![approve, deny].some((same) => same.text === button.text && same.enter === button.enter))

/** Approve, Deny and the answer buttons; none for a paired-host pane that cannot be answered now. */
export const answerChoices = (row: PanelRow, config: Config, item: FeedItem | undefined): readonly AnswerChoice[] => {
  if (row.host && !reachable(row, item)) return []
  const { answers, feed } = config
  const approval = offersApproval(row, config, item)
  const buttons = !answers.enabled ? [] : approval ? extraButtons(answers.buttons, feed.approveAnswer, feed.denyAnswer) : answers.buttons
  const typed: readonly AnswerChoice[] = buttons.map((button, index) => ({
    id: `answer:${index}`,
    label: button.label,
    answer: { text: button.text, enter: button.enter },
    tone: 'plain',
    tooltip: `Send ${JSON.stringify(button.text)}`
  }))
  return approval
    ? [
        { id: 'approve', label: 'Approve', answer: feed.approveAnswer, as: 'approved', ...(row.offer?.kind === 'approve' ? { callId: row.offer.callId } : {}), tone: 'approve', tooltip: `Approve: type into ${row.title}` },
        { id: 'deny', label: 'Deny', answer: feed.denyAnswer, as: 'denied', tone: 'deny', tooltip: `Deny: type into ${row.title}` },
        ...typed
      ]
    : typed
}

/** What pressing an answer button asks the worker. */
export const answerAction = (key: string, { answer, as, callId }: AnswerChoice): Action => ({
  kind: 'answer',
  key,
  answer,
  ...(as ? { as } : {}),
  ...(callId ? { callId } : {})
})

/** An option's label without its "(Recommended)" mark. */
const pickText = (label: string): string => oneLine(label.replace(/[([]?\b(recommended\b|rec\.)[)\]]?/i, '').replace(/^[\s:,-]+/, '')) || oneLine(label)

/** The one answer button on a closed row, in line before Jump. */
export type RowAnswer = {
  readonly tone: 'approve' | 'take'
  readonly label: string
  /** The label in a narrow sidebar. */
  readonly short: string
  readonly tooltip: string
  /** What it picks, for the muted line; Take recommended only. */
  readonly picks?: string
  readonly action: Action
}

/** Approve (the card's own) or Take recommended; null: the row keeps only Jump. */
export const rowAnswer = (row: PanelRow, config: Config, item: FeedItem | undefined): RowAnswer | null => {
  const { offer } = row
  if (!offer) return null
  if (offer.kind === 'take') {
    const lines = offer.picks.map((p) => `${oneLine(p.question || p.header)} → ${pickText(p.label)}`)
    return {
      tone: 'take',
      label: 'Take recommended',
      short: 'Take rec.',
      tooltip: ['Take recommended: closes the form and types these picks', ...lines].join('\n'),
      picks: offer.picks.map((p) => pickText(p.label)).join(', '),
      action: { kind: 'take', key: row.key, callId: offer.callId }
    }
  }
  const approve = answerChoices(row, config, item).find((choice) => choice.as === 'approved')
  return approve
    ? { tone: 'approve', label: 'Approve', short: 'Approve', tooltip: `Approve: ${row.pendingFull ?? row.pending ?? row.title}`, action: answerAction(row.key, approve) }
    : null
}

/** The reply box shows for panes that can be answered, with answers and replies on. */
export const offersReply = (row: PanelRow, config: Config, item: FeedItem | undefined): boolean =>
  config.answers.enabled && config.answers.reply && reachable(row, item)

/** The small icons on an open card, in order. */
export type HoldIcon = 'refresh' | 'pin' | 'snooze'

export const holdIcons = (config: Config): readonly HoldIcon[] => [
  ...(config.preview.enabled ? (['refresh'] as const) : []),
  ...(config.pin.enabled ? (['pin'] as const) : []),
  ...(config.snooze.enabled ? (['snooze'] as const) : [])
]

/** One line in Resolved, from the feed's history or an auto-approved call. */
export type ResolvedEntry = {
  readonly key: string
  readonly title: string
  /** The agent kind, when the history knows it. */
  readonly agent?: string
  readonly description: string
  readonly icon: 'check' | 'close'
  readonly at: number
}

const fromHistory = (item: ResolvedItem): ResolvedEntry => ({
  key: `resolved:${item.key}:${item.at}`,
  title: item.title,
  ...(item.agent ? { agent: item.agent } : {}),
  description: [RESOLUTION_LABEL[item.how], item.wants.split('\n')[0]].filter(Boolean).join(', '),
  icon: item.how === 'denied' || item.how === 'rule-denied' ? 'close' : 'check',
  at: item.at
})

const fromAutoApproved = (done: AutoApprovedRow): ResolvedEntry => ({
  key: `approved:${done.at}:${done.title}`,
  title: done.title,
  description: `auto-approved: ${done.summary}, pressed ${done.answer}`,
  icon: 'check',
  at: done.at
})

/**
 * Resolved, newest first: the feed's history, and calls approve rules answered that the history
 * does not hold yet (it gets them once the agent moves on).
 */
export const resolvedEntries = (history: readonly ResolvedItem[], autoApproved: readonly AutoApprovedRow[]): readonly ResolvedEntry[] => {
  const known = new Set(history.filter((item) => item.how === 'rule-approved').map((item) => `${item.title}\n${item.wants}`))
  return [...history.map(fromHistory), ...autoApproved.filter((done) => !known.has(`${done.title}\n${done.summary}`)).map(fromAutoApproved)].sort((a, b) => b.at - a.at)
}

export const GROUP_LABEL: Record<GroupBy, string> = { none: 'No groups', workspace: 'Workspace', project: 'Project' }
export const isGroupBy = (value: string): value is GroupBy => (GROUP_BY as readonly string[]).includes(value)

// --- Keyboard and layout helpers (the frame entry feeds them DOM numbers) ---

/** Where focus goes among `count` rows for a key press, or null when the key does not move it. */
export const moveFocus = (index: number, count: number, key: string): number | null => {
  if (count === 0) return null
  switch (key) {
    case 'ArrowDown':
      return Math.min(count - 1, index + 1)
    case 'ArrowUp':
      return Math.max(0, index - 1)
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/** What a key does on a focused row: Enter jumps; Space and the side arrows open or close a card. */
export const rowKeyIntent = (key: string): 'jump' | 'toggle' | null =>
  key === 'Enter' ? 'jump' : key === ' ' || key === 'ArrowRight' || key === 'ArrowLeft' ? 'toggle' : null

/** The part of a key event `chordMatches` reads. */
export type KeyPress = {
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  /** Physical key, e.g. "KeyU" (Alt changes `key` on macOS, not `code`). */
  readonly code: string
}

/**
 * True when the press is exactly this shortcut, written as the hints write it ("Cmd+Shift+U",
 * "Ctrl+Shift+Alt+U"). Lets the frame forward Orca's shortcuts, which do not fire while focus is in it.
 */
export const chordMatches = (chord: string | null | undefined, press: KeyPress): boolean => {
  if (!chord) return false
  const parts = chord.split('+').map((part) => part.trim().toLowerCase())
  const last = parts[parts.length - 1] ?? ''
  if (last === '') return false
  const has = (...names: readonly string[]): boolean => names.some((name) => parts.includes(name))
  const code = /^[a-z]$/.test(last) ? `Key${last.toUpperCase()}` : /^[0-9]$/.test(last) ? `Digit${last}` : last
  return (
    press.metaKey === has('cmd', 'meta', 'command') &&
    press.ctrlKey === has('ctrl', 'control') &&
    press.altKey === has('alt', 'option') &&
    press.shiftKey === has('shift') &&
    press.code.toLowerCase() === code.toLowerCase()
  )
}

/** Hover cards are this tall at most (CSS max-height plus padding). */
export const CARD_MAX_PX = 240

/**
 * True when a hover card would run past the frame's bottom and has more room above the row: it then
 * opens upward. The frame clips anything outside it.
 */
export const flipsUp = (rowTop: number, rowBottom: number, viewHeight: number, cardHeight: number = CARD_MAX_PX): boolean =>
  viewHeight - rowBottom < cardHeight && rowTop > viewHeight - rowBottom

/**
 * Whether a row's hover card opens against its layout's usual side (the `is-flip` class). Top layout:
 * cards open downward and flip up near the frame's bottom (`flipsUp`). Bottom layout: cards open
 * upward and flip down when the row sits too near the frame's top and has more room below.
 */
export const cardFlips = (layout: PanelLayout, rowTop: number, rowBottom: number, viewHeight: number, cardHeight: number = CARD_MAX_PX): boolean =>
  layout === 'top' ? flipsUp(rowTop, rowBottom, viewHeight, cardHeight) : rowTop < cardHeight && viewHeight - rowBottom > rowTop

/**
 * Items in the order they show on screen, top to bottom (stable for ties). The bottom layout draws
 * lists reversed with CSS, so the arrow keys follow this instead of the DOM order.
 */
export const screenOrder = <T>(items: readonly T[], topOf: (item: T) => number): T[] =>
  items
    .map((item, index) => ({ item, index, top: topOf(item) }))
    .sort((a, b) => a.top - b.top || a.index - b.index)
    .map(({ item }) => item)
