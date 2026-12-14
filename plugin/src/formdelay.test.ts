import { assert, test } from 'orca/testing'

import { cancelMessage, inputBox, isAsking, MIKE_TEXT, NOT_MIKE_TEXT, ofTerminal, pendingKey, without, type PendingForm } from './formdelay'

const RULE = '─'.repeat(40)

test('the [auto-form] message: one line, the picks per question, Mike\'s words as written, and not Mike\'s yes', () => {
  const text = cancelMessage([
    { header: 'Model', question: 'Which model?', label: 'Opus (Recommended)' },
    { header: '', question: 'Which\n  base branch?', label: 'main (Recommended)' }
  ])
  assert.ok(text.startsWith('[auto-form] '), text)
  assert.ok(!text.includes('\n'), 'one line')
  assert.ok(text.includes('Q1 Model: "Which model?" -> Opus (Recommended).'), text)
  assert.ok(text.includes('Q2: "Which base branch?" -> main (Recommended).'), text)
  assert.equal(
    MIKE_TEXT,
    'This is an auto form decision. We are recording it here. If you have any concerns or cautions about accepting this decision, the asking agent may reserve the right to wait for Mike.'
  )
  assert.ok(text.includes(MIKE_TEXT))
  assert.ok(text.includes(NOT_MIKE_TEXT))
  assert.ok(/not Mike's yes and approve nothing that needs him/.test(text))
  assert.ok(!/[\u2013\u2014]/.test(text), 'no long dashes')
})

test('the input box: empty, typed, gone (a form is up), cut off, and the older │ > box', () => {
  assert.equal(inputBox(['⏺ Done.', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on']), 'empty')
  assert.equal(inputBox(['⏺ Done.', RULE, '❯ ', RULE]), 'empty')
  assert.equal(inputBox(['\u001b[2m' + RULE + '\u001b[0m', '\u001b[1m❯ \u001b[0m', RULE]), 'empty')
  assert.equal(inputBox([RULE, '❯ half a thought', RULE]), 'typed')
  assert.equal(inputBox([RULE, '❯ ', '  second line', RULE]), 'typed')
  // A form: questions and options, no prompt line.
  assert.equal(inputBox(['☐ Model', 'Which model?', '❯ 1. Opus (Recommended)', '  2. Sonnet', 'Enter to select · Esc to cancel']), 'none')
  // The box runs off the bottom: unknown, so treated as typed.
  assert.equal(inputBox([RULE, '❯ ']), 'typed')
  assert.equal(inputBox(['╭' + RULE + '╮', '│ > │', '╰' + RULE + '╯']), 'empty')
  assert.equal(inputBox(['╭' + RULE + '╮', '│ > hi │', '╰' + RULE + '╯']), 'typed')
})

test('asking states, keys and the pending-form helpers', () => {
  assert.equal(isAsking('waiting'), true)
  assert.equal(isAsking('blocked'), true)
  assert.equal(isAsking('working'), false)
  assert.equal(isAsking(undefined), false)
  const form = (terminalId: string, callId: string): PendingForm => ({ terminalId, callId, agent: 'claude', workspace: 'PROJ-1', title: 't', questions: [], answers: [], at: 0, phase: 'waiting' })
  const pending = new Map([
    [pendingKey('a', '1'), form('a', '1')],
    [pendingKey('b', '2'), form('b', '2')]
  ])
  assert.equal(pendingKey('a', '1'), 'a|1')
  assert.deepEqual(ofTerminal(pending, 'a').map(([k]) => k), ['a|1'])
  assert.deepEqual([...without(pending, 'a|1').keys()], ['b|2'])
})
