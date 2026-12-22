import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { memoryConfigFiles } from './config-files'
import { memoryOrcaCli, sendArgs, type CliResult } from './orcacli'
import { promptLines } from './preview'
import type { RuntimeAgent } from './queue'
import { askChanged, screenGate, type RemoteScreen, type SeenAsk } from './remoteanswer'
import { toRuntimeHostId, type RemoteHosts } from './reveal'
import { makeWorker } from './worker'

const HOST = toRuntimeHostId('env-a')
const KEY = `${HOST}|t1:l1`
const SCREEN = ['⏺ Bash(npm test)', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No']
const agent = (over: Partial<RuntimeAgent> = {}): RuntimeAgent => ({ paneKey: 't1:l1', worktreeId: 'wt', agent: 'claude', title: 'far', state: 'blocked', updatedAt: 5, ...over })
const seen: SeenAsk = { state: 'blocked', updatedAt: 5, prompt: promptLines(SCREEN) }
const screen = (over: Partial<RemoteScreen> = {}): RemoteScreen => ({ handle: 'term_far', lines: SCREEN, ...over })

test('askChanged: only the same pane in the same state with the same stamp passes', () => {
  assert.equal(askChanged(seen, 't1:l1', [agent()]), null)
  assert.equal(askChanged(seen, 't1:l1', []), 'its host no longer lists it')
  assert.equal(askChanged(seen, 't1:l1', [agent(), agent()]), 'its host lists it twice')
  assert.equal(askChanged(seen, 't1:l1', [agent({ state: 'working' })]), 'it is working now')
  assert.equal(askChanged(seen, 't1:l1', [agent({ updatedAt: 6 })]), 'it changed since the panel read it')
})

test('screenGate: the same prompt passes with the fresh handle; no screen, no prompt read, another prompt or a draft refuse', () => {
  assert.deepEqual(screenGate(seen, screen()), { ok: true, handle: 'term_far' })
  assert.equal(screenGate(seen, null).ok, false)
  assert.equal(screenGate({ ...seen, prompt: null }, screen()).ok, false)
  assert.equal(screenGate({ ...seen, prompt: [] }, screen({ lines: [] })).ok, false)
  assert.equal(screenGate(seen, screen({ lines: ['⏺ Bash(rm -rf x)', ...SCREEN.slice(1)] })).ok, false)
  assert.equal(screenGate(seen, screen({ draft: 'half a thought' })).ok, false)
})

test('the send names the paired environment; a local send does not', () => {
  assert.deepEqual(sendArgs('term_far', '1', false, 'env-a').slice(0, 6), ['terminal', 'send', '--environment', 'env-a', '--terminal', 'term_far'])
  assert.equal(sendArgs('term_1', '1', false).includes('--environment'), false)
})

const settle = () => new Promise((r) => setTimeout(r, 25))

/** A worker with one paired pane that asks; the test changes what its host answers. */
const mounted = async (config: Record<string, unknown> = {}, cliResult?: CliResult) => {
  const far: { agents: readonly RuntimeAgent[] | Error; screen: RemoteScreen | null | Error; onScreen?: () => void } = { agents: [agent()], screen: screen() }
  const orThrow = <T>(value: T | Error): T => {
    if (value instanceof Error) throw value
    return value
  }
  const remote: RemoteHosts = {
    listHosts: async () => [HOST],
    listSavedHosts: async () => [],
    listAgents: async () => orThrow(far.agents),
    reveal: async () => ({ ok: true }),
    readTail: async () => SCREEN,
    readScreen: async () => {
      far.onScreen?.()
      return orThrow(far.screen)
    }
  }
  const file = memoryConfigFiles()
  file.change(JSON.stringify(config))
  const cli = memoryOrcaCli(cliResult)
  const main = makeWorker({ revealTab: async () => ({ ok: true }), preloadReveal: async () => null, remote, pollMs: 0, now: Date.now, configFiles: file.files, orcaCli: cli.cli })
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false }, 'terminal.list': { terminals: [], truncated: false } } })
  const worker = await mountWorker({ default: main.activate, deactivate: main.deactivate }, { host })
  await settle()
  const answer = () => worker.request('queue.answer', { key: KEY, text: '1', enter: false, as: 'approved' })
  const offered = async () => (await worker.request('queue.get')).rows.find((r) => r.key === KEY)?.answerable === true
  return { worker, far, file, answer, offered, sends: cli.sends }
}

test('a paired pane is answered through its own host, once per wait', async () => {
  const m = await mounted()
  assert.equal(await m.offered(), true)
  assert.deepEqual(await m.answer(), { ok: true, message: `Answered far on ${HOST}` })
  assert.deepEqual(m.sends, [{ terminalId: 'term_far', text: '1', enter: false, environment: 'env-a' }])
  assert.equal(await m.offered(), false)
  const again = await m.answer()
  assert.equal(again.ok, false)
  assert.ok(again.message.includes('already got an answer'), again.message)
  assert.equal(m.sends.length, 1)
  assert.deepEqual(m.worker.host.callsOf('terminal.sendText'), [])

  // A new wait is read again by itself and takes one more.
  m.far.agents = [agent({ updatedAt: 9 })]
  await m.worker.command('next')
  await settle()
  assert.equal(await m.offered(), true)
  assert.equal((await m.answer()).ok, true)
  assert.equal(m.sends.length, 2)
  await m.worker.deactivate()
})

test('two presses at once send one answer', async () => {
  const m = await mounted()
  const both = await Promise.all([m.answer(), m.answer()])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
  assert.equal(m.sends.length, 1)
  await m.worker.deactivate()
})

test('every failed gate refuses with a note and sends nothing', async () => {
  type M = Awaited<ReturnType<typeof mounted>>
  const cases: readonly (readonly [string, (m: M) => void])[] = [
    ['it is working now', (m) => (m.far.agents = [agent({ state: 'working' })])],
    ['it changed since the panel read it', (m) => (m.far.agents = [agent({ updatedAt: 6 })])],
    ['its host no longer lists it', (m) => (m.far.agents = [])],
    ['its host did not answer', (m) => (m.far.agents = new Error('box asleep'))],
    ['its screen could not be read', (m) => (m.far.screen = null)],
    ['its host did not answer', (m) => (m.far.screen = new Error('gone'))],
    ['its screen shows something else now', (m) => (m.far.screen = screen({ lines: ['another question'] }))],
    ['its input box holds unsent text', (m) => (m.far.screen = screen({ draft: 'hm' }))]
  ]
  for (const [why, change] of cases) {
    const m = await mounted()
    change(m)
    const result = await m.answer()
    assert.equal(result.ok, false, why)
    assert.ok(result.message.includes(why), `${why}: ${result.message}`)
    assert.deepEqual(m.sends, [], why)
    await m.worker.deactivate()
  }
})

test('typing turned off, also while the host is being asked, sends nothing', async () => {
  const off = await mounted({ allowTerminalSend: false })
  assert.equal((await off.answer()).ok, false)
  assert.deepEqual(off.sends, [])
  await off.worker.deactivate()

  const late = await mounted()
  late.far.onScreen = () => late.file.change(JSON.stringify({ allowTerminalSend: false }))
  assert.equal((await late.answer()).ok, false)
  assert.deepEqual(late.sends, [])
  await late.worker.deactivate()
})

test('a send that failed may have landed: it says so and is not tried again', async () => {
  const m = await mounted({}, { ok: false, error: 'timed out' })
  const first = await m.answer()
  assert.ok(first.message.includes('may not have arrived (timed out)'), first.message)
  assert.equal((await m.answer()).ok, false)
  assert.equal(m.sends.length, 1)
  await m.worker.deactivate()
})
