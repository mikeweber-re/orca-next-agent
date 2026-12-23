import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { arm, COOLDOWN_MS, decideFire, decideIdlePickup, DEBOUNCE_MS, DEFAULT_TIMING, FRESH_MS, settled, timingOf, IDLE_COOLDOWN_MS, IDLE_DEBOUNCE_MS, IDLE_QUIET_MS, isArmedLocal, onFocus, STALE_MS, step, type Armed } from './auto'
import { DEFAULT_CONFIG } from './config'
import { AUTO_PRESS_GUARD_MS, memoryJumpLog } from './jumplog'
import type { Queue, Waiting, RuntimeAgent } from './queue'
import type { RemoteHosts } from './reveal'
import { makeWorker, type Schedule } from './worker'
import { memoryConfigFiles } from './config-files'

// Pure rules

const waiting = (extra: Partial<Waiting> = {}): Waiting => ({
  paneKey: 'tab:leaf',
  workspaceId: 'raw-w',
  workspaceListId: 'w',
  terminalId: 'term_a',
  title: 'a',
  state: 'waiting',
  since: 1,
  ...extra
})

const armedAt = (extra: Partial<Armed> = {}): Armed => ({ ...arm(waiting(), 'term_a', 0), ...extra })

test('only asking to working starts the timer; a rest state cancels it', () => {
  assert.deepEqual(step(armedAt({ priorState: 'waiting' }), 'working'), { kind: 'start' })
  assert.deepEqual(step(armedAt({ priorState: 'blocked' }), 'working'), { kind: 'start' })
  // A done pane woken by a message is not an answer.
  assert.deepEqual(step(armedAt({ priorState: 'done' }), 'working'), { kind: 'none' })
  assert.deepEqual(step(armedAt(), 'waiting'), { kind: 'cancel', priorState: 'waiting' })
  assert.deepEqual(step(armedAt(), 'done'), { kind: 'cancel', priorState: 'done' })
})

test('a local event matches the armed pane by terminal or pane key; a paired-host pane never matches events', () => {
  assert.ok(isArmedLocal(armedAt(), { paneKey: 'other', terminalId: 'term_a' }))
  assert.ok(isArmedLocal(armedAt(), { paneKey: 'tab:leaf' }))
  assert.ok(!isArmedLocal(armedAt(), { paneKey: 'other', terminalId: 'term_b' }))
  assert.ok(!isArmedLocal(armedAt({ hostId: 'runtime:x' }), { paneKey: 'tab:leaf' }))
})

test('firing: off and stale skip; cooldown waits; else go', () => {
  const base = { on: true, armed: armedAt(), now: 10_000, lastJumpAt: 0 }
  assert.deepEqual(decideFire(base), { kind: 'go' })
  assert.equal(decideFire({ ...base, on: false }).kind, 'skip')
  assert.equal(decideFire({ ...base, now: STALE_MS + 1 }).kind, 'skip')
  assert.deepEqual(decideFire({ ...base, lastJumpAt: 9_000 }), { kind: 'wait', ms: COOLDOWN_MS - 1_000 })
  // A paired host's pane whose workspace is not known yet does not block the jump.
  assert.deepEqual(decideFire({ ...base, armed: armedAt({ workspaceId: undefined }) }), { kind: 'go' })
})

test('settled: fresh agents are left out while an older one is in line; all fresh waits for the oldest; a start time ahead of the clock counts as settled', () => {
  const now = 1_000_000
  const line = (...ages: number[]): Queue => new Map(ages.map((age, i) => [`t${i}`, waiting({ terminalId: `t${i}`, since: now - age })]))
  const picks = (queue: Queue): string[] | number => {
    const s = settled(queue, now)
    return s.kind === 'pick' ? [...s.from.keys()] : s.ms
  }
  assert.deepEqual(picks(line(60_000, 1_000, FRESH_MS)), ['t0', 't2'])
  assert.equal(picks(line(1_000, 3_000)), FRESH_MS - 3_000)
  assert.equal(picks(line(0)), FRESH_MS)
  assert.equal(picks(line(FRESH_MS - 1)), 1)
  assert.deepEqual(picks(line(-120_000)), ['t0'])
  assert.deepEqual(picks(line()), [])
})

test('focus reports: learn an unknown workspace, let go on a move or a closed terminal', () => {
  assert.deepEqual(onFocus(armedAt({ workspaceId: undefined }), { workspaceId: 'w2', terminalIds: [] }), { kind: 'learn', workspaceId: 'w2' })
  assert.deepEqual(onFocus(armedAt(), { workspaceId: 'w', terminalIds: ['term_a'] }), { kind: 'keep' })
  assert.equal(onFocus(armedAt(), { workspaceId: 'other', terminalIds: ['term_a'] }).kind, 'disarm')
  assert.equal(onFocus(armedAt(), { workspaceId: 'w', terminalIds: ['term_b'] }).kind, 'disarm')
  assert.deepEqual(onFocus(armedAt(), { workspaceId: 'w', terminalIds: [] }), { kind: 'keep' })
})

test('a paired-host pane arms with its host and no workspace yet', () => {
  const remote = waiting({ terminalId: undefined, workspaceId: null, remote: { hostId: 'runtime:x', worktreeId: 'wt', tabId: 't', leafId: 'l' } })
  const a = arm(remote, 'runtime:x|tab:leaf', 5)
  assert.equal(a.hostId, 'runtime:x')
  assert.equal(a.workspaceId, undefined)
})

// The worker, with timers fired by hand

/** A timer the test fires by hand: `fire` runs every live one and waits for the jump to finish. */
const manualTimers = () => {
  const pending: { fn: () => void; ms: number; live: boolean }[] = []
  const schedule: Schedule = (fn, ms) => {
    const t = { fn, ms, live: true }
    pending.push(t)
    return () => {
      t.live = false
    }
  }
  const live = () => pending.filter((t) => t.live)
  const fire = async (): Promise<void> => {
    const due = live()
    due.forEach((t) => {
      t.live = false
      t.fn()
    })
    await settle()
  }
  return { schedule, live, fire }
}

const settle = () => new Promise((r) => setTimeout(r, 30))

const noPairedHosts: RemoteHosts = {
  listHosts: async () => [],
  listSavedHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'no paired hosts' }),
  readTail: async () => null
}

const localSetup = (opts: { autoNext?: boolean; focused?: string; whenIdle?: boolean; autoForm?: boolean } = {}) => {
  const clock = { now: 1_000_000 }
  const timers = manualTimers()
  const reveals: string[] = []
  const jumps = memoryJumpLog()
  const worker = makeWorker({
    jumpLog: jumps.log,
    revealTab: async (terminalId) => (reveals.push(terminalId), { ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => clock.now,
    schedule: timers.schedule
  })
  const host = mockHost({
    settings: { autoNext: opts.autoNext ?? true, autoJumpWhenIdle: opts.whenIdle ?? false, ...(opts.autoForm ? { autoForm: true } : {}) },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }, { id: 'term_b' }, { id: 'term_c' }], truncated: false },
      'workspace.readContext': () => ({ workspaceId: opts.focused ?? 'w', branch: 'b', displayName: 'w', terminals: [{ id: 'term_a' }, { id: 'term_b' }] })
    }
  })
  return { clock, timers, reveals, jumps, host, main: { default: worker.activate, deactivate: worker.deactivate } }
}

type Mounted = Awaited<ReturnType<typeof mountWorker>>

// As Orca sends it: `workspaceId` is a different string from the list id that focus reports use.
const status = (worker: Mounted, pane: string, state: 'working' | 'waiting' | 'blocked' | 'done', at: number, workspaceListId = 'w') =>
  worker.emit('agent.status.changed', { workspaceId: `raw-${workspaceListId}`, workspaceListId, paneKey: pane, terminalId: `term_${pane}`, title: pane, state, receivedAt: at })

const autoItem = (worker: Mounted): { text?: string; icon?: string; tone?: string } | undefined =>
  worker.host.callsOf('statusBar.update').filter((c) => (c as { id: string }).id === 'auto-next').at(-1) as { text?: string; icon?: string; tone?: string } | undefined

/** The Auto item reads "Auto" with a green next (chevron) icon when on, a grey pause icon when off, and never carries a note. */
const autoState = (worker: Mounted): string | undefined => {
  const item = autoItem(worker)
  return item ? `${item.text} ${item.icon} ${item.tone}` : undefined
}

/** Two agents waiting, a older than b; the command jumps to a and arms it. */
const twoWaiting = async (setup: ReturnType<typeof localSetup>): Promise<Mounted> => {
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await status(worker, 'a', 'waiting', 10)
  await status(worker, 'b', 'waiting', 20)
  assert.equal(await worker.command('next'), 'Jumped to a (waiting)')
  return worker
}

test('answering the armed pane jumps to the next waiting one after the debounce', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  assert.deepEqual(setup.timers.live().map((t) => t.ms), [DEBOUNCE_MS])
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  assert.ok(worker.logs.includes('auto: jump from term_a to term_b'))
  assert.ok(worker.logs.includes('jump: auto term_a -> term_b'))
  // The new pane is armed: answering it with no one else waiting lets go and says so.
  await status(worker, 'b', 'working', 40)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  assert.equal(autoState(worker), 'Auto next success')
  assert.ok(worker.logs.includes('auto: let go of term_b (no one else is waiting)'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a working flicker shorter than the debounce does not jump; a real answer later does', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  await status(worker, 'a', 'waiting', 31)
  assert.equal(setup.timers.live().length, 0)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  // Still armed from waiting: the next answer counts.
  await status(worker, 'a', 'working', 40)
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  await worker.deactivate()
})

test('within the cooldown the jump waits for the rest of it instead of being dropped', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  setup.clock.now += 2_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.deepEqual(setup.timers.live().map((t) => t.ms), [COOLDOWN_MS - 2_000])
  setup.clock.now += 1_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  await worker.deactivate()
})

test('auto jump passes over an agent that just started waiting while an older one is in line; the key does not', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  setup.clock.now += 5_000
  // Pinned, so it is first in line, but it started waiting 1 s ago.
  await status(worker, 'c', 'waiting', setup.clock.now - 1_000)
  await worker.request('queue.hold', { key: 'term_c', action: 'pin' })
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  setup.clock.now += 1_000
  assert.equal(await worker.command('next'), 'Jumped to c (waiting)')
  await worker.deactivate()
})

/** Auto jump's own timers, without the long-wait notice's (minutes). */
const autoTimers = (setup: ReturnType<typeof localSetup>): number[] => setup.timers.live().map((t) => t.ms).filter((ms) => ms < 60_000)

test('everyone in line just started waiting: auto jump checks again when the first turns 5 s old, and skips one that carried on', async () => {
  const setup = localSetup()
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await status(worker, 'a', 'waiting', 10)
  await worker.command('next')
  await status(worker, 'a', 'working', 20)
  setup.clock.now += 5_000
  await status(worker, 'b', 'waiting', setup.clock.now - 2_000)
  await status(worker, 'c', 'waiting', setup.clock.now - 500)
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.deepEqual(autoTimers(setup), [FRESH_MS - 2_000])
  // b carries on by itself; c is 3.5 s old at the next check, so there is one more.
  await status(worker, 'b', 'working', setup.clock.now)
  setup.clock.now += 3_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.deepEqual(autoTimers(setup), [FRESH_MS - 3_500])
  setup.clock.now += 1_500
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_c'])
  await worker.deactivate()
})

test('waiting on a fresh agent never leaves auto jump stuck: it lets go when the line empties, and a new question cancels it', async () => {
  const setup = localSetup()
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await status(worker, 'a', 'waiting', 10)
  await worker.command('next')
  await status(worker, 'a', 'working', 20)
  setup.clock.now += 5_000
  await status(worker, 'b', 'waiting', setup.clock.now)
  await setup.timers.fire()
  assert.equal(autoTimers(setup).length, 1)
  // The answered agent asks again: no jump away from it, and its next answer starts over.
  await status(worker, 'a', 'waiting', setup.clock.now)
  assert.equal(autoTimers(setup).length, 0)
  await status(worker, 'a', 'working', setup.clock.now + 1)
  assert.deepEqual(autoTimers(setup), [DEBOUNCE_MS])
  setup.clock.now += DEBOUNCE_MS
  await setup.timers.fire()
  assert.deepEqual(autoTimers(setup), [FRESH_MS - DEBOUNCE_MS])
  await status(worker, 'b', 'working', setup.clock.now)
  setup.clock.now += FRESH_MS
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.deepEqual(autoTimers(setup), [])
  assert.ok(worker.logs.includes('auto: let go of term_a (no one else is waiting)'))
  await worker.deactivate()
})

test('an empty line: answering the only waiting agent jumps nowhere', async () => {
  const setup = localSetup()
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await status(worker, 'a', 'waiting', 10)
  await worker.command('next')
  await status(worker, 'a', 'working', 20)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.equal(autoState(worker), 'Auto next success')
  await worker.deactivate()
})

// Orca reports only the main window's focus, so a pane in a popped-out window reads as another
// workspace. The jump still goes ahead: only a real focus change lets go of the pane.
test('pop-out window: Orca reports another workspace when the timer fires, the jump still goes', async () => {
  const setup = localSetup({ focused: 'elsewhere' })
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  assert.ok(worker.logs.includes('auto: jump from term_a to term_b'))
  assert.ok(!worker.logs.some((l) => l.includes('you moved to another workspace')))
  await worker.deactivate()
})

test('moving to another workspace after the jump lets go before any answer', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await worker.emit('workspace.changed', { context: { workspaceId: 'elsewhere', branch: 'x', displayName: 'x', terminals: [] } })
  await status(worker, 'a', 'working', 30)
  assert.equal(setup.timers.live().length, 0)
  assert.deepEqual(setup.reveals, ['term_a'])
  await worker.deactivate()
})

test('auto jump off: the command still jumps, answering does not', async () => {
  const setup = localSetup({ autoNext: false })
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  assert.equal(setup.timers.live().length, 0)
  assert.equal(autoState(worker), 'Auto pause neutral')
  await worker.deactivate()
})

test('the toggle flips the saved setting and the status bar item; a new worker starts with it', async () => {
  const setup = localSetup({ autoNext: false })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  assert.equal(autoState(worker), 'Auto pause neutral')
  assert.match(String(await worker.command('toggle-auto')), /^Auto jump on/)
  assert.equal(worker.host.data().settings.autoNext, true)
  assert.equal(autoState(worker), 'Auto next success')
  await worker.deactivate()

  // A restart reads the saved value.
  const again = localSetup({ autoNext: true })
  const restarted = await mountWorker(again.main, { host: again.host })
  await settle()
  assert.equal(autoState(restarted), 'Auto next success')
  assert.equal(await restarted.command('toggle-auto'), 'Auto jump off')
  assert.equal(restarted.host.data().settings.autoNext, false)
  assert.equal(autoState(restarted), 'Auto pause neutral')
  await restarted.deactivate()
})

test('turning auto jump off while armed drops the pending jump', async () => {
  const setup = localSetup()
  const worker = await twoWaiting(setup)
  await status(worker, 'a', 'working', 30)
  assert.equal(setup.timers.live().length, 1)
  await worker.command('toggle-auto')
  assert.equal(setup.timers.live().length, 0)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  await worker.deactivate()
})

// Idle pickup

test('idle pickup: off, auto jump off, armed, a flicker, a recent move or jump, and a busy pane in front of you all skip; else go', () => {
  const now = 1_000_000
  const base = { on: true, whenIdle: true, armed: null, now, lastJumpAt: 0, lastFocusAt: 0, focusedStates: ['done'] as const, stillWaiting: true }
  assert.deepEqual(decideIdlePickup(base), { kind: 'go', quietMs: now })
  assert.deepEqual(decideIdlePickup({ ...base, focusedStates: [] }), { kind: 'go', quietMs: now })
  assert.deepEqual(decideIdlePickup({ ...base, on: false }), { kind: 'skip', reason: 'auto jump is off' })
  assert.deepEqual(decideIdlePickup({ ...base, whenIdle: false }), { kind: 'skip', reason: 'idle pickup is off' })
  assert.deepEqual(decideIdlePickup({ ...base, armed: armedAt({ at: now - 1_000 }) }), { kind: 'skip', reason: 'term_a is armed' })
  // An armed pane no one answered for 10 min no longer counts.
  assert.equal(decideIdlePickup({ ...base, armed: armedAt({ at: now - STALE_MS - 1 }) }).kind, 'go')
  assert.deepEqual(decideIdlePickup({ ...base, stillWaiting: false }), { kind: 'skip', reason: 'it no longer waits' })
  assert.deepEqual(decideIdlePickup({ ...base, lastFocusAt: now - 5_000 }), { kind: 'skip', reason: 'you moved 5 s ago' })
  assert.equal(decideIdlePickup({ ...base, lastFocusAt: now - IDLE_QUIET_MS }).kind, 'go')
  assert.deepEqual(decideIdlePickup({ ...base, lastJumpAt: now - 30_000 }), { kind: 'skip', reason: 'last jump 30 s ago' })
  assert.equal(decideIdlePickup({ ...base, lastJumpAt: now - IDLE_COOLDOWN_MS }).kind, 'go')
  assert.deepEqual(decideIdlePickup({ ...base, focusedStates: ['done', 'working'] }), { kind: 'skip', reason: 'a pane in front of you is working' })
  assert.deepEqual(decideIdlePickup({ ...base, focusedStates: ['waiting'] }), { kind: 'skip', reason: 'a pane in front of you is asking' })
  assert.deepEqual(decideIdlePickup({ ...base, focusedStates: ['blocked'] }), { kind: 'skip', reason: 'a pane in front of you is asking' })
})

const focus = (worker: Mounted, workspaceId: string, terminals: readonly string[] = []) =>
  worker.emit('workspace.changed', { context: { workspaceId, branch: 'b', displayName: workspaceId, terminals: terminals.map((id) => ({ id })) } })

/** Mounted with auto jump and idle pickup on; you sit in workspace `home` whose pane `h` is done, quiet for 30 s. */
const idleSetup = async (opts: { autoNext?: boolean; whenIdle?: boolean; homeState?: 'working' | 'waiting' | 'done' } = {}) => {
  const setup = localSetup({ autoNext: opts.autoNext ?? true, whenIdle: opts.whenIdle ?? true, focused: 'home' })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await status(worker, 'h', opts.homeState ?? 'done', 1, 'home')
  await focus(worker, 'home', ['term_h'])
  setup.clock.now += 30_000
  return { setup, worker }
}

const idleTimers = (setup: ReturnType<typeof localSetup>) => setup.timers.live().filter((t) => t.ms === IDLE_DEBOUNCE_MS)

test('idle pickup: a new waiting agent, you idle for 20 s, nothing armed: jumps after 2 s, logs source idle, and arms it', async () => {
  const { setup, worker } = await idleSetup()
  await status(worker, 'a', 'waiting', 10)
  assert.equal(idleTimers(setup).length, 1)
  setup.clock.now += IDLE_DEBOUNCE_MS
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a'])
  assert.ok(worker.logs.includes('auto: idle pickup term_a (focused idle, quiet 32 s)'), worker.logs.join('\n'))
  assert.ok(worker.logs.includes('jump: idle - -> term_a'))
  assert.deepEqual(
    setup.jumps.records.flatMap((r) => (r.event === 'jump' ? [[r.source, r.to]] : [])),
    [['idle', 'term_a']]
  )
  // Armed like a normal jump: answering it moves on to the next agent.
  await status(worker, 'b', 'waiting', 20)
  await status(worker, 'a', 'working', 30)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  assert.ok(worker.logs.includes('auto: jump from term_a to term_b'))
  // b joined while a was armed: no idle pickup for it.
  assert.ok(worker.logs.includes('auto: no idle pickup for term_b (term_a is armed)'))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('idle pickup: off by default and off with auto jump off; no check is even scheduled', async () => {
  for (const opts of [{ whenIdle: false }, { autoNext: false }]) {
    const { setup, worker } = await idleSetup(opts)
    await status(worker, 'a', 'waiting', 10)
    assert.equal(idleTimers(setup).length, 0)
    setup.clock.now += 5_000
    await setup.timers.fire()
    assert.deepEqual(setup.reveals, [])
    await worker.deactivate()
  }
})

test('idle pickup: skips while a pane in front of you works or asks', async () => {
  for (const [homeState, reason] of [
    ['working', 'a pane in front of you is working'],
    ['waiting', 'a pane in front of you is asking']
  ] as const) {
    const { setup, worker } = await idleSetup({ homeState })
    await status(worker, 'a', 'waiting', 10)
    setup.clock.now += IDLE_DEBOUNCE_MS
    await setup.timers.fire()
    assert.deepEqual(setup.reveals, [])
    assert.ok(worker.logs.includes(`auto: no idle pickup for term_a (${reason})`), worker.logs.join('\n'))
    await worker.deactivate()
  }
})

test('idle pickup: skips inside 20 s of a workspace switch and inside 60 s of a jump', async () => {
  const moved = await idleSetup()
  await focus(moved.worker, 'home', ['term_h'])
  moved.setup.clock.now += 3_000
  await status(moved.worker, 'a', 'waiting', 10)
  moved.setup.clock.now += IDLE_DEBOUNCE_MS
  await moved.setup.timers.fire()
  assert.deepEqual(moved.setup.reveals, [])
  assert.ok(moved.worker.logs.includes('auto: no idle pickup for term_a (you moved 5 s ago)'))
  await moved.worker.deactivate()

  // A manual jump 25 s ago, its pane let go when you moved on, and quiet since then.
  const jumped = await idleSetup()
  await status(jumped.worker, 'a', 'waiting', 10)
  await jumped.setup.timers.fire()
  assert.deepEqual(jumped.setup.reveals, ['term_a'])
  jumped.setup.clock.now += 1_000
  assert.equal(await jumped.worker.command('next'), 'Jumped to a (waiting)')
  await focus(jumped.worker, 'home', ['term_h'])
  assert.ok(jumped.worker.logs.includes('auto: let go of term_a (you moved to another workspace)'))
  jumped.setup.clock.now += 25_000
  await status(jumped.worker, 'b', 'waiting', 20)
  jumped.setup.clock.now += IDLE_DEBOUNCE_MS
  await jumped.setup.timers.fire()
  assert.deepEqual(jumped.setup.reveals, ['term_a', 'term_a'])
  assert.ok(jumped.worker.logs.includes('auto: no idle pickup for term_b (last jump 27 s ago)'), jumped.worker.logs.join('\n'))
  await jumped.worker.deactivate()
})

test('idle pickup: a pane that stops waiting within 2 s is not picked up; at most one pickup per 60 s', async () => {
  const { setup, worker } = await idleSetup()
  await status(worker, 'a', 'waiting', 10)
  await status(worker, 'a', 'working', 11)
  setup.clock.now += IDLE_DEBOUNCE_MS
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, [])
  assert.ok(worker.logs.includes('auto: no idle pickup for term_a (it no longer waits)'))

  // Two agents start waiting together: the first check jumps, the second is inside the cooldown.
  await status(worker, 'b', 'waiting', 20)
  await status(worker, 'c', 'waiting', 21)
  setup.clock.now += IDLE_DEBOUNCE_MS
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_b'])
  assert.ok(worker.logs.includes('auto: no idle pickup for term_c (term_b is armed)'))
  await worker.deactivate()
})

test('toggles: each logs its source once and lands in the jump log; a status bar click runs the command once', async () => {
  const setup = localSetup({ autoNext: false })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  await worker.command('toggle-auto')
  setup.clock.now += 2_000
  await worker.command('toggle-auto-key')
  await worker.command('toggle-auto-form')
  await settle()
  assert.deepEqual(
    worker.logs.filter((l) => /turned (on|off)/.test(l)),
    ['auto: turned on (palette or status bar)', 'auto: turned off (key)', 'auto-form: turned on (palette or status bar)']
  )
  assert.deepEqual(
    setup.jumps.records.filter((r) => r.event === 'toggle'),
    [
      { ts: 1_000_000, event: 'toggle', feature: 'auto-jump', on: true, source: 'palette' },
      { ts: 1_002_000, event: 'toggle', feature: 'auto-jump', on: false, source: 'key' },
      { ts: 1_002_000, event: 'toggle', feature: 'auto-form', on: true, source: 'palette' }
    ]
  )
  await worker.deactivate()
})

// Paired hosts

const HOST = 'runtime:env-a'
const row = (paneKey: string, state: RuntimeAgent['state'], updatedAt: number): RuntimeAgent => ({
  paneKey,
  worktreeId: `wt-${paneKey}`,
  agent: 'claude',
  title: `remote ${paneKey}`,
  state,
  updatedAt
})

test('a paired-host pane arms like a local one: its poll showing working jumps to the next agent', async () => {
  const clock = { now: 1_000_000 }
  const timers = manualTimers()
  const agents = { rows: [row('t1:l1', 'waiting', 5)] }
  const remoteReveals: string[] = []
  const localReveals: string[] = []
  const worker = makeWorker({
    revealTab: async (terminalId) => (localReveals.push(terminalId), { ok: true }),
    preloadReveal: async () => null,
    remote: {
      listHosts: async () => [HOST],
      listSavedHosts: async () => [],
      listAgents: async () => agents.rows,
      reveal: async (pane) => (remoteReveals.push(`${pane.tabId}:${pane.leafId}`), { ok: true }),
      readTail: async () => null
    },
    pollMs: 5,
    now: () => clock.now,
    schedule: timers.schedule
  })
  const host = mockHost({
    settings: { autoNext: true },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_b' }], truncated: false },
      'workspace.readContext': { workspaceId: 'remote-ws', branch: 'b', displayName: 'r', terminals: [] }
    }
  })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  await settle()
  await status(mounted, 'b', 'waiting', 50)
  assert.equal(await mounted.command('next'), 'Jumped to remote t1:l1 (waiting)')
  // Orca reports the workspace the reveal brought forward; the armed pane learns it.
  await mounted.emit('workspace.changed', { context: { workspaceId: 'remote-ws', branch: 'b', displayName: 'r', terminals: [] } })

  agents.rows = [row('t1:l1', 'working', 60)]
  clock.now += 10
  await settle()
  assert.deepEqual(timers.live().map((t) => t.ms), [DEBOUNCE_MS])
  clock.now += 5_000
  await timers.fire()
  assert.deepEqual(remoteReveals, ['t1:l1'])
  assert.deepEqual(localReveals, ['term_b'])
  assert.ok(mounted.logs.includes(`auto: jump from ${HOST}|t1:l1 to term_b`))
  assert.deepEqual(mounted.host.refusals, [])
  await mounted.deactivate()
})

test('timing knobs: defaults equal the old constants; config values change cooldown, stale, quiet and idle cooldown', () => {
  assert.deepEqual(timingOf(DEFAULT_CONFIG.autoJump), DEFAULT_TIMING)
  assert.deepEqual(DEFAULT_TIMING, { debounceMs: DEBOUNCE_MS, cooldownMs: COOLDOWN_MS, staleMs: STALE_MS, idleQuietMs: IDLE_QUIET_MS, idleCooldownMs: IDLE_COOLDOWN_MS })
  const timing = timingOf({ idleQuietSeconds: 60, idleCooldownSeconds: 5, debounceMs: 500, cooldownMs: 10_000, staleMinutes: 1 })
  const fire = { on: true, armed: armedAt(), now: 30_000, lastJumpAt: 25_000 }
  assert.deepEqual(decideFire(fire), { kind: 'go' })
  assert.deepEqual(decideFire({ ...fire, timing }), { kind: 'wait', ms: 5_000 })
  assert.equal(decideFire({ ...fire, now: 61_000, lastJumpAt: 0, timing }).kind, 'skip')
  const idle = { on: true, whenIdle: true, armed: null, now: 40_000, lastJumpAt: -100_000, lastFocusAt: 0, focusedStates: [] as const, stillWaiting: true }
  assert.equal(decideIdlePickup(idle).kind, 'go')
  assert.deepEqual(decideIdlePickup({ ...idle, timing }), { kind: 'skip', reason: 'you moved 40 s ago' })
  assert.equal(decideIdlePickup({ ...idle, now: 61_000, lastJumpAt: 55_000, timing }).kind, 'go')
})

test('pauseAll and session types: paused skips both; a type with idlePickup off skips idle pickup', () => {
  assert.deepEqual(decideFire({ on: true, armed: armedAt(), now: 10_000, lastJumpAt: 0, paused: true }), { kind: 'skip', reason: 'paused (pauseAll)' })
  const idle = { on: true, whenIdle: true, armed: null, now: 40_000, lastJumpAt: -100_000, lastFocusAt: 0, focusedStates: [] as const, stillWaiting: true }
  assert.deepEqual(decideIdlePickup({ ...idle, paused: true }), { kind: 'skip', reason: 'paused (pauseAll)' })
  assert.deepEqual(decideIdlePickup({ ...idle, typeAllows: false }), { kind: 'skip', reason: 'its session type has idlePickup off' })
})

// T236: the 12-14 log showed "auto: jump from A to B", "Jumped to B", then 195-680 ms later "Jumped to C"
// with no auto line. jumps.jsonl names that second jump `key`: your Next press, racing the auto jump.
// It ran from the pane auto just showed and moved past it (or, with one agent in line, back onto it).

/** Three waiting (a oldest); the command jumps to a, you answer a, and the debounce fires the auto jump to b. */
const autoLanded = async (setup: ReturnType<typeof localSetup>): Promise<Mounted> => {
  const worker = await twoWaiting(setup)
  await status(worker, 'c', 'waiting', 25)
  await status(worker, 'a', 'working', 30)
  setup.clock.now += 5_000
  await setup.timers.fire()
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  return worker
}

test('a Next press 196 ms after an auto jump lands is ignored, not a second jump past it', async () => {
  const setup = localSetup()
  const worker = await autoLanded(setup)
  setup.clock.now += 196
  assert.equal(await worker.command('next-key'), 'Auto jump just moved to b; press ignored')
  assert.deepEqual(setup.reveals, ['term_a', 'term_b'])
  assert.ok(worker.logs.includes('next: press ignored (key, 196 ms after the auto jump to term_b)'))
  assert.deepEqual(setup.jumps.records.at(-1), { ts: setup.clock.now, source: 'key', event: 'duplicate', from: 'term_b', to: null, queue: 2, afterMs: 196, previous: 'auto' })
  // Past the guard, a press moves on as usual.
  setup.clock.now += AUTO_PRESS_GUARD_MS
  assert.equal(await worker.command('next-key'), 'Jumped to c (waiting)')
  await worker.deactivate()
})

test('a Next press and an auto jump that start together make one jump, whichever lands first', async () => {
  for (const order of ['press first', 'auto first'] as const) {
    const setup = localSetup()
    const worker = await twoWaiting(setup)
    await status(worker, 'c', 'waiting', 25)
    await status(worker, 'a', 'working', 30)
    setup.clock.now += 5_000
    const [press] =
      order === 'press first'
        ? await Promise.all([worker.command('next-key'), setup.timers.fire()])
        : await Promise.all([setup.timers.fire().then(() => null), worker.command('next-key')]).then(([, p]) => [p])
    assert.ok(press === 'Jumped to b (waiting)' || press === 'Auto jump just moved to b; press ignored', `${order}: ${press}`)
    assert.deepEqual(setup.reveals, ['term_a', 'term_b'], order)
    await worker.deactivate()
  }
})

test('every jump log line names its source', async () => {
  const setup = localSetup()
  const worker = await autoLanded(setup)
  assert.ok(worker.logs.includes('Jumped to a (waiting) via palette'))
  assert.ok(worker.logs.includes('Jumped to b (waiting) via auto'))
  await worker.deactivate()
})

test('an auto jump moves the Enter and grid gate: on for the pane it opened while that pane has focus', async () => {
  const clock = { now: 1_000_000 }
  const timers = manualTimers()
  const focus = { leaf: 'none' }
  const worker = makeWorker({
    revealTab: async (terminalId) => ((focus.leaf = `leaf-${terminalId}`), { ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    focusPollMs: 0,
    now: () => clock.now,
    schedule: timers.schedule,
    configFiles: (() => {
      const files = memoryConfigFiles()
      files.change(JSON.stringify({ panel: { buttons: [{ label: 'Esc', type: 'key', value: 'Esc' }] } }))
      return files.files
    })(),
    orcaLayouts: async () => ({
      ok: true,
      layouts: [
        {
          root: {
            type: 'group',
            activeTabId: 't',
            tabs: [{ tabId: 't', activeLeafId: focus.leaf, panes: { type: 'pane-split', first: { type: 'terminal', handle: 'term_a', leafId: 'leaf-term_a', title: 'a' }, second: { type: 'terminal', handle: 'term_b', leafId: 'leaf-term_b', title: 'b' } } }]
          }
        }
      ]
    })
  })
  const context = { workspaceId: 'w', branch: 'b', displayName: 'w', terminals: [{ id: 'term_a' }, { id: 'term_b' }] }
  const host = mockHost({
    settings: { autoNext: true, autoJumpWhenIdle: false },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }, { id: 'term_b' }], truncated: false },
      'workspace.readContext': () => context,
      'terminal.sendText': { accepted: true }
    }
  })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  await settle()
  await mounted.emit('workspace.changed', { context })
  await status(mounted, 'a', 'waiting', 10)
  await status(mounted, 'b', 'waiting', 20)
  assert.equal(await mounted.command('next'), 'Jumped to a (waiting)')
  await settle()
  assert.deepEqual(await mounted.request('enter.get'), { ok: true, title: 'a' })
  // a answers; after the debounce the auto jump opens b, and the gate follows it.
  await status(mounted, 'a', 'working', 30)
  clock.now += 5_000
  await timers.fire()
  assert.ok(mounted.logs.includes('jump: auto term_a -> term_b'))
  assert.deepEqual(await mounted.request('enter.get'), { ok: true, title: 'b' })
  assert.deepEqual(await mounted.request('buttons.get'), { ok: true, target: { terminalId: 'term_b', title: 'b', workspace: 'w' } })
  assert.deepEqual(await mounted.request('buttons.press', { index: 0, label: 'Esc' }), { ok: true, message: 'Esc -> b' })
  assert.deepEqual(mounted.host.callsOf('terminal.sendText').at(-1), { terminalId: 'term_b', text: '\u001b', enter: false })
  await mounted.deactivate()
})

test('kill switch: auto jump off also turns idle pickup and auto-form off; back on leaves them off', async () => {
  const setup = localSetup({ autoNext: true, whenIdle: true, autoForm: true })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  assert.equal(await worker.command('toggle-auto'), 'Auto jump off')
  await settle()
  const read = () => { const s = worker.host.data().settings; return [s.autoNext, s.autoJumpWhenIdle, s.autoForm] }
  assert.deepEqual(read(), [false, false, false])
  assert.ok(worker.logs.includes('idle pickup: turned off (auto jump turned off)'))
  assert.ok(worker.logs.includes('auto-form: turned off (auto jump turned off)'))
  assert.match(String(await worker.command('toggle-auto')), /^Auto jump on/)
  await settle()
  assert.deepEqual(read(), [true, false, false])
  await worker.deactivate()
})

test('events: toggles, the kill switch cascade and jumps land in the live feed, newest first, and each is posted', async () => {
  const setup = localSetup({ autoNext: true, whenIdle: true, autoForm: true })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  assert.equal(await worker.command('toggle-auto'), 'Auto jump off')
  await settle()
  const { events } = await worker.request('events.get')
  assert.deepEqual(
    events.map((e) => [e.kind, e.text, e.auto]),
    [
      ['toggle', 'Auto-form off (auto jump turned off)', true],
      ['toggle', 'Idle pickup off (auto jump turned off)', true],
      ['toggle', 'Auto jump off (palette or status bar)', false]
    ]
  )
  assert.deepEqual(events.map((e) => e.id), [3, 2, 1])
  const posted = worker.posts.filter((p) => p.event === 'events.added').map((p) => (p.payload as { event: { id: number } }).event.id)
  assert.deepEqual(posted, [1, 2, 3])
  assert.deepEqual(
    setup.jumps.records.filter((r) => r.event === 'toggle').map((r) => r.event === 'toggle' && [r.feature, r.on, r.source]),
    [['auto-jump', false, 'palette'], ['idle-pickup', false, 'auto-off'], ['auto-form', false, 'auto-off']]
  )
  await worker.deactivate()
})

test('kill switch: auto jump already off at start turns nothing else off', async () => {
  const setup = localSetup({ autoNext: false, whenIdle: true, autoForm: true })
  const worker = await mountWorker(setup.main, { host: setup.host })
  await settle()
  const settings = worker.host.data().settings
  assert.deepEqual([settings.autoJumpWhenIdle, settings.autoForm], [true, true])
  await worker.deactivate()
})

const FAR = 'runtime:far'
const farRow = (paneKey: string, state: RuntimeAgent['state'], updatedAt: number): RuntimeAgent => ({ paneKey, worktreeId: `wt-${paneKey}`, title: paneKey, state, updatedAt })

/** Idle pickup on, quiet for 30 s, one paired host polled every 5 ms with rows the test sets; `focus` is the workspace in front. */
const farIdle = async (first: readonly RuntimeAgent[], focus = 'home') => {
  const clock = { now: 1_000_000 }
  const timers = manualTimers()
  const host = { rows: first as readonly RuntimeAgent[] | Error }
  const reveals: string[] = []
  const worker = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: {
      listHosts: async () => [FAR],
      listSavedHosts: async () => [],
      listAgents: async () => {
        if (host.rows instanceof Error) throw host.rows
        return host.rows
      },
      reveal: async (pane) => (reveals.push(pane.tabId), { ok: true }),
      readTail: async () => null
    },
    pollMs: 5,
    now: () => clock.now,
    schedule: timers.schedule
  })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, {
    host: mockHost({
      settings: { autoNext: true, autoJumpWhenIdle: true },
      results: { 'workspace.list': { workspaces: [], truncated: false }, 'terminal.list': { terminals: [], truncated: false } }
    })
  })
  await mounted.emit('workspace.changed', { context: { workspaceId: focus, branch: 'b', displayName: 'f', terminals: [] } })
  await settle()
  clock.now += 30_000
  await settle()
  /** The host answers `rows` from now on; the clock moves past any backoff of the polls between. */
  const answer = async (rows: readonly RuntimeAgent[] | Error, ms = 20): Promise<void> => {
    host.rows = rows
    clock.now += ms
    await settle()
  }
  const checks = () => timers.live().filter((t) => t.ms === IDLE_DEBOUNCE_MS).length
  const fire = async (): Promise<void> => {
    clock.now += 2_000
    await timers.fire()
  }
  return { mounted, answer, checks, fire, reveals }
}

test('idle pickup: a paired pane that starts asking is picked up, once per wait', async () => {
  const far = await farIdle([farRow('p', 'working', 1)])
  assert.equal(far.checks(), 0)
  await far.answer([farRow('p', 'waiting', 2)])
  assert.equal(far.checks(), 1)
  await far.answer([farRow('p', 'waiting', 3)])
  assert.equal(far.checks(), 1)
  await far.fire()
  assert.deepEqual(far.reveals, ['p'])
  await far.answer([farRow('p', 'waiting', 4)])
  assert.equal(far.checks(), 0)
  await far.mounted.deactivate()
})

test('idle pickup: paired panes already asking at start, or when a dropped host answers again, are not new', async () => {
  const far = await farIdle([farRow('p', 'waiting', 1)])
  assert.equal(far.checks(), 0)
  await far.answer(new Error('asleep'))
  await far.answer(new Error('asleep'), 200_000)
  assert.deepEqual((await far.mounted.request('queue.get')).rows, [])
  await far.answer([farRow('p', 'waiting', 1)], 200_000)
  assert.equal((await far.mounted.request('queue.get')).rows.length, 1)
  assert.equal(far.checks(), 0)
  // One that joins after that is.
  await far.answer([farRow('p', 'waiting', 1), farRow('q', 'blocked', 9)])
  assert.equal(far.checks(), 1)
  await far.mounted.deactivate()
})

test('idle pickup: skips while the paired pane in front of you works; another focused id does not block it', async () => {
  const busy = await farIdle([farRow('front', 'working', 1)], 'wt-front')
  await busy.answer([farRow('front', 'working', 1), farRow('p', 'waiting', 2)])
  await busy.fire()
  assert.deepEqual(busy.reveals, [])
  assert.ok(busy.mounted.logs.includes(`auto: no idle pickup for ${FAR}|p (a pane in front of you is working)`), busy.mounted.logs.join('\n'))
  await busy.mounted.deactivate()

  const unmatched = await farIdle([farRow('front', 'working', 1)], 'some-other-id')
  await unmatched.answer([farRow('front', 'working', 1), farRow('p', 'waiting', 2)])
  await unmatched.fire()
  assert.deepEqual(unmatched.reveals, ['p'])
  await unmatched.mounted.deactivate()
})
