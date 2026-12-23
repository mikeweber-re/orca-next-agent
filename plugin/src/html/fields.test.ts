import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG } from '../config'
import { fieldById } from '../settings-schema'
import { addChips, checkInput, defaultText, hoursText, isDefault, matches, offMaster, patchAt, removeChip, stepped, valueOf } from './fields'

const f = fieldById

test('valueOf reads Orca settings and config.json, and falls back to the default (not the minimum)', () => {
  assert.equal(valueOf(f('autoNext'), DEFAULT_CONFIG, {}), false)
  assert.equal(valueOf(f('autoNext'), DEFAULT_CONFIG, { autoNext: true }), true)
  assert.equal(valueOf(f('shortcuts'), DEFAULT_CONFIG, {}), true)
  assert.equal(valueOf(f('autoForm.delayMinutes'), DEFAULT_CONFIG, {}), 5)
  assert.deepEqual(valueOf(f('autoForm.agents'), DEFAULT_CONFIG, {}), ['claude'])
  assert.equal(valueOf(f('notify.quietHours'), DEFAULT_CONFIG, {}), null)
})

test('isDefault and offMaster: a changed value differs; a master that is off names itself', () => {
  assert.ok(isDefault(f('autoJump.debounceMs'), 1500))
  assert.ok(!isDefault(f('autoJump.debounceMs'), 2000))
  assert.ok(isDefault(f('autoForm.recommendedOnly'), 'anything'))
  assert.equal(offMaster(f('autoJump.debounceMs'), DEFAULT_CONFIG, {})?.id, 'autoNext')
  assert.equal(offMaster(f('autoJump.debounceMs'), DEFAULT_CONFIG, { autoNext: true }), null)
  assert.equal(offMaster(f('notify.afterMinutes'), DEFAULT_CONFIG, {}), null)
  assert.equal(offMaster(f('notify.afterMinutes'), { ...DEFAULT_CONFIG, notify: { ...DEFAULT_CONFIG.notify, enabled: false } }, {})?.label, 'Long waits')
  assert.equal(offMaster(f('allowTerminalSend'), DEFAULT_CONFIG, {}), null)
})

test('ints: whole numbers inside the range, with the unit in the message', () => {
  const debounce = f('autoJump.debounceMs')
  assert.deepEqual(checkInput(debounce, '2000'), { ok: true, value: 2000 })
  assert.deepEqual(checkInput(debounce, ' 200 '), { ok: true, value: 200 })
  assert.deepEqual(checkInput(debounce, '10000'), { ok: true, value: 10000 })
  const bad = { ok: false, message: 'Needs a whole number, 200 to 10000 ms.' }
  assert.deepEqual(checkInput(debounce, '90'), bad)
  assert.deepEqual(checkInput(debounce, '10001'), bad)
  assert.deepEqual(checkInput(debounce, '1500.5'), bad)
  assert.deepEqual(checkInput(debounce, ''), bad)
  assert.deepEqual(checkInput(debounce, '1e3'), bad)
  assert.deepEqual(checkInput(debounce, 'abc'), bad)
})

test('numbers allow decimals at or above the minimum; intOrNull takes null', () => {
  const delay = f('autoForm.delayMinutes')
  assert.deepEqual(checkInput(delay, '0'), { ok: true, value: 0 })
  assert.deepEqual(checkInput(delay, '2.5'), { ok: true, value: 2.5 })
  assert.deepEqual(checkInput(delay, '-1'), { ok: false, message: 'Needs 0 or more min.' })
  const perWs = f('autoForm.perWorkspaceHour')
  assert.deepEqual(checkInput(perWs, null), { ok: true, value: null })
  assert.deepEqual(checkInput(perWs, '3'), { ok: true, value: 3 })
  assert.equal(checkInput(perWs, '101').ok, false)
})

test('stepped moves one, kept in range; numbers have no top', () => {
  const stale = f('autoJump.staleMinutes')
  assert.equal(stepped(stale, 20, 1), 21)
  assert.equal(stepped(stale, 1, -1), 1)
  assert.equal(stepped(stale, 240, 1), 240)
  assert.equal(stepped(f('autoForm.delayMinutes'), 2.5, 1), 3.5)
  assert.equal(stepped(f('autoForm.delayMinutes'), 0, -1), 0)
  assert.equal(stepped(f('autoNext'), true, 1), null)
})

test('hours: both times HH:MM; the read-back says the length, past midnight, or the whole day when from equals to', () => {
  const quiet = f('notify.quietHours')
  assert.deepEqual(checkInput(quiet, null), { ok: true, value: null })
  assert.deepEqual(checkInput(quiet, { from: '22:00', to: '07:00' }), { ok: true, value: { from: '22:00', to: '07:00' } })
  assert.deepEqual(checkInput(quiet, { from: '24:00', to: '07:00' }), { ok: false, message: 'From needs a time, HH:MM.' })
  assert.deepEqual(checkInput(quiet, { from: '09:00', to: '' }), { ok: false, message: 'To needs a time, HH:MM.' })
  assert.equal(hoursText({ from: '09:00', to: '18:00' }), '09:00 to 18:00 (9 h).')
  assert.equal(hoursText({ from: '22:00', to: '07:30' }), '22:00 to 07:30 (9 h 30 min), runs past midnight.')
  assert.equal(hoursText({ from: '08:00', to: '08:00' }), 'Same time: the whole day.')
})

test('chips: add one or a pasted comma list; empty and duplicate entries are refused with a reason', () => {
  assert.deepEqual(addChips(['a'], 'b'), { ok: true, value: ['a', 'b'] })
  assert.deepEqual(addChips(['a'], ' b, c ,, '), { ok: true, value: ['a', 'b', 'c'] })
  assert.deepEqual(addChips(['a'], '  '), { ok: false, message: 'Type a word first.' })
  assert.deepEqual(addChips(['prod'], 'Prod'), { ok: false, message: '"Prod" is already in the list.' })
  assert.deepEqual(addChips([], 'x, x'), { ok: false, message: '"x" is already in the list.' })
})

test('deny words are add-only: built-in words cannot be removed or left out; own words can', () => {
  const deny = f('autoForm.denyWords')
  const words = DEFAULT_CONFIG.autoForm.denyWords
  assert.deepEqual(removeChip(deny, [...words, 'mine'], 'mine'), { ok: true, value: words })
  assert.deepEqual(removeChip(deny, words, 'merge'), { ok: false, message: '"merge" is built in and stays.' })
  assert.deepEqual(checkInput(deny, [...words, 'mine']), { ok: true, value: [...words, 'mine'] })
  assert.deepEqual(checkInput(deny, words.filter((w) => w !== 'merge')), { ok: false, message: '"merge" is built in and stays.' })
  assert.equal(checkInput(deny, [...words, '']).ok, false)
  assert.equal(checkInput(deny, [...words, 'merge']).ok, false)
})

test('agents, selects and colors take only their options and hex', () => {
  assert.deepEqual(checkInput(f('autoForm.agents'), ['claude', 'codex']), { ok: true, value: ['claude', 'codex'] })
  assert.deepEqual(checkInput(f('autoForm.agents'), ['nope']), { ok: false, message: '"nope" is not a known agent.' })
  assert.deepEqual(checkInput(f('panel.groupBy'), 'project'), { ok: true, value: 'project' })
  assert.equal(checkInput(f('panel.groupBy'), 'host').ok, false)
  const accent = f('panel.theme.dark.accent')
  assert.deepEqual(checkInput(accent, '#FF4F00'), { ok: true, value: '#ff4f00' })
  assert.deepEqual(checkInput(accent, '#abc'), { ok: true, value: '#abc' })
  assert.deepEqual(checkInput(accent, ''), { ok: true, value: null })
  assert.equal(checkInput(accent, 'red').ok, false)
  assert.equal(checkInput(f('autoForm.recommendedOnly'), 'x').ok, false)
})

test('defaultText shows the default and range per kind', () => {
  assert.equal(defaultText(f('autoJump.staleMinutes')), 'Default 10 min, 1 to 240.')
  assert.equal(defaultText(f('autoForm.delayMinutes')), 'Default 5 min, 0 or more.')
  assert.equal(defaultText(f('autoForm.perWorkspaceHour')), 'Default same as most per hour, 0 to 100.')
  assert.equal(defaultText(f('autoNext')), 'Default off.')
  assert.equal(defaultText(f('notify.quietHours')), 'Default never quiet.')
  assert.equal(defaultText(f('panel.groupBy')), 'Default Workspace.')
  assert.equal(defaultText(f('autoForm.denyWords')), `${DEFAULT_CONFIG.autoForm.denyWords.length} built in.`)
})

test('search matches label, help and config key; patchAt nests one path', () => {
  assert.ok(matches(f('autoJump.debounceMs'), 'settle'))
  assert.ok(matches(f('autoJump.debounceMs'), 'debouncems'))
  assert.ok(matches(f('autoJump.debounceMs'), 'keep working'))
  assert.ok(!matches(f('autoJump.debounceMs'), 'snooze'))
  assert.ok(matches(f('autoJump.debounceMs'), '  '))
  assert.deepEqual(patchAt(['autoForm', 'log', 'enabled'], false), { autoForm: { log: { enabled: false } } })
})
