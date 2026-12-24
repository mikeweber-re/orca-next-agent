import { existsSync, readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { DEFAULT_KEYS, KEY_COMMANDS } from './keys'

type Keybinding = { readonly command: string; readonly key: string }
type Setting = { readonly key: string; readonly title: string; readonly description: string; readonly default: unknown }
type Platform = 'darwin' | 'linux' | 'win32'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
  readonly contributes: {
    readonly keybindings: readonly Keybinding[]
    readonly commands: readonly { readonly id: string }[]
    readonly settings: readonly Setting[]
  }
  readonly icon: string
  readonly cover: { readonly path: string }
  readonly screenshots: readonly { readonly path: string; readonly alt: string }[]
}
const bindings = manifest.contributes.keybindings

const keysFor = (command: string): string[] =>
  bindings.filter((b) => b.command === command).map((b) => b.key)

// Orca reads `Mod` as Cmd on macOS and Ctrl elsewhere, and rejects a manifest where two
// entries land on the same chord on any platform. Mirror that so a clash fails here first.
const chordOn = (key: string, platform: Platform): string => {
  const parts = key.split('+').map((p) => p.toLowerCase())
  const has = (name: string): boolean => parts.includes(name)
  const mod = has('mod')
  return [
    has('cmd') || (mod && platform === 'darwin') ? 'Meta' : '',
    has('ctrl') || (mod && platform !== 'darwin') ? 'Control' : '',
    has('alt') ? 'Alt' : '',
    has('shift') ? 'Shift' : '',
    parts[parts.length - 1].toUpperCase()
  ].join('+')
}

test('next-key has the Cmd key for macOS and a literal Ctrl key for every platform', () => {
  assert.deepEqual(keysFor('next-key').sort(), ['Cmd+Shift+U', 'Ctrl+Shift+U'])
})

test('back-key: Cmd+Shift+Y on macOS; Ctrl+Shift+K, since Orca opens Plugins with Ctrl+Shift+Y off macOS', () => {
  assert.deepEqual(keysFor('back-key').sort(), ['Cmd+Shift+Y', 'Ctrl+Shift+K'])
})

test('toggle-auto-key has the Cmd key for macOS and a literal Ctrl key for every platform', () => {
  assert.deepEqual(keysFor('toggle-auto-key').sort(), ['Cmd+Shift+Alt+U', 'Ctrl+Shift+Alt+U'])
})

test('the palette commands carry no key, so the shortcuts setting never blocks them', () => {
  assert.deepEqual(keysFor('next'), [])
  assert.deepEqual(keysFor('toggle-auto'), [])
  assert.deepEqual(keysFor('back'), [])
  const ids = manifest.contributes.commands.map((c) => c.id)
  assert.deepEqual(ids, ['next', 'toggle-auto', 'next-key', 'back', 'back-key', 'toggle-auto-key', 'toggle-auto-form', 'toggle-auto-form-key', 'show-working', 'show-idle'])
  assert.deepEqual([...keysFor('show-working'), ...keysFor('show-idle')], [])
  assert.deepEqual(keysFor('toggle-auto-form'), [])
})

test('the shortcuts setting is on by default and names every key', () => {
  const setting = manifest.contributes.settings.find((s) => s.key === 'shortcuts')
  assert.ok(setting)
  assert.equal(setting.default, true)
  const text = `${setting.title} ${setting.description}`
  bindings.forEach((b) => assert.ok(text.includes(b.key), `missing ${b.key}`))
})

test('no two keybindings land on the same chord on any platform', () => {
  const platforms: readonly Platform[] = ['darwin', 'linux', 'win32']
  platforms.forEach((platform) => {
    const chords = bindings.map((b) => chordOn(b.key, platform))
    assert.equal(new Set(chords).size, chords.length, `${platform}: ${chords.join(', ')}`)
  })
})

test('auto-form is off by default; its key command has the Cmd key and a literal Ctrl key', () => {
  const setting = manifest.contributes.settings.find((s) => s.key === 'autoForm')
  assert.ok(setting)
  assert.equal(setting.default, false)
  assert.deepEqual(keysFor('toggle-auto-form-key').sort(), ['Cmd+Shift+Alt+F', 'Ctrl+Shift+Alt+F'])
})

test('every key command has a key, and the hint defaults in src/keys.ts are its keys', () => {
  KEY_COMMANDS.forEach((command) => {
    assert.deepEqual(keysFor(command).sort(), [DEFAULT_KEYS.mac[command], DEFAULT_KEYS.other[command]].sort(), command)
  })
  const keyed = new Set(bindings.map((b) => b.command))
  assert.deepEqual([...keyed].sort(), [...KEY_COMMANDS].sort())
})

test('the settings text says where to change the keys', () => {
  const setting = manifest.contributes.settings.find((s) => s.key === 'shortcuts')
  assert.ok(setting?.description.includes('Orca Settings > Shortcuts'))
})

test('every image the plugin page names is a file in the plugin folder', () => {
  const paths = [manifest.icon, manifest.cover.path, ...manifest.screenshots.map((shot) => shot.path)]
  const missing = paths.filter((path) => !existsSync(new URL(`../${path}`, import.meta.url)))
  assert.deepEqual(missing, [])
  assert.equal(manifest.screenshots.every((shot) => shot.alt.length > 0), true)
})
