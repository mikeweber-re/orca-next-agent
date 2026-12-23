import { assert, test } from 'orca/testing'

import { DECISIONS_LIMIT, DECISIONS_MAX, decisionsLimit, isDryLine, isFormLogRecord, parseDecisionLines, readDecisions, wholeLines } from './decisions'
import type { FormLogRecord } from './formlog'

const record = (ts: number, decision: FormLogRecord['decision'] = 'answered'): FormLogRecord => ({
  ts,
  workspace: 'PROJ-1',
  agent: 'claude',
  terminal: 'term_1',
  tool_use_id: `call-${ts}`,
  questions: [{ header: 'Model', text: 'Which model?', options: ['Opus (Recommended)', 'Sonnet'], pick: 'Opus (Recommended)' }],
  decision,
  why: 'why',
  waitedMs: 0,
  path: null
})

const lines = (records: readonly unknown[]): string => records.map((r) => `${JSON.stringify(r)}\n`).join('')

test('isFormLogRecord: the shape the log writes; a wrong decision, a bad question or a non-number ts is refused', () => {
  assert.ok(isFormLogRecord(record(1)))
  assert.ok(isFormLogRecord({ ...record(1), dryRun: true, extra: 'ok' }))
  assert.ok(!isFormLogRecord({ ...record(1), decision: 'maybe' }))
  assert.ok(!isFormLogRecord({ ...record(1), ts: '1' }))
  assert.ok(!isFormLogRecord({ ...record(1), questions: [{ header: 'H', text: 'T', options: [1], pick: null }] }))
  assert.ok(!isFormLogRecord({ ...record(1), path: 'elsewhere' }))
  assert.ok(!isFormLogRecord({ ...record(1), dryRun: false }))
  assert.ok(isFormLogRecord({ ...record(1), switchOn: false }))
  assert.ok(!isFormLogRecord({ ...record(1), switchOn: 'no' }))
  assert.ok(!isFormLogRecord(null))
})

test('isDryLine: a dry run pick, or any line written with the switch off', () => {
  assert.deepEqual([isDryLine(record(1)), isDryLine({ ...record(1), dryRun: true }), isDryLine({ ...record(1), switchOn: false })], [false, true, true])
})

test('parseDecisionLines: skips blank, broken and foreign lines, keeps file order', () => {
  const text = `${JSON.stringify(record(1))}\n\nnot json\n{"ts":2}\n${JSON.stringify(record(3, 'left-for-mike'))}\n{"half":`
  assert.deepEqual(parseDecisionLines(text).map((r) => r.ts), [1, 3])
  assert.deepEqual(parseDecisionLines(''), [])
})

test('readDecisions: newest first, cut to the limit; the rotated .1 file is read only to fill the limit', () => {
  const files: Record<string, string> = {
    '/l.jsonl': lines([record(3), record(4), record(5)]),
    '/l.jsonl.1': lines([record(1), record(2)])
  }
  const asked: string[] = []
  const read = (path: string): string | null => (asked.push(path), files[path] ?? null)
  assert.deepEqual(readDecisions(read, '/l.jsonl', 2).map((r) => r.ts), [5, 4])
  assert.deepEqual(asked, ['/l.jsonl'])
  assert.deepEqual(readDecisions(read, '/l.jsonl', 4).map((r) => r.ts), [5, 4, 3, 2])
  assert.deepEqual(asked.slice(1), ['/l.jsonl', '/l.jsonl.1'])
  assert.deepEqual(readDecisions(() => null, '/none', 10), [])
})

test('wholeLines: a read that started inside the file drops its cut first line', () => {
  assert.equal(wholeLines('a}\n{"b"}\n', false), '{"b"}\n')
  assert.equal(wholeLines('{"a"}\n{"b"}\n', true), '{"a"}\n{"b"}\n')
  assert.equal(wholeLines('no newline at all', false), '')
})

test('decisionsLimit: 1 to DECISIONS_MAX, DECISIONS_LIMIT when missing or not a number', () => {
  assert.deepEqual([decisionsLimit(undefined), decisionsLimit('9'), decisionsLimit(0), decisionsLimit(10_000), decisionsLimit(12.4)], [DECISIONS_LIMIT, DECISIONS_LIMIT, 1, DECISIONS_MAX, 12])
})
