import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { leftPct, NO_AGENT_STATS, parseEntry, parseStats, parseStatsText, toByKey, type AgentStatsPayload } from './agentstats'
import { coldNotice, planCold, type CachedPane } from './coldalert'
import { memoryConfigFiles } from './config-files'
import type { RemoteHosts } from './reveal'
import { nodeRunStats, type RunResult } from './orcacli'
import { makeWorker } from './worker'

const full = {
  handle: 'term_a1',
  sessionId: 'sess-1',
  session: 'alpha',
  label: 'Alpha agent',
  contextUsed: 65_000,
  contextWindow: 1_000_000,
  contextLeftPct: 93,
  compactWindow: 400_000,
  cacheExpiresAt: 1_900_000_000,
  cacheTtlSec: 3600,
  lastTurnAt: 1_899_996_400,
  model: 'Model X',
  stopReason: 'end_turn',
  extra: { branch: 'main', cost: 1.5, busy: false, note: null }
}

test('a full entry parses with every field kept and no problems', () => {
  const { stats, problems } = parseEntry(full, 'e')
  assert.deepEqual(problems, [])
  assert.deepEqual(stats, full)
})

test('an entry without a handle is dropped; bad optional fields are left out with a problem', () => {
  assert.deepEqual(parseEntry({ contextUsed: 5 }, 'e'), { stats: null, problems: ['e: no handle'] })
  assert.deepEqual(parseEntry('x', 'e'), { stats: null, problems: ['e: not an object'] })
  const { stats, problems } = parseEntry({ handle: 'term_b', contextUsed: -1, model: 7, extra: { ok: 1, bad: { deep: true } }, color: 'red' }, 'e')
  assert.deepEqual(stats, { handle: 'term_b', extra: { ok: 1 } })
  assert.deepEqual(problems, [
    'e: contextUsed is not a number of 0 or more',
    'e: model is not a string',
    'e: extra values must be strings, numbers, booleans or null',
    'e: unknown field(s) color (put them in extra)'
  ])
})

test('null and empty values count as absent; contextLeftPct is capped at 100', () => {
  const { stats, problems } = parseEntry({ handle: 'term_c', model: '', sessionId: null, contextLeftPct: 140 }, 'e')
  assert.deepEqual(problems, [])
  assert.deepEqual(stats, { handle: 'term_c', contextLeftPct: 100 })
})

test('an array parses entry by entry; a later entry for the same handle wins; one object is one entry', () => {
  const { stats, problems } = parseStats([{ handle: 'a', model: 'one' }, { nope: 1 }, { handle: 'a', model: 'two' }, { handle: 'b' }])
  assert.deepEqual(stats, [{ handle: 'a', model: 'two' }, { handle: 'b' }])
  assert.deepEqual(problems, ['stats[1]: no handle'])
  assert.deepEqual(parseStats({ handle: 'solo' }, 'solo.json'), { stats: [{ handle: 'solo' }], problems: [] })
  assert.deepEqual(parseStats(42).problems, ['stats: expected a JSON array of objects'])
})

test('text that is not JSON is one problem, no stats', () => {
  const { stats, problems } = parseStatsText('{oops', 'cmd')
  assert.deepEqual(stats, [])
  assert.match(problems[0] ?? '', /^cmd: not JSON/)
})

test('percent left: the source figure, else derived from used and window, else unknown', () => {
  assert.equal(leftPct({ contextLeftPct: 40, contextUsed: 1, contextWindow: 2 }), 40)
  assert.equal(leftPct({ contextUsed: 250, contextWindow: 1000 }), 75)
  assert.equal(leftPct({ contextUsed: 2000, contextWindow: 1000 }), 0)
  assert.equal(leftPct({ contextUsed: 10 }), undefined)
  assert.equal(leftPct({ contextUsed: 10, contextWindow: 0 }), undefined)
})

test('row figures: seconds become ms, and an agent with neither figure is left out', () => {
  const { stats } = parseStats([{ handle: 'a', contextUsed: 250, contextWindow: 1000, cacheExpiresAt: 60 }, { handle: 'b', model: 'x' }])
  assert.deepEqual(toByKey(stats), { a: { contextLeftPct: 75, contextUsed: 250, contextWindow: 1000, cacheExpiresAt: 60_000 } })
})

test('the runner passes arguments as they are, reports a bad exit, and stops at the timeout', async () => {
  assert.deepEqual(await nodeRunStats(['/bin/echo', '$HOME; x'], 5000), { ok: true, stdout: '$HOME; x\n' })
  const failed = await nodeRunStats(['/bin/sh', '-c', 'echo nope >&2; exit 3'], 5000)
  assert.deepEqual(failed, { ok: false, why: 'exit 3: nope' })
  const slow = await nodeRunStats(['/bin/sleep', '60'], 200)
  assert.ok(!slow.ok && slow.why.startsWith('stopped after'))
  assert.equal((await nodeRunStats(['/no/such/program'], 1000)).ok, false)
})

const noHosts: RemoteHosts = {
  listHosts: async () => [],
  listSavedHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'none' }),
  readTail: async () => null
}

/** A mounted worker with one waiting agent, a fake stats program and a clock the test moves. */
const mountStats = async (run: () => Promise<RunResult>, command: readonly string[] = ['/bin/stats'], more: Record<string, unknown> = {}) => {
  const clock = { now: 1_000_000 }
  const runs: (readonly string[])[] = []
  const file = memoryConfigFiles(JSON.stringify({ agentStats: { command, pollSeconds: 15 }, ...more }))
  const made = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noHosts,
    pollMs: 0,
    now: () => clock.now,
    duplicatePressMs: 0,
    configFiles: file.files,
    runStats: (argv) => (runs.push(argv), run())
  })
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }], truncated: false },
      'agents.list': { agents: [] },
      'terminal.read': { lines: [], truncated: false },
      'notifications.show': { delivered: true }
    }
  })
  const worker = await mountWorker({ default: made.activate, deactivate: made.deactivate }, { host })
  const settle = () => new Promise((r) => setTimeout(r, 10))
  await settle()
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state: 'waiting', receivedAt: 1 })
  const see = async (visible = true): Promise<void> => {
    await worker.request('panel.visible', { visible })
    await settle()
  }
  return { worker, clock, runs, file, see, settle, stats: () => worker.request('agentStats.get') as Promise<AgentStatsPayload> }
}

const answer = (left: number): RunResult => ({ ok: true, stdout: JSON.stringify([{ handle: 'term_a', contextLeftPct: left, cacheExpiresAt: 5000 }]) })

test('the program runs only with a panel in view, at most every pollSeconds, and never without a command', async () => {
  const m = await mountStats(async () => answer(67))
  assert.equal(m.runs.length, 0)
  await m.see()
  assert.deepEqual(m.runs, [['/bin/stats']])
  assert.deepEqual(await m.stats(), { byKey: { term_a: { contextLeftPct: 67, cacheExpiresAt: 5_000_000 } }, readAt: 1_000_000, error: null })
  m.clock.now += 14_000
  await m.see()
  assert.equal(m.runs.length, 1)
  m.clock.now += 1_000
  await m.see(false)
  assert.equal(m.runs.length, 1)
  await m.see()
  assert.equal(m.runs.length, 2)
  await m.worker.deactivate()

  const off = await mountStats(async () => answer(67), [])
  await off.see()
  assert.equal(off.runs.length, 0)
  assert.deepEqual(await off.stats(), NO_AGENT_STATS)
  await off.worker.deactivate()
})

test('a failing read keeps the last figures and says why; a hung one leaves the line and jumps working', async () => {
  const answers: Promise<RunResult>[] = [Promise.resolve(answer(50)), Promise.resolve({ ok: false, why: 'exit 1: boom' }), new Promise<RunResult>(() => undefined)]
  const m = await mountStats(() => answers.shift() ?? Promise.resolve(answer(1)))
  await m.see()
  m.clock.now += 15_000
  await m.see()
  const kept = await m.stats()
  assert.equal(kept.error, 'exit 1: boom')
  assert.equal(kept.byKey.term_a?.contextLeftPct, 50)
  assert.equal(kept.readAt, 1_000_000)
  m.clock.now += 15_000
  await m.see()
  m.clock.now += 15_000
  await m.see()
  assert.equal(m.runs.length, 3)
  assert.equal(await m.worker.command('next'), 'Jumped to a (waiting)')
  await m.worker.deactivate()
})

test('a new command drops the old figures, and an answer still on its way for the old one is ignored', async () => {
  const waiting: ((r: RunResult) => void)[] = []
  const m = await mountStats(() => new Promise((r) => void waiting.push(r)))
  await m.see()
  m.file.change(JSON.stringify({ agentStats: { command: ['/bin/other'] } }))
  await m.settle()
  waiting[0]?.(answer(50))
  await m.settle()
  assert.deepEqual(await m.stats(), NO_AGENT_STATS)
  await m.see()
  assert.deepEqual(m.runs.at(-1), ['/bin/other'])
  waiting[1]?.(answer(20))
  await m.settle()
  assert.equal((await m.stats()).byKey.term_a?.contextLeftPct, 20)
  await m.worker.deactivate()
})

const MIN = 60_000
const cached = (key: string, expiresAt: number, extra: Partial<CachedPane> = {}): CachedPane => ({ key, title: key, expiresAt, watched: true, ...extra })

test('cold alert: one per cache window, re-armed by a warm or cold cache; short caches and unwatched panes never', () => {
  const plan = (panes: readonly CachedPane[], alerted: ReadonlySet<string>, now: number) => planCold(panes, alerted, now, 10 * MIN)
  const first = plan([cached('a', 20 * MIN), cached('b', 9 * MIN, { watched: false }), cached('c', 4 * MIN, { ttlMs: 5 * MIN }), cached('d', 0)], new Set(), 10 * MIN - 1)
  assert.deepEqual(first.due, [])
  const second = plan([cached('a', 20 * MIN)], first.alerted, 10 * MIN)
  assert.deepEqual(second.due.map((p) => p.key), ['a'])
  assert.deepEqual(plan([cached('a', 20 * MIN)], second.alerted, 15 * MIN).due, [])
  const warmed = plan([cached('a', 75 * MIN)], second.alerted, 15 * MIN)
  assert.equal(warmed.alerted.size, 0)
  assert.deepEqual(plan([cached('a', 75 * MIN)], warmed.alerted, 66 * MIN).due.map((p) => p.key), ['a'])
  assert.equal(plan([cached('a', 20 * MIN)], second.alerted, 20 * MIN).alerted.size, 0)
  assert.deepEqual(plan([cached('b', 20 * MIN, { watched: false })], new Set(), 12 * MIN).due, [])
  assert.deepEqual(plan([cached('c', 14 * MIN, { ttlMs: 5 * MIN })], new Set(), 10 * MIN).due, [])
  assert.deepEqual(coldNotice(cached('a', 20 * MIN, { place: 'PROJ-1' }), 11 * MIN), { title: 'a: cache goes cold in 9 min', body: 'Idle in PROJ-1. Send it something to keep the cache warm.' })
})

test('cold alert in the worker: off by default, works with no panel, skips working and asking panes and quiet hours', async () => {
  const expires = (ms: number) => async (): Promise<RunResult> => ({ ok: true, stdout: JSON.stringify([{ handle: 'term_a', cacheExpiresAt: ms / 1000, cacheTtlSec: 3600 }]) })
  const on = { categoryDefaults: { coldAlert: true } }
  const idle = { workspaceId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state: 'done' as const, receivedAt: 2 }
  const run = async (more: Record<string, unknown>, state: 'done' | 'working' | 'waiting', sees = false) => {
    const m = await mountStats(expires(1_000_000 + 9 * MIN), ['/bin/stats'], more)
    // Mounting already read once for the waiting pane; move past pollSeconds and set the state asked for.
    await m.worker.emit('agent.status.changed', { ...idle, state })
    m.clock.now += 15_000
    if (sees) await m.see()
    m.file.change(JSON.stringify({ agentStats: { command: ['/bin/stats'], pollSeconds: 15 }, ...more }))
    await m.settle()
    m.clock.now += 15_000
    m.file.change(JSON.stringify({ agentStats: { command: ['/bin/stats'], pollSeconds: 15 }, ...more }))
    await m.settle()
    const shown = m.worker.host.callsOf('notifications.show').map((c) => JSON.stringify(c)).filter((c) => c.includes('cache goes cold'))
    const runs = m.runs.length
    await m.worker.deactivate()
    return { shown: shown.length, runs }
  }
  assert.deepEqual(await run({}, 'done'), { shown: 0, runs: 0 })
  assert.equal((await run({}, 'done', true)).shown, 0)
  const got = await run(on, 'done')
  assert.equal(got.shown, 1)
  assert.ok(got.runs >= 2)
  assert.equal((await run(on, 'working')).shown, 0)
  assert.equal((await run(on, 'waiting')).shown, 0)
  assert.equal((await run({ ...on, notify: { quietHours: { from: '00:00', to: '23:59' } } }, 'done')).shown, 0)
})

test('auto-form denied sessions: the source\'s session name denies a pane whose title says something else, read with no panel in view', async () => {
  const named: RunResult = { ok: true, stdout: JSON.stringify([{ handle: 'term_a', session: 'solo' }]) }
  const m = await mountStats(async () => named, ['/bin/stats'], {
    categoryDefaults: { autoForm: true },
    autoForm: { delayMinutes: 0, denySessions: ['solo'] }
  })
  assert.match(await m.worker.command('toggle-auto-form') as string, /^Auto-form on for/)
  m.clock.now += 15_000
  await m.see(false)
  assert.equal(m.runs.length, 1)
  const options = [{ label: 'Yes (Recommended)', description: '' }, { label: 'No', description: '' }]
  const call = { agent: 'claude', workspaceId: 'w', terminalId: 'term_a', tool: 'AskUserQuestion', input: { questions: [{ question: 'Go?', header: 'Go', options }] }, callId: 'c1' }
  assert.equal(((await m.worker.hooks.fire('agent.tool.before', call)) as { kind: string }).kind, 'continue')
  assert.ok(m.worker.logs.includes('auto-form: left for you (session in autoForm.denySessions)'), m.worker.logs.join('\n'))
  await m.worker.deactivate()
})
