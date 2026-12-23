// Answering a wait from its closed row: which button a row may offer, the check at the press, and the
// message "Take recommended" types. Pure: no Orca calls (src/worker.ts keeps the calls and types).
//
// A row offers an answer only when it is certain what the pane asks about: exactly one tool call is
// open in that terminal. With two (a parallel call, a subagent's), the prompt could be for either.
import { recommendedAnswers, type Chosen } from './autoform'
import { picksLine } from './formdelay'
import type { ToolEvent } from './pending'

export const FORM_TOOL = 'AskUserQuestion'

/** Calls whose Approve stays in the open card: a plan is read before it is approved. */
const CARD_ONLY: readonly string[] = ['ExitPlanMode']

/** A tool call announced and not finished. `input` is kept for question forms only. */
export type OpenCall = { readonly callId?: string; readonly agent: string; readonly tool: string; readonly input?: unknown }

/** Keyed by terminal id, oldest call first. */
export type OpenCalls = ReadonlyMap<string, readonly OpenCall[]>

type CallEvent = ToolEvent & { readonly agent: string }

export const openCall = (calls: OpenCalls, event: CallEvent): OpenCalls => {
  if (!event.terminalId) return calls
  const others = (calls.get(event.terminalId) ?? []).filter((c) => c.callId === undefined || c.callId !== event.callId)
  const call: OpenCall = {
    agent: event.agent,
    tool: event.tool,
    ...(event.callId ? { callId: event.callId } : {}),
    ...(event.tool === FORM_TOOL ? { input: event.input } : {})
  }
  return new Map([...calls, [event.terminalId, [...others, call]]])
}

/** Forgets a finished call; one that ended without an id clears its terminal. */
export const closeCall = (calls: OpenCalls, event: Pick<ToolEvent, 'terminalId' | 'callId'>): OpenCalls => {
  const open = event.terminalId ? calls.get(event.terminalId) : undefined
  if (!event.terminalId || !open) return calls
  const left = event.callId ? open.filter((c) => c.callId !== event.callId) : []
  const others: OpenCalls = new Map([...calls].filter(([id]) => id !== event.terminalId))
  return left.length > 0 ? new Map([...others, [event.terminalId, left]]) : others
}

/** The answer a closed row offers, tied to the one call it answers. */
export type RowOffer =
  | { readonly kind: 'approve'; readonly callId: string }
  | { readonly kind: 'take'; readonly callId: string; readonly picks: readonly Chosen[] }

/**
 * Approve for a permission request, Take recommended for a form auto-form's own test passes (one
 * recommended option per question; no multi-select, approval tag or deny word), else null.
 */
export const rowOffer = (calls: readonly OpenCall[] | undefined, denyWords: readonly string[]): RowOffer | null => {
  const [call, second] = calls ?? []
  if (!call?.callId || second) return null
  if (call.tool !== FORM_TOOL) return CARD_ONLY.includes(call.tool) ? null : { kind: 'approve', callId: call.callId }
  // The way a form is answered (Esc, then a message) is Claude Code's.
  if (call.agent !== 'claude') return null
  const verdict = recommendedAnswers(call.input, denyWords)
  return verdict.ok ? { kind: 'take', callId: call.callId, picks: verdict.answers } : null
}

/** The calls answered from the panel, newest last, and when the last answer was. */
export type RowAnswers = { readonly calls: readonly string[]; readonly at: number }
export const NO_ANSWERS: RowAnswers = { calls: [], at: Number.NEGATIVE_INFINITY }
const KEEP_ANSWERS = 100

export const noteAnswer = (answers: RowAnswers, callId: string, now: number): RowAnswers => ({
  calls: [...answers.calls.filter((id) => id !== callId), callId].slice(-KEEP_ANSWERS),
  at: now
})

/** The answer did not arrive: the call may be answered again. */
export const undoAnswer = (answers: RowAnswers, callId: string): RowAnswers => ({ ...answers, calls: answers.calls.filter((id) => id !== callId) })

/** The line moves up when a pane is answered, so the second click of a double click lands on the next one. */
export const DOUBLE_CLICK_MS = 700

/** Why a press must type nothing, or null: the call must still be the one offered, unanswered, and not a double click. */
export const pressRefused = (offer: RowOffer | null, press: Pick<RowOffer, 'kind' | 'callId'>, answers: RowAnswers, now: number): string | null => {
  if (answers.calls.includes(press.callId)) return 'it already got an answer from the panel'
  if (offer?.kind !== press.kind || offer.callId !== press.callId) return 'it no longer waits on that request'
  return now - answers.at < DOUBLE_CLICK_MS ? 'that press came right after another answer; press again if you meant it' : null
}

/** The one message typed once the form closed. The person chose, so it carries no auto-form marker or wording. */
export const takenMessage = (picks: readonly Chosen[]): string =>
  [
    '[panel] I clicked Take recommended for this form in the Next Agent panel, so each question takes its recommended option.',
    picksLine(picks),
    'This is a typed message, not an answer recorded in the form. Carry on with these picks; do not ask this form again.'
  ].join(' ')
