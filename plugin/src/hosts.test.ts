import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { backoffMs, makeWorker } from './worker'
import { environmentOf, findPaneTerminal, pairedHosts, remoteRevealParams, toRuntimeHostId, type RemoteHosts, type RevealResult } from './reveal'
import {
  applyEvent,
  keepHosts,
  pickNext,
  replaceHost,
  splitPaneKey,
  summary,
  type Queue,
  type RemotePane,
  type RuntimeAgent,
  type StatusEvent
} from './queue'

const HOST_A = toRuntimeHostId('env-a')
const HOST_B = toRuntimeHostId('env b/2')

const row = (paneKey: string, state: RuntimeAgent['state'], updatedAt: number, extra: Partial<RuntimeAgent> = {}): RuntimeAgent => ({
  paneKey,
  worktreeId: `wt-${paneKey}`,
  agent: 'claude',
  title: paneKey,
  state,
  updatedAt,
  ...extra
})

const localEvent = (paneKey: string, state: StatusEvent['state'], at: number): StatusEvent => ({
  workspaceId: 'w',
  paneKey,
  terminalId: `term_${paneKey}`,
  title: paneKey,
  state,
  receivedAt: at
})

test('discovery keeps only paired runtime hosts, once each, and host ids round-trip', () => {
  assert.deepEqual(pairedHosts(['local', 'ssh:box', HOST_A, 'runtime:', HOST_B, HOST_A]), [HOST_A, HOST_B])
  assert.equal(HOST_B, 'runtime:env%20b%2F2')
  assert.equal(environmentOf(HOST_B), 'env b/2')
  assert.equal(environmentOf('local'), null)
  assert.equal(environmentOf('ssh:box'), null)
})

test('a pane key splits into tab and leaf', () => {
  assert.deepEqual(splitPaneKey('tab-1:leaf-1'), { tabId: 'tab-1', leafId: 'leaf-1' })
  assert.deepEqual(splitPaneKey('tab-1'), { tabId: 'tab-1', leafId: null })
})

test('a paired host poll adds resting panes and skips working ones, done when off, and rows with no worktree', () => {
  const q = replaceHost(
    new Map(),
    HOST_A,
    [row('t1:l1', 'waiting', 10), row('t2:l2', 'working', 5), row('t3:l3', 'done', 1), row('t4:l4', 'blocked', 3, { worktreeId: null })],
    false
  )
  assert.deepEqual([...q.keys()], [`${HOST_A}|t1:l1`])
  assert.deepEqual(q.get(`${HOST_A}|t1:l1`)?.remote, { hostId: HOST_A, worktreeId: 'wt-t1:l1', tabId: 't1', leafId: 'l1' })
})

test('each poll is the whole truth for its host; a pane in the same state keeps its place', () => {
  const first = replaceHost(new Map(), HOST_A, [row('a', 'waiting', 10), row('b', 'waiting', 20)], false)
  const second = replaceHost(first, HOST_A, [row('a', 'waiting', 99)], false)
  assert.deepEqual([...second.keys()], [`${HOST_A}|a`])
  assert.equal(second.get(`${HOST_A}|a`)?.since, 10)
})

test('hosts stay apart: the same pane key on two hosts, and a local pane with that key, are three entries', () => {
  let q: Queue = replaceHost(new Map(), HOST_A, [row('same', 'waiting', 10)], false)
  q = replaceHost(q, HOST_B, [row('same', 'waiting', 20)], false)
  q = applyEvent(q, { ...localEvent('same', 'waiting', 30), terminalId: undefined }, false)
  assert.equal(q.size, 3)
  q = applyEvent(q, { ...localEvent('same', 'working', 40), terminalId: undefined }, false)
  assert.deepEqual([...q.keys()].sort(), [`${HOST_A}|same`, `${HOST_B}|same`].sort())
  // A host listing one pane twice gives one entry, the older one.
  const dup = replaceHost(new Map(), HOST_A, [row('p', 'waiting', 50), row('p', 'waiting', 40)], false)
  assert.equal(dup.size, 1)
  assert.equal(dup.get(`${HOST_A}|p`)?.since, 40)
})

test('local and paired panes share one line, oldest first, and presses cycle through both', () => {
  let q: Queue = applyEvent(new Map(), localEvent('local', 'waiting', 20), false)
  q = replaceHost(q, HOST_A, [row('remote', 'blocked', 10)], false)
  q = replaceHost(q, HOST_B, [row('later', 'waiting', 30)], false)
  const first = pickNext(q, null)
  assert.equal(first?.paneKey, 'remote')
  assert.equal(pickNext(q, `${HOST_A}|remote`)?.paneKey, 'local')
  assert.equal(pickNext(q, 'term_local')?.paneKey, 'later')
  assert.deepEqual(summary(q), { count: 3, asking: 3 })
})

test('a host Orca no longer lists drops its panes; this machine and other hosts stay', () => {
  let q: Queue = applyEvent(new Map(), localEvent('local', 'waiting', 1), false)
  q = replaceHost(q, HOST_A, [row('a', 'waiting', 2)], false)
  q = replaceHost(q, HOST_B, [row('b', 'waiting', 3)], false)
  assert.deepEqual([...keepHosts(q, new Set([HOST_B])).keys()], ['term_local', `${HOST_B}|b`])
})

test('reveal params carry the paired host id, as Orca CLI sends them', () => {
  const pane: RemotePane = { hostId: HOST_A, worktreeId: 'wt', tabId: 'tab', leafId: 'leaf' }
  assert.deepEqual(remoteRevealParams(pane), { worktreeId: 'wt', tabId: 'tab', leafId: 'leaf', executionHostId: 'runtime:env-a' })
})

test('backoff doubles per failed poll up to two minutes', () => {
  assert.deepEqual([0, 1, 2, 3, 10].map((f) => backoffMs(5000, f)), [5000, 10000, 20000, 40000, 120000])
})

/** Paired hosts whose answers the test changes as it goes. */
const fakeHosts = () => {
  const state = {
    hosts: [HOST_A] as string[],
    agents: new Map<string, readonly RuntimeAgent[] | Error>([[HOST_A, [row('t1:l1', 'waiting', 5, { title: 'remote one' })]]]),
    reveals: [] as RemotePane[],
    revealAnswer: { ok: true } as RevealResult,
    clock: 1_000_000
  }
  const remote: RemoteHosts = {
    listHosts: async () => state.hosts,
    listAgents: async (hostId) => {
      const answer = state.agents.get(hostId) ?? []
      if (answer instanceof Error) throw answer
      return answer
    },
    reveal: async (pane) => (state.reveals.push(pane), state.revealAnswer),
    readTail: async () => null
  }
  const localReveals: string[] = []
  const worker = makeWorker({
    revealTab: async (terminalId) => (localReveals.push(terminalId), { ok: true }),
    preloadReveal: async () => null,
    remote,
    pollMs: 0,
    now: () => state.clock,
    duplicatePressMs: 0
  })
  return { state, localReveals, main: { default: worker.activate, deactivate: worker.deactivate } }
}

const quietHost = () =>
  mockHost({
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_local' }], truncated: false }
    }
  })

const lastBadge = (worker: { host: { callsOf: (m: 'statusBar.update') => readonly unknown[] } }): unknown =>
  (worker.host.callsOf('statusBar.update').at(-1) as { text?: string } | undefined)?.text

test('the worker counts paired-host agents in the badge and reveals them with the host id', async () => {
  const fake = fakeHosts()
  const worker = await mountWorker(fake.main, { host: quietHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(lastBadge(worker), '1 agent needs you')
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'local', terminalId: 'term_local', title: 'local one', state: 'waiting', receivedAt: 50 })
  assert.equal(lastBadge(worker), '2 agents need you')
  assert.equal(await worker.command('next'), 'Jumped to remote one (waiting)')
  assert.deepEqual(fake.state.reveals, [{ hostId: HOST_A, worktreeId: 'wt-t1:l1', tabId: 't1', leafId: 'l1' }])
  assert.equal(await worker.command('next'), 'Jumped to local one (waiting)')
  assert.deepEqual(fake.localReveals, ['term_local'])
  assert.ok(worker.logs.includes(`activate tab ${HOST_A}|t1:l1 ok`))
  assert.ok(worker.logs.includes(`paired hosts: ${HOST_A}`))
  assert.deepEqual(worker.host.refusals, [])
  await worker.deactivate()
})

test('a host that goes away, or keeps failing, drops its agents; it comes back when it answers', async () => {
  const fake = fakeHosts()
  const worker = await mountWorker(fake.main, { host: quietHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(lastBadge(worker), '1 agent needs you')

  // Two failed polls in a row drop the host's panes; the first failure is logged once.
  fake.state.agents.set(HOST_A, new Error('box asleep'))
  assert.equal(await worker.command('next'), 'Jumped to remote one (waiting)')
  fake.state.clock += backoffMs(0, 1) + 1
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  assert.equal(lastBadge(worker), '0 agents need you')
  assert.equal(worker.logs.filter((l) => l.startsWith(`host ${HOST_A} poll failed`)).length, 1)

  // It answers again.
  fake.state.agents.set(HOST_A, [row('t1:l1', 'waiting', 5, { title: 'remote one' })])
  fake.state.clock += 1
  assert.equal(await worker.command('next'), 'Jumped to remote one (waiting)')
  assert.ok(worker.logs.some((l) => l.startsWith(`host ${HOST_A} answers again`)))

  // Unpaired: the next host read drops it without polling it.
  fake.state.hosts = []
  fake.state.clock += 30_001
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  assert.ok(worker.logs.includes('paired hosts: none'))
  await worker.deactivate()
})

test('a failed paired-host reveal says so and does not fall back to this machine', async () => {
  const fake = fakeHosts()
  fake.state.revealAnswer = { ok: false, reason: 'Orca did not move to the tab' }
  const worker = await mountWorker(fake.main, { host: quietHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(await worker.command('next'), 'remote one (waiting) is on a paired host and Orca did not move to it (Orca did not move to the tab)')
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [])
  assert.deepEqual(worker.host.callsOf('workspace.open'), [])
  await worker.deactivate()
})

// Every provider goes through the same state rules. What each one reports comes from Orca's hook
// mapping (1.4.305): Claude and Codex report `waiting` on a permission prompt; Codex reports `done`
// when its turn stops, even if its screen then shows a menu; Gemini only ever reports working or done.
const PROVIDERS = ['claude', 'codex', 'gemini', 'some-new-agent'] as const

test('local events from any provider queue by state alone', () => {
  PROVIDERS.forEach((agent, i) => {
    const asking = applyEvent(new Map(), localEvent(`${agent}-ask`, i % 2 === 0 ? 'waiting' : 'blocked', i), false)
    assert.equal(asking.size, 1, `${agent} asking`)
    const idle = applyEvent(new Map(), localEvent(`${agent}-idle`, 'done', i), false)
    assert.equal(idle.size, 0, `${agent} done, includeDone off`)
    assert.equal(applyEvent(new Map(), localEvent(`${agent}-idle`, 'done', i), true).size, 1, `${agent} done, includeDone on`)
    assert.equal(applyEvent(asking, localEvent(`${agent}-ask`, 'working', i + 1), false).size, 0, `${agent} back to work`)
  })
})

test('paired-host rows from any provider queue by state alone', () => {
  const rows = PROVIDERS.flatMap((agent, i) => [
    row(`${agent}:ask`, 'waiting', i, { agent }),
    row(`${agent}:stuck`, 'blocked', i, { agent }),
    row(`${agent}:idle`, 'done', i, { agent }),
    row(`${agent}:busy`, 'working', i, { agent })
  ])
  const off = replaceHost(new Map(), HOST_A, rows, false)
  assert.deepEqual(
    [...off.values()].map((w) => w.paneKey).sort(),
    PROVIDERS.flatMap((a) => [`${a}:ask`, `${a}:stuck`]).sort()
  )
  assert.equal(replaceHost(new Map(), HOST_A, rows, true).size, PROVIDERS.length * 3)
})

test('a paired pane finds its terminal by tab and leaf in that host terminal list', () => {
  const terminals = [
    { handle: 'term_1', tabId: 't', leafId: 'other' },
    { handle: 'term_2', tabId: 't', leafId: 'l' }
  ]
  assert.equal(findPaneTerminal(terminals, { hostId: 'runtime:x', worktreeId: 'w', tabId: 't', leafId: 'l' })?.handle, 'term_2')
  assert.equal(findPaneTerminal(terminals, { hostId: 'runtime:x', worktreeId: 'w', tabId: 't', leafId: null })?.handle, 'term_1')
  assert.equal(findPaneTerminal(terminals, { hostId: 'runtime:x', worktreeId: 'w', tabId: 'gone', leafId: 'l' }), undefined)
})
