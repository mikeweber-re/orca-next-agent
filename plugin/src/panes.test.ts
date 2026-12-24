import { assert, test } from 'orca/testing'
import { keepListedAgents, mergePaneState, remotePaneStates, toPaneLists, type PaneState } from './panes'
import type { RuntimeAgent } from './queue'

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

test('kindOf names the agent of a pane whose state does not; the state wins when both do', () => {
  const lists = toPaneLists(states, new Set(['t_inline']), undefined, undefined, (key) => (key === 't_done' || key === 't_work1' ? 'antigravity' : undefined))
  assert.deepEqual([...lists.working, ...lists.idle].map((r) => [r.key, r.agent]), [['t_work1', 'claude'], ['t_work2', 'codex'], ['t_done', 'antigravity']])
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

const far = (paneKey: string, state: RuntimeAgent['state'], updatedAt: number, extra: Partial<RuntimeAgent> = {}): RuntimeAgent => ({ paneKey, worktreeId: 'repo::/srv/ops', state, updatedAt, ...extra })

test('a poll of a paired host as pane states: the start time holds while the state does; no title falls back to the pane key', () => {
  const first = remotePaneStates('runtime:x', [far('t:l', 'working', 10, { title: null, workspace: 'master', repo: 'ops' })])
  const second = remotePaneStates('runtime:x', [far('t:l', 'working', 30, { title: 'story' })], first)
  assert.equal(second.get('runtime:x|t:l')?.since, 10)
  assert.equal(remotePaneStates('runtime:x', [far('t:l', 'done', 40)], second).get('runtime:x|t:l')?.since, 40)
  assert.deepEqual(toPaneLists(first, new Set()).working, [{ key: 'runtime:x|t:l', title: 't:l', state: 'working', since: 10, workspace: 'master', host: 'runtime:x' }])
  // Orca's own name for the workspace wins over the host's.
  assert.equal(toPaneLists(first, new Set(), (id) => (id === 'repo::/srv/ops' ? 'Ops' : undefined)).working[0]?.workspace, 'Ops')
  assert.deepEqual(toPaneLists(remotePaneStates('runtime:x', [far('t:l', 'done', 1)]), new Set(['runtime:x|t:l'])).idle, [])
})

test('keepListedAgents: drops a workspace\'s panes Orca lists no agent for; keeps other workspaces, fresh panes, and all when a listed agent has no terminal', () => {
  const states = new Map<string, PaneState>([
    ['term_a', { state: 'done', workspaceId: 'w', since: 10 }],
    ['term_ended', { state: 'done', workspaceId: 'w', since: 20 }],
    ['term_fresh', { state: 'working', workspaceId: 'w', since: 90 }],
    ['term_other', { state: 'done', workspaceId: 'other', since: 5 }]
  ])
  assert.deepEqual([...keepListedAgents(states, 'w', [{ terminalId: 'term_a' }], 50).keys()], ['term_a', 'term_fresh', 'term_other'])
  assert.equal(keepListedAgents(states, 'w', [{ terminalId: 'term_a' }, { terminalId: null }], 50), states)
})
