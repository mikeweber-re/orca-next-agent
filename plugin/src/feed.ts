// The feed: every request blocking on the person, oldest first, and what happened to the ones that
// left. Pure: no Orca calls (src/worker.ts keeps the state and decides how each one ended).
import type { PanelRow } from './protocol'

/** How a resolved request ended. */
export type Resolution =
  /** Approve, Deny or a reply sent from the panel. */
  | 'approved'
  | 'denied'
  | 'replied'
  /** Left the line while its workspace was the focused one: answered in the terminal. */
  | 'terminal'
  /** Its terminal closed or its workspace was removed. */
  | 'closed'
  /** Left the line while the person was elsewhere: the agent moved on by itself. */
  | 'self'
  /** An approve rule pressed the answer (src/rules.ts). */
  | 'rule-approved'
  /** A deny rule refused the call before it waited (src/rules.ts). */
  | 'rule-denied'
  /** Auto-form answered a question form with its recommended options (src/autoform.ts). */
  | 'auto-form'

/** What a panel button did; the worker turns it into a `Resolution` when the request leaves. */
export type PanelAnswerKind = 'approved' | 'denied' | 'replied'

export type FeedItem = {
  /** The queue key, as `queue.jump` and `queue.answer` take it. */
  readonly key: string
  readonly title: string
  /** The agent kind (claude, codex, ...), once Orca named it. */
  readonly agent?: string
  /** Workspace name, or the paired host for a remote pane. */
  readonly place?: string
  /** When it started waiting (ms). */
  readonly since: number
  /** A pending tool call (permission), or any other wait (question). */
  readonly kind: 'permission' | 'question'
  /** The tool call, else the last lines of its terminal; '' when neither is known. One line or a few. */
  readonly wants: string
  /** What it asks in full (`promptOf`); '' when nothing is known. */
  readonly prompt: string
  /** Approve, Deny and Reply can type into it: this machine's pane with a terminal. */
  readonly local: boolean
}

/** A request that left the line. Without the full prompt, so the history stays small. */
export type ResolvedItem = Omit<FeedItem, 'prompt'> & { readonly how: Resolution; readonly at: number }

export type Feed = { readonly items: readonly FeedItem[]; readonly history: readonly ResolvedItem[] }

export const EMPTY_FEED: Feed = { items: [], history: [] }

/** Lines of the preview shown when there is no tool call. */
export const WANTS_LINES = 3

const lastLines = (text: string | null | undefined, count: number): string =>
  (text ?? '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .slice(-count)
    .join('\n')

/** A pending tool call, or the blocked state, makes a permission request; any other wait is a question. */
export const kindOf = (row: PanelRow): FeedItem['kind'] => (row.pending || row.state === 'blocked' ? 'permission' : 'question')

/** What the agent asks in full: its last message when read, else its whole tool call, else ''. */
export const promptOf = (row: PanelRow): string => row.prompt ?? (row.preview || row.pendingFull || row.pending || '')

/**
 * Rows asking for the person (blocked or waiting, snoozed ones too) as feed items, oldest first like
 * the jump order. Finished turns (done) are not requests. `terminalIds` names the rows that are this
 * machine's panes with a terminal.
 */
export const toItems = (rows: readonly PanelRow[], terminalIds: ReadonlySet<string>): FeedItem[] =>
  rows
    .filter((row) => row.state !== 'done')
    .map((row): FeedItem => {
      const place = row.host ?? row.workspace
      return {
        key: row.key,
        title: row.title,
        ...(row.agent ? { agent: row.agent } : {}),
        ...(place ? { place } : {}),
        since: row.since,
        kind: kindOf(row),
        wants: row.pending ?? lastLines(row.preview, WANTS_LINES),
        prompt: promptOf(row),
        local: !row.host && terminalIds.has(row.key)
      }
    })
    .sort((a, b) => a.since - b.since)

/**
 * The next feed: `items` now, and every earlier item no longer among them moved to the top of the
 * history with how it ended (`how`, asked once per item) and when. Keeps the newest `historySize`.
 */
export const stepFeed = (
  previous: Feed,
  items: readonly FeedItem[],
  how: (item: FeedItem) => Resolution,
  now: number,
  historySize: number
): Feed => {
  const still = new Set(items.map((item) => item.key))
  const resolved = previous.items
    .filter((item) => !still.has(item.key))
    .map((item): ResolvedItem => {
      const { prompt: _prompt, ...rest } = item
      return { ...rest, how: how(item), at: now }
    })
    .reverse()
  return { items, history: [...resolved, ...previous.history].slice(0, Math.max(0, historySize)) }
}

/** Puts a request that never waited (a call a deny rule refused) at the top of the history. */
export const addResolved = (feed: Feed, item: ResolvedItem, historySize: number): Feed => ({
  ...feed,
  history: [item, ...feed.history].slice(0, Math.max(0, historySize))
})

/** How the panel words each ending. */
export const RESOLUTION_LABEL: Record<Resolution, string> = {
  approved: 'approved in panel',
  denied: 'denied in panel',
  replied: 'replied in panel',
  terminal: 'answered in the terminal',
  closed: 'terminal closed',
  self: 'agent went on by itself',
  'rule-approved': 'auto-approved by a rule',
  'rule-denied': 'denied by a rule',
  'auto-form': 'auto-answered (Recommended)'
}

/** A panel answer counts for the request that leaves within this long after it. */
export const ANSWER_WINDOW_MS = 120_000

/** What the worker knows about a request as it leaves. */
export type Departure = {
  /** The last feed button pressed for it (or approve rule that answered it), and when. */
  readonly answered?: { readonly kind: PanelAnswerKind | 'rule-approved'; readonly at: number }
  /** Its terminal closed or its workspace went away. */
  readonly closed: boolean
  /** Its workspace was the focused one (this machine only). */
  readonly focused: boolean
}

// NOTE: "terminal" vs "self" goes by whether its workspace was focused; Orca does not say who typed.
export const resolutionOf = ({ answered, closed, focused }: Departure, now: number): Resolution =>
  answered && now - answered.at <= ANSWER_WINDOW_MS ? answered.kind : closed ? 'closed' : focused ? 'terminal' : 'self'
