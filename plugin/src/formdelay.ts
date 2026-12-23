// Auto-form with a delay (autoForm.delayMinutes > 0): the form shows as usual, and only when the
// pane still waits on that same form after the delay does the worker cancel it with Esc and type one
// "[auto-form]" message with the picks. Pure: the worker keeps the pending forms, the timers and the
// host calls; this module holds the rules and the texts.
//
// Why Esc then a message: Esc rejects the AskUserQuestion call, so Claude Code records no answers
// and the approval ledger sees nothing; the message is a plain user turn tagged [auto-form].
import type { Chosen, Question } from './autoform'
import { cleanLine } from './preview'

/** One form auto-form would answer, waiting for its delay. Keyed by `pendingKey`. */
export type PendingForm = {
  readonly terminalId: string
  readonly callId: string
  readonly agent: string
  readonly workspace: string | null
  readonly title: string
  readonly questions: readonly Question[]
  readonly answers: readonly Chosen[]
  /** When the form was asked. */
  readonly at: number
  /** `waiting`: the delay runs; `cancelling`: Esc was sent and the worker waits to see the form gone; `typing`: the one message is on its way. */
  readonly phase: 'waiting' | 'cancelling' | 'typing'
  /** Set once a state change or `agent.tool.after` after the Esc showed the form closed. */
  readonly closedBy?: 'state' | 'tool-after'
  /** Set when a person clicked Take recommended (src/rowanswer.ts); absent: auto-form's own. */
  readonly by?: 'you'
}

export type PendingForms = ReadonlyMap<string, PendingForm>

export const pendingKey = (terminalId: string, callId: string): string => `${terminalId}|${callId}`

/** Esc, as raw bytes for `terminal.sendText` (Orca writes the text to the pty as is). */
export const ESC = '\u001b'

/** After the Esc, how long the worker waits for the form to close before it checks the screen, and how often it tries. */
export const CLOSE_CHECK_MS = 1_500
export const CLOSE_CHECKS = 3

/** Mike's words, as he wrote them (T238 answers, round 2). */
export const MIKE_TEXT =
  'This is an auto form decision. We are recording it here. If you have any concerns or cautions about accepting this decision, the asking agent may reserve the right to wait for Mike.'
export const NOT_MIKE_TEXT = "These picks are not Mike's yes and approve nothing that needs him."

/** One line without control characters: these texts are typed into a terminal. */
const shown = (text: string): string => text.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()

/** Each question with its pick, as the typed messages word them. */
export const picksLine = (answers: readonly Chosen[]): string =>
  answers.map((a, i) => `Q${i + 1}${a.header ? ` ${shown(a.header)}` : ''}: "${shown(a.question)}" -> ${shown(a.label)}.`).join(' ')

/**
 * The one message typed after the Esc. One line on purpose: a raw newline typed into Claude Code's
 * prompt could submit it early.
 */
export const cancelMessage = (answers: readonly Chosen[]): string =>
  [
    '[auto-form]',
    picksLine(answers),
    MIKE_TEXT,
    NOT_MIKE_TEXT
  ].join(' ')

/** A rule of box-drawing dashes (same as src/preview.ts). */
const RULE = /^\s*[╭╰]?─{8,}.*$/
/** Claude Code's prompt line: `❯`, or `>` inside `│` in older versions. */
const PROMPT = /^\s*(?:❯|│\s*>)/

/** What the bottom of a Claude Code screen shows: its input box, empty or holding text, or none (a form or dialog is up). */
export type InputBox = 'empty' | 'typed' | 'none'

/**
 * Reads the last input box off the screen: a rule, the prompt line, maybe more lines, a rule. Any
 * character after the prompt mark counts as typed (panes started with suggestions off, so text
 * there is typed; a grey suggestion would look the same, and is treated as typed too).
 */
export const inputBox = (rawLines: readonly string[]): InputBox => {
  const lines = rawLines.flatMap((line) => line.split('\n')).map(cleanLine)
  const top = lines.reduce((found, line, i) => (RULE.test(line) && PROMPT.test(lines[i + 1] ?? '') ? i : found), -1)
  if (top < 0) return 'none'
  const rest = lines.slice(top + 1)
  const bottom = rest.findIndex((line, i) => i > 0 && RULE.test(line))
  // No bottom rule: the box is cut off, so what it holds is unknown. Treat it as typed (never type then).
  if (bottom < 0) return 'typed'
  const inside = rest.slice(0, bottom).map((line, i) => (i === 0 ? line.replace(PROMPT, '') : line).replace(/[│ ]/g, ' ').trim())
  return inside.every((line) => line === '') ? 'empty' : 'typed'
}

/** The panes' states that mean the form is still up. */
export const isAsking = (state: string | undefined): boolean => state === 'waiting' || state === 'blocked'

/** Pending forms with one dropped. */
export const without = (pending: PendingForms, key: string): PendingForms => new Map([...pending].filter(([k]) => k !== key))

/** The pending forms of one terminal. */
export const ofTerminal = (pending: PendingForms, terminalId: string): [string, PendingForm][] =>
  [...pending].filter(([, p]) => p.terminalId === terminalId)
