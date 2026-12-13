// Approve and deny rules for tool calls (`rules` in config.json). Pure: no Orca calls (src/worker.ts
// refuses calls in the `agent.tool.before` hook and types approvals into terminals).
import type { AnswerButton } from './config'
import { formatToolCall } from './pending'

export const RULE_ACTIONS = ['approve', 'deny'] as const
export type RuleAction = (typeof RULE_ACTIONS)[number]

export type Rule = {
  readonly action: RuleAction
  /** Only calls from this agent (the hook's `agent`, e.g. "claude"). Absent: every agent. */
  readonly agent?: string
  /** The tool's exact name, e.g. "Bash". */
  readonly tool: string
  /** A regular expression tested against the call's summary, e.g. "Bash `npm test`". Absent: every call of `tool`. */
  readonly match?: string
  /** What the agent is told when a deny rule refuses its call. */
  readonly reason?: string
  /** The label of the `answers.buttons` entry an approve rule presses. Absent: "Yes". */
  readonly answer?: string
}

/** The part of a tool call rules look at. */
export type RuleCall = { readonly agent: string; readonly tool: string; readonly summary: string }

/** The summary rules match: the panel's one line, without its length cap, so a long command is matched in full. */
export const ruleSummary = (tool: string, input: unknown): string => formatToolCall(tool, input, Number.POSITIVE_INFINITY)

const OPTIONAL_TEXT = ['agent', 'match', 'reason', 'answer'] as const

/** Why `value` is not a usable rule, or null when it is. An invalid `match` regex is a problem. */
export const ruleProblem = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'expected an object'
  const rule = value as Readonly<Record<string, unknown>>
  if (!RULE_ACTIONS.includes(rule.action as RuleAction)) return `action: expected "approve" or "deny", got ${JSON.stringify(rule.action)}`
  if (typeof rule.tool !== 'string' || rule.tool === '') return 'tool: expected a non-empty string'
  const unknown = Object.keys(rule).find((key) => !['action', 'tool', ...OPTIONAL_TEXT].includes(key))
  if (unknown) return `${unknown}: unknown key`
  const notText = OPTIONAL_TEXT.find((key) => key in rule && typeof rule[key] !== 'string')
  if (notText) return `${notText}: expected a string`
  if (typeof rule.match === 'string') {
    try {
      new RegExp(rule.match)
    } catch (error) {
      return `match: not a valid regular expression (${error instanceof Error ? error.message : String(error)})`
    }
  }
  return null
}

const matches = (rule: Rule, call: RuleCall): boolean => {
  if (rule.tool !== call.tool || (rule.agent !== undefined && rule.agent !== call.agent)) return false
  if (rule.match === undefined) return true
  try {
    return new RegExp(rule.match).test(call.summary)
  } catch {
    // parseConfig drops bad patterns; a rule that still has one matches nothing.
    return false
  }
}

/** The rule that decides this call: the first matching deny rule, else the first matching approve rule, else null. */
export const decide = (rules: readonly Rule[], call: RuleCall): Rule | null =>
  rules.find((rule) => rule.action === 'deny' && matches(rule, call)) ??
  rules.find((rule) => rule.action === 'approve' && matches(rule, call)) ??
  null

/** What the agent is told when `rule` refuses its call. */
export const denyReason = (rule: Rule): string =>
  rule.reason ?? `Refused by a Next Agent rule (${rule.tool}${rule.match === undefined ? '' : ` matching /${rule.match}/`})`

/** The button an approve rule presses: its `answer` label, or "Yes"; null when no button has that label. */
export const approvalButton = (buttons: readonly AnswerButton[], rule: Rule): AnswerButton | null =>
  buttons.find((button) => button.label === (rule.answer ?? 'Yes')) ?? null

/** A call an approve rule matched, waiting for its pane to ask. Keyed by terminal id. */
export type Candidate = { readonly summary: string; readonly callId?: string; readonly at: number; readonly rule: Rule }

/** How close the call and the pane's blocked or waiting state must be. */
export const APPROVE_WINDOW_MS = 5_000

/** Answer now: the pane went blocked or waiting within the window after the approved call on the same terminal. */
export const approveDue = (candidate: Candidate | undefined, state: string, now: number): candidate is Candidate =>
  candidate !== undefined && (state === 'blocked' || state === 'waiting') && now >= candidate.at && now - candidate.at <= APPROVE_WINDOW_MS
