// What the Decisions tab shows of the auto-form decision log (src/decisions.ts reads it). Pure, so
// node tests cover the filters and the lines; src/html/view.ts draws them.
import type { FormDecision, FormLogQuestion, FormLogRecord } from '../formlog'

/** The filter chips, in order. */
export const DECISION_FILTERS = ['all', 'answered', 'left', 'cancelled'] as const
export type DecisionFilter = (typeof DECISION_FILTERS)[number]

export const FILTER_LABEL: Readonly<Record<DecisionFilter, string>> = { all: 'All', answered: 'Answered', left: 'Left', cancelled: 'Cancelled' }

const FILTER_OF: Readonly<Record<FormDecision, Exclude<DecisionFilter, 'all'>>> = {
  answered: 'answered',
  'left-for-mike': 'left',
  'cancelled-pending': 'cancelled'
}

/** How an entry names its decision. */
export const DECISION_LABEL: Readonly<Record<FormDecision, string>> = {
  answered: 'answered',
  'left-for-mike': 'left for Mike',
  'cancelled-pending': 'cancelled'
}

export const filterDecisions = (entries: readonly FormLogRecord[], filter: DecisionFilter): readonly FormLogRecord[] =>
  filter === 'all' ? entries : entries.filter((entry) => FILTER_OF[entry.decision] === filter)

/** How many entries each chip would show. */
export const filterCounts = (entries: readonly FormLogRecord[]): Readonly<Record<DecisionFilter, number>> => ({
  all: entries.length,
  answered: filterDecisions(entries, 'answered').length,
  left: filterDecisions(entries, 'left').length,
  cancelled: filterDecisions(entries, 'cancelled').length
})

/** A key for one entry; two lines for the same call differ by decision or time. */
export const decisionKey = (entry: FormLogRecord): string => `${entry.ts}:${entry.tool_use_id ?? entry.terminal ?? '-'}:${entry.decision}`

/** Who asked: the workspace when the log knows it, else the agent. */
export const decisionTitle = (entry: FormLogRecord): string => entry.workspace ?? entry.agent

/** One question on a closed entry: `header: pick`, or the header alone when nothing was picked. */
export const questionLine = (question: FormLogQuestion): string => {
  const header = question.header || question.text || 'Question'
  return question.pick === null ? header : `${header}: ${question.pick}`
}

/** The why line, shown for every decision but `answered` (where it only repeats the picks). */
export const whyLine = (entry: FormLogRecord): string | null => (entry.decision === 'answered' || entry.why === '' ? null : entry.why)

/** What kept a form from being answered, coarse enough to count. */
const REASONS: readonly (readonly [RegExp, string])[] = [
  [/deny word/, 'deny word'],
  [/session type .* has autoForm off/, 'type off'],
  [/autoForm\.denySessions/, 'denied session'],
  [/not in autoForm\.allow$/, 'not on allow list'],
  [/recommended options/, 'no single Recommended'],
  [/multi-select/, 'multi-select'],
  [/approval tag/, 'approval tag'],
  [/limit of|same form asked again/, 'limit'],
  [/^dry run/, 'dry run, would answer']
]

/** Why the forms left for Mike were left, most common first; empty when none were. */
export const leftTally = (entries: readonly FormLogRecord[]): readonly (readonly [string, number])[] => {
  const reasons = filterDecisions(entries, 'left').map((e) => REASONS.find(([pattern]) => pattern.test(e.why))?.[1] ?? 'other')
  return [...new Set(reasons)].map((r) => [r, reasons.filter((x) => x === r).length] as const).sort((a, b) => b[1] - a[1])
}

const two = (n: number): string => String(n).padStart(2, '0')

/** Local wall-clock time, "14:03". */
export const clockTime = (ts: number): string => {
  const at = new Date(ts)
  return `${two(at.getHours())}:${two(at.getMinutes())}`
}
