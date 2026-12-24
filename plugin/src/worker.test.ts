import type { JsonValue } from 'orca'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'

import { AUTO_FORM_LOG_KEY, makeWorker } from './worker'
import { DEFAULT_CONFIG } from './config'
import { memoryConfigFiles } from './config-files'
import type { PanelRow } from './protocol'
import type { RemoteHosts, RevealResult } from './reveal'
import { applyEvent, keepCounted, keepLive, pickNext, seed, type Queue, type StatusEvent } from './queue'
import type { PanelLine } from './protocol'
import { memoryJumpLog } from './jumplog'
import { cancelMessage } from './formdelay'
import { takenMessage } from './rowanswer'
import { FIRST_ENABLE_KEY, memoryFormLog } from './formlog'
import { memoryOrcaCli, type CliResult, type OrcaCli, type RunResult } from './orcacli'
import type { FileLinker } from './filelink'

/** The fields of a statusBar.update call these tests read. */
type StatusUpdate = { id: string; text?: string; visible?: boolean }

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

/** No paired hosts: this machine only. */
const noPairedHosts: RemoteHosts = {
  listHosts: async () => [],
  listSavedHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'no paired hosts' }),
  readTail: async () => null
}

/** A stand-in for Orca's runtime tab reveal: records each terminal and answers with `answer`. */
const fakeReveal = (answer: RevealResult) => {
  const calls: string[] = []
  const worker = makeWorker({
    revealTab: async (terminalId: string) => (calls.push(terminalId), answer),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    duplicatePressMs: 0
  })
  const main = { default: worker.activate, deactivate: worker.deactivate }
  return { calls, main }
}

/** A stand-in reveal that only `okIds` pass; every other terminal fails as an orphaned one does. */
const revealOnly = (okIds: readonly string[]) => {
  const calls: string[] = []
  const worker = makeWorker({
    revealTab: async (terminalId: string): Promise<RevealResult> => (
      calls.push(terminalId), okIds.includes(terminalId) ? { ok: true } : { ok: false, reason: 'the terminal is orphaned (its pane was closed)' }
    ),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    duplicatePressMs: 0
  })
  return { calls, main: { default: worker.activate, deactivate: worker.deactivate } }
}

type ListedTerminal = { id: string; title?: string }

const liveHost = (storage: Record<string, never[]> = {}, terminals: readonly ListedTerminal[] = [{ id: 'term_old' }, { id: 'term_live' }], extra: Record<string, unknown> = {}, settings: Record<string, boolean> = {}) => {
  // Orca lists one waiting agent when the worker starts; later every open terminal holds an agent.
  const waiting = { terminalId: 'term_old', title: 'old', agent: 'claude', state: 'waiting', stateStartedAt: 1 }
  const later = [waiting, ...terminals.filter((t) => t.id !== 'term_old').map((t) => ({ terminalId: t.id, title: t.title ?? null, agent: null, state: 'done', stateStartedAt: 1 }))]
  let asked = 0
  return mockHost({
    storage,
    settings,
    results: {
      'workspace.list': {
        workspaces: [{ id: 'w', kind: 'worktree', name: 'w', path: '/w', branch: 'b', hostId: 'local', status: { state: 'permission', unread: false, terminalCount: 2, lastActivityAt: null } }],
        truncated: false
      },
      'agents.list': () => ({ agents: asked++ === 0 ? [waiting] : later }),
      'terminal.list': { terminals, truncated: false },
      'terminal.focus': { focused: true },
      'terminal.sendText': { accepted: true },
      'workspace.open': { opened: true },
      'terminal.read': ({ terminalId }: { terminalId: string }) => ({ lines: [`\u001b[1m${terminalId} asks\u001b[0m`, ''], truncated: false }),
      ...extra
    }
  })
}

test('the worker seeds waiting agents, prunes a closed terminal, and brings tabs forward oldest first', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 2 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'gone', terminalId: 'term_gone', title: 'gone', state: 'blocked', receivedAt: 3 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.deepEqual(reveal.calls, ['term_old', 'term_live', 'term_old'])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [])
  assert.deepEqual(worker.host.callsOf('workspace.open'), [])
  assert.ok(worker.logs.includes('activate tab term_old ok'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a local jump reveals its pane again after reRevealMs, unless a newer jump came first (susan#T934)', async () => {
  const timers: { fn: () => void; ms: number }[] = []
  const calls: string[] = []
  let answer: RevealResult = { ok: true }
  const main = makeWorker({
    revealTab: async (id) => (calls.push(id), answer),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    duplicatePressMs: 0,
    reRevealMs: 700,
    schedule: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    }
  })
  const pending = () => timers.filter((t) => t.ms === 700)
  const fire = async (): Promise<void> => {
    const [timer] = pending()
    if (!timer) throw new Error('no re-reveal pending')
    timers.splice(timers.indexOf(timer), 1)
    timer.fn()
    await new Promise((r) => setTimeout(r, 10))
  }
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })

  // The jump reveals once at once and once more when the timer fires.
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.deepEqual(calls, ['term_old'])
  assert.equal(pending().length, 1)
  await fire()
  assert.deepEqual(calls, ['term_old', 'term_old'])
  assert.ok(worker.logs.includes('re-reveal term_old ok'), worker.logs.join(' | '))

  // A newer jump (here one whose reveal fails, so it schedules none) cancels the pending re-reveal.
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  answer = { ok: false, reason: 'runtime gone' }
  await worker.command('next')
  assert.deepEqual(calls, ['term_old', 'term_old', 'term_live', 'term_old'])
  await fire()
  assert.deepEqual(calls, ['term_old', 'term_old', 'term_live', 'term_old'])
  assert.ok(worker.logs.includes('re-reveal term_live newer jump'), worker.logs.join(' | '))
  assert.equal(pending().length, 0)

  // A re-reveal that fails logs Orca's reason.
  answer = { ok: true }
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  answer = { ok: false, reason: 'runtime gone' }
  await fire()
  assert.ok(worker.logs.includes('re-reveal term_live runtime gone'), worker.logs.join(' | '))

  // Two quick jumps leave one pending re-reveal, for the second pane; deactivate cancels it.
  answer = { ok: true }
  await worker.command('next')
  await worker.command('next')
  assert.equal(pending().length, 1)
  await worker.deactivate()
  assert.equal(pending().length, 0)
})

test('a re-reveal belongs to the jump that started last, even when an older reveal answers late (susan#T934)', async () => {
  const timers: { fn: () => void; ms: number }[] = []
  const calls: string[] = []
  const answers: Array<Promise<RevealResult>> = []
  let releaseFirst: (r: RevealResult) => void = () => undefined
  answers.push(new Promise<RevealResult>((resolve) => (releaseFirst = resolve)))
  answers.push(Promise.resolve({ ok: false, reason: 'runtime gone' }))
  const main = makeWorker({
    revealTab: (id) => (calls.push(id), answers.shift() ?? Promise.resolve({ ok: true })),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    duplicatePressMs: 0,
    reRevealMs: 700,
    schedule: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    }
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })

  const first = worker.command('next')
  while (calls.length < 1) await new Promise((r) => setTimeout(r, 5))
  // The second jump starts and its reveal fails, so it schedules nothing of its own.
  await worker.command('next')
  releaseFirst({ ok: true })
  assert.equal(await first, 'Jumped to old (waiting)')
  assert.deepEqual(calls, ['term_old', 'term_live'])
  assert.equal(timers.filter((t) => t.ms === 700).length, 0)
  assert.ok(worker.logs.includes('re-reveal term_old newer jump'), worker.logs.join(' | '))
  await worker.deactivate()
})

test('the command opens the workspace when the tab reveal and focus fail, or there is no terminal id', async () => {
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
  const reveal = fakeReveal({ ok: false, reason: 'runtime gone' })
  const worker = await mountWorker(reveal.main, { host })
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  await worker.emit('agent.status.changed', { workspaceId: 'ws-1', paneKey: 'tab:leaf', title: 'PROJ-1', state: 'blocked', receivedAt: 1 })
  assert.equal(await worker.command('next'), 'Opened the workspace for PROJ-1 (blocked); pane focus was not available')
  await worker.emit('agent.status.changed', { workspaceId: 'ws-1', paneKey: 'tab:leaf', terminalId: 'term_a', title: 'PROJ-1', state: 'blocked', receivedAt: 2 })
  assert.equal(await worker.command('next'), 'Opened the workspace for PROJ-1 (blocked); pane focus was not available')
  assert.deepEqual(worker.host.callsOf('workspace.open').at(-1), { workspaceId: 'ws-1' })
  assert.deepEqual(reveal.calls, ['term_a'])
  assert.ok(worker.logs.includes('activate tab term_a failed (runtime gone)'))
  assert.ok((worker.host.callsOf('statusBar.update') as StatusUpdate[]).length >= 2)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('when the tab reveal fails it opens the workspace first, then focuses the pane', async () => {
  const reveal = fakeReveal({ ok: false, reason: 'Orca did not move to the tab' })
  const worker = await mountWorker(reveal.main, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(await worker.command('next'), 'Opened the workspace for old (waiting) and focused its pane; its tab may not be in front')
  const order = worker.host.calls.map((c) => c.method).filter((m) => m === 'workspace.open' || m === 'terminal.focus')
  assert.deepEqual(order, ['workspace.open', 'terminal.focus'])
  assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'w' }])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term_old' }])
  const steps = worker.logs.filter((l) => /^(activate tab|open workspace|focus) /.test(l))
  assert.deepEqual(steps, ['activate tab term_old failed (Orca did not move to the tab)', 'open workspace w ok', 'focus term_old focused=true'])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('panels get the line in jump order, hear when it changes, and jump by key', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 4 })
  assert.deepEqual(await worker.request('queue.get'), {
    rows: [
      { key: 'term_old', title: 'old', state: 'waiting', since: 1, agent: 'claude', workspace: 'w', preview: 'term_old asks' },
      { key: 'term_live', title: 'live', state: 'blocked', since: 4, workspace: 'w', preview: 'term_live asks' }
    ],
    snoozed: []
  })
  assert.deepEqual(worker.posts.at(-1), { event: 'queue.changed', payload: await worker.request('queue.get') })
  // The same line again is not posted again.
  const count = worker.posts.length
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 9 })
  assert.equal(worker.posts.length, count)

  assert.deepEqual(await worker.request('queue.jump', { key: 'term_live' }), { message: 'Jumped to live (blocked)' })
  assert.deepEqual(await worker.request('queue.jump', { key: 'nope' }), { message: 'That agent no longer needs you' })
  assert.deepEqual(await worker.request('queue.next'), { message: 'Jumped to old (waiting)' })
  assert.deepEqual(reveal.calls, ['term_live', 'term_old'])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('HTML panel: panes.get lists working and idle panes, panes.changed posts them, panes.jump reveals by key', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost({}, [{ id: 'term_old' }, { id: 'term_busy' }, { id: 'term_idle' }]) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'busy', terminalId: 'term_busy', title: 'busy', state: 'working', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 6 })
  const lists = await worker.request('panes.get')
  assert.deepEqual(lists.working.map((r) => [r.key, r.title, r.state]), [['term_busy', 'busy', 'working']])
  // includeDone is off by default, so a finished turn is idle, not in line.
  assert.deepEqual(lists.idle.map((r) => [r.key, r.title, r.state]), [['term_idle', 'idle', 'idle']])
  assert.deepEqual(worker.posts.filter((p) => p.event === 'panes.changed').at(-1), { event: 'panes.changed', payload: lists })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_busy' }), { message: 'Jumped to busy' })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_idle' }), { message: 'Jumped to idle' })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_old' }), { message: 'That agent is no longer working or idle' })
  assert.deepEqual(reveal.calls, ['term_busy', 'term_idle'])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('panes.jump prunes first: a pane whose terminal Orca no longer lists is not revealed', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost({}, [{ id: 'term_old' }, { id: 'term_idle' }]) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'busy', terminalId: 'term_busy', title: 'busy', state: 'working', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 6 })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_busy' }), { message: 'That agent is no longer working or idle' })
  assert.deepEqual(reveal.calls, [])
  assert.deepEqual((await worker.request('panes.get')).working, [])
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_idle' }), { message: 'Jumped to idle' })
  assert.deepEqual(reveal.calls, ['term_idle'])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('Idle: a pane whose agent ended leaves Idle while its terminal stays open, and a closed terminal leaves too', async () => {
  const reveal = fakeReveal({ ok: true })
  const agent = (terminalId: string) => ({ terminalId, title: terminalId, agent: 'claude', state: 'done', stateStartedAt: 1 })
  const orca = { agents: [agent('term_idle'), agent('term_ended')], terminals: [{ id: 'term_idle' }, { id: 'term_ended' }] }
  const host = liveHost({}, [], { 'agents.list': () => ({ agents: orca.agents }), 'terminal.list': () => ({ terminals: orca.terminals, truncated: false }) })
  const worker = await mountWorker(reveal.main, { host })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'ended', terminalId: 'term_ended', title: 'ended', state: 'done', receivedAt: 6 })
  const idle = async () => (await worker.request('panes.get')).idle.map((r) => r.key)
  assert.deepEqual(await idle(), ['term_idle', 'term_ended'])
  // The agent ends: Orca sends no event and stops listing it; its terminal is still open.
  orca.agents = [agent('term_idle')]
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_ended' }), { message: 'That agent is no longer working or idle' })
  assert.deepEqual(await idle(), ['term_idle'])
  // The other tab is closed: Orca stops listing its terminal.
  orca.terminals = [{ id: 'term_ended' }]
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_idle' }), { message: 'That agent is no longer working or idle' })
  assert.deepEqual(await idle(), [])
  assert.deepEqual(reveal.calls, [])
  await worker.deactivate()
})

test('panes.jump: when the pane will not reveal, it moves to the one live terminal with its title', async () => {
  const reveal = revealOnly(['term_busy2'])
  const terminals = [{ id: 'term_old' }, { id: 'term_busy', title: 'busy' }, { id: 'term_busy2', title: ' busy ' }, { id: 'term_x', title: 'other' }]
  const worker = await mountWorker(reveal.main, { host: liveHost({}, terminals) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'busy', terminalId: 'term_busy', title: 'busy', state: 'working', receivedAt: 5 })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_busy' }), { message: 'Jumped to busy in its live terminal' })
  assert.deepEqual(reveal.calls, ['term_busy', 'term_busy2'])
  assert.deepEqual(worker.host.callsOf('workspace.open'), [])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [])
  assert.ok(worker.logs.includes('activate tab term_busy2 (same title as term_busy) ok'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('panes.jump keeps the old fallback when no live terminal, or several, share the title', async () => {
  const reveal = revealOnly([])
  const terminals = [{ id: 'term_old' }, { id: 'term_busy', title: 'busy' }, { id: 'term_b2', title: 'busy' }, { id: 'term_b3', title: 'busy' }, { id: 'term_idle', title: 'idle' }]
  const worker = await mountWorker(reveal.main, { host: liveHost({}, terminals) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'busy', terminalId: 'term_busy', title: 'busy', state: 'working', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'idle', terminalId: 'term_idle', title: 'idle', state: 'done', receivedAt: 6 })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_busy' }), { message: 'Moved toward busy; its tab may not be in front' })
  assert.deepEqual(await worker.request('panes.jump', { key: 'term_idle' }), { message: 'Moved toward idle; its tab may not be in front' })
  assert.deepEqual(reveal.calls, ['term_busy', 'term_idle'])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term_busy' }, { terminalId: 'term_idle' }])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('the queue jump also moves to the one live terminal with the pane title when its own will not reveal', async () => {
  const reveal = revealOnly(['term_old2'])
  const worker = await mountWorker(reveal.main, { host: liveHost({}, [{ id: 'term_old', title: 'old' }, { id: 'term_old2', title: 'old' }]) })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(await worker.command('next'), 'Jumped to old (waiting) in its live terminal')
  assert.deepEqual(reveal.calls, ['term_old', 'term_old2'])
  assert.deepEqual(worker.host.callsOf('workspace.open'), [])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a same-title jump re-reveals the live terminal and points Enter at it, not at the closed one', async () => {
  const timers: { fn: () => void; ms: number }[] = []
  const calls: string[] = []
  const tree = {
    type: 'group',
    activeTabId: 'tab-1',
    tabs: [{ tabId: 'tab-1', title: 'agents', activeLeafId: 'leaf-old2', panes: { type: 'terminal', handle: 'term_old2', leafId: 'leaf-old2', title: 'old' } }]
  }
  const main = makeWorker({
    revealTab: async (id) => (calls.push(id), id === 'term_old2' ? { ok: true } : { ok: false, reason: 'the terminal is orphaned (its pane was closed)' }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    focusPollMs: 0,
    now: Date.now,
    duplicatePressMs: 0,
    reRevealMs: 700,
    schedule: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    },
    orcaLayouts: async () => ({ ok: true, layouts: [{ worktreeId: 'w', root: tree }] })
  })
  const terminals = [{ id: 'term_old', title: 'old' }, { id: 'term_old2', title: 'old' }]
  const context = { workspaceId: 'w', branch: 'b', displayName: 'REN-1', terminals }
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost({}, terminals, { 'workspace.readContext': context }) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('workspace.changed', { context })

  assert.equal(await worker.command('next'), 'Jumped to old (waiting) in its live terminal')
  const pending = timers.filter((t) => t.ms === 700)
  assert.equal(pending.length, 1)
  pending[0]?.fn()
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(calls, ['term_old', 'term_old2', 'term_old2'])
  assert.ok(worker.logs.includes('re-reveal term_old2 ok'), worker.logs.join(' | '))

  assert.deepEqual(await worker.request('enter.send'), { ok: true, message: 'Pressed Enter in old' })
  assert.deepEqual(worker.host.callsOf('terminal.sendText'), [{ terminalId: 'term_old2', text: '\r', enter: false }])
  await worker.deactivate()
})

test('files.open opens config.json in the focused workspace, and answers the path when Orca cannot', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const answer = await worker.request('files.open', { file: 'config' })
  assert.equal(answer.path, 'memory')
  assert.equal(typeof answer.ok, 'boolean')
  assert.ok(answer.message.length > 0)
  const log = await worker.request('files.open', { file: 'autoFormLog' })
  assert.ok(log.path.endsWith('.orca-next-agent/auto-form.jsonl'))
  assert.ok(!log.path.startsWith('~'))
  await worker.deactivate()
})

test('working and idle clicks: show the sidebar only while no panel is visible, then ask panels to open the section', async () => {
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host: liveHost() })
  worker.host.respond('commands.run', { ran: true })
  await new Promise((r) => setTimeout(r, 20))
  const toggles = (): number => worker.host.callsOf('commands.run').length
  const opened = String(await worker.command('show-working'))
  assert.match(opened, /^Opened the sidebar at working/, worker.logs.join(' | '))
  assert.deepEqual(worker.host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])
  assert.deepEqual(worker.posts.at(-1), { event: 'panel.focusSection', payload: { section: 'working' } })
  // A visible panel means the sidebar shows: no toggle, which would hide it.
  assert.deepEqual(await worker.request('panel.visible', { visible: true }, { panel: 'queue' }), { ok: true })
  assert.equal(await worker.command('show-idle'), 'Showing idle')
  assert.equal(toggles(), 1)
  assert.deepEqual(worker.posts.at(-1), { event: 'panel.focusSection', payload: { section: 'idle' } })
  await worker.request('panel.visible', { visible: false }, { panel: 'queue' })
  await worker.command('show-idle')
  assert.equal(toggles(), 2)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('config.json: written with the defaults when missing, hides what it turns off, reloads on change', async () => {
  const file = memoryConfigFiles()
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(JSON.parse(file.text() ?? ''), DEFAULT_CONFIG)
  assert.deepEqual(await worker.request('config.get'), DEFAULT_CONFIG)
  const visible = (id: string): unknown => (worker.host.callsOf('statusBar.update') as StatusUpdate[]).filter((c) => c.id === id).at(-1)?.visible
  assert.equal(visible('needs-you'), true)
  assert.equal(visible('auto-next'), true)

  file.change(JSON.stringify({ statusBar: { needsYou: false, autoJump: false }, panel: { enabled: false, size: 3 } }))
  await new Promise((r) => setTimeout(r, 20))
  const off = { ...DEFAULT_CONFIG, statusBar: { needsYou: false, autoJump: false, working: true, idle: true }, panel: { ...DEFAULT_CONFIG.panel, enabled: false } }
  assert.deepEqual(worker.posts.at(-1), { event: 'config.changed', payload: off })
  assert.equal(visible('needs-you'), false)
  assert.equal(visible('auto-next'), false)
  assert.ok(worker.logs.some((l) => l.includes('panel.size: unknown key')))
  // No rows go to a turned-off panel.
  const count = worker.posts.length
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 4 })
  assert.equal(worker.posts.length, count)

  // A broken file keeps working with the defaults; turning the panel back on sends it the line.
  file.change('{ not json')
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(worker.logs.some((l) => l.includes('config.json is not valid JSON')))
  assert.equal((worker.posts.filter((p) => p.event === 'queue.changed').at(-1)?.payload as PanelLine | undefined)?.rows.length, 2)
  assert.equal(visible('needs-you'), true)

  await worker.deactivate()
  assert.equal(file.watching(), 0)
})

test('agent.tool.before shows the call on the pane row, passes it on unchanged, and clears on after or working', async () => {
  const file = memoryConfigFiles()
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const pendingOf = async (key: string): Promise<string | undefined> =>
    (await worker.request('queue.get')).rows.find((r) => r.key === key)?.pending
  const call = { agent: 'claude', workspaceId: 'w', terminalId: 'term_old', tool: 'Bash', input: { command: 'git push --force' }, callId: 'c1' }

  assert.deepEqual(await worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  assert.equal(await pendingOf('term_old'), 'Bash `git push --force`')
  assert.equal((worker.posts.at(-1)?.payload as { rows: { pending?: string }[] }).rows[0].pending, 'Bash `git push --force`')

  // Another call id finishing leaves it; the same one clears it.
  await worker.hooks.fire('agent.tool.after', { ...call, callId: 'c0' })
  assert.equal(await pendingOf('term_old'), 'Bash `git push --force`')
  await worker.hooks.fire('agent.tool.after', call)
  assert.equal(await pendingOf('term_old'), undefined)

  // The pane leaving the line for working clears it too.
  await worker.hooks.fire('agent.tool.before', call)
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'working', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'waiting', receivedAt: 6 })
  assert.equal(await pendingOf('term_old'), undefined)

  // A working event while the pane is not in line (right after the hook) keeps the call.
  await worker.hooks.fire('agent.tool.before', call)
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'working', receivedAt: 7 })
  await worker.hooks.fire('agent.tool.before', { ...call, terminalId: 'term_live', tool: 'Edit', input: { file_path: '/w/a.ts' } })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'working', receivedAt: 8 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 9 })
  assert.equal(await pendingOf('term_live'), 'Edit /w/a.ts')

  // Turned off: nothing is remembered, and what was is dropped.
  file.change(JSON.stringify({ pendingTool: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(await pendingOf('term_live'), undefined)
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  assert.equal(await pendingOf('term_old'), undefined)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('snooze and pin: the badge and the shortcut skip snoozed agents, pinned go first, a snooze runs out', async () => {
  let now = 1_000
  const timers: { fn: () => void; at: number }[] = []
  const reveal: string[] = []
  const file = memoryConfigFiles()
  const main = makeWorker({
    revealTab: async (id) => (reveal.push(id), { ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => now,
    duplicatePressMs: 0,
    schedule: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.push(timer)
      return () => void timers.splice(timers.indexOf(timer), 1)
    },
    configFiles: file.files
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })
  const badge = (): unknown => (worker.host.callsOf('statusBar.update') as StatusUpdate[]).filter((c) => c.id === 'needs-you').at(-1)?.text

  assert.deepEqual(await worker.request('queue.hold', { key: 'term_old', action: 'snooze' }), { ok: true, message: 'Snoozed old for 10 min' })
  assert.equal(badge(), '1')
  const line = await worker.request('queue.get')
  assert.deepEqual(line.rows.map((r) => r.key), ['term_live'])
  assert.deepEqual(line.snoozed, [{ key: 'term_old', title: 'old', state: 'waiting', since: 1, agent: 'claude', workspace: 'w', until: 1_000 + 600_000 }])
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')

  // Pin: front of the line once old is back.
  assert.deepEqual(await worker.request('queue.hold', { key: 'term_live', action: 'pin' }), { ok: true, message: 'Pinned live to the front of the line' })
  // The snooze runs out on its timer: old is counted again, live stays first.
  now = 1_000 + 600_000
  timers.find((t) => t.at > now)?.fn()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(badge(), '2')
  assert.deepEqual((await worker.request('queue.get')).rows.map((r) => [r.key, r.pinned ?? false]), [['term_live', true], ['term_old', false]])
  assert.deepEqual((worker.posts.filter((p) => p.event === 'queue.changed').at(-1)?.payload as PanelLine | undefined)?.snoozed, [])

  // Turned off in config.json: holds are cleared and refused.
  file.change(JSON.stringify({ snooze: { enabled: false }, pin: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual((await worker.request('queue.get')).rows.map((r) => r.pinned ?? false), [false, false])
  assert.deepEqual(await worker.request('queue.hold', { key: 'term_old', action: 'snooze' }), {
    ok: false,
    message: 'Snooze is turned off (snooze.enabled in config.json)'
  })
  assert.deepEqual(await worker.request('queue.hold', { key: 'nope', action: 'pin' }), { ok: false, message: 'That agent no longer needs you' })
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('previews: read once per state, again on refresh or a new line count, never when turned off; paired panes read through the runtime', async () => {
  const file = memoryConfigFiles()
  const tails: string[] = []
  const remote: RemoteHosts = {
    ...noPairedHosts,
    listHosts: async () => ['runtime:env'],
    listSavedHosts: async () => [],
    listAgents: async () => [{ paneKey: 't9:l9', worktreeId: 'wt9', title: 'far', state: 'waiting', updatedAt: 3 }],
    readTail: async (pane, maxLines) => (tails.push(`${pane.tabId}:${pane.leafId}:${maxLines}`), ['far asks', ''])
  }
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote, pollMs: 0, now: Date.now, configFiles: file.files })
  const host = liveHost()
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 30))
  const reads = (): unknown[] => worker.host.callsOf('terminal.read')
  const previewOf = async (key: string): Promise<unknown> => (await worker.request('queue.get')).rows.find((r) => r.key === key)?.preview

  // With cleanup on, a read asks for enough lines for the full prompt.
  assert.deepEqual(reads(), [{ terminalId: 'term_old', maxLines: 220 }])
  assert.equal(await previewOf('term_old'), 'term_old asks')
  assert.equal(await previewOf('runtime:env|t9:l9'), 'far asks')
  assert.deepEqual(tails, ['t9:l9:220'])

  // Same state again: no read. Another state: one read.
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'waiting', receivedAt: 5 })
  assert.equal(reads().length, 1)
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'blocked', receivedAt: 6 })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(reads().length, 2)

  // Refresh reads again in the same state; an unknown key does nothing.
  assert.deepEqual(await worker.request('preview.refresh', { key: 'term_old' }), { ok: true })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(reads().length, 3)
  assert.deepEqual(await worker.request('preview.refresh', { key: 'nope' }), { ok: false })

  // A new line count reads every pane again; with cleanup off, a read asks for the line count only.
  file.change(JSON.stringify({ preview: { lines: 3 } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(reads().length, 4)
  file.change(JSON.stringify({ preview: { lines: 3, cleanup: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(reads().at(-1), { terminalId: 'term_old', maxLines: 23 })
  assert.equal(tails.at(-1), 't9:l9:23')

  // Turned off: no preview in the rows, no reads, refresh refused.
  file.change(JSON.stringify({ preview: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  const count = reads().length
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 7 })
  assert.equal(reads().length, count)
  assert.ok((await worker.request('queue.get')).rows.every((r) => !('preview' in r)))
  assert.deepEqual(await worker.request('preview.refresh', { key: 'term_old' }), { ok: false })
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a terminal Orca cannot read gives a null preview, logged once, until the state changes', async () => {
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }], truncated: false },
      'terminal.read': () => {
        throw hostError('unavailable', 'no pty')
      }
    }
  })
  const reveal = fakeReveal({ ok: true })
  const worker = await mountWorker(reveal.main, { host })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state: 'waiting', receivedAt: 1 })
  await new Promise((r) => setTimeout(r, 10))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state: 'waiting', receivedAt: 2 })
  assert.equal((await worker.request('queue.get')).rows[0]?.preview, null)
  assert.equal(worker.host.callsOf('terminal.read').length, 1)
  assert.equal(worker.logs.filter((l) => l.startsWith('preview: read term_a failed')).length, 1)
  await worker.deactivate()
})

test('a wait that ends is stored under the day it ended; stats.enabled false stops recording', async () => {
  const now = new Date(2026, 11, 13, 12).getTime()
  const file = memoryConfigFiles(JSON.stringify({ stats: { enabled: true, days: 1 } }))
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: () => now, configFiles: file.files })
  const host = liveHost({ 'stats.2026-12-01': [] })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await worker.emit('agent.status.changed', { workspaceId: 'w', workspaceListId: 'wl', paneKey: 'p', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: now - 60_000 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'p', terminalId: 'term_live', title: 'live', state: 'working', receivedAt: now })
  await new Promise((r) => setTimeout(r, 20))
  const stored = worker.host.data().storage
  assert.deepEqual(stored['stats.2026-12-13'], { v: 2, count: 1, totalMs: 60_000, longestMs: 60_000, agents: { live: 60_000 }, types: { other: { 0: 1 } } })
  // Older than stats.days: deleted.
  assert.equal('stats.2026-12-01' in stored, false)

  file.change(JSON.stringify({ stats: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'p', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: now })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'p', terminalId: 'term_live', title: 'live', state: 'working', receivedAt: now })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal((worker.host.data().storage['stats.2026-12-13'] as { count: number }).count, 1)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a waiting agent whose terminal closes becomes stalled, leaves the line, and resumes through agent.resume', async () => {
  const file = memoryConfigFiles()
  let now = 1_000
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: () => now, configFiles: file.files, duplicatePressMs: 0 })
  let terminals = [{ id: 'term_old' }, { id: 'term_live' }]
  let started = true
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [{ id: 'w', kind: 'worktree', name: 'w', path: '/w', branch: 'b', hostId: 'local', status: { state: 'permission', unread: false, terminalCount: 2, lastActivityAt: null } }], truncated: false },
      'agents.list': {
        agents: [
          { terminalId: 'term_old', title: 'old', agent: 'claude', state: 'waiting', stateStartedAt: 1, sessionId: 'sess-old' },
          { terminalId: 'term_live', title: 'live', agent: 'codex', state: 'working', stateStartedAt: 1, sessionId: 'sess-live' }
        ]
      },
      'terminal.list': () => ({ terminals, truncated: false }),
      'agent.resume': () => ({ terminalId: 'term_new', started })
    }
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 20))
  // The event names no kind: the worker asks agents.list for it.
  await worker.emit('agent.status.changed', { workspaceId: 'ev-w', workspaceListId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 4, sessionId: 'sess-live' })
  await worker.emit('agent.status.changed', { workspaceId: 'ev-w', workspaceListId: 'w', paneKey: 'x', terminalId: 'term_x', title: 'x', state: 'waiting', receivedAt: 5, sessionId: 'sess-x' })

  terminals = []
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  assert.deepEqual(await worker.request('stalled.get'), {
    stalled: [
      { key: 'term_old', title: 'old', lostAt: 1_000, resumable: true },
      { key: 'term_live', title: 'live', lostAt: 1_000, resumable: true },
      { key: 'term_x', title: 'x', lostAt: 1_000, resumable: false }
    ]
  })
  assert.deepEqual(worker.posts.filter((p) => p.event === 'stalled.changed').at(-1)?.payload, await worker.request('stalled.get'))
  const badge = (worker.host.callsOf('statusBar.update') as StatusUpdate[]).filter((c) => c.id === 'needs-you').at(-1)
  assert.equal(badge?.visible, false)

  assert.deepEqual(await worker.request('stalled.resume', { key: 'term_x' }), { message: 'Orca did not say which agent x is, so it cannot be resumed' })
  assert.deepEqual(await worker.request('stalled.resume', { key: 'term_old' }), { message: 'Resumed old in a new terminal' })
  assert.deepEqual(worker.host.callsOf('agent.resume'), [{ workspaceId: 'w', agent: 'claude', sessionId: 'sess-old' }])
  started = false
  assert.deepEqual(await worker.request('stalled.resume', { key: 'term_live' }), { message: 'live already runs in another pane' })
  assert.deepEqual(worker.host.callsOf('agent.resume').at(-1), { workspaceId: 'w', agent: 'codex', sessionId: 'sess-live' })
  assert.deepEqual((await worker.request('stalled.dismiss', { key: 'term_x' })).stalled, [])

  // Expiry after keepMinutes, and turning resume off drops what is kept.
  terminals = [{ id: 'term_y' }]
  await worker.emit('agent.status.changed', { workspaceId: 'ev-w', workspaceListId: 'w', paneKey: 'y', terminalId: 'term_y', title: 'y', state: 'waiting', receivedAt: 6, sessionId: 'sess-y' })
  terminals = []
  await worker.command('next')
  assert.equal((await worker.request('stalled.get')).stalled.length, 1)
  now += 60 * 60_000
  assert.deepEqual((await worker.request('stalled.get')).stalled, [])

  file.change(JSON.stringify({ resume: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  terminals = [{ id: 'term_z' }]
  await worker.emit('agent.status.changed', { workspaceId: 'ev-w', workspaceListId: 'w', paneKey: 'z', terminalId: 'term_z', title: 'z', state: 'waiting', receivedAt: 7, sessionId: 'sess-z' })
  terminals = []
  await worker.command('next')
  assert.deepEqual((await worker.request('stalled.get')).stalled, [])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('rows carry workspace and project names; a new or renamed workspace, or a miss, reads them again', async () => {
  let list = [{ id: 'w', kind: 'worktree', name: 'w', projectId: 'p1', path: '/w', branch: 'b', hostId: 'local' }]
  const host = mockHost({
    results: {
      'workspace.list': () => ({ workspaces: list, truncated: false }),
      'project.list': { projects: [{ id: 'p1', name: 'orca', kind: 'git', hostId: 'local', path: '/orca' }], truncated: false },
      'agents.list': { agents: [] },
      'terminal.list': { terminals: [], truncated: false }
    }
  })
  let now = 0
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: () => now })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 20))
  const rows = async () => (await worker.request('queue.get')).rows.map((r) => [r.key, r.workspace, r.project])

  // The first pane misses the empty cache, so the worker reads the names and posts again.
  await worker.emit('agent.status.changed', { workspaceId: 'ev-w', workspaceListId: 'w', paneKey: 'a', terminalId: 'term_a', state: 'waiting', receivedAt: 1 })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(await rows(), [['term_a', 'w', 'orca']])
  assert.deepEqual((worker.posts.filter((p) => p.event === 'queue.changed').at(-1)?.payload as { rows: PanelRow[] }).rows[0].project, 'orca')

  // A pane in a workspace not listed yet: one more read, then not again within 10 s.
  const reads = () => worker.host.callsOf('workspace.list').length
  await worker.emit('agent.status.changed', { workspaceId: 'ev-x', workspaceListId: 'x', paneKey: 'b', terminalId: 'term_b', state: 'waiting', receivedAt: 2 })
  await new Promise((r) => setTimeout(r, 20))
  const after = reads()
  await worker.emit('agent.status.changed', { workspaceId: 'ev-x', workspaceListId: 'x', paneKey: 'b', terminalId: 'term_b', state: 'blocked', receivedAt: 3 })
  assert.equal(reads(), after)

  // workspace.created and workspace.changed read the names again.
  list = [...list, { id: 'x', kind: 'worktree', name: 'x', projectId: 'p1', path: '/x', branch: 'c', hostId: 'local' }]
  await worker.emit('workspace.created', { workspaceId: 'ev-x', workspaceListId: 'x', kind: 'worktree', path: '/x', branch: 'c' })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(await rows(), [['term_a', 'w', 'orca'], ['term_b', 'x', 'orca']])
  list = list.map((w) => (w.id === 'x' ? { ...w, name: 'renamed' } : w))
  await worker.emit('workspace.changed', { context: null })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual((await rows())[1], ['term_b', 'renamed', 'orca'])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('config.set writes the patch into config.json, keeps the rest, applies it, and refuses bad values', async () => {
  const file = memoryConfigFiles(JSON.stringify({ statusBar: { needsYou: false }, mine: true }))
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const want = { ...DEFAULT_CONFIG, statusBar: { needsYou: false, autoJump: true, working: true, idle: true }, panel: { ...DEFAULT_CONFIG.panel, groupBy: 'project' } }
  assert.deepEqual(await worker.request('config.set', { patch: { panel: { groupBy: 'project' } } }), { ok: true, config: want })
  assert.deepEqual(JSON.parse(file.text() ?? ''), { statusBar: { needsYou: false }, mine: true, panel: { groupBy: 'project' } })
  assert.deepEqual(worker.posts.filter((p) => p.event === 'config.changed').at(-1)?.payload, want)

  const refused = await worker.request('config.set', { patch: { panel: { groupBy: 'host' as never } } })
  assert.equal(refused.ok, false)
  assert.deepEqual(JSON.parse(file.text() ?? '').panel, { groupBy: 'project' })
  file.change('{ broken')
  assert.equal((await worker.request('config.set', { patch: { panel: { groupBy: 'none' } } })).ok, false)
  assert.equal(file.text(), '{ broken')
  await worker.deactivate()
})

test('config.unset removes a key from config.json, applies the default, and refuses unknown keys', async () => {
  const file = memoryConfigFiles(JSON.stringify({ autoJump: { debounceMs: 2000 }, mine: true }))
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(await worker.request('config.unset', { path: ['autoJump', 'debounceMs'] }), { ok: true, config: DEFAULT_CONFIG })
  assert.deepEqual(JSON.parse(file.text() ?? ''), { mine: true })
  assert.deepEqual(worker.posts.filter((p) => p.event === 'config.changed').at(-1)?.payload, DEFAULT_CONFIG)
  const refused = await worker.request('config.unset', { path: ['nope'] })
  assert.deepEqual(refused, { ok: false, message: 'config.unset refused: nope is not a config key' })
  assert.deepEqual(JSON.parse(file.text() ?? ''), { mine: true })
  await worker.deactivate()
})

test('previews drop agent chrome, a done pane shows its last message, and preview.cleanup false re-reads the raw screen', async () => {
  const file = memoryConfigFiles()
  const screen = ['⏺ Reading files.', '⏺ All tests pass.', '✻ Worked for 6s · done 1:24 PM', '─'.repeat(30), '❯', '─'.repeat(30), '  ⏵⏵ auto mode on']
  const host = mockHost({
    settings: { includeDone: true },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_d' }, { id: 'term_w' }], truncated: false },
      'terminal.read': () => ({ lines: screen, truncated: false })
    }
  })
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'd', terminalId: 'term_d', title: 'd', state: 'done', receivedAt: 1 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'w', terminalId: 'term_w', title: 'w', state: 'waiting', receivedAt: 2 })
  await new Promise((r) => setTimeout(r, 10))
  const previewOf = async (key: string): Promise<unknown> => (await worker.request('queue.get')).rows.find((r) => r.key === key)?.preview
  assert.equal(await previewOf('term_d'), '⏺ All tests pass.')
  assert.equal(await previewOf('term_w'), '⏺ Reading files.\n⏺ All tests pass.')

  file.change(JSON.stringify({ preview: { cleanup: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(await previewOf('term_d'), screen.join('\n'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

/** The focused workspace holds both panes, so answers go through the host call. */
const FOCUSED = { 'workspace.readContext': { workspaceId: 'w', branch: 'b', displayName: 'w', terminals: [{ id: 'term_old' }, { id: 'term_live' }] } }

test('queue.answer types into a local pane, refuses unknown keys and paired panes, and leaves the pane in line', async () => {
  const file = memoryConfigFiles()
  const remote: RemoteHosts = {
    ...noPairedHosts,
    listHosts: async () => ['runtime:env'],
    listSavedHosts: async () => [],
    listAgents: async () => [{ paneKey: 't9:l9', worktreeId: 'wt9', title: 'far', state: 'waiting', updatedAt: 3 }]
  }
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote, pollMs: 0, now: Date.now, configFiles: file.files })
  const host = liveHost({}, undefined, FOCUSED)
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 30))
  const sends = (): unknown[] => worker.host.callsOf('terminal.sendText')

  assert.deepEqual(await worker.request('queue.answer', { key: 'term_old', text: '1', enter: false }), { ok: true, message: 'Answered old' })
  assert.deepEqual(await worker.request('queue.answer', { key: 'term_old', text: 'use main', enter: true }), { ok: true, message: 'Answered old' })
  assert.deepEqual(sends(), [
    { terminalId: 'term_old', text: '1', enter: false },
    { terminalId: 'term_old', text: 'use main', enter: true }
  ])
  // Still in line until its agent reports working.
  assert.ok((await worker.request('queue.get')).rows.some((r) => r.key === 'term_old'))

  assert.deepEqual(await worker.request('queue.answer', { key: 'nope', text: '1', enter: false }), { ok: false, message: 'That agent no longer needs you' })
  assert.deepEqual(await worker.request('queue.answer', { key: 'runtime:env|t9:l9', text: '1', enter: false }), {
    ok: false,
    message: 'far is on a paired host; jump to it to answer'
  })
  assert.equal(sends().length, 2)

  file.change(JSON.stringify({ answers: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(await worker.request('queue.answer', { key: 'term_old', text: '1', enter: false }), {
    ok: false,
    message: 'Answers are turned off (answers.enabled in config.json)'
  })
  assert.equal(sends().length, 2)
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('rules: deny refuses at once, approve presses Yes once when the same pane asks soon after, all off by default', async () => {
  let now = 10_000
  const timers: { fn: () => void; at: number }[] = []
  const file = memoryConfigFiles()
  const main = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => now,
    schedule: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.push(timer)
      return () => void timers.splice(timers.indexOf(timer), 1)
    },
    configFiles: file.files
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const sends = (): unknown[] => worker.host.callsOf('terminal.sendText')
  const push = { agent: 'claude', workspaceId: 'w', terminalId: 'term_live', tool: 'Bash', input: { command: 'git push --force' }, callId: 'c1' }
  const npm = { ...push, input: { command: 'npm test' }, callId: 'c2' }
  const status = (state: 'blocked' | 'working' | 'waiting', terminalId = 'term_live') =>
    worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: terminalId, terminalId, title: 'live', state, receivedAt: now })

  // Off by default: nothing refused, nothing typed.
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', push), { kind: 'continue', event: push })
  await worker.hooks.fire('agent.tool.before', npm)
  await status('blocked')
  assert.deepEqual(sends(), [])

  // Enabled with an empty list: still nothing.
  file.change(JSON.stringify({ rules: { enabled: true } }))
  await new Promise((r) => setTimeout(r, 20))
  await status('working')
  await worker.hooks.fire('agent.tool.before', npm)
  await status('blocked')
  assert.deepEqual(sends(), [])

  file.change(
    JSON.stringify({
      rules: {
        enabled: true,
        list: [
          { action: 'approve', tool: 'Bash' },
          { action: 'deny', tool: 'Bash', match: 'git push (.* )?(--force|-f)[ `]', reason: 'No force pushes' },
          { action: 'approve', tool: 'Bash', match: '^Bash `npm test`$', agent: 'claude', answer: 'Yes, always' },
          { action: 'deny', tool: 'Bash', match: '(' }
        ]
      }
    })
  )
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(worker.logs.some((l) => l.includes('rules.list[3]: match: not a valid regular expression')))
  await status('working')

  // Deny wins over the approve-all rule.
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', push), { kind: 'deny', reason: 'No force pushes' })
  assert.ok(worker.logs.includes('rules: denied claude Bash `git push --force` (No force pushes)'))

  // Approve: the pane asks within the window, the first matching approve rule presses Yes, once.
  await worker.hooks.fire('agent.tool.before', npm)
  now += 1_000
  await status('blocked')
  assert.deepEqual(sends(), [{ terminalId: 'term_live', text: '1', enter: false }])
  await status('blocked')
  await status('waiting')
  assert.equal(sends().length, 1)
  assert.ok(worker.logs.includes('rules: auto-approved Bash `npm test` in live with "Yes" accepted=true'))
  const line = await worker.request('queue.get')
  assert.deepEqual(line.autoApproved, [{ title: 'live', summary: 'Bash `npm test`', answer: 'Yes', at: now }])

  // It leaves the panel after a minute.
  now += 61_000
  timers.filter((t) => t.at <= now).forEach((t) => t.fn())
  assert.equal((await worker.request('queue.get')).autoApproved, undefined)

  // Too late: the pane asked after the window.
  await status('working')
  await worker.hooks.fire('agent.tool.before', npm)
  now += 6_000
  await status('blocked')
  assert.equal(sends().length, 1)

  // Another terminal asking does not take this terminal's approval; a finished call is forgotten.
  await status('working')
  await worker.hooks.fire('agent.tool.before', npm)
  await status('blocked', 'term_old')
  assert.equal(sends().length, 1)
  await worker.hooks.fire('agent.tool.after', npm)
  await status('blocked')
  assert.equal(sends().length, 1)

  // A newer call no rule approves replaces the approval on that terminal.
  await status('working')
  await worker.hooks.fire('agent.tool.before', npm)
  await worker.hooks.fire('agent.tool.before', { ...push, tool: 'Edit', input: { file_path: '/w/a.ts' }, callId: 'c3' })
  await status('blocked')
  assert.equal(sends().length, 1)

  // A per-rule answer presses that button.
  file.change(JSON.stringify({ rules: { enabled: true, list: [{ action: 'approve', tool: 'Bash', match: '^Bash `npm test`$', answer: 'Yes, always' }] } }))
  await new Promise((r) => setTimeout(r, 20))
  await status('working')
  await worker.hooks.fire('agent.tool.before', npm)
  await status('waiting')
  assert.deepEqual(sends().at(-1), { terminalId: 'term_live', text: '2', enter: false })
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('feed: requests oldest first; leaving moves them to Resolved as approved in panel, answered in the terminal, by itself or closed', async () => {
  const file = memoryConfigFiles()
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost({}, undefined, FOCUSED) })
  await new Promise((r) => setTimeout(r, 20))
  const status = (paneKey: string, state: StatusEvent['state'], receivedAt: number) =>
    worker.emit('agent.status.changed', { workspaceId: 'w', workspaceListId: 'w', paneKey, terminalId: `term_${paneKey}`, title: paneKey, state, receivedAt })
  await status('live', 'blocked', 4)
  await status('other', 'waiting', 5)
  await worker.hooks.fire('agent.tool.before', { agent: 'claude', workspaceId: 'w', terminalId: 'term_live', tool: 'Bash', input: { command: 'make' } })
  const feed = await worker.request('feed.get')
  assert.deepEqual(
    feed.items.map((i) => [i.key, i.kind, i.wants, i.local]),
    [
      ['term_old', 'question', 'term_old asks', true],
      ['term_live', 'permission', 'Bash `make`', true],
      ['term_other', 'question', 'term_other asks', true]
    ]
  )

  // Approve from the feed, then the agent goes working.
  assert.deepEqual(await worker.request('queue.answer', { key: 'term_live', text: '1', enter: false, as: 'approved' }), { ok: true, message: 'Answered live' })
  await status('live', 'working', 6)
  // Its workspace focused: answered in the terminal.
  await worker.emit('workspace.changed', { context: { workspaceId: 'w', branch: 'b', displayName: 'w', terminals: [] } })
  await status('other', 'working', 7)
  // Focus elsewhere: by itself.
  await worker.emit('workspace.changed', { context: null })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'working', receivedAt: 8 })
  const after = await worker.request('feed.get')
  assert.deepEqual(after.items, [])
  assert.deepEqual(
    after.history.map((h) => [h.key, h.how]),
    [
      ['term_old', 'self'],
      ['term_other', 'terminal'],
      ['term_live', 'approved']
    ]
  )
  assert.deepEqual(worker.posts.filter((p) => p.event === 'feed.changed').at(-1)?.payload, after)

  // A closed terminal; and the history keeps feed.historySize.
  await status('gone', 'waiting', 9)
  file.change(JSON.stringify({ feed: { historySize: 2 } }))
  await new Promise((r) => setTimeout(r, 20))
  await worker.command('next')
  const closed = await worker.request('feed.get')
  assert.deepEqual(closed.history.map((h) => [h.key, h.how]), [['term_gone', 'closed'], ['term_old', 'self']])

  // Feed buttons need feed.enabled; the feed empties when it is off.
  file.change(JSON.stringify({ feed: { enabled: false } }))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(await worker.request('feed.get'), { items: [], history: [] })
  await status('live', 'blocked', 10)
  assert.deepEqual(await worker.request('queue.answer', { key: 'term_live', text: '1', enter: false, as: 'approved' }), {
    ok: false,
    message: 'The feed is turned off (feed.enabled in config.json)'
  })
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('feed: a call a deny rule refused goes straight to Resolved; one an approve rule answered reads auto-approved', async () => {
  const file = memoryConfigFiles()
  file.change(
    JSON.stringify({
      rules: {
        enabled: true,
        list: [
          { action: 'deny', tool: 'Bash', match: 'git push' },
          { action: 'approve', tool: 'Bash', match: '^Bash `npm test`$' }
        ]
      }
    })
  )
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const status = (state: StatusEvent['state'], receivedAt: number) =>
    worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state, receivedAt })
  const push = { agent: 'claude', workspaceId: 'w', terminalId: 'term_live', tool: 'Bash', input: { command: 'git push' } }
  await worker.hooks.fire('agent.tool.before', push)
  await worker.hooks.fire('agent.tool.before', { ...push, input: { command: 'npm test' } })
  await status('blocked', 5)
  assert.deepEqual(worker.host.callsOf('terminal.sendText').at(-1), { terminalId: 'term_live', text: '1', enter: false })
  await status('working', 6)
  const { history } = await worker.request('feed.get')
  assert.deepEqual(
    history.map((h) => [h.key, h.how, h.wants]),
    [
      ['term_live', 'rule-approved', 'Bash `npm test`'],
      ['term_live', 'rule-denied', 'Bash `git push`']
    ]
  )
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('jump log: every jump names its source; a second press of "next" inside 400 ms is ignored and logged', async () => {
  let now = 10_000
  const jumps = memoryJumpLog()
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: () => now, jumpLog: jumps.log })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'waiting', receivedAt: 4 })

  assert.equal(await worker.command('next-key'), 'Jumped to old (waiting)')
  now += 180
  // The same key seen again (a second window), or a status bar click right after: no second jump.
  assert.equal(await worker.command('next-key'), 'Second press within 180 ms ignored')
  now += 100
  assert.equal(await worker.command('next'), 'Second press within 280 ms ignored')
  assert.ok(worker.logs.includes('next: duplicate press ignored (key, 180 ms after key)'))
  assert.ok(worker.logs.includes('next: duplicate press ignored (palette, 280 ms after key)'))

  now += 400
  assert.equal(await worker.command('next'), 'Jumped to live (waiting)')
  now += 1_000
  assert.deepEqual(await worker.request('queue.next'), { message: 'Jumped to old (waiting)' })
  // A Jump on one card is never a duplicate, however soon it follows.
  now += 10
  assert.deepEqual(await worker.request('queue.jump', { key: 'term_live' }), { message: 'Jumped to live (waiting)' })
  assert.ok(worker.logs.includes('jump: key - -> term_old'))
  assert.ok(worker.logs.includes('jump: panel-jump term_old -> term_live'))

  assert.deepEqual(
    jumps.records.flatMap((r) => (r.event === 'jump' || r.event === 'duplicate' ? [[r.event, r.source, r.from, r.to]] : [])),
    [
      ['jump', 'key', null, 'term_old'],
      ['duplicate', 'key', 'term_old', null],
      ['duplicate', 'palette', 'term_old', null],
      ['jump', 'palette', 'term_old', 'term_live'],
      ['jump', 'panel-next', 'term_live', 'term_old'],
      ['jump', 'panel-jump', 'term_old', 'term_live']
    ]
  )
  assert.deepEqual(jumps.records[0], { ts: 10_000, source: 'key', event: 'jump', from: null, to: 'term_old', title: 'old', state: 'waiting', waitedMs: 9_999, sessionType: 'other', queue: 2 })
  assert.deepEqual(jumps.records[1], { ts: 10_180, source: 'key', event: 'duplicate', from: 'term_old', to: null, queue: 2, afterMs: 180, previous: 'key' })
})

test('jump log: a wait that ends says how long and how, with stats off too; panel actions are their name only', async () => {
  let now = 100_000
  const jumps = memoryJumpLog()
  const file = memoryConfigFiles(JSON.stringify({ stats: { enabled: false }, categories: [{ id: 'reviews', match: { titles: ['live*'] } }] }))
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: () => now, jumpLog: jumps.log, configFiles: file.files })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost({}, undefined, { 'workspace.readContext': { ...FOCUSED['workspace.readContext'], workspaceId: 'w2' } }) })
  await new Promise((r) => setTimeout(r, 20))
  jumps.records.length = 0
  const status = (state: 'blocked' | 'waiting' | 'working') =>
    worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'p', terminalId: 'term_live', title: 'live', state, receivedAt: now })
  const waits = () => jumps.records.flatMap((r) => (r.event === 'wait' && r.key === 'term_live' ? [r] : []))

  await status('blocked')
  now += 5_000
  await worker.request('queue.answer', { key: 'term_live', text: 'a private reply', enter: true, as: 'replied' })
  now += 1_000
  await status('working')
  assert.deepEqual(waits(), [{ ts: 106_000, event: 'wait', key: 'term_live', state: 'blocked', sessionType: 'reviews', waitedMs: 6_000, how: 'replied' }])

  now += 1_000
  await status('blocked')
  now += 2_000
  await status('waiting')
  now += 3_000
  await status('working')
  assert.deepEqual(waits().slice(1).map((r) => [r.state, r.waitedMs, r.how]), [['blocked', 2_000, 'state-changed'], ['waiting', 3_000, 'self']])

  await worker.request('queue.hold', { key: 'term_live', action: 'pin' })
  await worker.request('arrows.press', { key: 'Up' })
  assert.deepEqual(jumps.records.filter((r) => r.event === 'action'), [
    { ts: 105_000, event: 'action', name: 'reply' },
    { ts: now, event: 'action', name: 'pin' },
    { ts: now, event: 'action', name: 'arrow' }
  ])
  assert.ok(!JSON.stringify(jumps.records).includes('private'))
  await worker.deactivate()
})

test('status bar: working and idle counts follow each pane; auto jump with no one left adds no note', async () => {
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  const item = (id: string): { text?: string; visible?: boolean } | undefined =>
    (worker.host.callsOf('statusBar.update') as StatusUpdate[]).filter((c) => c.id === id).at(-1)
  // Seeded: one waiting agent (old), nobody working or idle.
  assert.deepEqual([item('needs-you')?.text, item('working')?.visible, item('idle')?.visible], ['1', false, false])

  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'working', receivedAt: 4 })
  assert.deepEqual([item('working')?.text, item('working')?.visible], ['1', true])
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'done', receivedAt: 5 })
  assert.deepEqual([item('working')?.visible, item('idle')?.text, item('idle')?.visible], [false, '1', true])
  // Answered: old goes working, so needs you hides and working shows 1.
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'working', receivedAt: 6 })
  assert.deepEqual([item('needs-you')?.visible, item('working')?.text, item('idle')?.text], [false, '1', '1'])
  // An unchanged item is not sent again.
  const before = worker.host.callsOf('statusBar.update').length
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'old', terminalId: 'term_old', title: 'old', state: 'working', receivedAt: 7 })
  assert.equal(worker.host.callsOf('statusBar.update').length, before)
  assert.ok(!(worker.host.callsOf('statusBar.update') as StatusUpdate[]).some((c) => c.text?.includes('no one else')))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

/** A host with a ticket workspace and a home folder workspace, both named in `workspace.list`. */
const formHost = (settings: Record<string, boolean> = {}) =>
  mockHost({
    settings,
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'w-ticket', kind: 'worktree', name: 'PROJ-1234', path: '/t', branch: 'b', hostId: 'local' },
          { id: 'w-home', kind: 'folder', name: 'home', path: '/home-dir', branch: null, hostId: 'local' }
        ],
        truncated: false
      },
      'agents.list': { agents: [] },
      'terminal.list': { terminals: [], truncated: false },
      'notifications.show': { delivered: true }
    }
  })

/** A stats answer naming the session in each terminal. */
const sessionsRun = (sessions: Record<string, string>): RunResult => ({ ok: true, stdout: JSON.stringify(Object.entries(sessions).map(([handle, session]) => ({ handle, session }))) })

const formWorker = async (settings: Record<string, boolean>, configText: Record<string, unknown> | null, runStats?: () => Promise<RunResult>) => {
  const file = memoryConfigFiles()
  if (configText) file.change(JSON.stringify(configText))
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files, ...(runStats ? { runStats } : {}) })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: formHost(settings) })
  await new Promise((r) => setTimeout(r, 20))
  // Status events tie each terminal to its workspace's list id (the hook names neither).
  await worker.emit('agent.status.changed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', paneKey: 'p1', terminalId: 'term_ticket', title: 'PROJ-1234 agent', state: 'working', receivedAt: 1 })
  await worker.emit('agent.status.changed', { workspaceId: 'ev-home', workspaceListId: 'w-home', paneKey: 'p2', terminalId: 'term_home', title: 'helper', state: 'working', receivedAt: 1 })
  await new Promise((r) => setTimeout(r, 20))
  return { worker, file }
}

const ask = (terminalId: string, questions: JsonValue[], callId = 'call-1') => ({
  agent: 'claude',
  workspaceId: terminalId === 'term_home' ? 'ev-home' : 'ev-ticket',
  terminalId,
  tool: 'AskUserQuestion',
  input: { questions },
  callId
})
const modelQ = { question: 'Which model?', header: 'Model', multiSelect: false, options: [{ label: 'Opus (Recommended)', description: 'deeper' }, { label: 'Sonnet', description: 'faster' }] }
const TICKETS = { id: 'tickets', match: { workspaces: ['PROJ-*'] }, controls: { autoForm: true } }
const ticketOnly = { categories: [TICKETS], autoForm: { delayMinutes: 0 } }

test('auto-form: off by default; on, the generic defaults answer nowhere; a session type with autoForm turns it on there only', async () => {
  const off = await formWorker({}, ticketOnly)
  const call = ask('term_ticket', [modelQ])
  assert.deepEqual(await off.worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  await off.worker.deactivate()

  const defaults = await formWorker({ autoForm: true }, { autoForm: { delayMinutes: 0 } })
  assert.deepEqual(await defaults.worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  assert.ok(defaults.worker.logs.includes('auto-form: left for you (session type other has autoForm off)'))
  await defaults.worker.deactivate()

  const typed = await formWorker({ autoForm: true }, ticketOnly)
  assert.equal(((await typed.worker.hooks.fire('agent.tool.before', call)) as { kind: string }).kind, 'deny')
  const home = ask('term_home', [modelQ])
  assert.deepEqual(await typed.worker.hooks.fire('agent.tool.before', home), { kind: 'continue', event: home })
  assert.ok(typed.worker.logs.includes('auto-form: left for you (session type other has autoForm off)'))
  await typed.worker.deactivate()
})

test('auto-form: old autoForm.workspaces/blockWorkspaces still work, read as session types (blocked first)', async () => {
  const old = await formWorker({ autoForm: true }, { autoForm: { workspaces: ['*'], blockWorkspaces: ['home'], delayMinutes: 0 } })
  assert.ok(old.worker.logs.some((l) => l.includes('autoForm.workspaces/blockWorkspaces: read as 2 category row(s) (blocked, auto-form)')), old.worker.logs.join('\n'))
  const call = ask('term_ticket', [modelQ])
  assert.equal(((await old.worker.hooks.fire('agent.tool.before', call)) as { kind: string }).kind, 'deny')
  const home = ask('term_home', [modelQ])
  assert.deepEqual(await old.worker.hooks.fire('agent.tool.before', home), { kind: 'continue', event: home })
  assert.ok(old.worker.logs.includes('auto-form: left for you (session type blocked has autoForm off)'))
  await old.worker.deactivate()
})

test('auto-form: answers a listed ticket workspace form with its recommended option, logs it, and never answers the same form twice', async () => {
  const { worker } = await formWorker({ autoForm: true }, ticketOnly)
  const call = ask('term_ticket', [modelQ])
  const result = (await worker.hooks.fire('agent.tool.before', call)) as { kind: string; reason?: string }
  assert.equal(result.kind, 'deny')
  assert.ok(result.reason?.includes('Q1 Model: "Which model?" -> Opus (Recommended)'), result.reason)
  assert.ok(worker.logs.includes('auto-form: answered PROJ-1234 in PROJ-1234 call=call-1 (Model: Opus (Recommended))'), worker.logs.filter((l) => l.startsWith('auto-form')).join('\n'))
  await new Promise((r) => setTimeout(r, 20))
  // Feed item and audit line.
  const { history } = await worker.request('feed.get')
  assert.deepEqual(history.map((h) => [h.key, h.how, h.wants]), [['term_ticket', 'auto-form', 'Model: Opus (Recommended)']])
  const audit = worker.host.data().storage[AUTO_FORM_LOG_KEY] as { callId: string; workspace: string; answers: unknown[] }[]
  assert.deepEqual(audit.map((a) => [a.callId, a.workspace, a.answers]), [['call-1', 'PROJ-1234', [{ header: 'Model', label: 'Opus (Recommended)' }]]])
  // The agent asks the same form again: that one goes to Mike.
  const again = ask('term_ticket', [modelQ], 'call-2')
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', again), { kind: 'continue', event: again })
  assert.ok(worker.logs.includes('auto-form: left for you (same form asked again in this pane)'))
  // Other tools pass by untouched.
  const bash = { ...call, tool: 'Bash', input: { command: 'ls' } }
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', bash), { kind: 'continue', event: bash })
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('auto-form skips: a type with autoForm off, deny word, multi-select, zero or two recommended', async () => {
  const { worker } = await formWorker({ autoForm: true }, ticketOnly)
  const cases: [ReturnType<typeof ask>, string][] = [
    [ask('term_home', [modelQ]), 'session type other has autoForm off'],
    [ask('term_ticket', [{ ...modelQ, question: 'Push the branch now?' }]), 'Q1: deny word "push"'],
    [ask('term_ticket', [{ ...modelQ, multiSelect: true }]), 'Q1: multi-select'],
    [ask('term_ticket', [{ ...modelQ, options: [{ label: 'Opus' }, { label: 'Sonnet' }] }]), 'Q1: 0 recommended options'],
    [ask('term_ticket', [modelQ, { ...modelQ, header: 'Two', options: [{ label: 'A (Recommended)' }, { label: 'B (Rec.)' }] }]), 'Q2: 2 recommended options']
  ]
  for (const [call, why] of cases) {
    assert.deepEqual(await worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call }, why)
    assert.ok(worker.logs.includes(`auto-form: left for you (${why})`), why)
  }
  assert.equal(worker.host.data().storage[AUTO_FORM_LOG_KEY], undefined)
  await worker.deactivate()
})

test('auto-form: past perHour it leaves forms for Mike and notifies once; the toggle and status item follow the setting', async () => {
  const { worker } = await formWorker({ autoForm: true }, { categories: [TICKETS], autoForm: { perHour: 1, delayMinutes: 0 } })
  const first = ask('term_ticket', [modelQ])
  assert.equal(((await worker.hooks.fire('agent.tool.before', first)) as { kind: string }).kind, 'deny')
  const other = ask('term_ticket', [{ ...modelQ, header: 'Other' }], 'call-2')
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', other), { kind: 'continue', event: other })
  await worker.hooks.fire('agent.tool.before', ask('term_ticket', [{ ...modelQ, header: 'Third' }], 'call-3'))
  assert.equal((worker.host.callsOf('notifications.show') as { title: string }[]).filter((n) => n.title === 'Auto-form paused').length, 1)
  assert.ok(worker.logs.includes('auto-form: left for you (hourly limit of 1 reached)'))

  const items = () => (worker.host.callsOf('statusBar.update') as { id: string; text?: string; tone?: string }[]).filter((u) => u.id === 'auto-form')
  assert.equal(`${items().at(-1)?.text} ${items().at(-1)?.tone}`, 'Form success')
  assert.equal(await worker.command('toggle-auto-form'), 'Auto-form off')
  assert.equal(worker.host.data().settings.autoForm, false)
  assert.equal(`${items().at(-1)?.text} ${items().at(-1)?.tone}`, 'Form neutral')
  const fourth = ask('term_ticket', [{ ...modelQ, header: 'Fourth' }], 'call-4')
  assert.deepEqual(await worker.hooks.fire('agent.tool.before', fourth), { kind: 'continue', event: fourth })
  assert.equal(await worker.command('toggle-auto-form'), 'Auto-form on for tickets')
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('auto-form allow list: only listed headers are answered, and a deny word still wins', async () => {
  const { worker } = await formWorker({ autoForm: true }, { categories: [TICKETS], autoForm: { delayMinutes: 0, allow: [{ header: modelQ.header, type: 'tickets' }] } })
  const fire = async (questions: JsonValue[]) => ((await worker.hooks.fire('agent.tool.before', ask('term_ticket', questions))) as { kind: string }).kind
  const other = { ...modelQ, header: 'Else' }
  assert.equal(await fire([modelQ, other]), 'continue')
  assert.ok(worker.logs.includes('auto-form: left for you (Q2: header "Else" not in autoForm.allow)'), worker.logs.join('\n'))
  assert.equal(await fire([{ ...modelQ, question: 'Push it?' }]), 'continue')
  assert.ok(worker.logs.includes('auto-form: left for you (Q1: deny word "push")'))
  assert.equal(await fire([modelQ]), 'deny')
  await worker.deactivate()
})

const DENY = { agentStats: { command: ['/bin/stats'] }, categories: [TICKETS], categoryDefaults: { autoForm: true } }
const LEFT_LISTED = 'auto-form: left for you (session in autoForm.denySessions)'
const LEFT_UNKNOWN = 'auto-form: left for you (session name unknown (autoForm.denySessions is set))'

/** Fires one form at a denySessions worker whose panes the stats program names (or fails to), under a title. */
const fireDenied = async (run: RunResult, title: string, dryRun: boolean) => {
  const { worker } = await formWorker({ autoForm: true }, { ...DENY, autoForm: { delayMinutes: 0, allow: [{ header: '*' }], dryRun, denySessions: ['solo'] } }, async () => run)
  await worker.request('panel.visible', { visible: true })
  await worker.emit('agent.status.changed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', paneKey: 'p1', terminalId: 'term_ticket', title, state: 'working', receivedAt: 2 })
  await new Promise((r) => setTimeout(r, 20))
  const { kind } = (await worker.hooks.fire('agent.tool.before', ask('term_ticket', [modelQ]))) as { kind: string }
  const logs = [...worker.logs]
  await worker.deactivate()
  return { kind, logs, wouldAnswer: logs.some((l) => l.includes('would answer') || l.startsWith('auto-form: answered')) }
}

test('auto-form denied sessions: never answered, whatever the type, workspace, title or allow list says, dry run included', async () => {
  for (const dryRun of [false, true]) {
    for (const [run, title] of [
      [sessionsRun({ term_ticket: 'solo' }), 'Fix the login bug'],
      [sessionsRun({ term_ticket: 'other' }), 'Nick · solo']
    ] as const) {
      const denied = await fireDenied(run, title, dryRun)
      assert.deepEqual([denied.kind, denied.wouldAnswer], ['continue', false], title)
      assert.ok(denied.logs.includes(LEFT_LISTED), denied.logs.join('\n'))
    }
    // Another session, named by the stats program: handled as before.
    const other = await fireDenied(sessionsRun({ term_ticket: 'other' }), 'Fix the login bug', dryRun)
    assert.deepEqual([other.kind, other.wouldAnswer], [dryRun ? 'continue' : 'deny', true], other.logs.join('\n'))
  }
})

test('auto-form denied sessions: a topic title with no stats row, or a failed first stats read, is left', async () => {
  for (const dryRun of [false, true]) {
    for (const run of [sessionsRun({ term_else: 'other' }), sessionsRun({}), { ok: false, why: 'exit 1' } as const]) {
      const left = await fireDenied(run, 'Fix the login bug', dryRun)
      assert.deepEqual([left.kind, left.wouldAnswer], ['continue', false])
      assert.ok(left.logs.includes(LEFT_UNKNOWN), left.logs.join('\n'))
    }
  }
})

// Delayed auto-form (autoForm.delayMinutes > 0): the form shows; after the delay Esc, then one [auto-form] message.
const RULE_LINE = '─'.repeat(40)
const FORM_SCREEN = ['☐ Model', 'Which model?', '❯ 1. Opus (Recommended)', '  2. Sonnet', 'Enter to select · Esc to cancel']
const EMPTY_BOX = ['⏺ Interrupted', RULE_LINE, '❯ ', RULE_LINE]
const TYPED_BOX = [RULE_LINE, '❯ something Mike typed', RULE_LINE]

type DelayOptions = { focused?: boolean; cli?: CliResult; cliFn?: OrcaCli; extra?: Record<string, unknown>; storage?: Record<string, JsonValue>; config?: Record<string, unknown>; top?: Record<string, unknown>; sendThrows?: boolean | 'timeout'; runStats?: () => Promise<RunResult>; statsTickMs?: number; settings?: Record<string, boolean>; categories?: JsonValue[] }

const delayWorker = async ({ focused = true, cli = { ok: true }, cliFn, extra = {}, storage = {}, config = {}, top = {}, sendThrows = false, runStats, statsTickMs, settings = { autoForm: true }, categories = [TICKETS] }: DelayOptions = {}) => {
  let now = 1_000_000
  const timers: { fn: () => void; at: number }[] = []
  const screen = { lines: FORM_SCREEN }
  const live = { terminals: [{ id: 'term_ticket' }] }
  const file = memoryConfigFiles()
  file.change(JSON.stringify({ ...top, categories, autoForm: { delayMinutes: 5, ...config } }))
  const formLog = memoryFormLog()
  const orcaCli = memoryOrcaCli(cli)
  const main = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => now,
    schedule: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.push(timer)
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1))
    },
    configFiles: file.files,
    formLog: formLog.log,
    orcaCli: cliFn ?? orcaCli.cli,
    ...(runStats ? { runStats } : {}),
    ...(statsTickMs === undefined ? {} : { statsTickMs })
  })
  const host = mockHost({
    settings,
    storage: { [FIRST_ENABLE_KEY]: true, ...storage },
    results: {
      'workspace.list': { workspaces: [{ id: 'w-ticket', kind: 'worktree', name: 'PROJ-1234', path: '/t', branch: 'b', hostId: 'local' }], truncated: false },
      'agents.list': { agents: [] },
      'terminal.list': () => ({ terminals: live.terminals, truncated: false }),
      'notifications.show': { delivered: true },
      'workspace.readContext': { workspaceId: 'w-ticket', branch: 'b', displayName: 'PROJ-1234', terminals: focused ? [{ id: 'term_ticket' }] : [{ id: 'term_other' }] },
      'terminal.read': () => ({ lines: screen.lines, truncated: false }),
      'terminal.sendText': sendThrows
        ? () => {
            throw hostError(sendThrows === 'timeout' ? 'timeout' : 'action_failed', 'terminal is outside the active worktree')
          }
        : { accepted: true },
      ...extra
    }
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 20))
  const status = (state: StatusEvent['state']) =>
    worker.emit('agent.status.changed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', paneKey: 'p1', terminalId: 'term_ticket', title: 'PROJ-1234 agent', state, receivedAt: now })
  await status('working')
  await new Promise((r) => setTimeout(r, 20))
  /** Moves the clock and runs every timer now due, in order. */
  const advance = async (ms: number) => {
    now += ms
    for (;;) {
      const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      timers.splice(timers.indexOf(due), 1)
      due.fn()
      await new Promise((r) => setTimeout(r, 20))
    }
    await new Promise((r) => setTimeout(r, 20))
  }
  /** The form is asked: the hook passes it on, then the pane waits on it. */
  const askForm = async (callId = 'call-1') => {
    const call = ask('term_ticket', [modelQ], callId)
    assert.deepEqual(await worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
    await status('waiting')
    return call
  }
  const sent = () => worker.host.callsOf('terminal.sendText') as { terminalId: string; text: string; enter: boolean }[]
  return { worker, file, screen, live, advance, askForm, status, sent, records: formLog.records, lines: formLog.lines, cli: orcaCli.sends, timers }
}

test('delayed auto-form: the form shows; after the delay Esc, then once it closed one [auto-form] message with Enter, logged as answered', async () => {
  const d = await delayWorker()
  await d.askForm()
  assert.ok(d.worker.logs.some((l) => l.includes('qualifies; waiting 5 min')))
  await d.advance(4 * 60_000)
  assert.deepEqual(d.sent(), [])
  await d.advance(60_000)
  assert.deepEqual(d.sent(), [{ terminalId: 'term_ticket', text: '\u001b', enter: false }])
  // Esc rejected the call: the pane goes done and the empty input box is back.
  d.screen.lines = EMPTY_BOX
  await d.status('done')
  await d.advance(300)
  const [esc, message] = d.sent()
  assert.equal(esc.text, '\u001b')
  assert.equal(message.enter, true)
  assert.equal(message.text, cancelMessage([{ header: 'Model', question: 'Which model?', label: 'Opus (Recommended)' }]))
  assert.equal(d.sent().length, 2)
  assert.deepEqual(d.cli, [])
  const [record] = d.records()
  assert.deepEqual(
    [record.decision, record.path, record.terminal, record.tool_use_id, record.workspace, record.agent, record.waitedMs],
    ['answered', 'cancel-message', 'term_ticket', 'call-1', 'PROJ-1234', 'claude', 5 * 60_000 + 300]
  )
  assert.deepEqual(record.questions, [{ header: 'Model', text: 'Which model?', options: ['Opus (Recommended)', 'Sonnet'], pick: 'Opus (Recommended)' }])
  assert.ok(record.why.includes('form closed (state)'), record.why)
  assert.equal(d.lines[0].path, '~/.orca-next-agent/auto-form.jsonl')
  const { history } = await d.worker.request('feed.get')
  assert.ok(history.some((h) => h.key === 'term_ticket' && h.how === 'auto-form'), JSON.stringify(history))
  assert.equal((d.worker.host.data().storage[AUTO_FORM_LOG_KEY] as unknown[]).length, 1)
  assert.equal(d.timers.length > 0 ? d.timers.every((t) => t.at > 1_000_000 + 5 * 60_000 + 300) : true, true)
  await d.worker.deactivate()
})

test('delayed auto-form: no Esc when, by the end of the delay, the session is denied, its stats row is gone or the read failed', async () => {
  const cases: readonly (readonly [RunResult, string, string])[] = [
    [sessionsRun({ term_ticket: 'solo' }), 'PROJ-1234 agent', 'session in autoForm.denySessions'],
    [sessionsRun({ term_ticket: 'other' }), 'solo', 'session in autoForm.denySessions'],
    [sessionsRun({}), 'PROJ-1234 agent', 'session name unknown (autoForm.denySessions is set)'],
    [{ ok: false, why: 'exit 1' }, 'PROJ-1234 agent', 'session name unknown (autoForm.denySessions is set)']
  ]
  for (const [later, title, why] of cases) {
    let run = sessionsRun({ term_ticket: 'other' })
    const d = await delayWorker({ config: { denySessions: ['solo'] }, top: { agentStats: { command: ['/bin/stats'], pollSeconds: 15 } }, runStats: async () => run })
    await d.worker.request('panel.visible', { visible: true })
    await new Promise((r) => setTimeout(r, 20))
    await d.askForm()
    assert.ok(d.worker.logs.some((l) => l.includes('qualifies; waiting 5 min')), d.worker.logs.join('\n'))
    run = later
    await d.advance(60_000)
    await d.worker.request('panel.visible', { visible: true })
    await d.worker.emit('agent.status.changed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', paneKey: 'p1', terminalId: 'term_ticket', title, state: 'waiting', receivedAt: 1_060_001 })
    await d.advance(4 * 60_000)
    assert.deepEqual(d.sent(), [])
    assert.deepEqual([d.records()[0].decision, d.records()[0].why], ['left-for-mike', why])
    await d.worker.deactivate()
  }
})

test('delayed auto-form: no state event, but the empty box is back after every check: the message still goes; a form that never closes is left for Mike', async () => {
  const d = await delayWorker()
  await d.askForm()
  await d.advance(5 * 60_000)
  d.screen.lines = EMPTY_BOX
  await d.advance(1_500)
  assert.equal(d.sent().length, 1, 'one check is not enough without an event')
  await d.advance(1_500)
  await d.advance(1_500)
  assert.equal(d.sent().length, 2)
  await d.worker.deactivate()

  const stuck = await delayWorker()
  await stuck.askForm()
  await stuck.advance(5 * 60_000)
  for (let i = 0; i < 3; i++) await stuck.advance(1_500)
  assert.equal(stuck.sent().length, 1)
  assert.deepEqual([stuck.records()[0].decision, stuck.records()[0].why], ['left-for-mike', 'the form did not close'])
  assert.ok((stuck.worker.host.callsOf('notifications.show') as { title: string }[]).some((n) => n.title === 'Auto-form stopped halfway'))
  await stuck.worker.deactivate()
})

test('delayed auto-form: agent.tool.after after the Esc also counts as closed', async () => {
  const d = await delayWorker()
  const call = await d.askForm()
  await d.advance(5 * 60_000)
  await d.worker.hooks.fire('agent.tool.after', call)
  d.screen.lines = EMPTY_BOX
  await d.advance(1_500)
  assert.equal(d.sent().length, 2)
  assert.ok(d.records()[0].why.includes('form closed (tool-after)'))
  await d.worker.deactivate()
})

test('decisions: decisions.get reads the log newest first; each new line posts decisions.changed', async () => {
  const d = await delayWorker()
  assert.deepEqual(await d.worker.request('decisions.get', {}), { enabled: true, path: '~/.orca-next-agent/auto-form.jsonl', entries: [] })
  const call = await d.askForm()
  await d.worker.hooks.fire('agent.tool.after', { ...call, output: { answers: { 'Which model?': 'Sonnet' } } })
  await d.advance(10 * 60_000)
  const got = await d.worker.request('decisions.get', { limit: 5 })
  assert.deepEqual(got.entries.map((e) => [e.decision, e.why]), [['cancelled-pending', 'the form was answered']])
  // New lines name the pane: its title and session type beside the workspace.
  assert.deepEqual(got.entries.map((e) => [e.title, e.workspace, typeof e.type]), [['PROJ-1234 agent', 'PROJ-1234', 'string']])
  const posted = d.worker.posts.filter((p) => p.event === 'decisions.changed').at(-1)
  assert.deepEqual(posted?.payload, got)
  const { events } = await d.worker.request('events.get')
  assert.ok(events.some((e) => e.kind === 'form-cancelled' && e.text === 'Auto-form stopped waiting on PROJ-1234 agent: the form was answered' && e.auto), JSON.stringify(events))
  await d.worker.deactivate()
})

test('delayed auto-form: the wait ends without typing when Mike answers, the pane moves on, auto-form turns off, or the terminal closes', async () => {
  const answered = await delayWorker()
  const call = await answered.askForm()
  await answered.worker.hooks.fire('agent.tool.after', { ...call, output: { answers: { 'Which model?': 'Sonnet' } } })
  await answered.advance(10 * 60_000)
  assert.deepEqual(answered.sent(), [])
  assert.deepEqual([answered.records()[0].decision, answered.records()[0].why], ['cancelled-pending', 'the form was answered'])
  await answered.worker.deactivate()

  const moved = await delayWorker()
  await moved.askForm()
  await moved.status('working')
  await moved.advance(10 * 60_000)
  assert.deepEqual(moved.sent(), [])
  assert.deepEqual([moved.records()[0].decision, moved.records()[0].why], ['cancelled-pending', 'the pane went working'])
  await moved.worker.deactivate()

  const off = await delayWorker()
  await off.askForm()
  assert.equal(await off.worker.command('toggle-auto-form'), 'Auto-form off')
  await off.advance(10 * 60_000)
  assert.deepEqual(off.sent(), [])
  assert.deepEqual([off.records()[0].decision, off.records()[0].why], ['cancelled-pending', 'auto-form turned off'])
  await off.worker.deactivate()

  const closed = await delayWorker()
  await closed.askForm()
  await closed.worker.emit('workspace.removed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', kind: 'worktree', path: '/t' })
  await closed.advance(10 * 60_000)
  assert.deepEqual(closed.sent(), [])
  assert.deepEqual([closed.records()[0].decision, closed.records()[0].why], ['cancelled-pending', 'its workspace was removed'])
  await closed.worker.deactivate()

  const gone = await delayWorker()
  await gone.askForm()
  gone.live.terminals = []
  // A press prunes closed terminals (the poll does too).
  await gone.worker.command('next')
  await gone.advance(10 * 60_000)
  assert.deepEqual(gone.sent(), [])
  assert.deepEqual([gone.records()[0].decision, gone.records()[0].why], ['cancelled-pending', 'its terminal closed'])
  await gone.worker.deactivate()
})

test('delayed auto-form: never types into a pane whose input box holds text, before or after the Esc', async () => {
  const before = await delayWorker()
  await before.askForm()
  before.screen.lines = TYPED_BOX
  await before.advance(5 * 60_000)
  assert.deepEqual(before.sent(), [])
  assert.deepEqual(before.cli, [])
  assert.deepEqual([before.records()[0].decision, before.records()[0].why], ['left-for-mike', 'the input box holds text'])
  assert.deepEqual(before.records()[0].questions.map((q) => q.pick), ['Opus (Recommended)'])
  await before.worker.deactivate()

  const after = await delayWorker()
  await after.askForm()
  await after.advance(5 * 60_000)
  after.screen.lines = TYPED_BOX
  await after.status('done')
  await after.advance(300)
  assert.equal(after.sent().length, 1, 'only the Esc')
  assert.deepEqual([after.records()[0].decision, after.records()[0].why], ['left-for-mike', 'the input box holds text'])
  await after.worker.deactivate()

  // No form on screen (an empty box): something else is up, so nothing is typed.
  const none = await delayWorker()
  await none.askForm()
  none.screen.lines = EMPTY_BOX
  await none.advance(5 * 60_000)
  assert.deepEqual(none.sent(), [])
  assert.equal(none.records()[0].why, 'no form on screen')
  await none.worker.deactivate()
})

test('delayed auto-form: a pane outside the focused workspace goes through the orca CLI, never moving focus', async () => {
  const d = await delayWorker({ focused: false })
  await d.askForm()
  await d.advance(5 * 60_000)
  d.screen.lines = EMPTY_BOX
  await d.status('done')
  await d.advance(300)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual(d.cli.map((s) => [s.terminalId, s.text.slice(0, 11), s.enter]), [['term_ticket', '\u001b', false], ['term_ticket', '[auto-form]', true]])
  assert.deepEqual(d.worker.host.callsOf('terminal.focus'), [])
  assert.equal(d.records()[0].decision, 'answered')
  await d.worker.deactivate()

  // The host call throws for the focused pane: the CLI takes over.
  const thrown = await delayWorker({ sendThrows: true })
  await thrown.askForm()
  await thrown.advance(5 * 60_000)
  assert.deepEqual(thrown.cli.map((s) => s.text), ['\u001b'])
  await thrown.worker.deactivate()
})

test('delayed auto-form: the orca CLI missing or failing leaves the form for Mike with the reason', async () => {
  const d = await delayWorker({ focused: false, cli: { ok: false, error: 'orca CLI not found (orca)' } })
  await d.askForm()
  await d.advance(5 * 60_000)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual([d.records()[0].decision, d.records()[0].why], ['left-for-mike', 'Esc not sent: orca CLI not found (orca)'])
  await d.worker.deactivate()
})

test('decision log: forms left for Mike at the hook get a line; autoForm.log.enabled false writes none; a custom path is used', async () => {
  const d = await delayWorker({ config: { log: { enabled: true, path: '/tmp/x/af.jsonl' } } })
  const pushQ = ask('term_ticket', [{ ...modelQ, question: 'Push the branch now?' }])
  await d.worker.hooks.fire('agent.tool.before', pushQ)
  assert.deepEqual([d.records()[0].decision, d.records()[0].why, d.records()[0].path, d.records()[0].waitedMs], ['left-for-mike', 'Q1: deny word "push"', null, 0])
  assert.equal(d.lines[0].path, '/tmp/x/af.jsonl')
  await d.worker.deactivate()

  const quiet = await delayWorker({ config: { log: { enabled: false, path: '~/af.jsonl' } } })
  await quiet.worker.hooks.fire('agent.tool.before', pushQ)
  assert.deepEqual(quiet.records(), [])
  await quiet.worker.deactivate()

  // The instant path (delayMinutes 0) logs instant-deny.
  const instant = await delayWorker({ config: { delayMinutes: 0 } })
  assert.equal(((await instant.worker.hooks.fire('agent.tool.before', ask('term_ticket', [modelQ]))) as { kind: string }).kind, 'deny')
  assert.deepEqual([instant.records()[0].decision, instant.records()[0].path], ['answered', 'instant-deny'])
  await instant.worker.deactivate()
})

test('first enable: one notice that logs are on, with the path and how to change it, remembered in storage', async () => {
  const d = await delayWorker({ storage: { [FIRST_ENABLE_KEY]: false } })
  await new Promise((r) => setTimeout(r, 20))
  const notices = () => (d.worker.host.callsOf('notifications.show') as { title: string; body: string }[]).filter((n) => n.title === 'Auto-form decision logs are on')
  // Already on at start and never shown: shown now.
  assert.equal(notices().length, 1)
  assert.ok(notices()[0].body.includes('~/.orca-next-agent/auto-form.jsonl'))
  assert.equal(d.worker.host.data().storage[FIRST_ENABLE_KEY], true)
  assert.equal(await d.worker.command('toggle-auto-form'), 'Auto-form off')
  assert.equal(await d.worker.command('toggle-auto-form'), 'Auto-form on for tickets')
  assert.equal(notices().length, 1)
  await d.worker.deactivate()

  // Off at start: the toggle turns it on, and the note rides in its answer too.
  const file = memoryConfigFiles()
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, configFiles: file.files })
  const fresh = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: formHost({}) })
  await new Promise((r) => setTimeout(r, 20))
  const answer = (await fresh.command('toggle-auto-form')) as string
  assert.ok(answer.startsWith('Auto-form on, but no session type has autoForm on (categories in config.json), so it answers nothing yet. Auto-form decision logs are on.'), answer)
  assert.ok(answer.includes('autoForm.log.enabled'))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal((fresh.host.callsOf('notifications.show') as { title: string }[]).filter((n) => n.title === 'Auto-form decision logs are on').length, 1)
  assert.equal(fresh.host.data().storage[FIRST_ENABLE_KEY], true)
  await fresh.deactivate()
})

// Knobs (0.9.4): allowTerminalSend, autoForm.dryRun and activeHours, the bot session type,
// jump.duplicatePressMs from config, permissions.get.

/** A worker on liveHost with a config file, so a test can set knobs. */
/** `duplicatePressMs` null leaves it out of Deps, so config.json decides. */
const knobWorker = async (configText: Record<string, unknown>, duplicatePressMs: number | null = 0) => {
  const file = memoryConfigFiles()
  file.change(JSON.stringify(configText))
  const calls: string[] = []
  const main = makeWorker({
    revealTab: async (terminalId: string) => (calls.push(terminalId), { ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    configFiles: file.files,
    ...(duplicatePressMs === null ? {} : { duplicatePressMs })
  })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost() })
  await new Promise((r) => setTimeout(r, 20))
  return { worker, file, calls, sends: (): unknown[] => worker.host.callsOf('terminal.sendText') }
}

/** A window that leaves out `now`: from one hour after it to two hours after it, local time. */
const hoursWithout = (now: number) => {
  const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const d = new Date(now)
  const at = d.getHours() * 60 + d.getMinutes()
  return { from: hhmm(at + 60), to: hhmm(at + 120) }
}

const BLOCKED_SEND = 'Typing into terminals is turned off (allowTerminalSend in config.json)'

test('allowTerminalSend false: queue.answer and approve rules type nothing', async () => {
  const { worker, sends } = await knobWorker({ allowTerminalSend: false, rules: { enabled: true, list: [{ action: 'approve', tool: 'Bash' }] } })
  assert.deepEqual(await worker.request('queue.answer', { key: 'term_old', text: '1', enter: false }), { ok: false, message: BLOCKED_SEND })
  const npm = { agent: 'claude', workspaceId: 'w', terminalId: 'term_live', tool: 'Bash', input: { command: 'npm test' }, callId: 'c1' }
  await worker.hooks.fire('agent.tool.before', npm)
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'term_live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: Date.now() })
  assert.deepEqual(sends(), [])
  assert.ok(worker.logs.includes(`rules: no auto approval for Bash \`npm test\` (${BLOCKED_SEND})`), worker.logs.filter((l) => l.startsWith('rules')).join('\n'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('autoForm.dryRun turned on while a form waits: the form is left alone', async () => {
  const d = await delayWorker()
  await d.askForm()
  d.file.change(JSON.stringify({ categories: [TICKETS], autoForm: { delayMinutes: 5, dryRun: true } }))
  await d.advance(5 * 60_000)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual(d.cli, [])
  assert.deepEqual([d.records()[0].decision, d.records()[0].why], ['left-for-mike', 'dry run was turned on while the form waited'])
  await d.worker.deactivate()
})

test('allowTerminalSend false: a delayed auto-form never sends its Esc and is left for Mike', async () => {
  const d = await delayWorker({ top: { allowTerminalSend: false } })
  await d.askForm()
  await d.advance(5 * 60_000)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual(d.cli, [])
  assert.deepEqual([d.records()[0].decision, d.records()[0].why], ['left-for-mike', BLOCKED_SEND])
  await d.worker.deactivate()
})

test('a pauseAll left on by an older version stops nothing: auto-form follows its own switch', async () => {
  const { worker } = await formWorker({ autoForm: true, pauseAll: true }, ticketOnly)
  const call = ask('term_ticket', [modelQ])
  assert.equal(((await worker.hooks.fire('agent.tool.before', call)) as { kind: string }).kind, 'deny')
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('autoForm.dryRun: logs what it would answer with dryRun true, answers nothing, and says so in the toggle', async () => {
  const d = await delayWorker({ config: { delayMinutes: 0, dryRun: true } })
  const call = ask('term_ticket', [modelQ])
  assert.deepEqual(await d.worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  const [record] = d.records()
  assert.deepEqual([record.decision, record.why, record.dryRun, record.path], ['left-for-mike', 'dry run: would answer', true, 'instant-deny'])
  assert.deepEqual(record.questions.map((q) => q.pick), ['Opus (Recommended)'])
  assert.ok(d.worker.logs.some((l) => l.startsWith('auto-form: dry run, would answer')))
  assert.equal(d.worker.host.data().storage[AUTO_FORM_LOG_KEY], undefined)
  assert.equal(await d.worker.command('toggle-auto-form'), 'Auto-form off')
  assert.equal(await d.worker.command('toggle-auto-form'), 'Auto-form on for tickets (dry run: it answers nothing)')
  await d.worker.deactivate()
})

// A dry run with the Auto-form switch off: every form is checked and logged, and nothing else happens.

/** Everything auto-form could do besides logging, as a worker's host saw it. */
const formEffects = (d: Awaited<ReturnType<typeof delayWorker>>) => ({
  sent: d.sent(),
  cli: d.cli,
  notices: (d.worker.host.callsOf('notifications.show') as { title: string }[]).filter((n) => n.title.startsWith('Auto-form')),
  audit: d.worker.host.data().storage[AUTO_FORM_LOG_KEY]
})
const NO_EFFECTS = { sent: [], cli: [], notices: [], audit: undefined }

test('switch off: no form is answered, cancelled, typed, timed or notified, at any delay, dry run or not', async () => {
  for (const dryRun of [false, true]) {
    for (const delayMinutes of [0, 5]) {
      // perHour 0 is the path that notifies when the switch is on.
      for (const perHour of [10, 0]) {
        const d = await delayWorker({ settings: { autoForm: false }, config: { delayMinutes, dryRun, perHour } })
        const before = d.timers.length
        const call = ask('term_ticket', [modelQ])
        assert.deepEqual(await d.worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
        assert.equal(d.timers.length, before)
        await d.status('waiting')
        await d.advance(60 * 60_000)
        const name = `dryRun ${dryRun}, delay ${delayMinutes}, perHour ${perHour}`
        assert.deepEqual(formEffects(d), NO_EFFECTS, name)
        assert.ok(d.records().every((r) => r.decision === 'left-for-mike'), name)
        assert.equal(d.records().length, dryRun ? 1 : 0, name)
        assert.deepEqual((await d.worker.request('feed.get')).history.filter((h) => h.how === 'auto-form'), [], name)
        await d.worker.deactivate()
      }
    }
  }
})

test('switch off, dryRun false: nothing is checked, logged or read, as before', async () => {
  let reads = 0
  const d = await delayWorker({
    settings: { autoForm: false },
    config: { denySessions: ['solo'] },
    top: { agentStats: { command: ['/bin/stats'] } },
    statsTickMs: 5,
    runStats: async () => ((reads += 1), sessionsRun({ term_ticket: 'other' }))
  })
  await d.askForm()
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual([d.records(), reads], [[], 0])
  assert.ok(!d.worker.logs.some((l) => l.startsWith('auto-form: left') || l.startsWith('auto-form: dry run')), d.worker.logs.join('\n'))
  await d.worker.deactivate()
})

test('switch off, dryRun true: a qualifying form logs its picks, another its reason, each with switchOn false; on, the field is absent', async () => {
  const d = await delayWorker({ settings: { autoForm: false }, config: { dryRun: true } })
  const lines = () => d.records().map((r) => [r.decision, r.why, r.dryRun, r.switchOn, r.questions.map((q) => q.pick)])
  await d.worker.hooks.fire('agent.tool.before', ask('term_ticket', [modelQ]))
  await d.worker.hooks.fire('agent.tool.before', ask('term_ticket', [{ ...modelQ, question: 'Push it?' }], 'call-2'))
  const picked = ['left-for-mike', 'dry run: would answer', true, false, ['Opus (Recommended)']]
  const left = ['left-for-mike', 'Q1: deny word "push"', undefined, false, [null]]
  assert.deepEqual(lines(), [picked, left])
  // No budget spent: the same form qualifies again.
  await d.worker.hooks.fire('agent.tool.before', ask('term_ticket', [modelQ], 'call-3'))
  assert.deepEqual(lines()[2], picked)
  // Other tools are not logged.
  await d.worker.hooks.fire('agent.tool.before', { ...ask('term_ticket', [], 'call-4'), tool: 'Bash', input: { command: 'ls' } })
  assert.equal(d.records().length, 3)
  await d.worker.command('toggle-auto-form')
  await d.worker.hooks.fire('agent.tool.before', ask('term_ticket', [modelQ], 'call-5'))
  assert.deepEqual([d.records()[3].dryRun, 'switchOn' in d.records()[3]], [true, false])
  await d.worker.deactivate()
})

test('switch off, dryRun true: session names are read with no panel in view, so denySessions judges by name', async () => {
  for (const [session, why] of [
    ['other', 'dry run: would answer'],
    ['solo', 'session in autoForm.denySessions']
  ] as const) {
    const d = await delayWorker({
      settings: { autoForm: false },
      config: { dryRun: true, denySessions: ['solo'] },
      top: { agentStats: { command: ['/bin/stats'] } },
      statsTickMs: 5,
      runStats: async () => sessionsRun({ term_ticket: session })
    })
    await d.askForm()
    assert.deepEqual(d.records().map((r) => [r.why, r.switchOn]), [[why, false]])
    await d.worker.deactivate()
  }
})

test('switch off, dryRun true: workspace names are read with the panel off, at start and when the dry run is turned on later', async () => {
  const top = { panel: { enabled: false }, categoryDefaults: { autoForm: true } }
  const start = await delayWorker({ settings: { autoForm: false }, config: { dryRun: true }, top, categories: [] })
  await start.askForm()
  assert.deepEqual(start.records().map((r) => [r.workspace, r.why]), [['PROJ-1234', 'dry run: would answer']])
  await start.worker.deactivate()

  const later = await delayWorker({ settings: { autoForm: false }, top, categories: [] })
  await later.askForm()
  assert.deepEqual(later.records(), [])
  later.file.change(JSON.stringify({ ...top, autoForm: { dryRun: true } }))
  await new Promise((r) => setTimeout(r, 20))
  await later.askForm('call-2')
  assert.deepEqual(later.records().map((r) => [r.workspace, r.why]), [['PROJ-1234', 'dry run: would answer']])
  await later.worker.deactivate()
})

test('autoForm.activeHours: outside the window a form is left for Mike with the reason', async () => {
  const window = hoursWithout(1_000_000)
  const d = await delayWorker({ config: { delayMinutes: 0, activeHours: window } })
  const call = ask('term_ticket', [modelQ])
  assert.deepEqual(await d.worker.hooks.fire('agent.tool.before', call), { kind: 'continue', event: call })
  assert.deepEqual([d.records()[0].decision, d.records()[0].why], ['left-for-mike', `outside autoForm.activeHours ${window.from}-${window.to}`])
  await d.worker.deactivate()

  // The whole day (from equal to to) answers as usual.
  const all = await delayWorker({ config: { delayMinutes: 0, activeHours: { from: '00:00', to: '00:00' } } })
  assert.equal(((await all.worker.hooks.fire('agent.tool.before', call)) as { kind: string }).kind, 'deny')
  await all.worker.deactivate()
})

test('bot session type: a structured agent session stays out of the line and the jumps, and shows in the bots item', async () => {
  const { worker, calls } = await knobWorker({})
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'term_live', terminalId: 'term_live', title: 'structured-agent-session-x', state: 'waiting', receivedAt: 4 })
  assert.deepEqual((await worker.request('queue.get')).rows.map((r) => r.key), ['term_old'])
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.equal(await worker.command('next'), 'Jumped to old (waiting)')
  assert.deepEqual(calls, ['term_old', 'term_old'])
  const bots = (worker.host.callsOf('statusBar.update') as StatusUpdate[]).filter((u) => u.id === 'bots').at(-1)
  assert.deepEqual([bots?.text, bots?.visible], ['1', true])
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('jump.duplicatePressMs: read from config.json when Deps leaves it out', async () => {
  const fallback = await knobWorker({}, null)
  assert.equal(await fallback.worker.command('next'), 'Jumped to old (waiting)')
  assert.ok(((await fallback.worker.command('next')) as string).startsWith('Second press within'))
  assert.deepEqual(fallback.calls, ['term_old'])
  await fallback.worker.deactivate()

  const off = await knobWorker({ jump: { duplicatePressMs: 0 } }, null)
  await off.worker.command('next')
  await off.worker.command('next')
  assert.deepEqual(off.calls, ['term_old', 'term_old'])
  await off.worker.deactivate()
})

test('permissions.get: one row per capability, with each gate as it is now', async () => {
  const { worker, file } = await knobWorker({})
  const sendGates = async () => Object.fromEntries((await worker.request('permissions.get')).rows.find((r) => r.capability === 'terminal:send')?.gates.map((g) => [g.key, g.on]) ?? [])
  const { rows } = await worker.request('permissions.get')
  assert.ok(rows.some((r) => r.capability === 'agent:read' && r.gates.length === 0))
  assert.equal((await sendGates())['config:allowTerminalSend'], true)
  file.change(JSON.stringify({ allowTerminalSend: false }))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal((await sendGates())['config:allowTerminalSend'], false)
  await worker.deactivate()
})

test('files.open: links the file into the focused workspace and opens it by its relative path; falls back to Copy with the reason', async () => {
  const links: [string, string][] = []
  const linker: FileLinker = (root, source) => (links.push([root, source]), { ok: true, relative: '.orca-next-agent/config.json' })
  const host = (path: string, hostId: string, focused: string) =>
    mockHost({
      results: {
        'workspace.list': { workspaces: [{ id: 'w', kind: 'worktree', name: 'w', path, branch: 'b', hostId }], truncated: false },
        'agents.list': { agents: [] },
        'terminal.list': { terminals: [], truncated: false },
        'workspace.readContext': { workspaceId: focused, branch: 'b', displayName: 'w', terminals: [] },
        'editor.open': { opened: true }
      }
    })
  const mount = async (fileLinker: FileLinker, path = '/repo', hostId = 'local', focused = 'w') => {
    const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote: noPairedHosts, pollMs: 0, now: Date.now, fileLinker })
    const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: host(path, hostId, focused) })
    await new Promise((r) => setTimeout(r, 20))
    return worker
  }

  const worker = await mount(linker)
  const answer = await worker.request('files.open', { file: 'config' })
  assert.deepEqual(answer, { ok: true, path: 'memory', message: 'Opened memory (as .orca-next-agent/config.json in this workspace)' })
  assert.deepEqual(links, [['/repo', 'memory']])
  assert.deepEqual(worker.host.callsOf('editor.open'), [{ workspaceId: 'w', path: '.orca-next-agent/config.json' }])
  await worker.deactivate()

  const failing = await mount(() => ({ ok: false, why: 'EXDEV: cross-device link' }))
  assert.deepEqual(await failing.request('files.open', { file: 'config' }), {
    ok: false,
    path: 'memory',
    message: 'Could not put it in this workspace (EXDEV: cross-device link); copy the path'
  })
  assert.deepEqual(failing.host.callsOf('editor.open'), [])
  await failing.deactivate()

  const paired = await mount(linker, '/far', 'runtime:env')
  assert.equal((await paired.request('files.open', { file: 'config' })).message, 'This workspace is on a paired host; copy the path')
  await paired.deactivate()

  // A focused workspace the list does not hold.
  const nowhere = await mount(linker, '/repo', 'local', 'w-new')
  assert.equal((await nowhere.request('files.open', { file: 'config' })).message, 'Orca did not say where this workspace is; copy the path')
  assert.equal(links.length, 1)
  await nowhere.deactivate()
})

test('categories.preview: sorts the panes it knows under a draft, says which ones move, and writes nothing', async () => {
  const { worker, file } = await knobWorker({ categories: [{ id: 'olds', match: { titles: ['old'] } }] })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'busy', terminalId: 'term_busy', title: 'x-review', state: 'working', receivedAt: 5 })
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 's', terminalId: 'term_s', title: 'structured-agent-session-1', state: 'working', receivedAt: 6 })
  const before = file.text()
  const draft = [
    { id: 'reviews', label: 'Reviews', match: { titles: ['*-review', ''] } },
    { id: 'olds', match: { titles: ['old'] }, controls: { autoJump: false } }
  ]
  const { panes } = await worker.request('categories.preview', { categories: draft, categoryDefaults: DEFAULT_CONFIG.categoryDefaults })
  assert.deepEqual(
    panes.map((p) => [p.key, p.id, p.label, p.was?.label ?? null]),
    [
      ['term_old', 'olds', 'olds', null],
      ['term_busy', 'reviews', 'Reviews', 'Everything else'],
      ['term_s', 'bot', 'Bots', null]
    ]
  )
  // An empty draft moves the old pane back to Everything else.
  const empty = await worker.request('categories.preview', { categories: [], categoryDefaults: DEFAULT_CONFIG.categoryDefaults })
  assert.deepEqual(empty.panes.find((p) => p.key === 'term_old'), { key: 'term_old', title: 'old', id: 'other', label: 'Everything else', was: { id: 'olds', label: 'olds' } })
  assert.equal(file.text(), before)
  await worker.deactivate()
})

// Enter and the button grid (0.9.12): on only while the last jump's pane is the focused terminal, read
// from the CLI's layouts. The fake reveal moves Orca's focus to the pane it opens, like Orca does.

const gridButtons = [
  { label: 'Stop', type: 'key', value: 'Ctrl+C' },
  { label: 'Ship', type: 'skill', value: '/ship ' },
  { label: 'Go on', type: 'prompt', value: 'keep going' }
]

/** Leaf ids of the two panes in workspace w's one tab. */
const LEAF: Readonly<Record<string, string>> = { term_old: 'leaf-old', term_live: 'leaf-live' }

/**
 * A worker with `panel.buttons`, focused workspace w (term_old waiting, term_live blocked, side by side
 * in one tab) and a layouts read whose active leaf a test moves. Focus starts on live.
 */
const gridWorker = async (top: Record<string, unknown> = {}, layoutsRead: 'ok' | 'fail' = 'ok') => {
  const file = memoryConfigFiles()
  file.change(JSON.stringify({ panel: { buttons: gridButtons }, ...top }))
  const cli = memoryOrcaCli()
  const focus: { leaf: string; fail?: boolean; stuck?: boolean } = { leaf: 'leaf-live' }
  let reads = 0
  const tree = () => ({
    type: 'group',
    activeTabId: 'tab-1',
    tabs: [{ tabId: 'tab-1', title: 'agents', activeLeafId: focus.leaf, panes: { type: 'pane-split', first: { type: 'terminal', handle: 'term_old', leafId: 'leaf-old', title: 'old' }, second: { type: 'terminal', handle: 'term_live', leafId: 'leaf-live', title: 'live' } } }]
  })
  const main = makeWorker({
    revealTab: async (terminalId: string) => {
      if (!focus.stuck) focus.leaf = LEAF[terminalId] ?? focus.leaf
      return { ok: true }
    },
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    focusPollMs: 0,
    now: Date.now,
    duplicatePressMs: 0,
    configFiles: file.files,
    orcaCli: cli.cli,
    orcaLayouts: async () => {
      reads += 1
      return layoutsRead === 'fail' || focus.fail ? { ok: false, why: 'orca CLI not found (orca)' } : { ok: true, layouts: [{ worktreeId: 'w', root: tree() }] }
    }
  })
  const context = { workspaceId: 'w', branch: 'b', displayName: 'REN-1', terminals: [{ id: 'term_old' }, { id: 'term_live' }] }
  const host = liveHost({}, [{ id: 'term_old' }, { id: 'term_live' }], { 'workspace.readContext': context })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 4 })
  await worker.emit('workspace.changed', { context })
  await new Promise((r) => setTimeout(r, 10))
  return {
    worker,
    cli,
    focus,
    reads: () => reads,
    sends: (): unknown[] => worker.host.callsOf('terminal.sendText'),
    gridPosts: () => worker.posts.filter((p) => p.event === 'buttons.changed').map((p) => p.payload),
    enterPosts: () => worker.posts.filter((p) => p.event === 'enter.changed').map((p) => p.payload)
  }
}

const onTarget = (terminalId: string, title: string) => ({ ok: true, target: { terminalId, title, workspace: 'REN-1' } })

test('gate: Enter and the grid are off before a jump, on after one while its pane has focus, off when focus moves, on again when it comes back', async () => {
  const g = await gridWorker()
  const first = { ok: false, why: 'Jump to a pane first' }
  assert.deepEqual(await g.worker.request('buttons.get'), first)
  assert.deepEqual(await g.worker.request('enter.get'), first)
  assert.deepEqual(await g.worker.request('buttons.press', { index: 0, label: 'Stop' }), { ok: false, message: first.why })
  assert.deepEqual(await g.worker.request('enter.send'), { ok: false, message: first.why })
  assert.ok(g.worker.logs.includes(`button: Stop refused (${first.why})`))
  assert.ok(g.worker.logs.includes(`enter: refused (${first.why})`))
  assert.deepEqual(g.sends(), [])

  // Jump to next opens old and focuses it: both turn on, and the target is old.
  assert.deepEqual(await g.worker.request('queue.next'), { message: 'Jumped to old (waiting)' })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(await g.worker.request('buttons.get'), onTarget('term_old', 'old'))
  assert.deepEqual(await g.worker.request('enter.get'), { ok: true, title: 'old', terminalId: 'term_old' })
  assert.deepEqual(g.gridPosts().at(-1), onTarget('term_old', 'old'))
  assert.deepEqual(g.enterPosts().at(-1), { ok: true, title: 'old', terminalId: 'term_old' })

  // Key bytes alone, skill text without Enter, prompt text with it; Enter is a raw "\r". All to old, through the host call.
  assert.deepEqual(await g.worker.request('buttons.press', { index: 0, label: 'Stop' }), { ok: true, message: 'Stop -> old' })
  assert.deepEqual(await g.worker.request('buttons.press', { index: 1, label: 'Ship' }), { ok: true, message: 'Ship -> old' })
  assert.deepEqual(await g.worker.request('buttons.press', { index: 2, label: 'Go on' }), { ok: true, message: 'Go on -> old' })
  assert.deepEqual(await g.worker.request('enter.send'), { ok: true, message: 'Pressed Enter in old' })
  assert.deepEqual(g.sends(), [
    { terminalId: 'term_old', text: '\u0003', enter: false },
    { terminalId: 'term_old', text: '/ship ', enter: false },
    { terminalId: 'term_old', text: 'keep going', enter: true },
    { terminalId: 'term_old', text: '\r', enter: false }
  ])
  assert.ok(g.worker.logs.includes('button: Stop -> old'))
  assert.ok(g.worker.logs.includes('enter: sent to old'))
  assert.deepEqual(g.cli.sends, [])

  // Focus moves to live (a click in Orca): off, with why. The press re-reads focus, so the worker refuses even with no poll.
  g.focus.leaf = 'leaf-live'
  const moved = 'Focus moved to live; jump or click back to enable'
  assert.deepEqual(await g.worker.request('buttons.press', { index: 0, label: 'Stop' }), { ok: false, message: moved })
  assert.deepEqual(await g.worker.request('enter.send'), { ok: false, message: moved })
  assert.deepEqual(g.gridPosts().at(-1), { ok: false, why: moved })
  assert.deepEqual(g.enterPosts().at(-1), { ok: false, why: moved })
  assert.equal(g.sends().length, 4)

  // Focus comes back to old: on again.
  g.focus.leaf = 'leaf-old'
  assert.deepEqual(await g.worker.request('buttons.get'), onTarget('term_old', 'old'))
  assert.deepEqual(await g.worker.request('enter.send'), { ok: true, message: 'Pressed Enter in old' })

  // A card's Jump to live moves the target with focus.
  assert.deepEqual(await g.worker.request('queue.jump', { key: 'term_live' }), { message: 'Jumped to live (blocked)' })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(await g.worker.request('buttons.press', { index: 0, label: 'Stop' }), { ok: true, message: 'Stop -> live' })
  assert.deepEqual(g.sends().at(-1), { terminalId: 'term_live', text: '\u0003', enter: false })

  // A panel that still showed old when it was pressed (the jump to live came between): refused, nothing typed.
  const changed = 'The target changed to live; check it and press again'
  assert.deepEqual(await g.worker.request('enter.send', { shown: 'term_old' }), { ok: false, message: changed })
  assert.deepEqual(await g.worker.request('arrows.press', { key: 'Up', shown: 'term_old' }), { ok: false, message: changed })
  assert.deepEqual(await g.worker.request('enter.send', { shown: 'term_live' }), { ok: true, message: 'Pressed Enter in live' })
  const typed = g.sends().length

  // Orca stops saying which pane has focus: the pane the last read named no longer counts, so Enter is off.
  g.focus.fail = true
  assert.deepEqual(await g.worker.request('enter.send', { shown: 'term_live' }), { ok: false, message: "Can't tell which pane has focus (orca CLI not found (orca))" })
  assert.equal(g.sends().length, typed)
  g.focus.fail = false

  // Right after a jump, while Orca still shows the old pane in front: "checking", not "focus moved".
  g.focus.stuck = true
  await g.worker.request('queue.jump', { key: 'term_old' })
  assert.deepEqual(await g.worker.request('buttons.get'), { ok: false, why: 'Jump to old: checking that it has focus…' })
  assert.deepEqual(g.worker.host.refusals, [])
  await g.worker.deactivate()
})

test('gate: refused when the list changed under the press, typing is off, or focus cannot be read', async () => {
  const g = await gridWorker()
  assert.deepEqual(await g.worker.request('buttons.press', { index: 0, label: 'Ship' }), { ok: false, message: 'The buttons changed; press again' })
  assert.deepEqual(await g.worker.request('buttons.press', { index: 7, label: 'Stop' }), { ok: false, message: 'The buttons changed; press again' })
  assert.ok(g.worker.logs.includes('button: Ship refused (the buttons changed; press again)'))
  assert.deepEqual(g.sends(), [])
  await g.worker.deactivate()

  const off = await gridWorker({ allowTerminalSend: false })
  await off.worker.request('queue.next')
  assert.deepEqual(await off.worker.request('buttons.press', { index: 0, label: 'Stop' }), { ok: false, message: BLOCKED_SEND })
  assert.deepEqual(await off.worker.request('enter.send'), { ok: false, message: BLOCKED_SEND })
  assert.ok(off.worker.logs.includes(`button: Stop refused (${BLOCKED_SEND})`))
  assert.deepEqual(off.sends(), [])
  await off.worker.deactivate()

  const blind = await gridWorker({}, 'fail')
  await blind.worker.request('queue.next')
  const why = "Can't tell which pane has focus (orca CLI not found (orca))"
  assert.deepEqual(await blind.worker.request('buttons.get'), { ok: false, why })
  assert.deepEqual(await blind.worker.request('enter.send'), { ok: false, message: why })
  assert.deepEqual(blind.sends(), [])
  await blind.worker.deactivate()
})

test('gate: a closed target turns both off; no jump means no layout reads', async () => {
  const g = await gridWorker()
  await g.worker.request('queue.jump', { key: 'term_live' })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(await g.worker.request('enter.get'), { ok: true, title: 'live', terminalId: 'term_live' })
  await g.worker.emit('workspace.removed', { workspaceId: 'w', kind: 'worktree', path: '/w' })
  const gone = { ok: false, why: 'live is gone (its terminal closed)' }
  assert.deepEqual(g.enterPosts().at(-1), gone)
  assert.deepEqual(await g.worker.request('enter.send'), { ok: false, message: gone.why })
  await g.worker.deactivate()

  const idle = await gridWorker()
  await idle.worker.request('buttons.get')
  await idle.worker.request('enter.get')
  assert.equal(idle.reads(), 0)
  await idle.worker.deactivate()
})

test('arrows: each sends its key bytes to the gated pane; refused before a jump and when focus moved', async () => {
  const g = await gridWorker()
  assert.deepEqual(await g.worker.request('arrows.press', { key: 'Up' }), { ok: false, message: 'Jump to a pane first' })
  await g.worker.request('queue.next')
  await new Promise((r) => setTimeout(r, 10))
  for (const key of ['Left', 'Up', 'Down', 'Right'] as const) assert.deepEqual(await g.worker.request('arrows.press', { key }), { ok: true, message: `${key} -> old` })
  assert.deepEqual(g.sends().map((x) => (x as { text: string }).text), ['\u001b[D', '\u001b[A', '\u001b[B', '\u001b[C'])
  assert.ok(g.worker.logs.includes('arrow: Up -> old'))
  g.focus.leaf = 'leaf-live'
  assert.deepEqual(await g.worker.request('arrows.press', { key: 'Down' }), { ok: false, message: 'Focus moved to live; jump or click back to enable' })
  assert.ok(g.worker.logs.includes('arrow: Down refused (Focus moved to live; jump or click back to enable)'))
  assert.equal(g.sends().length, 4)
  await g.worker.deactivate()
})

/** Three panes in one workspace: `shell` runs no agent; old and live wait. `reveal` moves the fake focus, unless `closed` names the pane. */
const backWorker = async (settings: Record<string, boolean> = {}, layouts: 'ok' | 'fail' = 'ok') => {
  const focus = { id: 'term_shell' }
  const closed = new Set<string>()
  const jumps = memoryJumpLog()
  const ids = ['term_shell', 'term_old', 'term_live']
  const leaf = (id: string) => ({ type: 'terminal', handle: id, leafId: id, title: id.slice(5) })
  const main = makeWorker({
    revealTab: async (id: string) => {
      if (closed.has(id)) return { ok: false, reason: 'closed' }
      focus.id = id
      return { ok: true }
    },
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    focusPollMs: 0,
    now: Date.now,
    duplicatePressMs: 0,
    jumpLog: jumps.log,
    orcaLayouts: async () =>
      layouts === 'fail'
        ? { ok: false, why: 'orca CLI not found (orca)' }
        : { ok: true, layouts: [{ worktreeId: 'w', root: { type: 'group', activeTabId: 't', tabs: [{ tabId: 't', title: 'tab', activeLeafId: focus.id, panes: { type: 'pane-split', kids: ids.map(leaf) } }] } }] }
  })
  const context = { workspaceId: 'w', branch: 'b', displayName: 'REN-1', terminals: ids.map((id) => ({ id })) }
  const live = () => ids.filter((id) => !closed.has(id)).map((id) => ({ id }))
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host: liveHost({}, live(), { 'workspace.readContext': context }, settings) })
  await new Promise((r) => setTimeout(r, 20))
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'live', terminalId: 'term_live', title: 'live', state: 'blocked', receivedAt: 4 })
  await worker.emit('workspace.changed', { context })
  await new Promise((r) => setTimeout(r, 10))
  return {
    worker,
    focus,
    closed,
    jumps,
    close: (id: string): void => {
      closed.add(id)
      worker.host.respond('terminal.list', { terminals: live(), truncated: false })
    }
  }
}

test('back: returns to the pane a jump left, agent or not, one step per press, and types nothing', async () => {
  const b = await backWorker()
  assert.equal(await b.worker.request('back.get'), null)
  assert.deepEqual(await b.worker.request('back.go'), { message: 'Nothing to go back to' })

  await b.worker.request('queue.jump', { key: 'term_live' })
  assert.equal(b.focus.id, 'term_live')
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(await b.worker.request('back.get'), { title: 'shell', workspace: 'REN-1' })
  assert.deepEqual(b.worker.posts.filter((p) => p.event === 'back.changed').at(-1)?.payload, { title: 'shell', workspace: 'REN-1' })
  await b.worker.request('queue.jump', { key: 'term_old' })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(await b.worker.request('back.get'), { title: 'live', workspace: 'REN-1' })

  assert.deepEqual(await b.worker.request('back.go'), { message: 'Back to live' })
  assert.equal(b.focus.id, 'term_live')
  assert.equal(await b.worker.command('back-key'), 'Back to shell')
  assert.equal(b.focus.id, 'term_shell')
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(await b.worker.request('back.get'), null)
  assert.equal(await b.worker.command('back'), 'Nothing to go back to')

  const backs = b.jumps.records.flatMap((r) => (r.event === 'back' ? [[r.source, r.to]] : []))
  assert.deepEqual(backs, [['panel-back', 'term_live'], ['key', 'term_shell']])
  assert.deepEqual(b.worker.host.callsOf('terminal.sendText'), [])
  assert.deepEqual(b.worker.host.refusals, [])
  await b.worker.deactivate()
})

test('back: passes over a pane that closed, without opening its workspace', async () => {
  const b = await backWorker()
  await b.worker.request('queue.jump', { key: 'term_live' })
  await b.worker.request('queue.jump', { key: 'term_old' })
  b.close('term_live')
  assert.deepEqual(await b.worker.request('back.go'), { message: 'Back to shell' })
  assert.ok(b.worker.logs.includes('back: skipped live; its pane is gone or out of reach'), b.worker.logs.join(' | '))
  assert.deepEqual(b.worker.host.callsOf('workspace.open'), [])
  await b.worker.deactivate()
})

test('back: when Orca cannot say which pane has focus, it knows the panes jumps opened', async () => {
  const b = await backWorker({}, 'fail')
  await b.worker.request('queue.jump', { key: 'term_live' })
  assert.equal(await b.worker.request('back.get'), null)
  await b.worker.request('queue.jump', { key: 'term_old' })
  assert.deepEqual(await b.worker.request('back.go'), { message: 'Back to live' })
  assert.equal(b.focus.id, 'term_live')
  await b.worker.deactivate()
})

test('back: lets go of auto jump, so the pane left behind cannot pull you away', async () => {
  const b = await backWorker({ autoNext: true })
  await b.worker.request('queue.jump', { key: 'term_live' })
  await b.worker.request('back.go')
  assert.ok(b.worker.logs.includes('auto: let go of term_live (you went back)'), b.worker.logs.join(' | '))
  await b.worker.deactivate()
})

// Answering from the closed row (src/rowanswer.ts).
type Delayed = Awaited<ReturnType<typeof delayWorker>>
const offerOf = async (d: Delayed) => (await d.worker.request('queue.get')).rows.find((r) => r.key === 'term_ticket')?.offer
const take = (d: Delayed, callId = 'call-1') => d.worker.request('queue.take', { key: 'term_ticket', callId })
const bashCall = (callId: string) => ({ agent: 'claude', workspaceId: 'ev-ticket', terminalId: 'term_ticket', tool: 'Bash', input: { command: 'make' }, callId })
const approveCall = (d: Delayed, callId: string) => d.worker.request('queue.answer', { key: 'term_ticket', text: '1', enter: false, as: 'approved', callId })
const PICKS = [{ header: 'Model', question: 'Which model?', label: 'Opus (Recommended)' }]

test('take recommended: with auto-form off, Esc then one message that says a person clicked; a second click types nothing', async () => {
  const d = await delayWorker({ config: { perHour: 0 } })
  await d.worker.command('toggle-auto-form')
  await d.askForm()
  assert.deepEqual(await offerOf(d), { kind: 'take', callId: 'call-1', picks: PICKS })
  const [first, second] = await Promise.all([take(d), take(d)])
  assert.equal(first.ok, true)
  assert.equal(second.ok, false)
  assert.deepEqual(d.sent(), [{ terminalId: 'term_ticket', text: '\u001b', enter: false }])
  assert.equal(await offerOf(d), undefined)
  d.screen.lines = EMPTY_BOX
  await d.status('done')
  await d.advance(300)
  assert.deepEqual(d.sent().slice(1), [{ terminalId: 'term_ticket', text: takenMessage(PICKS), enter: true }])
  await d.advance(10_000)
  assert.equal((await take(d)).ok, false)
  assert.equal(d.sent().length, 2)
  // Not auto-form's answer: nothing in its log or audit.
  assert.deepEqual(d.records(), [])
  assert.equal(d.worker.host.data().storage[AUTO_FORM_LOG_KEY], undefined)
  assert.ok((await d.worker.request('feed.get')).history.some((h) => h.key === 'term_ticket' && h.how === 'replied'))
  await d.worker.deactivate()
})

test('take recommended: a click takes over from a waiting auto-form, which then types nothing and spends no answer', async () => {
  const d = await delayWorker()
  await d.askForm()
  assert.equal((await take(d)).ok, true)
  assert.deepEqual(d.records().map((r) => [r.decision, r.why]), [['cancelled-pending', 'Take recommended was clicked in the panel']])
  d.screen.lines = EMPTY_BOX
  await d.status('done')
  await d.advance(300)
  await d.advance(10 * 60_000)
  assert.deepEqual(d.sent().map((s) => s.text), ['\u001b', takenMessage(PICKS)])
  await d.worker.deactivate()
})

test('take recommended: auto-form turned off between the Esc and the message still types the message', async () => {
  const d = await delayWorker()
  await d.askForm()
  assert.equal((await take(d)).ok, true)
  await d.worker.command('toggle-auto-form')
  d.screen.lines = EMPTY_BOX
  await d.status('done')
  await d.advance(300)
  assert.equal(d.sent().length, 2)
  await d.worker.deactivate()
})

test('take recommended: a stale click types nothing: the next form, an answered form, text in the input box, a call that came during the check', async () => {
  const next = await delayWorker()
  const call = await next.askForm()
  await next.worker.hooks.fire('agent.tool.after', call)
  await next.askForm('call-2')
  const refused = await take(next)
  assert.deepEqual([refused.ok, refused.message], [false, 'Not answered, PROJ-1234 agent: it no longer waits on that request'])
  assert.equal((await offerOf(next))?.callId, 'call-2')
  await next.status('working')
  assert.equal((await take(next, 'call-2')).message, 'That agent no longer needs you')
  assert.deepEqual(next.sent(), [])
  await next.worker.deactivate()

  const typed = await delayWorker()
  await typed.askForm()
  typed.screen.lines = TYPED_BOX
  assert.equal((await take(typed)).message, 'Not answered, PROJ-1234 agent: the input box holds text')
  assert.deepEqual(typed.sent(), [])
  await typed.worker.deactivate()

  const raced = await delayWorker()
  await raced.askForm()
  const pressed = take(raced)
  await raced.worker.hooks.fire('agent.tool.before', bashCall('sub-1'))
  assert.equal((await pressed).ok, false)
  assert.deepEqual(raced.sent(), [])
  await raced.worker.deactivate()
})

test('take recommended: a form that does not close says so and types no message', async () => {
  const d = await delayWorker()
  await d.askForm()
  assert.equal((await take(d)).ok, true)
  for (let i = 0; i < 3; i++) await d.advance(1_500)
  assert.equal(d.sent().length, 1)
  assert.ok((d.worker.host.callsOf('notifications.show') as { title: string }[]).some((n) => n.title === 'Take recommended stopped halfway'))
  await d.worker.deactivate()
})

test('row offers: none with allowTerminalSend, answers or pendingTool off, nor for a deny word; dryRun keeps Take recommended; the worker refuses too', async () => {
  const cases: readonly DelayOptions[] = [{ top: { allowTerminalSend: false } }, { top: { answers: { enabled: false } } }, { top: { pendingTool: { enabled: false } } }, { config: { denyWords: ['model'] } }]
  for (const options of cases) {
    const d = await delayWorker(options)
    await d.askForm()
    assert.equal(await offerOf(d), undefined, JSON.stringify(options))
    assert.equal((await take(d)).ok, false)
    assert.deepEqual(d.sent(), [])
    await d.worker.deactivate()
  }
  const dry = await delayWorker({ config: { dryRun: true } })
  await dry.askForm()
  assert.equal((await offerOf(dry))?.kind, 'take')
  await dry.worker.deactivate()
})

test('row approve: types once for the call it was shown for; a double or stale press never reaches the next request', async () => {
  const d = await delayWorker()
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  assert.deepEqual(await offerOf(d), { kind: 'approve', callId: 'b1' })
  assert.deepEqual(await approveCall(d, 'b1'), { ok: true, message: 'Answered PROJ-1234 agent' })
  assert.equal((await approveCall(d, 'b1')).ok, false)
  // The next request shows at once, under the same pointer.
  await d.status('working')
  await d.worker.hooks.fire('agent.tool.after', bashCall('b1'))
  await d.worker.hooks.fire('agent.tool.before', bashCall('b2'))
  await d.status('blocked')
  assert.equal((await approveCall(d, 'b1')).ok, false)
  assert.ok((await approveCall(d, 'b2')).message.includes('right after another answer'))
  assert.equal(d.sent().length, 1)
  await d.advance(1_000)
  assert.equal((await approveCall(d, 'b2')).ok, true)
  assert.equal(d.sent().length, 2)
  await d.worker.deactivate()
})

test('row approve: a pane outside the focused workspace is answered through the orca CLI, once', async () => {
  const d = await delayWorker({ focused: false })
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  assert.equal((await approveCall(d, 'b1')).ok, true)
  await d.advance(1_000)
  assert.equal((await approveCall(d, 'b1')).ok, false)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual(d.cli, [{ terminalId: 'term_ticket', text: '1', enter: false }])
  await d.worker.deactivate()
})

test('row approve: no offer while a form or a second call is open in that terminal; a send Orca refused can be pressed again', async () => {
  const d = await delayWorker()
  await d.askForm()
  await d.worker.hooks.fire('agent.tool.before', bashCall('sub-1'))
  assert.equal(await offerOf(d), undefined)
  assert.equal((await approveCall(d, 'sub-1')).ok, false)
  assert.deepEqual(d.sent(), [])
  await d.worker.deactivate()

  const far = await delayWorker({ sendThrows: true, cli: { ok: false, error: 'exit 1' } })
  await far.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await far.status('blocked')
  assert.ok((await approveCall(far, 'b1')).message.startsWith('Could not type into'))
  await far.advance(1_000)
  assert.ok((await approveCall(far, 'b1')).message.startsWith('Could not type into'))
  await far.worker.deactivate()
})

/** An orca CLI whose sends wait until `release`. */
const slowCli = () => {
  const sends: string[] = []
  let open: (() => void)[] = []
  const cli: OrcaCli = async (_terminalId, text) => {
    sends.push(text)
    await new Promise<void>((resolve) => void (open = [...open, resolve]))
    return { ok: true }
  }
  const release = async (): Promise<void> => {
    for (const go of open) go()
    open = []
    await new Promise((r) => setTimeout(r, 20))
  }
  return { cli, sends, release }
}

test('delayed auto-form: a slow send and a late state event still type one message', async () => {
  const slow = slowCli()
  const d = await delayWorker({ focused: false, cliFn: slow.cli })
  await d.askForm()
  await d.advance(5 * 60_000)
  assert.equal(slow.sends.length, 1)
  await slow.release()
  d.screen.lines = EMPTY_BOX
  // No state event: the empty box after every check says the form closed.
  for (let i = 0; i < 3; i += 1) await d.advance(2_000)
  assert.equal(slow.sends.length, 2)
  await d.status('working')
  await d.advance(1_000)
  await slow.release()
  await d.advance(10_000)
  assert.equal(slow.sends.length, 2)
  assert.deepEqual(d.records().map((r) => r.decision), ['answered'])
  await d.worker.deactivate()
})

test('delayed auto-form: turned off between the Esc and the message, nothing more is typed and a notice says so', async () => {
  const d = await delayWorker()
  await d.askForm()
  await d.advance(5 * 60_000)
  const typed = d.sent().length
  await d.worker.command('toggle-auto-form')
  d.screen.lines = EMPTY_BOX
  await d.advance(10_000)
  assert.equal(d.sent().length, typed)
  assert.equal(d.records()[0].decision, 'left-for-mike')
  assert.ok((d.worker.host.callsOf('notifications.show') as { title: string }[]).some((n) => n.title === 'Auto-form stopped halfway'))
  await d.worker.deactivate()
})

test('row approve: a host error that may come after the text arrived is not sent again through the orca CLI', async () => {
  const d = await delayWorker({ sendThrows: 'timeout' })
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  assert.equal((await approveCall(d, 'b1')).ok, false)
  assert.deepEqual(d.cli, [])
  await d.worker.deactivate()
})

test('row approve: types nothing when the agent moves to another call while the press is on its way', async () => {
  let during: () => Promise<void> = async () => undefined
  const context = { workspaceId: 'w-ticket', branch: 'b', displayName: 'PROJ-1234', terminals: [{ id: 'term_ticket' }] }
  const d = await delayWorker({ extra: { 'workspace.readContext': async () => (await during(), context) } })
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  during = async () => {
    during = async () => undefined
    // Not awaited: the worker reads the context while it handles these too.
    void d.status('working').then(() => d.worker.hooks.fire('agent.tool.before', bashCall('b2'))).then(() => d.status('blocked'))
    await new Promise((r) => setTimeout(r, 60))
  }
  assert.equal((await approveCall(d, 'b1')).ok, false)
  assert.deepEqual(d.sent(), [])
  assert.deepEqual(d.cli, [])
  await d.worker.deactivate()
})

test('row approve: an answer through a slow orca CLI is credited to the wait it answered', async () => {
  const slow = slowCli()
  const d = await delayWorker({ focused: false, cliFn: slow.cli })
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  const press = approveCall(d, 'b1')
  await new Promise((r) => setTimeout(r, 20))
  await d.status('working')
  await slow.release()
  assert.equal((await press).ok, true)
  assert.equal((await d.worker.request('feed.get')).history[0]?.how, 'approved')
  await d.worker.deactivate()
})

test('row approve: an approve rule answering another pane does not refuse a click', async () => {
  const d = await delayWorker({ top: { rules: { enabled: true, list: [{ action: 'approve', tool: 'Bash', match: 'npm test' }] } } })
  await d.worker.hooks.fire('agent.tool.before', bashCall('b1'))
  await d.status('blocked')
  await d.worker.hooks.fire('agent.tool.before', { agent: 'claude', workspaceId: 'ev-ticket', terminalId: 'term_two', tool: 'Bash', input: { command: 'npm test' }, callId: 'r1' })
  await d.worker.emit('agent.status.changed', { workspaceId: 'ev-ticket', workspaceListId: 'w-ticket', paneKey: 'p2', terminalId: 'term_two', title: 'two', state: 'blocked', receivedAt: 1_000_000 })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal((await approveCall(d, 'b1')).ok, true)
  await d.worker.deactivate()
})
