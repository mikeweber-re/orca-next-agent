import { assert, test } from 'orca/testing'

import { learnAgents, type Waiting } from './queue'
import { dropSession, expire, isResumable, orderedStalled, stallPruned, toStalled } from './stalled'

const pane = (terminalId: string, extra: Partial<Waiting> = {}): Waiting => ({
  paneKey: `p-${terminalId}`,
  workspaceId: 'event-ws',
  workspaceListId: 'w',
  terminalId,
  title: terminalId,
  state: 'waiting',
  since: 1,
  sessionId: `sess-${terminalId}`,
  agent: 'claude',
  ...extra
})

test('a pruned pane with a session becomes stalled in its workspace.list workspace', () => {
  assert.deepEqual(toStalled(pane('t1'), 100), { key: 't1', title: 't1', workspaceId: 'w', sessionId: 'sess-t1', agent: 'claude', lostAt: 100 })
})

test('an unknown or unsupported agent kind is kept without Resume; no session, workspace, or a paired host: dropped', () => {
  assert.equal(toStalled(pane('t1', { agent: undefined }), 1)?.agent, null)
  assert.equal(toStalled(pane('t1', { agent: 'aider' }), 1)?.agent, null)
  assert.equal(toStalled(pane('t1', { sessionId: undefined }), 1), null)
  assert.equal(toStalled(pane('t1', { workspaceId: null, workspaceListId: undefined }), 1), null)
  assert.equal(toStalled(pane('t1', { remote: { hostId: 'h', worktreeId: 'x', tabId: 't', leafId: null } }), 1), null)
  assert.equal(toStalled(pane('t1', { workspaceListId: undefined }), 1)?.workspaceId, 'event-ws')
  assert.ok(isResumable('codex'))
  assert.ok(!isResumable(null))
})

test('stallPruned keeps one entry per session, newest loss first, and skips what cannot resume', () => {
  const first = stallPruned(new Map(), [pane('t1'), pane('t2', { sessionId: undefined })], 10)
  assert.deepEqual([...first.keys()], ['t1'])
  // The same session lost again from a new terminal replaces the old entry.
  const again = stallPruned(first, [pane('t3', { sessionId: 'sess-t1' }), pane('t4')], 20)
  assert.deepEqual([...again.keys()].sort(), ['t3', 't4'])
  assert.deepEqual(orderedStalled(stallPruned(again, [pane('t5')], 30)).map((s) => s.key), ['t5', 't3', 't4'])
})

test('entries expire after keepMinutes, and a running session drops out', () => {
  const map = stallPruned(new Map(), [pane('t1')], 0)
  assert.equal(expire(map, 59 * 60_000, 60).size, 1)
  assert.equal(expire(map, 60 * 60_000, 60).size, 0)
  assert.equal(dropSession(map, 'sess-t1').size, 0)
  assert.equal(dropSession(map, 'other').size, 1)
})

test('learnAgents fills the kind and session agents.list gives, and keeps what the pane already had', () => {
  const q = new Map([
    ['t1', pane('t1', { agent: undefined, sessionId: undefined })],
    ['t2', pane('t2', { agent: 'codex' })]
  ])
  const listed = [
    { terminalId: 't1', title: null, state: 'waiting' as const, stateStartedAt: 1, agent: 'gemini', sessionId: 's1' },
    { terminalId: 't2', title: null, state: 'waiting' as const, stateStartedAt: 1, agent: 'claude', sessionId: 's2' }
  ]
  const out = learnAgents(q, listed)
  assert.equal(out.get('t1')?.agent, 'gemini')
  assert.equal(out.get('t1')?.sessionId, 's1')
  assert.equal(out.get('t2')?.agent, 'codex')
  assert.equal(out.get('t2')?.sessionId, 'sess-t2')
})
