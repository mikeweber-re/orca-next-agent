import { assert, test } from 'orca/testing'
import type { FormLogRecord } from '../formlog'
import { clockTime, decisionKey, decisionPlace, decisionTitle, plainWhy, resultLine, filterCounts, filterDecisions, leftTally, questionLine, whyLine } from './decisions'

const entry = (ts: number, decision: FormLogRecord['decision'], extra: Partial<FormLogRecord> = {}): FormLogRecord => ({
  ts,
  workspace: 'PROJ-1',
  agent: 'claude',
  terminal: 'term_1',
  tool_use_id: 'call-1',
  questions: [{ header: 'Model', text: 'Which model?', options: ['Opus (Recommended)', 'Sonnet'], pick: decision === 'answered' ? 'Opus (Recommended)' : null }],
  decision,
  why: decision === 'answered' ? 'form closed (state)' : 'no recommended option',
  waitedMs: 0,
  path: null,
  ...extra
})

const all = [entry(3, 'answered'), entry(2, 'left-for-mike'), entry(1, 'cancelled-pending'), entry(0, 'left-for-mike', { dryRun: true })]

test('filters: All, Answered, Left (left for Mike, dry runs included) and Cancelled, with counts', () => {
  assert.deepEqual(filterDecisions(all, 'all').map((e) => e.ts), [3, 2, 1, 0])
  assert.deepEqual(filterDecisions(all, 'answered').map((e) => e.ts), [3])
  assert.deepEqual(filterDecisions(all, 'left').map((e) => e.ts), [2, 0])
  assert.deepEqual(filterDecisions(all, 'cancelled').map((e) => e.ts), [1])
  assert.deepEqual(filterCounts(all), { all: 4, answered: 1, left: 2, cancelled: 1 })
})

test('lines: header: pick, or the header alone; why only when not answered; title falls back to the agent', () => {
  assert.equal(questionLine({ header: 'Model', text: 'Which?', options: [], pick: 'Opus' }), 'Model: Opus')
  assert.equal(questionLine({ header: 'Model', text: 'Which?', options: [], pick: null }), 'Model')
  assert.equal(questionLine({ header: '', text: 'Which?', options: [], pick: null }), 'Which?')
  assert.equal(whyLine(entry(1, 'answered')), null)
  assert.equal(whyLine(entry(1, 'left-for-mike')), 'no recommended option')
  assert.equal(decisionTitle(entry(1, 'answered', { workspace: null })), 'claude')
  assert.equal(decisionTitle(entry(1, 'answered', { title: 'lead' })), 'lead')
  assert.equal(decisionPlace(entry(1, 'answered', { title: 'lead', project: 'repo', type: 'Lead' })), 'repo · PROJ-1 · type Lead · claude')
  assert.equal(decisionPlace(entry(1, 'answered')), 'claude')
  assert.equal(resultLine(entry(1, 'answered')), 'Answered')
  assert.equal(resultLine(entry(1, 'left-for-mike', { why: 'Q2: 0 recommended options' })), 'Left for you: question 2 has 0 recommended options; it needs exactly one')
  assert.equal(plainWhy('Q1: deny word "push"'), 'question 1 holds the deny word "push"')
  assert.equal(plainWhy('something new'), 'something new')
  assert.notEqual(decisionKey(entry(1, 'answered')), decisionKey(entry(1, 'cancelled-pending')))
})

test('clockTime: local hours and minutes, two digits each', () => {
  assert.equal(clockTime(new Date(2026, 11, 17, 9, 5).getTime()), '09:05')
  assert.equal(clockTime(new Date(2026, 11, 17, 23, 41).getTime()), '23:41')
})

test('why left: counted by kind, most common first; answered and cancelled are not counted', () => {
  const left = (why: string) => entry(1, 'left-for-mike', { why })
  assert.deepEqual(leftTally([entry(2, 'answered'), left('Q1: deny word "push"'), left('session type office has autoForm off'), left('Q2: deny word "merge"'), left('Q1: header "X" not in autoForm.allow'), left('odd')]), [
    ['deny word', 2],
    ['type off', 1],
    ['not on allow list', 1],
    ['other', 1]
  ])
  assert.deepEqual(leftTally([entry(1, 'answered')]), [])
  // Lines a dry run wrote with the switch off count as left, never as answered.
  const off = [entry(2, 'left-for-mike', { why: 'dry run: would answer', dryRun: true, switchOn: false }), entry(1, 'left-for-mike', { why: 'Q1: deny word "push"', switchOn: false })]
  assert.deepEqual(filterCounts(off), { all: 2, answered: 0, left: 2, cancelled: 0 })
  assert.deepEqual(leftTally(off), [
    ['dry run, would answer', 1],
    ['deny word', 1]
  ])
})
