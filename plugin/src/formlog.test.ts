import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

import { DEFAULT_AUTO_FORM } from './autoform'
import { DEFAULT_FORM_LOG_PATH, expandHome, firstEnableText, FORM_LOG_ROTATE_BYTES, logQuestions, memoryFormLog, nodeFormLog, rawQuestions, readTail, type FormLogRecord } from './formlog'

const record = (why: string): FormLogRecord => ({
  ts: 1,
  workspace: 'PROJ-1',
  agent: 'claude',
  terminal: 'term_1',
  tool_use_id: 'call-1',
  questions: [{ header: 'Model', text: 'Which model?', options: ['Opus (Recommended)', 'Sonnet'], pick: 'Opus (Recommended)' }],
  decision: 'answered',
  why,
  waitedMs: 300_000,
  path: 'cancel-message'
})

test('defaults: log on, at ~/.orca-next-agent/auto-form.jsonl, delay 5 minutes', () => {
  assert.deepEqual(DEFAULT_AUTO_FORM.log, { enabled: true, path: DEFAULT_FORM_LOG_PATH })
  assert.equal(DEFAULT_FORM_LOG_PATH, '~/.orca-next-agent/auto-form.jsonl')
  assert.equal(DEFAULT_AUTO_FORM.delayMinutes, 5)
  assert.equal(expandHome('~/x/y.jsonl', '/home/me'), '/home/me/x/y.jsonl')
  assert.equal(expandHome('/abs/y.jsonl', '/home/me'), '/abs/y.jsonl')
})

test('the file log writes one JSON line per record under ~, and rolls over to .1 at about 5 MB', () => {
  const home = mkdtempSync(join(tmpdir(), 'formlog-'))
  try {
    const log = nodeFormLog(home)
    assert.equal(log.append('~/sub/auto-form.jsonl', record('a')), null)
    assert.equal(log.append('~/sub/auto-form.jsonl', record('b')), null)
    const path = join(home, 'sub', 'auto-form.jsonl')
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l: string) => JSON.parse(l) as FormLogRecord)
    assert.deepEqual(lines.map((l) => l.why), ['a', 'b'])
    assert.deepEqual(Object.keys(lines[0]), ['ts', 'workspace', 'agent', 'terminal', 'tool_use_id', 'questions', 'decision', 'why', 'waitedMs', 'path'])
    assert.equal(FORM_LOG_ROTATE_BYTES, 5_000_000)
    writeFileSync(path, 'x'.repeat(FORM_LOG_ROTATE_BYTES))
    assert.equal(log.append('~/sub/auto-form.jsonl', record('c')), null)
    assert.ok(existsSync(`${path}.1`))
    assert.equal(statSync(`${path}.1`).size, FORM_LOG_ROTATE_BYTES)
    assert.equal(JSON.parse(readFileSync(path, 'utf8').trim()).why, 'c')
    // A path it can't write answers the error and never throws.
    writeFileSync(join(home, 'file'), '')
    assert.equal(typeof log.append(join(home, 'file', 'under-a-file.jsonl'), record('d')), 'string')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('read: the whole lines at the end of the file (a cut first line dropped); null with no file; the memory log reads its own lines', () => {
  const home = mkdtempSync(join(tmpdir(), 'formlog-'))
  try {
    const log = nodeFormLog(home)
    assert.equal(log.read('~/none.jsonl'), null)
    log.append('~/f.jsonl', record('a'))
    log.append('~/f.jsonl', record('b'))
    const all = log.read('~/f.jsonl') ?? ''
    assert.deepEqual(all.trim().split('\n').map((l) => (JSON.parse(l) as FormLogRecord).why), ['a', 'b'])
    const second = JSON.stringify(record('b')).length + 1
    assert.equal(readTail(join(home, 'f.jsonl'), second + 5), `${JSON.stringify(record('b'))}\n`)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
  const memory = memoryFormLog()
  assert.equal(memory.log.read('~/x'), null)
  memory.log.append('~/x', record('m'))
  assert.equal(memory.log.read('~/x'), `${JSON.stringify(record('m'))}\n`)
})

test('questions for the log, from a parsed form or a raw input it could not parse', () => {
  const q = { question: 'Which?', header: 'H', options: [{ label: 'A (Recommended)', description: '', preview: '' }, { label: 'B', description: '', preview: '' }] }
  assert.deepEqual(logQuestions([q], ['A (Recommended)']), [{ header: 'H', text: 'Which?', options: ['A (Recommended)', 'B'], pick: 'A (Recommended)' }])
  assert.deepEqual(logQuestions([q]), [{ header: 'H', text: 'Which?', options: ['A (Recommended)', 'B'], pick: null }])
  assert.deepEqual(rawQuestions({ questions: [{ question: 'Q', options: [{ label: 'x' }, 'y'], multiSelect: true }, 7] }), [
    { header: '', text: 'Q', options: ['x', 'y'], pick: null },
    { header: '', text: '', options: [], pick: null }
  ])
  assert.deepEqual(rawQuestions(null), [])
})

test('the first-enable note names the file, how to turn logs off, and how to move them', () => {
  const { title, body } = firstEnableText('~/logs/af.jsonl')
  assert.equal(title, 'Auto-form decision logs are on')
  assert.ok(body.includes('~/logs/af.jsonl'))
  assert.ok(body.includes('autoForm.log.enabled to false'))
  assert.ok(body.includes('autoForm.log.path'))
  assert.ok(body.includes('~/.orca-next-agent/config.json'))
})
