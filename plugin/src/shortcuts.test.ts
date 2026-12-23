import { assert, mockHost, mountWorker, test } from 'orca/testing'

import { makeWorker, shortcutsOn } from './worker'
import type { RemoteHosts } from './reveal'
import { memoryKeybindingsFile, type KeybindingsFile } from './keybindings-file'

const noPairedHosts: RemoteHosts = {
  listHosts: async () => [],
  listSavedHosts: async () => [],
  listAgents: async () => [],
  reveal: async () => ({ ok: false, reason: 'no paired hosts' }),
  readTail: async () => null
}

const settle = () => new Promise((r) => setTimeout(r, 20))

/** One agent waiting in workspace w; `settings` is what the plugin's settings hold at start. */
const setup = async (settings: Record<string, boolean>, platform = 'linux', keybindingsFile?: KeybindingsFile) => {
  const reveals: string[] = []
  const worker = makeWorker({
    revealTab: async (terminalId) => (reveals.push(terminalId), { ok: true }),
    preloadReveal: async () => null,
    remote: noPairedHosts,
    pollMs: 0,
    now: Date.now,
    platform,
    keybindingsFile
  })
  const host = mockHost({
    settings,
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'terminal.list': { terminals: [{ id: 'term_a' }], truncated: false }
    }
  })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  await settle()
  await mounted.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'a', terminalId: 'term_a', title: 'a', state: 'waiting', receivedAt: 1 })
  return { mounted, reveals }
}

const tooltips = (worker: Awaited<ReturnType<typeof mountWorker>>): string[] =>
  worker.host.callsOf('statusBar.update').map((c) => String((c as { tooltip?: string }).tooltip ?? ''))

test('shortcuts are on unless the setting is false', () => {
  assert.equal(shortcutsOn({}), true)
  assert.equal(shortcutsOn({ shortcuts: true }), true)
  assert.equal(shortcutsOn({ shortcuts: false }), false)
})

test('with the setting unset the keys jump and toggle auto jump', async () => {
  const { mounted, reveals } = await setup({})
  assert.equal(await mounted.command('next-key'), 'Jumped to a (waiting)')
  assert.match(String(await mounted.command('toggle-auto-key')), /^Auto jump on/)
  assert.equal(mounted.host.data().settings.autoNext, true)
  assert.deepEqual(reveals, ['term_a'])
  assert.ok(tooltips(mounted).some((t) => t.includes('Ctrl+Shift+U')))
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Ctrl+Shift+U', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' } })
  await mounted.deactivate()
})

test('on macOS the hints name Cmd, never Ctrl', async () => {
  const { mounted } = await setup({}, 'darwin')
  assert.ok(tooltips(mounted).some((t) => t.includes('Cmd+Shift+U')))
  assert.ok(tooltips(mounted).every((t) => !t.includes('Ctrl')))
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Cmd+Shift+U', back: 'Cmd+Shift+Y', toggleAuto: 'Cmd+Shift+Alt+U', toggleAutoForm: 'Cmd+Shift+Alt+F' } })
  await mounted.deactivate()
})

test('with the setting off the keys do nothing, and the palette commands still work', async () => {
  const { mounted, reveals } = await setup({ shortcuts: false })
  assert.equal(await mounted.command('next-key'), undefined)
  assert.equal(await mounted.command('toggle-auto-key'), undefined)
  assert.deepEqual(reveals, [])
  assert.equal(mounted.host.data().settings.autoNext, undefined)
  assert.ok(mounted.logs.includes('next-key: shortcuts are off; key ignored'))
  assert.ok(mounted.logs.includes('toggle-auto-key: shortcuts are off; key ignored'))
  assert.ok(tooltips(mounted).every((t) => !t.includes('Shift+U') && !t.includes('Shift+Alt+U')))

  assert.equal(await mounted.command('next'), 'Jumped to a (waiting)')
  assert.match(String(await mounted.command('toggle-auto')), /^Auto jump on/)
  assert.deepEqual(reveals, ['term_a'])
  assert.deepEqual(mounted.host.refusals, [])
  await mounted.deactivate()
})

test('turning the setting back on restores the keys at once, no reload', async () => {
  const { mounted, reveals } = await setup({ shortcuts: false })
  assert.equal(await mounted.command('next-key'), undefined)
  mounted.host.respond('settings.get', { settings: { shortcuts: true } })
  assert.equal(await mounted.command('next-key'), 'Jumped to a (waiting)')
  assert.deepEqual(reveals, ['term_a'])
  await mounted.deactivate()
})

test('the auto-form key toggles auto-form, and does nothing with the setting off', async () => {
  const on = await setup({})
  assert.match(String(await on.mounted.command('toggle-auto-form-key')), /^Auto-form on/)
  assert.equal(on.mounted.host.data().settings.autoForm, true)
  assert.ok(tooltips(on.mounted).some((t) => t.includes('Auto-form on. Click to stop (Ctrl+Shift+Alt+F)')))
  await on.mounted.deactivate()

  const off = await setup({ shortcuts: false })
  assert.equal(await off.mounted.command('toggle-auto-form-key'), undefined)
  assert.equal(off.mounted.host.data().settings.autoForm, undefined)
  assert.ok(off.mounted.logs.includes('toggle-auto-form-key: shortcuts are off; key ignored'))
  assert.match(String(await off.mounted.command('toggle-auto-form')), /^Auto-form on/)
  await off.mounted.deactivate()
})

const rebound = JSON.stringify({
  version: 1,
  keybindings: { 'plugin:local.next-agent/next-key': ['Mod+Alt+J'] },
  platforms: { darwin: { 'plugin:local.next-agent/toggle-auto-key': [] }, linux: {}, win32: {} }
})

test('hints name the keys set in Orca Settings > Shortcuts, and none for a cleared key', async () => {
  const file = memoryKeybindingsFile(rebound)
  const { mounted } = await setup({}, 'darwin', file.file)
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Cmd+Alt+J', back: 'Cmd+Shift+Y', toggleAuto: null, toggleAutoForm: 'Cmd+Shift+Alt+F' } })
  assert.ok(tooltips(mounted).some((t) => t.includes('Click to jump (Cmd+Alt+J)')))
  assert.ok(tooltips(mounted).every((t) => !t.includes('Shift+U')))
  await mounted.deactivate()
  assert.equal(file.watching(), 0)
})

test('a change in Orca keybindings reaches the hints and the panels at once', async () => {
  const file = memoryKeybindingsFile(null)
  const { mounted } = await setup({}, 'linux', file.file)
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Ctrl+Shift+U', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' } })
  file.change(rebound)
  await settle()
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Ctrl+Alt+J', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' } })
  assert.ok(tooltips(mounted).some((t) => t.includes('Click to jump (Ctrl+Alt+J)')))
  file.change('{ not json')
  await settle()
  assert.deepEqual(await mounted.request('keys.get'), { keys: { next: 'Ctrl+Shift+U', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' } })
  assert.ok(mounted.logs.some((l) => l.startsWith('keys: memory: not JSON')))
  await mounted.deactivate()
})
