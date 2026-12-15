import { assert, test } from 'orca/testing'
import { comboFromPress, keyBytes, normalizeCombo, type KeyPress } from './keybytes'

const ESC = '\u001b'
const bytes = (combo: string): string => {
  const out = keyBytes(combo)
  if (!out.ok) throw new Error(`${combo}: ${out.why}`)
  return out.bytes
}
const why = (combo: string): string => {
  const out = keyBytes(combo)
  if (out.ok) throw new Error(`${combo} should be refused`)
  return out.why
}

test('named keys: Esc, Enter, Tab, Space, Backspace, arrows, Home/End, PgUp/PgDn, Ins/Del', () => {
  assert.equal(bytes('Esc'), ESC)
  assert.equal(bytes('Enter'), '\r')
  assert.equal(bytes('Tab'), '\t')
  assert.equal(bytes('Space'), ' ')
  assert.equal(bytes('Backspace'), '\u007f')
  assert.equal(bytes('Up'), `${ESC}[A`)
  assert.equal(bytes('Down'), `${ESC}[B`)
  assert.equal(bytes('Right'), `${ESC}[C`)
  assert.equal(bytes('Left'), `${ESC}[D`)
  assert.equal(bytes('Home'), `${ESC}[H`)
  assert.equal(bytes('End'), `${ESC}[F`)
  assert.equal(bytes('PageUp'), `${ESC}[5~`)
  assert.equal(bytes('PageDown'), `${ESC}[6~`)
  assert.equal(bytes('Insert'), `${ESC}[2~`)
  assert.equal(bytes('Delete'), `${ESC}[3~`)
})

test('Ctrl+letter is its control byte; Ctrl with [ \\ ] ^ _ @ ? too', () => {
  assert.equal(bytes('Ctrl+C'), '\u0003')
  assert.equal(bytes('Ctrl+A'), '\u0001')
  assert.equal(bytes('Ctrl+Z'), '\u001a')
  assert.equal(bytes('Ctrl+['), ESC)
  assert.equal(bytes('Ctrl+\\'), '\u001c')
  assert.equal(bytes('Ctrl+]'), '\u001d')
  assert.equal(bytes('Ctrl+^'), '\u001e')
  assert.equal(bytes('Ctrl+_'), '\u001f')
  assert.equal(bytes('Ctrl+@'), '\u0000')
  assert.equal(bytes('Ctrl+?'), '\u007f')
  assert.equal(bytes('Ctrl+Space'), '\u0000')
})

test('Shift+Tab, Alt prefix, letters and digits, modified arrows and F-keys', () => {
  assert.equal(bytes('Shift+Tab'), `${ESC}[Z`)
  assert.equal(bytes('Alt+B'), `${ESC}b`)
  assert.equal(bytes('Alt+Ctrl+C'), `${ESC}\u0003`)
  assert.equal(bytes('A'), 'a')
  assert.equal(bytes('Shift+A'), 'A')
  assert.equal(bytes('1'), '1')
  assert.equal(bytes('!'), '!')
  assert.equal(bytes('Shift+Up'), `${ESC}[1;2A`)
  assert.equal(bytes('Ctrl+Left'), `${ESC}[1;5D`)
  assert.equal(bytes('Alt+Delete'), `${ESC}[3;3~`)
  assert.equal(bytes('F1'), `${ESC}OP`)
  assert.equal(bytes('F4'), `${ESC}OS`)
  assert.equal(bytes('F5'), `${ESC}[15~`)
  assert.equal(bytes('F12'), `${ESC}[24~`)
  assert.equal(bytes('Shift+F1'), `${ESC}[1;2P`)
  assert.equal(bytes('Ctrl+F5'), `${ESC}[15;5~`)
})

test('refused: Cmd, Ctrl+Shift+letter, Ctrl+digit, Shift+digit, Ctrl/Shift on Enter/Esc/Backspace, Ctrl+Tab', () => {
  assert.match(why('Cmd+C'), /Cmd keys never reach a terminal/)
  assert.match(why('Ctrl+Shift+C'), /same as Ctrl\+C/)
  assert.match(why('Ctrl+1'), /no Ctrl code/)
  assert.match(why('Shift+1'), /shifted character/)
  assert.match(why('Ctrl+Enter'), /plain Enter/)
  assert.match(why('Shift+Esc'), /plain Esc/)
  assert.match(why('Ctrl+Backspace'), /plain Backspace/)
  assert.match(why('Ctrl+Tab'), /Ctrl\+Tab/)
  assert.ok(!keyBytes('').ok)
  assert.ok(!keyBytes('Ctrl+').ok)
  assert.ok(!keyBytes('Hyper+X').ok)
})

test('spellings are forgiving and come back canonical', () => {
  assert.equal(normalizeCombo('ctrl+c'), 'Ctrl+C')
  assert.equal(normalizeCombo('control + c'), 'Ctrl+C')
  assert.equal(normalizeCombo('shift+ctrl+left'), 'Ctrl+Shift+Left')
  assert.equal(normalizeCombo('escape'), 'Esc')
  assert.equal(normalizeCombo('option+arrowup'), 'Alt+Up')
  assert.equal(normalizeCombo('f5'), 'F5')
  assert.equal(normalizeCombo('nonsense key'), null)
  assert.equal(bytes('ESCAPE'), ESC)
})

const press = (over: Partial<KeyPress>): KeyPress => ({ key: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...over })

test('the recorder: presses as combos; bare modifiers wait; Alt reads the physical key', () => {
  assert.equal(comboFromPress(press({ key: 'c', ctrlKey: true })), 'Ctrl+C')
  assert.equal(comboFromPress(press({ key: 'Escape' })), 'Esc')
  assert.equal(comboFromPress(press({ key: 'Tab', shiftKey: true })), 'Shift+Tab')
  assert.equal(comboFromPress(press({ key: 'ArrowUp' })), 'Up')
  assert.equal(comboFromPress(press({ key: 'Control', ctrlKey: true })), null)
  assert.equal(comboFromPress(press({ key: 'Shift', shiftKey: true })), null)
  // Shift+1 on a US layout is "!": the character stays, Shift drops.
  assert.equal(comboFromPress(press({ key: '!', shiftKey: true })), '!')
  assert.equal(comboFromPress(press({ key: 'A', shiftKey: true })), 'Shift+A')
  // Alt+C on a Mac types "ç": the code says it was C.
  assert.equal(comboFromPress(press({ key: 'ç', altKey: true, code: 'KeyC' })), 'Alt+C')
  assert.equal(comboFromPress(press({ key: 'c', metaKey: true })), 'Cmd+C')
})
