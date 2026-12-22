import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { leftPct, NO_AGENT_STATS, parseEntry, parseStats, parseStatsText, toByKey, type AgentStatsPayload } from './agentstats'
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
const mountStats = async (run: () => Promise<RunResult>, command: readonly string[] = ['/bin/stats']) => {
  const clock = { now: 1_000_000 }
  const runs: (readonly string[])[] = []
  const file = memoryConfigFiles(JSON.stringify({ agentStats: { command, pollSeconds: 15 } }))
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
      'terminal.read': { lines: [], truncated: false }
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
