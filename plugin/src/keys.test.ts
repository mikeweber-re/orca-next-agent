import { assert, test } from 'orca/testing'

import { keyHints, keyName, keyPlatform, orcaPlatform, parseKeyOverrides, shortKey, stripJsonc, withKey } from './keys'

test('only darwin is a Mac', () => {
  assert.equal(keyPlatform('darwin'), 'mac')
  assert.equal(keyPlatform('linux'), 'other')
  assert.equal(keyPlatform('win32'), 'other')
})

test('macOS names the Cmd keys, Linux and Windows the Ctrl keys', () => {
  assert.deepEqual(keyHints(keyPlatform('darwin')), { next: 'Cmd+Shift+U', back: 'Cmd+Shift+Y', toggleAuto: 'Cmd+Shift+Alt+U', toggleAutoForm: 'Cmd+Shift+Alt+F' })
  assert.deepEqual(keyHints(keyPlatform('linux')), { next: 'Ctrl+Shift+U', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' })
  assert.deepEqual(keyHints(keyPlatform('win32')), { next: 'Ctrl+Shift+U', back: 'Ctrl+Shift+K', toggleAuto: 'Ctrl+Shift+Alt+U', toggleAutoForm: 'Ctrl+Shift+Alt+F' })
})

test('withKey adds the key in brackets, or leaves the label alone when there is none', () => {
  assert.equal(withKey('Jump to next', 'Cmd+Shift+U'), 'Jump to next (Cmd+Shift+U)')
  assert.equal(withKey('Jump to next', null), 'Jump to next')
  assert.equal(withKey('Jump to next', undefined), 'Jump to next')
})

test('a key set in Orca wins, Mod named per platform; an empty list means no key', () => {
  const overrides = { 'next-key': ['Mod+Alt+J', 'Ctrl+J'], 'toggle-auto-key': [] }
  assert.deepEqual(keyHints('mac', overrides), { next: 'Cmd+Alt+J', back: 'Cmd+Shift+Y', toggleAuto: null, toggleAutoForm: 'Cmd+Shift+Alt+F' })
  assert.deepEqual(keyHints('other', overrides), { next: 'Ctrl+Alt+J', back: 'Ctrl+Shift+K', toggleAuto: null, toggleAutoForm: 'Ctrl+Shift+Alt+F' })
  assert.equal(keyName('mod+K', 'mac'), 'Cmd+K')
})

test('Orca platform sections: darwin, win32, and linux for the rest', () => {
  assert.equal(orcaPlatform('darwin'), 'darwin')
  assert.equal(orcaPlatform('win32'), 'win32')
  assert.equal(orcaPlatform('linux'), 'linux')
  assert.equal(orcaPlatform('freebsd'), 'linux')
})

test('stripJsonc drops comments and trailing commas but keeps strings whole', () => {
  const text = '{ // note\n "a": "x // y, }", /* c */ "b": [1, 2,], }'
  assert.deepEqual(JSON.parse(stripJsonc(text)), { a: 'x // y, }', b: [1, 2] })
})

test('parseKeyOverrides: the platform section wins over keybindings, other plugins and Orca actions are ignored', () => {
  const text = JSON.stringify({
    version: 1,
    keybindings: {
      'plugin:local.next-agent/next-key': ['Mod+Alt+J'],
      'plugin:local.next-agent/toggle-auto-key': ['Mod+Alt+K'],
      'plugin:local.other/next-key': ['Mod+9'],
      'plugin:local.next-agent/next': ['Mod+8'],
      'terminal.splitRight': ['Mod+D']
    },
    platforms: { darwin: { 'plugin:local.next-agent/toggle-auto-key': [] }, linux: {} }
  })
  assert.deepEqual(parseKeyOverrides(text, 'darwin'), { overrides: { 'next-key': ['Mod+Alt+J'], 'toggle-auto-key': [] }, problem: null })
  assert.deepEqual(parseKeyOverrides(text, 'linux'), { overrides: { 'next-key': ['Mod+Alt+J'], 'toggle-auto-key': ['Mod+Alt+K'] }, problem: null })
})

test('parseKeyOverrides: an old file without a keybindings section reads the top level', () => {
  const text = '{ "plugin:acme.next-agent/toggle-auto-form-key": ["Ctrl+Alt+F"], "platforms": {} }'
  assert.deepEqual(parseKeyOverrides(text, 'linux').overrides, { 'toggle-auto-form-key': ['Ctrl+Alt+F'] })
})

test('parseKeyOverrides: no file, bad JSON, and two installs that disagree keep the defaults', () => {
  assert.deepEqual(parseKeyOverrides(null, 'darwin'), { overrides: {}, problem: null })
  assert.match(String(parseKeyOverrides('{', 'darwin').problem), /^not JSON/)
  assert.equal(parseKeyOverrides('[]', 'darwin').problem, 'not a JSON object')
  const two = JSON.stringify({
    keybindings: { 'plugin:local.next-agent/next-key': ['Mod+1'], 'plugin:acme.next-agent/next-key': ['Mod+2'], 'plugin:acme.next-agent/toggle-auto-key': ['Mod+3'] }
  })
  const parsed = parseKeyOverrides(two, 'darwin')
  assert.deepEqual(parsed.overrides, { 'toggle-auto-key': ['Mod+3'] })
  assert.match(String(parsed.problem), /next-key/)
})

test('shortKey: Mac keys in signs, others as they are', () => {
  assert.equal(shortKey('Cmd+Shift+Y'), '⇧⌘Y')
  assert.equal(shortKey('Cmd+Alt+J'), '⌥⌘J')
  assert.equal(shortKey('Ctrl+Shift+K'), 'Ctrl+Shift+K')
})
