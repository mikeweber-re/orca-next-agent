import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'

import * as main from './worker'
import { applyEvent, keepCounted, keepLive, pickNext, seed, type Queue, type StatusEvent } from './queue'

const ev = (paneKey: string, state: StatusEvent['state'], at: number, extra: Partial<StatusEvent> = {}): StatusEvent => ({
  workspaceId: `ws-${paneKey}`,
  paneKey,
  state,
  receivedAt: at,
  ...extra
})

const build = (events: StatusEvent[], includeDone = true): Queue =>
  events.reduce<Queue>((q, e) => applyEvent(q, e, includeDone), new Map())

test('blocked and waiting share the front, oldest first, then done, and presses cycle', () => {
  const q = build([ev('a', 'waiting', 10), ev('b', 'done', 5), ev('c', 'blocked', 30), ev('d', 'waiting', 20)])
  assert.equal(pickNext(q, null)?.paneKey, 'a')
  assert.equal(pickNext(q, 'a')?.paneKey, 'd')
  assert.equal(pickNext(q, 'd')?.paneKey, 'c')
  assert.equal(pickNext(q, 'c')?.paneKey, 'b')
  assert.equal(pickNext(q, 'b')?.paneKey, 'a')
})

test('working removes a pane, and done is skipped when turned off', () => {
  const q = build([ev('a', 'waiting', 1), ev('a', 'working', 2), ev('b', 'done', 3)], false)
  assert.equal(q.size, 0)
})

test('turning done off later drops the done entries already queued', () => {
  const q = build([ev('a', 'waiting', 1), ev('b', 'done', 2)])
  assert.deepEqual([...keepCounted(q, false).keys()], ['a'])
})

test('mainAgent decides over a subagent event', () => {
  const q = build([ev('a', 'done', 5, { mainAgent: { state: 'working', stateStartedAt: 1 } })])
  assert.equal(q.size, 0)
})

test('a pane still working after its main turn ended is not waiting', () => {
  const q = build([ev('a', 'working', 5, { mainAgent: { state: 'done', stateStartedAt: 1 } })])
  assert.equal(q.size, 0)
  const r = build([ev('b', 'blocked', 5, { mainAgent: { state: 'working', stateStartedAt: 1 } })])
  assert.equal(r.size, 0)
})

test('panes whose terminal is gone are dropped only in the workspace checked', () => {
  const q = build([
    ev('a', 'waiting', 1, { workspaceId: 'w', terminalId: 'term_a' }),
    ev('b', 'waiting', 2, { workspaceId: 'w', terminalId: 'term_b' }),
    ev('c', 'waiting', 3, { workspaceId: 'w' }),
    ev('d', 'waiting', 4, { workspaceId: 'other', terminalId: 'term_d' })
  ])
  assert.deepEqual([...keepLive(q, 'w', new Set(['term_b'])).keys()], ['term_b', 'c', 'term_d'])
})

test('a repeated state keeps its place in line', () => {
  const q = build([ev('a', 'waiting', 10), ev('b', 'waiting', 20), ev('a', 'waiting', 30)])
  assert.equal(pickNext(q, null)?.paneKey, 'a')
})

test('seeded agents join the line; a later event for the same terminal replaces the seed', () => {
  const seeded = seed(
    new Map(),
    'w',
    [
      { terminalId: 'term_x', title: 'x', state: 'waiting', stateStartedAt: 5 },
      { terminalId: 'term_y', title: 'y', state: 'working', stateStartedAt: 1 },
      { terminalId: null, title: 'z', state: 'blocked', stateStartedAt: 1 }
    ],
    false
  )
  assert.deepEqual([...seeded.keys()], ['term_x'])
  const after = applyEvent(seeded, ev('pane-x', 'working', 9, { terminalId: 'term_x' }), false)
  assert.equal(after.size, 0)
})

const liveHost = () =>
  mockHost({
    results: {
      'workspace.list': {
        workspaces: [{ id: 'w', kind: 'worktree', name: 'w', path: '/w', branch: 'b', hostId: 'local', status: { state: 'permission', unread: false, terminalCount: 2, lastActivityAt: null } }],
        truncated: false
      },
      'agents.list': { agents: [{ terminalId: 'term_old', title: 'old', agent: 'claude', state: 'waiting', stateStartedAt: 1 }] },
      'terminal.list': { terminals: [{ id: 'term_old' }, { id: 'term_live' }], truncated: false },
      'terminal.focus': { focused: true },
      'workspace.open': { opened: true }
    }
  })

test('the worker seeds waiting agents, prunes a closed terminal, and focuses oldest first', async () => {
  const worker = await mountWorker(main, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 2 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'gone', terminalId: 'term_gone', title: 'gone', state: 'blocked', receivedAt: 3 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term_old' }, { terminalId: 'term_live' }, { terminalId: 'term_old' }])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('the command opens the workspace when focus fails or there is no terminal id', async () => {
  const host = mockHost({
    results: {
      'workspace.list': () => {
        throw hostError('unavailable', 'no desktop')
      },
      'terminal.list': { terminals: [{ id: 'term_a' }], truncated: false },
      'terminal.focus': () => {
        throw hostError('unavailable', 'no desktop')
      },
      'workspace.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  await worker.emit('agent.status.changed', { workspaceId: 'ws-1', paneKey: 'tab:leaf', title: 'REN-1', state: 'blocked', receivedAt: 1 })
  assert.equal(await worker.command('next'), 'Opened the workspace for REN-1 (blocked); pane focus was not available')
  await worker.emit('agent.status.changed', { workspaceId: 'ws-1', paneKey: 'tab:leaf', terminalId: 'term_a', title: 'REN-1', state: 'blocked', receivedAt: 2 })
  assert.equal(await worker.command('next'), 'Opened the workspace for REN-1 (blocked); pane focus was not available')
  assert.deepEqual(worker.host.callsOf('workspace.open').at(-1), { workspaceId: 'ws-1' })
  assert.ok(worker.host.callsOf('statusBar.update').length >= 2)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})
