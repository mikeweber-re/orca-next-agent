import { assert, mockHost, mountWorker, test } from 'orca/testing'

import * as main from './worker'
import { applyEvent, keepLive, pickNext, type Queue, type StatusEvent } from './queue'

const ev = (paneKey: string, state: StatusEvent['state'], at: number, extra: Partial<StatusEvent> = {}): StatusEvent => ({
  workspaceId: `ws-${paneKey}`,
  paneKey,
  state,
  receivedAt: at,
  ...extra
})

const build = (events: StatusEvent[], includeDone = true): Queue =>
  events.reduce<Queue>((q, e) => applyEvent(q, e, includeDone), new Map())

test('blocked goes first, then oldest waiting, then done, and presses cycle', () => {
  const q = build([ev('a', 'waiting', 10), ev('b', 'done', 5), ev('c', 'blocked', 30), ev('d', 'waiting', 20)])
  assert.equal(pickNext(q, null)?.paneKey, 'c')
  assert.equal(pickNext(q, 'c')?.paneKey, 'a')
  assert.equal(pickNext(q, 'a')?.paneKey, 'd')
  assert.equal(pickNext(q, 'd')?.paneKey, 'b')
  assert.equal(pickNext(q, 'b')?.paneKey, 'c')
})

test('working removes a pane, and done is skipped when turned off', () => {
  const q = build([ev('a', 'waiting', 1), ev('a', 'working', 2), ev('b', 'done', 3)], false)
  assert.equal(q.size, 0)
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

test('panes whose terminal is gone are dropped; panes without a terminal id stay', () => {
  const q = build([ev('a', 'waiting', 1, { terminalId: 'term_a' }), ev('b', 'waiting', 2, { terminalId: 'term_b' }), ev('c', 'waiting', 3)])
  assert.deepEqual([...keepLive(q, new Set(['term_b'])).keys()], ['b', 'c'])
})

test('a repeated state keeps its place in line', () => {
  const q = build([ev('a', 'waiting', 10), ev('b', 'waiting', 20), ev('a', 'waiting', 30)])
  assert.equal(pickNext(q, null)?.paneKey, 'a')
})

main.deps.listTerminals = async () => new Set(['term_live'])
const switched: string[] = []
main.deps.switchPane = async (_cli, terminalId) => {
  switched.push(terminalId)
  return { ok: true, out: '{}' }
}

test('done is off by default, a gone terminal is pruned, and the live pane is focused', async () => {
  const worker = await mountWorker(main, { host: mockHost({ results: { 'workspace.open': { opened: true } } }) })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 1 })
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'gone', terminalId: 'term_gone', title: 'gone', state: 'blocked', receivedAt: 2 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 3 })
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  assert.deepEqual(switched, ['term_live'])
  await worker.deactivate()
})

test('the command falls back to opening the workspace when there is no terminal id', async () => {
  const worker = await mountWorker(main, { host: mockHost({ results: { 'workspace.open': { opened: true } } }) })
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  await worker.emit('agent.status.changed', {
    workspaceId: 'ws-1',
    paneKey: 'tab:leaf',
    title: 'REN-1',
    state: 'blocked',
    receivedAt: 1
  })
  assert.equal(
    await worker.command('next'),
    'Opened the workspace for REN-1 (blocked); pane focus was not available'
  )
  assert.deepEqual(worker.host.callsOf('workspace.open').at(-1), { workspaceId: 'ws-1' })
  assert.ok(worker.host.callsOf('statusBar.update').length >= 2)
  await worker.deactivate()
})
