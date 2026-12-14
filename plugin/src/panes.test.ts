import { assert, test } from 'orca/testing'
import { mergePaneState, toPaneLists, type PaneState } from './panes'

const states = new Map<string, PaneState>([
  ['t_work2', { state: 'working', workspaceId: 'ev-w', title: 'later', since: 20, agent: 'codex' }],
  ['t_work1', { state: 'working', workspaceId: 'ev-w', title: 'sooner', since: 10, agent: 'claude' }],
  ['t_done', { state: 'done', workspaceId: null, since: 5 }],
  ['t_inline', { state: 'done', workspaceId: null, title: 'in line', since: 1 }],
  ['t_wait', { state: 'waiting', workspaceId: null, title: 'asks', since: 2 }]
])

test('working panes come first, oldest first; idle is done and not in line; waiting is left out', () => {
  const lists = toPaneLists(states, new Set(['t_inline']), (id) => (id === 'ev-w' ? 'PROJ-1' : undefined))
  assert.deepEqual(lists.working, [
    { key: 't_work1', title: 'sooner', state: 'working', since: 10, agent: 'claude', workspace: 'PROJ-1' },
    { key: 't_work2', title: 'later', state: 'working', since: 20, agent: 'codex', workspace: 'PROJ-1' }
  ])
  assert.deepEqual(lists.idle, [{ key: 't_done', title: 't_done', state: 'idle', since: 5 }])
})

test('a later event without a title or agent keeps the ones known; since resets on a new state', () => {
  const before: PaneState = { state: 'working', workspaceId: 'w', title: 'kept', agent: 'claude', since: 1 }
  assert.deepEqual(mergePaneState(before, { state: 'working', workspaceId: 'w' }), { ...before })
  assert.deepEqual(mergePaneState(before, { state: 'done', workspaceId: 'w', since: 9 }), {
    state: 'done',
    workspaceId: 'w',
    title: 'kept',
    agent: 'claude',
    since: 9
  })
  assert.deepEqual(mergePaneState(before, { state: 'done', workspaceId: 'w' }), { state: 'done', workspaceId: 'w', title: 'kept', agent: 'claude' })
})
