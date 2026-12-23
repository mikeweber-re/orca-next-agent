import { assert, test } from 'orca/testing'
import { closeCall, DOUBLE_CLICK_MS, NO_ANSWERS, noteAnswer, openCall, pressRefused, rowOffer, takenMessage, undoAnswer, type OpenCalls } from './rowanswer'

const NONE: OpenCalls = new Map()
const q = (over: Record<string, unknown> = {}) => ({ question: 'Which model?', header: 'Model', options: [{ label: 'Opus (Recommended)' }, { label: 'Sonnet' }], ...over })
const bash = (callId?: string, terminalId = 't') => ({ agent: 'claude', terminalId, tool: 'Bash', input: { command: 'ls' }, ...(callId ? { callId } : {}) })
const form = (questions: unknown[], agent = 'claude', callId = 'f') => ({ agent, terminalId: 't', tool: 'AskUserQuestion', input: { questions }, callId })
const offer = (event: Parameters<typeof openCall>[1], denyWords: readonly string[] = []) => rowOffer(openCall(NONE, event).get('t'), denyWords)

test('one open call: Approve for a permission request, Take recommended with its picks for a form', () => {
  assert.deepEqual(offer(bash('a')), { kind: 'approve', callId: 'a' })
  assert.deepEqual(offer(form([q()])), { kind: 'take', callId: 'f', picks: [{ header: 'Model', question: 'Which model?', label: 'Opus (Recommended)' }] })
  assert.equal(rowOffer(undefined, []), null)
  assert.equal(offer(bash()), null, 'a call without an id cannot be checked at the press')
  assert.equal(offer({ ...bash('a'), tool: 'ExitPlanMode' }), null)
})

test('two open calls in one terminal: no offer, since the prompt could be for either; the last one left offers again', () => {
  const two = openCall(openCall(NONE, form([q()])), bash('a'))
  assert.equal(rowOffer(two.get('t'), []), null)
  assert.equal(rowOffer(closeCall(two, bash('a')).get('t'), [])?.kind, 'take')
  assert.equal(rowOffer(closeCall(two, form([q()])).get('t'), [])?.kind, 'approve')
  assert.equal(closeCall(two, bash()).has('t'), false)
  assert.equal(rowOffer(openCall(two, bash('a', 'other')).get('other'), [])?.kind, 'approve')
})

test('no Take recommended for multi-select, an approval tag, a chain question, a deny word, or not exactly one recommended', () => {
  const left: readonly unknown[] = [
    q({ multiSelect: true }),
    q({ question: `Allow it?\nbypass push sha256:${'a'.repeat(64)}` }),
    q({ question: '[chain] Go on?' }),
    q({ question: 'Merge it?' }),
    q({ options: [{ label: 'A' }, { label: 'B' }] }),
    q({ options: [{ label: 'A (Recommended)' }, { label: 'B (Recommended)' }] })
  ]
  left.forEach((question) => assert.equal(offer(form([q(), question]), ['merge']), null, JSON.stringify(question)))
  assert.equal(offer(form([])), null)
  assert.equal(offer(form([q()], 'codex')), null)
})

test('a press is refused once answered, for another call or kind, and right after any other answer', () => {
  const approve = { kind: 'approve', callId: 'a' } as const
  assert.equal(pressRefused(approve, approve, NO_ANSWERS, 0), null)
  assert.ok(pressRefused(null, approve, NO_ANSWERS, 0)?.includes('no longer waits'))
  assert.ok(pressRefused({ kind: 'approve', callId: 'b' }, approve, NO_ANSWERS, 0)?.includes('no longer waits'))
  assert.ok(pressRefused(approve, { kind: 'take', callId: 'a' }, NO_ANSWERS, 0)?.includes('no longer waits'))
  const answered = noteAnswer(NO_ANSWERS, 'a', 1000)
  assert.ok(pressRefused(approve, approve, answered, 99_000)?.includes('already got an answer'))
  assert.equal(pressRefused(approve, approve, undoAnswer(answered, 'a'), 99_000), null)
  const next = { kind: 'approve', callId: 'b' } as const
  assert.ok(pressRefused(next, next, answered, 1000 + DOUBLE_CLICK_MS - 1)?.includes('right after another answer'))
  assert.equal(pressRefused(next, next, answered, 1000 + DOUBLE_CLICK_MS), null)
})

test('the message says a person clicked Take recommended, on one line, with no auto-form wording', () => {
  const text = takenMessage([{ header: 'Model', question: 'Which\nmodel?\u001b', label: 'Opus (Recommended)' }])
  assert.ok(text.startsWith('[panel] I clicked Take recommended'), text)
  assert.ok(text.includes('Q1 Model: "Which model?" -> Opus (Recommended).'), text)
  assert.ok(!/auto.?form/i.test(text) && !/[\n\u001b]/.test(text), text)
})
