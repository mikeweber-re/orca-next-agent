import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

type Keybinding = { readonly command: string; readonly key: string }
type Platform = 'darwin' | 'linux' | 'win32'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
  readonly contributes: { readonly keybindings: readonly Keybinding[] }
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

test('next has the Cmd key for macOS and a literal Ctrl key for every platform', () => {
  assert.deepEqual(keysFor('next').sort(), ['Cmd+Shift+U', 'Ctrl+Shift+U'])
})

test('toggle-auto has the Cmd key for macOS and a literal Ctrl key for every platform', () => {
  assert.deepEqual(keysFor('toggle-auto').sort(), ['Cmd+Shift+Alt+U', 'Ctrl+Shift+Alt+U'])
})

test('no two keybindings land on the same chord on any platform', () => {
  const platforms: readonly Platform[] = ['darwin', 'linux', 'win32']
  platforms.forEach((platform) => {
    const chords = bindings.map((b) => chordOn(b.key, platform))
    assert.equal(new Set(chords).size, chords.length, `${platform}: ${chords.join(', ')}`)
  })
})
