import { assert, test } from 'orca/testing'

import { keyHints, keyPlatform, withKey } from './keys'

test('only darwin is a Mac', () => {
  assert.equal(keyPlatform('darwin'), 'mac')
  assert.equal(keyPlatform('linux'), 'other')
  assert.equal(keyPlatform('win32'), 'other')
})

test('macOS names the Cmd keys, Linux and Windows the Ctrl keys', () => {
  assert.deepEqual(keyHints(keyPlatform('darwin')), { next: 'Cmd+Shift+U', toggleAuto: 'Cmd+Shift+Alt+U' })
  assert.deepEqual(keyHints(keyPlatform('linux')), { next: 'Ctrl+Shift+U', toggleAuto: 'Ctrl+Shift+Alt+U' })
  assert.deepEqual(keyHints(keyPlatform('win32')), { next: 'Ctrl+Shift+U', toggleAuto: 'Ctrl+Shift+Alt+U' })
})

test('withKey adds the key in brackets, or leaves the label alone when there is none', () => {
  assert.equal(withKey('Jump to next', 'Cmd+Shift+U'), 'Jump to next (Cmd+Shift+U)')
  assert.equal(withKey('Jump to next', null), 'Jump to next')
  assert.equal(withKey('Jump to next', undefined), 'Jump to next')
})
