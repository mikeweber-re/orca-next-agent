import { assert, test } from 'orca/testing'

import { revealTarget, sameTitleTerminal } from './reveal'

test('revealTarget: an orphaned terminal is a failed reveal, whatever tab it names', () => {
  assert.deepEqual(revealTarget({ orphaned: true, worktreeId: 'wt', tabId: 'pty:p1', leafId: 'pty:p1' }), {
    ok: false,
    reason: 'the terminal is orphaned (its pane was closed)'
  })
})

test('revealTarget: a live terminal gives its worktree, tab and leaf; a disconnected one still reveals', () => {
  assert.deepEqual(revealTarget({ orphaned: false, worktreeId: 'wt', tabId: 't', leafId: 'l' }), { ok: true, target: { worktreeId: 'wt', tabId: 't', leafId: 'l' } })
  assert.deepEqual(revealTarget({ worktreeId: 'wt', tabId: 't' }), { ok: true, target: { worktreeId: 'wt', tabId: 't', leafId: null } })
})

test('revealTarget: no workspace or tab is a failed reveal', () => {
  assert.deepEqual(revealTarget({ tabId: 't' }), { ok: false, reason: 'terminal.show gave no workspace or tab' })
  assert.deepEqual(revealTarget({ worktreeId: 'wt', tabId: null }), { ok: false, reason: 'terminal.show gave no workspace or tab' })
})

test('sameTitleTerminal: exactly one other terminal with the title, trimmed', () => {
  const terminals = [{ id: 'a', title: 'PROJ-1' }, { id: 'b', title: ' PROJ-1 ' }, { id: 'c', title: 'other' }, { id: 'd' }]
  assert.equal(sameTitleTerminal(terminals, 'PROJ-1', 'a'), 'b')
})

test('sameTitleTerminal: none, several, or no title gives null', () => {
  assert.equal(sameTitleTerminal([{ id: 'a', title: 'x' }], 'x', 'a'), null)
  assert.equal(sameTitleTerminal([{ id: 'a', title: 'x' }, { id: 'b', title: 'x' }, { id: 'c', title: 'x' }], 'x', 'a'), null)
  assert.equal(sameTitleTerminal([{ id: 'b', title: 'x' }], null, 'a'), null)
  assert.equal(sameTitleTerminal([{ id: 'b', title: '' }], '  ', 'a'), null)
})
