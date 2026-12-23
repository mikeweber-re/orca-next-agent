import { assert, test } from 'orca/testing'

import { EVENTS_CAP, fromFormLog, fromJumpLog, fromPaneJump, fromResolved, fromRuleApproval, newResolved, pushEvent, type PanelEvent } from './events'
import type { ResolvedItem } from './feed'
import type { FormLogRecord } from './formlog'

const form = (decision: FormLogRecord['decision'], extra: Partial<FormLogRecord> = {}): FormLogRecord => ({
  ts: 5,
  workspace: 'PROJ-1',
  agent: 'claude',
  terminal: 'term_1',
  tool_use_id: 'call-1',
  questions: [{ header: 'Model', text: 'Which?', options: ['Opus (Recommended)', 'Sonnet'], pick: decision === 'answered' ? 'Opus (Recommended)' : null }],
  decision,
  why: 'deny word: push',
  waitedMs: 0,
  path: null,
  ...extra
})

const resolved = (how: ResolvedItem['how'], at = 1): ResolvedItem => ({ key: 'term_1', title: 'lead', since: 0, kind: 'permission', wants: 'Bash `git push`', local: true, how, at })

test('jump log lines: manual jumps name the source; auto and idle jumps are auto; ignored presses are no event', () => {
  assert.deepEqual(fromJumpLog({ ts: 1, source: 'key', event: 'jump', from: null, to: 'term_a', title: 'alpha', state: 'waiting', queue: 2 }), {
    ts: 1,
    kind: 'jump',
    text: 'Jumped to alpha (shortcut)',
    auto: false,
    key: 'term_a'
  })
  assert.deepEqual(fromJumpLog({ ts: 1, source: 'auto', event: 'jump', from: 'term_a', to: 'term_b', title: 'beta', queue: 1 })?.text, 'Auto jump to beta')
  assert.deepEqual(fromJumpLog({ ts: 1, source: 'idle', event: 'jump', from: null, to: 'term_b', title: 'beta', queue: 1 })?.kind, 'idle-jump')
  assert.equal(fromJumpLog({ ts: 1, source: 'idle', event: 'jump', from: null, to: 'term_b', queue: 1 })?.auto, true)
  assert.equal(fromJumpLog({ ts: 1, source: 'key', event: 'duplicate', from: null, to: null, queue: 1, afterMs: 10, previous: 'key' }), null)
  assert.equal(fromJumpLog({ ts: 1, event: 'wait', key: 'term_a', state: 'waiting', sessionType: 'other', waitedMs: 5, how: 'self' }), null)
  assert.equal(fromJumpLog({ ts: 1, event: 'action', name: 'enter' }), null)
})

test('toggles: the switch, on or off, and the source; the kill switch cascade is auto', () => {
  assert.deepEqual(fromJumpLog({ ts: 2, event: 'toggle', feature: 'auto-jump', on: true, source: 'key' }), { ts: 2, kind: 'toggle', text: 'Auto jump on (shortcut)', auto: false })
  assert.deepEqual(fromJumpLog({ ts: 2, event: 'toggle', feature: 'idle-pickup', on: false, source: 'auto-off' }), { ts: 2, kind: 'toggle', text: 'Idle pickup off (auto jump turned off)', auto: true })
  assert.equal(fromJumpLog({ ts: 2, event: 'toggle', feature: 'pause-all', on: true, source: 'settings' })?.text, 'Pause all on (settings or panel)')
})

test('decision log lines: answered with the picks, left with why, cancelled; dry runs say so', () => {
  assert.deepEqual(fromFormLog(form('answered')), { ts: 5, kind: 'form-answered', text: 'Auto-form answered PROJ-1: Opus (Recommended)', auto: true, key: 'term_1' })
  assert.equal(fromFormLog(form('left-for-mike')).text, 'Auto-form left PROJ-1 for you: deny word: push')
  assert.equal(fromFormLog(form('cancelled-pending', { why: 'the pane went working', terminal: null })).text, 'Auto-form stopped waiting on PROJ-1: the pane went working')
  assert.equal(fromFormLog(form('cancelled-pending', { terminal: null })).key, undefined)
  assert.equal(fromFormLog(form('left-for-mike', { dryRun: true, workspace: null })).text, 'Dry run: Auto-form left claude for you: deny word: push')
})

test('rules and resolved requests: approve presses and deny refusals are rule events; auto-form and rule presses give no resolved event', () => {
  assert.deepEqual(fromRuleApproval(3, 'lead', 'Bash `npm test`', 'Yes', 'term_1'), { ts: 3, kind: 'rule', text: 'Approve rule pressed Yes for lead: Bash `npm test`', auto: true, key: 'term_1' })
  assert.equal(fromResolved(resolved('auto-form')), null)
  assert.equal(fromResolved(resolved('rule-approved')), null)
  assert.deepEqual(fromResolved(resolved('rule-denied')), { ts: 1, kind: 'rule', text: 'Deny rule refused lead: Bash `git push`', auto: true, key: 'term_1' })
  assert.deepEqual(fromResolved(resolved('terminal')), { ts: 1, kind: 'resolved', text: 'lead: answered in the terminal', auto: false, key: 'term_1' })
  assert.deepEqual(fromPaneJump(4, 'coder', 'term_w'), { ts: 4, kind: 'jump', text: 'Jumped to coder (Working or Idle list)', auto: false, key: 'term_w' })
})

test('newResolved: history items not seen before, oldest first', () => {
  const old = resolved('self', 1)
  const a = resolved('terminal', 2)
  const b = resolved('approved', 3)
  assert.deepEqual(newResolved([old], [b, a, old]), [a, b])
  assert.deepEqual(newResolved([b, a, old], [b, a]), [])
})

test('pushEvent: newest first, capped at EVENTS_CAP', () => {
  const event = (id: number): PanelEvent => ({ id, ts: id, kind: 'jump', text: `e${id}`, auto: false })
  const ring = Array.from({ length: EVENTS_CAP + 5 }, (_, i) => event(i + 1)).reduce((r: readonly PanelEvent[], e) => pushEvent(r, e), [])
  assert.equal(ring.length, EVENTS_CAP)
  assert.equal(ring[0]?.id, EVENTS_CAP + 5)
  assert.deepEqual(pushEvent([event(1)], event(2), 1).map((e) => e.id), [2])
})
