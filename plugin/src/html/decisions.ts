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
  answered: 'Answered',
  'left-for-mike': 'Left for you',
  'cancelled-pending': 'Cancelled'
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

/** Who asked: the pane's title when the log has it, else the workspace, else the agent. */
export const decisionTitle = (entry: FormLogRecord): string => entry.title ?? entry.workspace ?? entry.agent

/** Where it asked: repo, workspace, session type and agent, without repeating the title. */
export const decisionPlace = (entry: FormLogRecord): string =>
  [...new Set([entry.project, entry.workspace, entry.type && `type ${entry.type}`, entry.agent])].filter((part) => part && part !== decisionTitle(entry)).join(' · ')

/** The stored `why` strings in plain words. The log keeps the short form; one that matches nothing shows as stored. */
const PLAIN: readonly (readonly [RegExp, string])[] = [
  [/^session type (.+) has autoForm off$/, 'auto-form is off for this session type ($1)'],
  [/^agent (.+) not in autoForm\.agents$/, 'auto-form does not answer $1 agents'],
  [/^session in autoForm\.denySessions$/, 'this session is on the deny list'],
  [/^outside autoForm\.activeHours (.+)$/, 'outside the active hours ($1)'],
  [/^Q(\d+): deny word "(.+)"$/, 'question $1 holds the deny word "$2"'],
  [/^Q(\d+): (\d+) recommended options$/, 'question $1 has $2 recommended options; it needs exactly one'],
  [/^Q(\d+): multi-select$/, 'question $1 lets you pick several options'],
  [/^Q(\d+): approval tag$/, 'question $1 asks for your approval'],
  [/^Q(\d+): header "(.+)" not in autoForm\.allow$/, 'question $1 ("$2") is not on the allow list'],
  [/^dry run: would answer$/, 'dry run: it would have answered; nothing was sent'],
  [/^same form asked again in this pane$/, 'the same form was asked again in this pane'],
  [/^workspace (name )?unknown$/, 'the workspace is not known yet']
]

export const plainWhy = (why: string): string => {
  const rule = PLAIN.find(([pattern]) => pattern.test(why))
  return rule ? why.replace(rule[0], rule[1]) : why
}

/** What happened, as a sentence: "Left for you: auto-form is off for this session type (other)". */
export const resultLine = (entry: FormLogRecord): string => {
  const why = whyLine(entry)
  return DECISION_LABEL[entry.decision] + (why === null ? '' : `: ${why}`)
}

/** One question on a closed entry: `header: pick`, or the header alone when nothing was picked. */
export const questionLine = (question: FormLogQuestion): string => {
  const header = question.header || question.text || 'Question'
  return question.pick === null ? header : `${header}: ${question.pick}`
}

/** The why line, shown for every decision but `answered` (where it only repeats the picks). */
export const whyLine = (entry: FormLogRecord): string | null => (entry.decision === 'answered' || entry.why === '' ? null : plainWhy(entry.why))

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
