import { assert, test } from 'orca/testing'
import type { FormLogRecord } from '../formlog'
import { clockTime, decisionKey, decisionTitle, filterCounts, filterDecisions, questionLine, whyLine } from './decisions'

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
  assert.notEqual(decisionKey(entry(1, 'answered')), decisionKey(entry(1, 'cancelled-pending')))
})

test('clockTime: local hours and minutes, two digits each', () => {
  assert.equal(clockTime(new Date(2026, 11, 17, 9, 5).getTime()), '09:05')
  assert.equal(clockTime(new Date(2026, 11, 17, 23, 41).getTime()), '23:41')
})
