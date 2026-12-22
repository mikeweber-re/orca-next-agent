import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'
import { memoryConfigFiles } from './config-files'
import { formatWait, noticeText, planNotify, type NotifyInput } from './notify'
import type { Queue, Waiting } from './queue'
import type { RemoteHosts } from './reveal'
import { makeWorker, type Schedule } from './worker'

const MIN = 60_000

const pane = (key: string, since: number, extra: Partial<Waiting> = {}): Waiting => ({
  paneKey: key,
  workspaceId: 'raw-w',
  workspaceListId: 'w',
  terminalId: key,
  title: key,
  state: 'waiting',
  since,
  ...extra
})

const line = (...panes: Waiting[]): Queue => new Map(panes.map((p) => [p.terminalId ?? p.paneKey, p]))

const input = (extra: Partial<NotifyInput> = {}): NotifyInput => ({
  settings: DEFAULT_CONFIG.notify,
  queue: new Map(),
  previousCount: 0,
  notified: new Set(),
  now: 0,
  ...extra
})

// Pure rules

test('a pane is due once it has waited afterMinutes; the timer is set for the next one', () => {
  const queue = line(pane('a', 0), pane('b', 4 * MIN))
  const early = planNotify(input({ queue, previousCount: 2, now: 9 * MIN }))
  assert.deepEqual(early.due, [])
  assert.equal(early.nextInMs, 1 * MIN)
  const due = planNotify(input({ queue, previousCount: 2, now: 10 * MIN }))
  assert.deepEqual(due.due.map((d) => d.pane.paneKey), ['a'])
  assert.deepEqual([...due.notified], ['a'])
  assert.equal(due.nextInMs, 4 * MIN)
})

test('the same wait is not notified twice; leaving the line and coming back starts a new wait', () => {
  const queue = line(pane('a', 0))
  const again = planNotify(input({ queue, previousCount: 1, notified: new Set(['a']), now: 30 * MIN }))
  assert.deepEqual(again.due, [])
  assert.equal(again.nextInMs, null)
  // A state change inside the line keeps the wait.
  const blocked = planNotify(input({ queue: line(pane('a', 29 * MIN, { state: 'blocked' })), previousCount: 1, notified: new Set(['a']), now: 50 * MIN }))
  assert.deepEqual(blocked.due, [])
  // Gone: forgotten. Back: a new wait, due afterMinutes from its new start.
  const gone = planNotify(input({ queue: new Map(), previousCount: 1, notified: new Set(['a']), now: 31 * MIN }))
  assert.deepEqual([...gone.notified], [])
  const back = planNotify(input({ queue: line(pane('a', 32 * MIN)), notified: gone.notified, now: 42 * MIN }))
  assert.deepEqual(back.due.map((d) => d.pane.paneKey), ['a'])
})

test('onFirst notifies when the line goes from empty to one agent, only then', () => {
  const settings = { ...DEFAULT_CONFIG.notify, onFirst: true }
  const first = planNotify(input({ settings, queue: line(pane('a', 0)), now: 0 }))
  assert.deepEqual(first.due.map((d) => [d.pane.paneKey, d.first]), [['a', true]])
  // Not counted as the long-wait notice: that one still comes.
  assert.deepEqual([...first.notified], [])
  assert.deepEqual(planNotify(input({ settings, queue: line(pane('a', 0)), previousCount: 1 })).due, [])
  assert.deepEqual(planNotify(input({ settings, queue: line(pane('a', 0), pane('b', 0)) })).due, [])
  assert.deepEqual(planNotify(input({ queue: line(pane('a', 0)) })).due, [])
})

test('turned off: nothing is due and no timer, but panes that left are still forgotten', () => {
  const settings = { ...DEFAULT_CONFIG.notify, enabled: false, onFirst: true }
  const plan = planNotify(input({ settings, queue: line(pane('a', 0)), notified: new Set(['a', 'gone']), now: 60 * MIN }))
  assert.deepEqual(plan, { due: [], notified: new Set(['a']), nextInMs: null })
})

test('the text names the agent, its state, how long and where', () => {
  assert.deepEqual(noticeText(pane('PROJ-1', 0, { state: 'blocked' }), false, 'na-t03', 12 * MIN + 5_000), {
    title: 'PROJ-1 is blocked',
    body: 'Waiting for you for 12 min in na-t03'
  })
  assert.equal(noticeText(pane('a', 0), true, 'w', 0).body, 'Now waiting for you in w')
  assert.equal(formatWait(65 * MIN), '1 h 5 min')
  assert.equal(formatWait(120 * MIN), '2 h')
})

// The worker, with a fake clock and timers fired by hand

const noPairedHosts: RemoteHosts = {
  listHosts: async () => [],
  listSavedHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'no paired hosts' }),
  readTail: async () => null
}

/** Status events need a positive time. */
const T0 = 1_000_000

const settle = () => new Promise((r) => setTimeout(r, 30))

const setup = (configText?: string) => {
  const clock = { now: T0 }
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const schedule: Schedule = (fn, ms) => {
    const t = { fn, ms, live: true }
    timers.push(t)
    return () => {
      t.live = false
    }
  }
  const live = () => timers.filter((t) => t.live)
  const file = memoryConfigFiles(configText)
  const worker = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => clock.now,
    schedule,
    configFiles: file.files
  })
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [{ id: 'w', kind: 'worktree', name: 'na-t03', path: '/w', branch: 'b', hostId: 'local' }], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }], truncated: false },
      'notifications.show': { delivered: true }
    }
  })
  return { clock, live, host, main: { default: worker.activate, deactivate: worker.deactivate } }
}

const status = (worker: Awaited<ReturnType<typeof mountWorker>>, state: 'waiting' | 'working', at: number) =>
  worker.emit('agent.status.changed', { workspaceId: 'raw-w', workspaceListId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state, receivedAt: T0 + at })

test('the worker notifies once after afterMinutes, again for a new wait, and clears its timer on deactivate', async () => {
  const s = setup()
  const worker = await mountWorker(s.main, { host: s.host })
  await settle()
  await status(worker, 'waiting', 0)
  assert.deepEqual(worker.host.callsOf('notifications.show'), [])
  assert.deepEqual(s.live().map((t) => t.ms), [10 * MIN])

  s.clock.now = T0 + 10 * MIN
  s.live().forEach((t) => {
    t.live = false
    t.fn()
  })
  await settle()
  assert.deepEqual(worker.host.callsOf('notifications.show'), [{ title: 'a is waiting', body: 'Waiting for you for 10 min in na-t03' }])
  assert.deepEqual(s.live(), [])

  // Another event for the same wait sends nothing new.
  s.clock.now = T0 + 11 * MIN
  await status(worker, 'waiting', 11 * MIN)
  assert.equal(worker.host.callsOf('notifications.show').length, 1)

  // Leaves and comes back: a new wait with its own timer.
  await status(worker, 'working', 12 * MIN)
  s.clock.now = T0 + 13 * MIN
  await status(worker, 'waiting', 13 * MIN)
  assert.deepEqual(s.live().map((t) => t.ms), [10 * MIN])
  await worker.deactivate()
  assert.deepEqual(s.live(), [])
  assert.deepEqual(worker.host.refusals, [])
})

test('the worker sends nothing when notify.enabled is false, and the onFirst notice when it is on', async () => {
  const off = setup(JSON.stringify({ notify: { enabled: false, onFirst: true } }))
  const quiet = await mountWorker(off.main, { host: off.host })
  await settle()
  await status(quiet, 'waiting', 0)
  assert.deepEqual(off.live(), [])
  assert.deepEqual(quiet.host.callsOf('notifications.show'), [])
  await quiet.deactivate()

  const on = setup(JSON.stringify({ notify: { onFirst: true, afterMinutes: 2 } }))
  const worker = await mountWorker(on.main, { host: on.host })
  await settle()
  await status(worker, 'waiting', 0)
  assert.deepEqual(worker.host.callsOf('notifications.show'), [{ title: 'a is waiting', body: 'Now waiting for you in na-t03' }])
  assert.deepEqual(on.live().map((t) => t.ms), [2 * MIN])
  await worker.deactivate()
})

test('quiet hours: nothing is sent inside them and no pane is marked; the next check is when they end', () => {
  const queue = line(pane('a', 0))
  const quiet = planNotify(input({ queue, now: 20 * MIN, quietForMs: 5 * MIN }))
  assert.deepEqual([quiet.due.length, quiet.notified.size, quiet.nextInMs], [0, 0, 5 * MIN + 1])
  // Unset (the default): sent as before.
  assert.equal(planNotify(input({ queue, now: 20 * MIN })).due.length, 1)
  assert.equal(planNotify(input({ queue, now: 20 * MIN, quietForMs: null })).due.length, 1)
})

test('a session type can move the long-wait notice earlier or later per pane', () => {
  const queue = line(pane('fast', 0), pane('slow', 0))
  const after = (w: Waiting): number | null => (w.paneKey === 'fast' ? 2 * MIN : null)
  const plan = planNotify(input({ queue, now: 3 * MIN, afterMsOf: after }))
  assert.deepEqual(plan.due.map((d) => d.pane.paneKey), ['fast'])
  assert.equal(plan.nextInMs, 7 * MIN)
})
