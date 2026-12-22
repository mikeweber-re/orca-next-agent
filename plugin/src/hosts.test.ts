import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { backoffMs, makeWorker } from './worker'
import { environmentOf, findPaneTerminal, mergeHosts, pairedHosts, remoteRevealParams, savedHosts, toRuntimeHostId, type RemoteHosts, type RevealResult } from './reveal'
import type { PaneLists } from './panes'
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

const orThrow = <T>(value: T | Error): T => {
  if (value instanceof Error) throw value
  return value
}

/** Paired hosts whose answers the test changes as it goes. */
const fakeHosts = (pollMs = 0) => {
  const state = {
    hosts: [HOST_A] as string[] | Error,
    saved: [] as string[] | Error,
    names: {} as Record<string, string>,
    /** Hosts that never answer, as an unreachable one within its timeout. */
    silent: new Set<string>(),
    polls: [] as string[],
    agents: new Map<string, readonly RuntimeAgent[] | Error>([[HOST_A, [row('t1:l1', 'waiting', 5, { title: 'remote one' })]]]),
    reveals: [] as RemotePane[],
    revealAnswer: { ok: true } as RevealResult,
    clock: 1_000_000
  }
  const remote: RemoteHosts = {
    listHosts: async () => orThrow(state.hosts),
    listSavedHosts: async () => orThrow(state.saved).map((id) => ({ id, ...(state.names[id] ? { name: state.names[id] } : {}) })),
    listAgents: async (hostId) => {
      state.polls.push(hostId)
      if (state.silent.has(hostId)) return new Promise<never>(() => undefined)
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
    pollMs,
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
  (worker.host.callsOf('statusBar.update').filter((c) => (c as { id: string }).id === 'needs-you').at(-1) as { text?: string } | undefined)?.text

test('the worker counts paired-host agents in the badge and reveals them with the host id', async () => {
  const fake = fakeHosts()
  const worker = await mountWorker(fake.main, { host: quietHost() })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(lastBadge(worker), '1')
  await worker.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'local', terminalId: 'term_local', title: 'local one', state: 'waiting', receivedAt: 50 })
  assert.equal(lastBadge(worker), '2')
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
  assert.equal(lastBadge(worker), '1')

  // Two failed polls in a row drop the host's panes; the first failure is logged once.
  fake.state.agents.set(HOST_A, new Error('box asleep'))
  assert.equal(await worker.command('next'), 'Jumped to remote one (waiting)')
  fake.state.clock += backoffMs(0, 1) + 1
  assert.equal(await worker.command('next'), 'No agent needs you right now')
  assert.equal(lastBadge(worker), '0')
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

const settle = () => new Promise((r) => setTimeout(r, 20))

/** Mounted once every host was polled; `files` is config.json. */
const mounted = async (fake: ReturnType<typeof fakeHosts>, host = quietHost()) => {
  const worker = await mountWorker(fake.main, { host })
  await settle()
  return worker
}

/** Time passes and a press polls every host. */
const poll = async (fake: ReturnType<typeof fakeHosts>, worker: Awaited<ReturnType<typeof mounted>>, ms = 1) => {
  fake.state.clock += ms
  await worker.command('next')
  await settle()
}

const WORKING = row('t2:l2', 'working', 7, { title: 'Lighthouse story', worktreeId: 'repo::/srv/ops', workspace: 'master', repo: 'ops (Dev Server)' })
const KEY = `${HOST_A}|t2:l2`

test('saved environments give host ids and names, and nothing else', () => {
  assert.deepEqual(savedHosts([{ id: 'env-a', name: ' Box ', pairing: 'secret' }, { id: 7 }, null, { id: '' }, { id: 'env b/2', name: 7 }]), [{ id: HOST_A, name: 'Box' }, { id: HOST_B }])
  assert.equal(savedHosts([{ id: 'env-a' }, { id: 'env-a' }]).length, 1)
  assert.deepEqual(savedHosts({ environments: [] }), [])
})

test('discovery is the union of both sources; a failed one keeps the hosts known before', () => {
  const ok = (value: readonly string[]) => ({ status: 'fulfilled' as const, value })
  const bad = { status: 'rejected' as const, reason: new Error('no') }
  assert.deepEqual(mergeHosts([], [ok([HOST_A]), ok([HOST_A, HOST_B])]), [HOST_A, HOST_B])
  assert.deepEqual(mergeHosts(['gone'], [ok([HOST_A]), ok([])]), [HOST_A])
  assert.deepEqual(mergeHosts([HOST_B], [ok([HOST_A]), bad]), [HOST_A, HOST_B])
  assert.deepEqual(mergeHosts([], [bad, ok([HOST_A])]), [HOST_A])
  assert.deepEqual(mergeHosts([HOST_B], [bad, bad]), [HOST_B])
})

test('worker discovery: a host only the saved list names is polled; either source failing loses no host', async () => {
  const fake = fakeHosts()
  fake.state.saved = [HOST_B]
  fake.state.agents.set(HOST_B, [row('t3:l3', 'working', 3, { title: 'on b' })])
  const worker = await mounted(fake)
  assert.ok(worker.logs.includes(`paired hosts: ${HOST_A}, ${HOST_B}`))
  const working = async () => (await worker.request('panes.get')).working.map((r) => r.title)
  assert.deepEqual(await working(), ['on b'])

  fake.state.saved = new Error('store unreadable')
  await poll(fake, worker, 30_001)
  assert.deepEqual(await working(), ['on b'])
  assert.equal(lastBadge(worker), '1')
  assert.ok(worker.logs.includes('paired hosts: saved list failed (error: store unreadable); keeping 2 known host(s)'), worker.logs.join('\n'))

  fake.state.saved = [HOST_B]
  fake.state.hosts = new Error('runtime gone')
  await poll(fake, worker, 30_001)
  assert.deepEqual(await working(), ['on b'])
  assert.equal(lastBadge(worker), '1')

  // Both answer and neither names B: it goes.
  fake.state.hosts = [HOST_A]
  fake.state.saved = []
  await poll(fake, worker, 30_001)
  assert.deepEqual(await working(), [])
  await worker.deactivate()
})

test('an unreachable saved host does not hold up a press or the other hosts', async () => {
  const fake = fakeHosts()
  fake.state.saved = [HOST_B]
  fake.state.silent.add(HOST_B)
  const worker = await mounted(fake)
  assert.equal(lastBadge(worker), '1')
  const at = Date.now()
  assert.equal(await worker.command('next'), 'Jumped to remote one (waiting)')
  assert.ok(Date.now() - at < 240, 'the press waited for the silent host')
  // One poll of it stays in flight; the healthy host is polled again meanwhile.
  assert.equal(fake.state.polls.filter((id) => id === HOST_B).length, 1)
  assert.ok(fake.state.polls.filter((id) => id === HOST_A).length > 1)
  await worker.deactivate()
})

test('hosts.get says when each host last answered, or that it fails; none without paired hosts', async () => {
  const fake = fakeHosts()
  fake.state.saved = [HOST_B]
  fake.state.agents.set(HOST_B, new Error('asleep'))
  const worker = await mounted(fake)
  const { hosts } = await worker.request('hosts.get')
  assert.deepEqual(hosts, [
    { id: HOST_A, name: HOST_A, answeredAt: 1_000_000, failing: false },
    { id: HOST_B, name: HOST_B, answeredAt: null, failing: true }
  ])
  await worker.deactivate()

  const none = fakeHosts()
  none.state.hosts = []
  const alone = await mounted(none)
  assert.deepEqual(await alone.request('hosts.get'), { hosts: [] })
  await alone.deactivate()
})

test('a saved host shows its name on rows, lists and host lines; a rename shows, a failed read keeps it', async () => {
  const fake = fakeHosts()
  fake.state.saved = [HOST_A]
  fake.state.names = { [HOST_A]: 'DevServer' }
  fake.state.agents.set(HOST_A, [WORKING, row('t1:l1', 'waiting', 5)])
  const worker = await mounted(fake)
  const shown = async () => [
    (await worker.request('queue.get')).rows[0]?.host,
    (await worker.request('panes.get')).working[0]?.host,
    (await worker.request('hosts.get')).hosts[0]?.name
  ]
  assert.deepEqual(await shown(), ['DevServer', 'DevServer', 'DevServer'])
  assert.equal((await worker.request('panes.get')).working[0]?.key, KEY)

  fake.state.names = { [HOST_A]: 'Box 2' }
  await poll(fake, worker, 30_001)
  assert.deepEqual(await shown(), ['Box 2', 'Box 2', 'Box 2'])
  const posted = worker.posts.filter((p) => p.event === 'panes.changed').at(-1)?.payload as { working: { host?: string }[] }
  assert.equal(posted.working[0]?.host, 'Box 2')

  fake.state.saved = new Error('store unreadable')
  await poll(fake, worker, 30_001)
  assert.deepEqual(await shown(), ['Box 2', 'Box 2', 'Box 2'])
  await worker.deactivate()
})

test('panes.get lists paired panes with title, since, agent, workspace and host; one in line is not idle too', async () => {
  const fake = fakeHosts()
  const done = row('t4:l4', 'done', 4, { title: 'finished' })
  fake.state.agents.set(HOST_A, [WORKING, done, row('t1:l1', 'waiting', 5)])
  const worker = await mounted(fake)
  const lists = await worker.request('panes.get')
  assert.deepEqual(lists.working, [{ key: KEY, title: 'Lighthouse story', state: 'working', since: 7, agent: 'claude', workspace: 'master', host: HOST_A }])
  assert.deepEqual(lists.idle.map((r) => r.title), ['finished'])
  await worker.deactivate()

  const counting = await mounted(fake, mockHost({ settings: { includeDone: true }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'terminal.list': { terminals: [], truncated: false } } }))
  assert.deepEqual((await counting.request('panes.get')).idle, [])
  assert.equal((await counting.request('queue.get')).rows.length, 2)
  await counting.deactivate()
})

test('a change on a paired host alone reaches open panels by the timer: a title, a finish, the host going', async () => {
  const fake = fakeHosts(5)
  fake.state.agents.set(HOST_A, [{ ...WORKING, title: null }])
  const worker = await mounted(fake)
  const lists = () => worker.posts.filter((p) => p.event === 'panes.changed').at(-1)?.payload as PaneLists
  const hostPosts = () => worker.posts.filter((p) => p.event === 'hosts.changed').at(-1)?.payload
  const item = (id: string) => (worker.host.callsOf('statusBar.update').filter((c) => (c as { id: string }).id === id).at(-1) as { text?: string } | undefined)?.text
  const later = async (ms = 20) => ((fake.state.clock += ms), await settle())
  assert.equal(lists().working[0]?.title, 't2:l2')
  fake.state.agents.set(HOST_A, [{ ...WORKING, updatedAt: 99 }])
  await later()
  assert.deepEqual(lists().working.map((r) => [r.title, r.since]), [['Lighthouse story', 7]])
  assert.equal(item('working'), '1')
  fake.state.agents.set(HOST_A, [{ ...WORKING, state: 'done', updatedAt: 120 }])
  await later()
  assert.deepEqual([lists().working.length, lists().idle.length, item('idle')], [0, 1, '1'])
  assert.deepEqual(hostPosts(), { hosts: [{ id: HOST_A, name: HOST_A, answeredAt: fake.state.clock, failing: false }] })
  fake.state.hosts = []
  await later(30_001)
  assert.equal(lists().idle.length, 0)
  assert.deepEqual(hostPosts(), { hosts: [] })
  await worker.deactivate()
})

test('panes.jump on a paired pane asks its host again, reveals it there and never here', async () => {
  const fake = fakeHosts()
  fake.state.agents.set(HOST_A, [WORKING])
  const worker = await mounted(fake)
  const before = fake.state.polls.length
  assert.deepEqual(await worker.request('panes.jump', { key: KEY }), { message: 'Jumped to Lighthouse story' })
  assert.equal(fake.state.polls.length, before + 1)
  assert.deepEqual(fake.state.reveals, [{ hostId: HOST_A, worktreeId: 'repo::/srv/ops', tabId: 't2', leafId: 'l2' }])
  assert.deepEqual(await worker.request('enter.get'), { ok: false, why: 'Lighthouse story is on a paired host; Enter reaches this machine only' })

  fake.state.revealAnswer = { ok: false, reason: 'no such tab' }
  assert.deepEqual(await worker.request('panes.jump', { key: KEY }), { message: 'Lighthouse story is on a paired host and Orca did not move to it (no such tab)' })

  // Gone since the last poll, or its host stopped answering: nothing is revealed.
  const reveals = fake.state.reveals.length
  fake.state.agents.set(HOST_A, new Error('asleep'))
  assert.deepEqual(await worker.request('panes.jump', { key: KEY }), { message: 'Could not check Lighthouse story: its paired host did not answer' })
  fake.state.agents.set(HOST_A, [])
  assert.deepEqual(await worker.request('panes.jump', { key: KEY }), { message: 'That agent is no longer working or idle' })
  assert.equal(fake.state.reveals.length, reveals)

  assert.deepEqual(fake.localReveals, [])
  for (const call of ['terminal.focus', 'workspace.open'] as const) assert.deepEqual(worker.host.callsOf(call), [])
  await worker.deactivate()
})

test('session types see a paired pane by its workspace, repo and path, in line and working alike', async () => {
  const fake = fakeHosts()
  fake.state.agents.set(HOST_A, [WORKING, { ...WORKING, paneKey: 't5:l5', state: 'waiting', title: 'asks' }])
  const worker = await mounted(fake)
  const { categoryDefaults } = await worker.request('config.get')
  const landed = async (match: Record<string, string[]>) =>
    (await worker.request('categories.preview', { categories: [{ id: 'mine', match }], categoryDefaults })).panes.map((p) => p.id)
  assert.deepEqual(await landed({ workspaces: ['mast*'] }), ['mine', 'mine'])
  assert.deepEqual(await landed({ projects: ['ops *'] }), ['mine', 'mine'])
  assert.deepEqual(await landed({ paths: ['/srv/*'] }), ['mine', 'mine'])
  assert.deepEqual(await landed({ workspaces: ['REN-*'] }), ['other', 'other'])
  const [inLine] = (await worker.request('queue.get')).rows
  assert.deepEqual([inLine?.workspace, inLine?.project, inLine?.host], ['master', 'ops (Dev Server)', HOST_A])
  await worker.deactivate()
})

test('a paired workspace Orca does not list costs one more workspace.list, not one every 10 s', async () => {
  const fake = fakeHosts()
  const worker = await mounted(fake)
  const reads = () => worker.host.callsOf('workspace.list').length
  const after = reads()
  for (const _ of [1, 2, 3]) {
    fake.state.agents.set(HOST_A, [row('t1:l1', 'waiting', 5, { title: `renamed ${_}` })])
    await poll(fake, worker, 10_001)
  }
  assert.equal(reads(), after)
  await worker.deactivate()
})
