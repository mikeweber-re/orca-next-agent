import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { memoryConfigFiles } from './config-files'
import { parseConfig, DEFAULT_CONFIG } from './config'
import { groupRows } from './grouping'
import { askKind, nextLateMs, placeIn } from './order'
import { rememberCall, type PendingCalls } from './pending'
import type { PanelLine } from './protocol'
import { ordered, pickNext, type PriorityOf, type Queue, type RuntimeAgent, type Waiting } from './queue'
import { makeWorker, type Schedule } from './worker'

const MIN = 60_000
const NOW = 100 * MIN

const pane = (key: string, since: number, extra: Partial<Waiting> = {}): Waiting => ({
  paneKey: key,
  workspaceId: 'w',
  terminalId: key,
  title: key,
  state: 'waiting',
  since,
  ...extra
})
const line = (...panes: Waiting[]): Queue => new Map(panes.map((w) => [w.terminalId ?? w.paneKey, w]))
const call = (calls: PendingCalls, terminalId: string, tool: string): PendingCalls => rememberCall(calls, { terminalId, tool, input: { questions: [] } })
const calls = (tools: Readonly<Record<string, string>>): PendingCalls => Object.entries(tools).reduce((acc, [id, tool]) => call(acc, id, tool), new Map() as PendingCalls)

const input = { order: 'quick' as const, afterMinutes: 10, now: NOW }
const keys = (queue: Queue, pending: PendingCalls, pinned: readonly string[] = [], priority?: PriorityOf): string[] =>
  ordered(queue, new Set(pinned), priority, placeIn({ ...input, pending })).map((w) => w.paneKey)

const ago = (ms: number): number => NOW - ms

test('askKind: a pending form is a form, any other call a permission, no known call free text; paired hosts are free text', () => {
  const pending = calls({ f: 'AskUserQuestion', p: 'Bash', x: 'AskUserQuestionnaire' })
  assert.equal(askKind(pane('f', 1), pending), 'form')
  assert.equal(askKind(pane('p', 1, { state: 'blocked' }), pending), 'permission')
  assert.equal(askKind(pane('x', 1), pending), 'permission')
  assert.equal(askKind(pane('none', 1, { state: 'blocked' }), pending), 'text')
  assert.equal(askKind(pane('p', 1, { state: 'done' }), pending), 'done')
  assert.equal(askKind(pane('p', 1, { remote: { hostId: 'runtime:h', worktreeId: 'wt', tabId: 'p', leafId: null } }), pending), 'text')
  assert.equal(askKind(pane('p', 1, { terminalId: undefined }), pending), 'text')
  // A form with no readable input still counts.
  assert.equal(askKind(pane('f', 1), rememberCall(new Map(), { terminalId: 'f', tool: 'AskUserQuestion', input: null })), 'form')
})

test('quick first: permissions, forms, free text, finished turns; oldest first inside each', () => {
  const queue = line(
    pane('done', ago(9 * MIN), { state: 'done' }),
    pane('text', ago(8 * MIN)),
    pane('form', ago(7 * MIN)),
    pane('perm-new', ago(1 * MIN)),
    pane('perm-old', ago(2 * MIN), { state: 'blocked' })
  )
  const pending = calls({ form: 'AskUserQuestion', 'perm-new': 'Bash', 'perm-old': 'Edit' })
  assert.deepEqual(keys(queue, pending), ['perm-old', 'perm-new', 'form', 'text', 'done'])
  // Oldest first is the order from before the setting.
  const oldest = ordered(queue, new Set(), undefined, placeIn({ ...input, order: 'oldest', pending }))
  assert.deepEqual(oldest, ordered(queue))
  assert.deepEqual(oldest.map((w) => w.paneKey), ['text', 'form', 'perm-old', 'perm-new', 'done'])
})

test('quick first: a long wait goes ahead of the groups, not of a pin or a higher session type priority', () => {
  const queue = line(pane('late', ago(10 * MIN)), pane('perm', ago(MIN)), pane('oncall', ago(MIN)), pane('pin', ago(MIN)))
  const pending = calls({ perm: 'Bash' })
  const oncall: PriorityOf = (w) => (w.paneKey === 'oncall' ? 5 : 0)
  assert.deepEqual(keys(queue, pending, ['pin'], oncall), ['pin', 'oncall', 'late', 'perm'])
  assert.equal(pickNext(queue, null, new Set(), undefined, placeIn({ ...input, pending }))?.paneKey, 'late')
  // One ms short of the limit it is still free text.
  assert.equal(pickNext(line(pane('late', ago(10 * MIN - 1)), pane('perm', ago(MIN))), null, new Set(), undefined, placeIn({ ...input, pending }))?.paneKey, 'perm')
})

test('quick first: a finished turn never passes an agent that asks, however old it is', () => {
  const queue = line(pane('done', ago(90 * MIN), { state: 'done' }), pane('text', ago(MIN)))
  assert.deepEqual(keys(queue, new Map()), ['text', 'done'])
  assert.deepEqual(keys(queue, new Map(), [], (w) => (w.paneKey === 'done' ? 5 : 0)), ['text', 'done'])
})

test('nextLateMs: the next asking agent to cross the limit; null when none will, or with oldest first', () => {
  const queue = line(pane('late', ago(20 * MIN)), pane('b', ago(4 * MIN)), pane('c', ago(MIN)), pane('done', ago(9 * MIN), { state: 'done' }))
  assert.equal(nextLateMs(queue, input), 6 * MIN)
  assert.equal(nextLateMs(queue, { ...input, order: 'oldest' }), null)
  assert.equal(nextLateMs(line(pane('late', ago(20 * MIN))), input), null)
  assert.equal(nextLateMs(new Map(), input), null)
  // A Node timer longer than this would fire at once.
  assert.equal(nextLateMs(queue, { ...input, afterMinutes: 1e9 }), 2 ** 31 - 1)
})

test('groups follow the jump order with quick first, and their oldest agent otherwise', () => {
  const rows = [
    { key: 'perm', title: 'perm', state: 'blocked' as const, since: 50, workspace: 'web' },
    { key: 'text', title: 'text', state: 'waiting' as const, since: 10, workspace: 'api' }
  ]
  assert.deepEqual(groupRows(rows, 'workspace', 'quick').map((g) => g.label), ['web', 'api'])
  assert.deepEqual(groupRows(rows, 'workspace', 'oldest').map((g) => g.label), ['api', 'web'])
  assert.deepEqual(groupRows(rows, 'workspace').map((g) => g.label), ['api', 'web'])
})

test('jump.order takes oldest or quick; anything else keeps oldest', () => {
  assert.equal(DEFAULT_CONFIG.jump.order, 'oldest')
  assert.equal(parseConfig({ jump: { order: 'quick' } }).config.jump.order, 'quick')
  const bad = parseConfig({ jump: { order: 'fast' } })
  assert.equal(bad.config.jump.order, 'oldest')
  assert.equal(bad.problems.length, 1)
})

// The worker, with a fake clock and timers fired by hand

const settle = () => new Promise((r) => setTimeout(r, 30))

const HOST = 'runtime:box'
const START = 1_000_000

const mounted = async (config: unknown) => {
  const clock = { now: START }
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const schedule: Schedule = (fn, ms) => {
    const t = { fn, ms, live: true }
    timers.push(t)
    return () => void (t.live = false)
  }
  const reveals: string[] = []
  const file = memoryConfigFiles(JSON.stringify(config))
  const agents: RuntimeAgent[] = [{ paneKey: 't1:l1', worktreeId: 'wt', agent: 'claude', title: 'remote', state: 'blocked', updatedAt: START - 4 * MIN }]
  const main = makeWorker({
    revealTab: async (id) => (reveals.push(id), { ok: true }),
    preloadReveal: async () => null,
    remote: {
      listHosts: async () => [HOST],
      listSavedHosts: async () => [],
      listAgents: async () => agents,
      reveal: async () => (reveals.push('remote'), { ok: true }),
      readTail: async () => null
    },
    pollMs: 0,
    now: () => clock.now,
    schedule,
    duplicatePressMs: 0,
    configFiles: file.files
  })
  const host = mockHost({
    settings: { autoNext: true },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: ['text', 'form', 'perm'].map((id) => ({ id })), truncated: false },
      'workspace.readContext': { workspaceId: 'w', branch: 'b', displayName: 'w', terminals: [] },
      'notifications.show': { delivered: true }
    }
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await settle()
  const status = (id: string, state: 'working' | 'waiting' | 'blocked', at: number) =>
    worker.emit('agent.status.changed', { workspaceId: 'raw-w', workspaceListId: 'w', paneKey: `p-${id}`, terminalId: id, title: id, state, receivedAt: at })
  const ask = async (id: string, tool: string, at: number) => {
    await worker.hooks.fire('agent.tool.before', { agent: 'claude', workspaceId: 'w', terminalId: id, tool, input: {}, callId: `c-${id}` })
    await status(id, 'waiting', at)
  }
  await status('text', 'waiting', START - 5 * MIN)
  await ask('form', 'AskUserQuestion', START - 3 * MIN)
  await ask('perm', 'Bash', START - MIN)
  const posted = () => (worker.posts.filter((p) => p.event === 'queue.changed').at(-1)?.payload as PanelLine).rows.map((r) => r.title)
  const live = () => timers.filter((t) => t.live)
  const fire = async (ms: number) => {
    const due = live().filter((t) => t.ms === ms)
    due.forEach((t) => {
      t.live = false
      t.fn()
    })
    await settle()
    return due.length
  }
  return { worker, clock, live, fire, reveals, posted, status, file }
}

const noNotices = { notify: { enabled: false, afterMinutes: 10 } }

test('quick first: the panel, the shortcut and auto jump share one order; a paired agent counts as free text', async () => {
  const m = await mounted({ ...noNotices, jump: { order: 'quick', duplicatePressMs: 0 } })
  assert.deepEqual(m.posted(), ['perm', 'form', 'text', 'remote'])
  assert.equal(await m.worker.command('next'), 'Jumped to perm (waiting)')
  // Answered: auto jump goes to the form, not to the older free-text question.
  m.clock.now += 1_000
  await m.status('perm', 'working', m.clock.now)
  m.clock.now += 5_000
  assert.equal(await m.fire(1_500), 1)
  assert.deepEqual(m.reveals, ['perm', 'form'])
  await m.worker.deactivate()
})

test('quick first: open panels get the new order when a wait crosses the limit, with notifications off and no event', async () => {
  const m = await mounted({ ...noNotices, jump: { order: 'quick' } })
  // `text` has waited 5 min of 10.
  assert.deepEqual(m.live().map((t) => t.ms), [5 * MIN])
  m.clock.now += 5 * MIN
  assert.equal(await m.fire(5 * MIN), 1)
  assert.deepEqual(m.posted(), ['text', 'perm', 'form', 'remote'])
  // Then the paired agent, one minute later.
  assert.deepEqual(m.live().map((t) => t.ms), [MIN])
  m.clock.now += MIN
  await m.fire(MIN)
  assert.deepEqual(m.posted(), ['text', 'remote', 'perm', 'form'])
  assert.equal(await m.worker.command('next'), 'Jumped to text (waiting)')
  await m.worker.deactivate()
  assert.deepEqual(m.live(), [])
})

test('oldest first (default): the order from before and no extra timer; a change in the file applies at once', async () => {
  const m = await mounted(noNotices)
  assert.deepEqual(m.posted(), ['text', 'remote', 'form', 'perm'])
  assert.deepEqual(m.live(), [])
  m.file.change(JSON.stringify({ ...noNotices, jump: { order: 'quick' } }))
  await settle()
  assert.deepEqual(m.posted(), ['perm', 'form', 'text', 'remote'])
  m.file.change(JSON.stringify(noNotices))
  await settle()
  assert.deepEqual(m.posted(), ['text', 'remote', 'form', 'perm'])
  assert.deepEqual(m.live(), [])
  await m.worker.deactivate()
})
