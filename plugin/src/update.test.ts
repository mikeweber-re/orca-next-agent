import { assert, test } from 'orca/testing'

import type { RemoteHosts } from './reveal'
import { approvalChanges, compareVersions, judge, nodeUpdater, UPDATE_FIRST_MS, updateNotice } from './update'

const noPairedHosts: RemoteHosts = {
  listHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'no paired hosts' }),
  readTail: async () => null
}

const manifest = (version: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version, execution: 'trusted-worker', capabilities: ['agent:read'], contributes: { commands: [{ id: 'next' }], settings: [{ key: 'a' }] }, ...extra })

const snap = (local: string, remote: string) => ({ ok: true as const, value: { local, remote, commit: 'abc123' } })

test('compareVersions compares numerically, part by part', () => {
  assert.equal(compareVersions('0.9.20', '0.9.3'), 1)
  assert.equal(compareVersions('0.9.3', '0.9.20'), -1)
  assert.equal(compareVersions('1.0', '1.0.0'), 0)
})

test('judge: same or older is current; newer with the same access is available with its commit', () => {
  assert.deepEqual(judge(snap(manifest('0.9.20'), manifest('0.9.20'))), { state: { kind: 'current', version: '0.9.20' }, commit: null })
  assert.deepEqual(judge(snap(manifest('0.9.21'), manifest('0.9.20'))).state.kind, 'current')
  const settingsOnly = manifest('0.9.21', { contributes: { commands: [{ id: 'next' }], settings: [{ key: 'a' }, { key: 'b' }] } })
  assert.deepEqual(judge(snap(manifest('0.9.20'), settingsOnly)), { state: { kind: 'available', current: '0.9.20', latest: '0.9.21' }, commit: 'abc123' })
})

test('judge: a newer version that needs approval is manual and offers no commit', () => {
  const more = manifest('0.9.21', { capabilities: ['agent:read', 'terminal:send'], contributes: { commands: [{ id: 'next' }, { id: 'new' }] } })
  assert.deepEqual(judge(snap(manifest('0.9.20'), more)), {
    state: { kind: 'manual', current: '0.9.20', latest: '0.9.21', changes: ['capabilities', 'commands'] },
    commit: null
  })
})

test('approvalChanges: dropping a capability or changing settings needs nothing; execution does', () => {
  const local = JSON.parse(manifest('1'))
  assert.deepEqual(approvalChanges(local, { ...local, capabilities: [] }), [])
  assert.deepEqual(approvalChanges(local, { ...local, execution: 'sandboxed' }), ['execution'])
})

test('judge: a failed fetch or bad manifest is unknown', () => {
  assert.deepEqual(judge({ ok: false, why: 'offline' }).state, { kind: 'unknown', why: 'offline' })
  assert.equal(judge(snap('{', manifest('1'))).state.kind, 'unknown')
})

test('updateNotice speaks only for newer versions', () => {
  assert.equal(updateNotice({ kind: 'current', version: '1' }), null)
  assert.match(updateNotice({ kind: 'available', current: '1', latest: '2' })?.body ?? '', /Press Update/)
  assert.match(updateNotice({ kind: 'manual', current: '1', latest: '2', changes: ['commands'] })?.body ?? '', /changes commands/)
})

test('nodeUpdater.apply refuses another branch or local edits, and merges the exact commit', async () => {
  const calls: string[][] = []
  const fake = (answers: Record<string, string>) => async (bin: string, args: readonly string[]) => {
    calls.push([bin, ...args])
    const key = args.slice(2, 4).join(' ')
    return { ok: true as const, value: answers[key] ?? '' }
  }
  const onBranch = nodeUpdater('orca', '/p', fake({ 'rev-parse --abbrev-ref': 'feature\n' }))
  assert.deepEqual(await onBranch.apply('abc'), { ok: false, why: 'the folder is on feature, not main' })
  const dirty = nodeUpdater('orca', '/p', fake({ 'rev-parse --abbrev-ref': 'main\n', 'status --porcelain': ' M x.ts\n' }))
  assert.deepEqual(await dirty.apply('abc'), { ok: false, why: 'the folder has uncommitted changes' })
  calls.length = 0
  const clean = nodeUpdater('orca', '/p', fake({ 'rev-parse --abbrev-ref': 'main\n' }))
  assert.deepEqual(await clean.apply('abc'), { ok: true, value: null })
  assert.deepEqual(calls.at(-2), ['git', '-C', '/p', 'merge', '--ff-only', '--quiet', 'abc'])
  assert.deepEqual(calls.at(-1), ['orca', 'plugin', 'dev', 'reload', '/p', '--json'])
})

test('worker: announces a new version once, Update merges the checked commit, and the restart confirms it', async () => {
  const { mockHost, mountWorker } = await import('orca/testing')
  const { makeWorker } = await import('./worker')
  const timers: { fn: () => void; ms: number }[] = []
  const merged: string[] = []
  let remote = manifest('0.9.21')
  const worker = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => 0,
    schedule: (fn, ms) => (timers.push({ fn, ms }), () => undefined),
    updater: { fetch: async () => snap(manifest('0.9.20'), remote), apply: async (c) => (merged.push(c), { ok: true, value: null }) },
    updateCheckMs: 60_000
  })
  const host = mockHost({ results: { 'notifications.show': { delivered: true } } })
  const w = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  assert.deepEqual(await w.request('update.check'), { kind: 'available', current: '0.9.20', latest: '0.9.21' })
  await w.request('update.check')
  assert.equal(w.host.callsOf('notifications.show').length, 1)
  assert.deepEqual(await w.request('update.apply'), { ok: true, message: 'Updating to 0.9.21; the plugin restarts' })
  assert.deepEqual(merged, ['abc123'])
  assert.deepEqual(await w.request('update.get'), { kind: 'updating', current: '0.9.20', latest: '0.9.21' })
  await w.deactivate()

  // The restarted worker runs 0.9.21 and finds the pending marker on its first check.
  const again = makeWorker({
    revealTab: async () => ({ ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: () => 0,
    schedule: (fn, ms) => (timers.push({ fn, ms }), () => undefined),
    updater: { fetch: async () => snap(manifest('0.9.21'), remote), apply: async () => ({ ok: false, why: 'unused' }) },
    updateCheckMs: 60_000
  })
  const w2 = await mountWorker({ default: again.activate, deactivate: again.deactivate }, { host })
  timers.filter((t) => t.ms === UPDATE_FIRST_MS).at(-1)?.fn()
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(w2.host.callsOf('notifications.show').at(-1), { title: 'Next Agent updated to 0.9.21', body: 'The new version is running.' })
  remote = manifest('0.9.22', { capabilities: ['agent:read', 'secrets:own'] })
  assert.deepEqual(await w2.request('update.apply'), { ok: false, message: '0.9.22 changes capabilities: update it from a terminal and approve the new grants' })
  await w2.deactivate()
})
