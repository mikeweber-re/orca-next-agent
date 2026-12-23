import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

import { answerAction, AUTO_PRESS_GUARD_MS, DUPLICATE_PRESS_MS, isDuplicatePress, pressRacedAuto, nodeJumpLog, ROTATE_BYTES, waitEnding, type JumpRecord, type WaitEnd } from './jumplog'
import type { Waiting } from './queue'

const jump = (to: string): JumpRecord => ({ ts: 1, source: 'key', event: 'jump', from: null, to, queue: 1 })

test('a press inside 400 ms of the last one is a duplicate, from any source; later ones are not', () => {
  assert.equal(DUPLICATE_PRESS_MS, 400)
  assert.equal(isDuplicatePress(null, 1_000), false)
  assert.equal(isDuplicatePress({ at: 1_000, source: 'key' }, 1_180), true)
  assert.equal(isDuplicatePress({ at: 1_000, source: 'palette' }, 1_399), true)
  assert.equal(isDuplicatePress({ at: 1_000, source: 'key' }, 1_400), false)
  // A clock that went back is not a duplicate.
  assert.equal(isDuplicatePress({ at: 1_000, source: 'key' }, 900), false)
  assert.equal(isDuplicatePress({ at: 1_000, source: 'key' }, 1_001, 0), false)
})

test('a press races an auto jump that landed under 1 s before it, or after it started', () => {
  assert.equal(AUTO_PRESS_GUARD_MS, 1_000)
  assert.equal(pressRacedAuto(null, 5_000), false)
  assert.equal(pressRacedAuto({ at: 5_000, source: 'auto' }, 5_196), true)
  assert.equal(pressRacedAuto({ at: 5_000, source: 'idle' }, 5_999), true)
  assert.equal(pressRacedAuto({ at: 5_000, source: 'auto' }, 6_000), false)
  // The auto jump landed while the press was still reading the line.
  assert.equal(pressRacedAuto({ at: 5_050, source: 'auto' }, 5_000), true)
})

const pane = (extra: Partial<Waiting> = {}): Waiting => ({ paneKey: 'p', workspaceId: 'w', terminalId: 'term_a', title: 'a', state: 'waiting', since: 1_000, ...extra })
const remote = { hostId: 'runtime:box', worktreeId: 'r::/x', tabId: 't', leafId: null }

test('how a wait ended: as the Resolved list says, a move to another wait, or unknown', () => {
  const end = (extra: Partial<WaitEnd> = {}) => waitEnding({ pane: pane(), next: undefined, because: undefined, formCancelled: false, answered: undefined, focused: false, ...extra }, 10_000)
  assert.equal(end(), 'self')
  assert.equal(end({ focused: true }), 'terminal')
  assert.equal(end({ because: 'closed' }), 'closed')
  assert.equal(end({ answered: { kind: 'approved', at: 9_000 } }), 'approved')
  assert.equal(end({ answered: { kind: 'rule-approved', at: 9_000 } }), 'rule-approved')
  assert.equal(end({ formCancelled: true, focused: true }), 'auto-form')
  // An answer to an earlier wait of the same pane says nothing about this one.
  assert.equal(end({ answered: { kind: 'approved', at: 900 } }), 'self')
  assert.equal(end({ next: pane({ state: 'blocked' }) }), 'state-changed')
  assert.equal(end({ pane: pane({ state: 'done' }), next: pane() }), 'state-changed')
  // Asking, then a finished turn: the request was settled.
  assert.equal(end({ next: pane({ state: 'done' }), focused: true }), 'terminal')
})

test('how a wait ended is unknown when nothing says: no longer counted, or a paired pane the panel did not answer', () => {
  const end = (extra: Partial<WaitEnd>) => waitEnding({ pane: pane(), next: undefined, because: undefined, formCancelled: false, answered: undefined, focused: false, ...extra }, 10_000)
  assert.equal(end({ because: 'dropped' }), 'unknown')
  assert.equal(end({ because: 'dropped', focused: true }), 'unknown')
  assert.equal(end({ pane: pane({ remote }) }), 'unknown')
  // Its host's clock may run ahead, so the times are not compared.
  assert.equal(end({ pane: pane({ remote, since: 12_000 }), answered: { kind: 'replied', at: 9_000 } }), 'replied')
})

test('answers are named by their button', () => {
  assert.deepEqual([answerAction('approved'), answerAction('denied'), answerAction('replied'), answerAction(undefined)], ['approve', 'deny', 'reply', 'answer'])
})

test('the file log appends one JSON line per record and rolls over to .1 at 1 MB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jumplog-'))
  try {
    const log = nodeJumpLog(join(dir, 'sub'))
    assert.equal(log.append(jump('a')), null)
    assert.equal(log.append(jump('b')), null)
    const path = join(dir, 'sub', 'jumps.jsonl')
    assert.equal(log.describe, path)
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as JumpRecord)
    assert.deepEqual(lines.map((l) => l.to), ['a', 'b'])
    writeFileSync(path, 'x'.repeat(ROTATE_BYTES))
    assert.equal(log.append(jump('c')), null)
    assert.equal(readFileSync(`${path}.1`, 'utf8').length, ROTATE_BYTES)
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), jump('c'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a log that cannot be written answers the error instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jumplog-'))
  try {
    // A file where the folder should be.
    writeFileSync(join(dir, 'taken'), '')
    const error = nodeJumpLog(join(dir, 'taken')).append(jump('a'))
    assert.ok(typeof error === 'string' && error.length > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
