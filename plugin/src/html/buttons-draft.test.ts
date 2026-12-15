import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG } from '../config'
import { applyButtonEdit, buttonChanges, buttonProblems, buttonsFrom, buttonsPatch, NEW_ROW, rowSummary, toEntry, type ButtonRow } from './buttons-draft'

const key: ButtonRow = { label: 'Stop', type: 'key', value: 'Ctrl+C', enter: false, color: null }
const skill: ButtonRow = { label: 'Ship', type: 'skill', value: '/ship ', enter: false, color: '#f80' }

test('from config, and back to config.json shape (no enter on a key, no color when unset)', () => {
  const config = { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, buttons: [{ label: 'Stop', type: 'key' as const, value: 'Ctrl+C', enter: false }] } }
  assert.deepEqual(buttonsFrom(config), [key])
  assert.deepEqual(toEntry(key), { label: 'Stop', type: 'key', value: 'Ctrl+C' })
  assert.deepEqual(toEntry(skill), { label: 'Ship', type: 'skill', value: '/ship ', enter: false, color: '#f80' })
})

test('edits: add, delete, move (in range only), label, value, enter, color', () => {
  const two = [key, skill]
  assert.deepEqual(applyButtonEdit(two, { kind: 'add' }), [key, skill, NEW_ROW])
  assert.deepEqual(applyButtonEdit(two, { kind: 'delete', index: 0 }), [skill])
  assert.deepEqual(applyButtonEdit(two, { kind: 'move', index: 1, by: -1 }), [skill, key])
  assert.equal(applyButtonEdit(two, { kind: 'move', index: 0, by: -1 }), two)
  assert.equal(applyButtonEdit(two, { kind: 'move', index: 1, by: 1 }), two)
  assert.equal(applyButtonEdit(two, { kind: 'label', index: 0, label: 'Halt' })[0]?.label, 'Halt')
  assert.equal(applyButtonEdit(two, { kind: 'value', index: 1, value: '/review ' })[1]?.value, '/review ')
  assert.equal(applyButtonEdit(two, { kind: 'enter', index: 1, enter: true })[1]?.enter, true)
  assert.equal(applyButtonEdit(two, { kind: 'color', index: 1, color: null })[1]?.color, null)
})

test('a type change resets enter to that type’s default and clears a value the new type cannot use', () => {
  const toPrompt = applyButtonEdit([skill], { kind: 'type', index: 0, type: 'prompt' })[0]
  assert.deepEqual([toPrompt?.value, toPrompt?.enter], ['/ship ', true])
  const toKey = applyButtonEdit([skill], { kind: 'type', index: 0, type: 'key' })[0]
  assert.deepEqual([toKey?.value, toKey?.enter], ['', false])
  const fromKey = applyButtonEdit([key], { kind: 'type', index: 0, type: 'skill' })[0]
  assert.deepEqual([fromKey?.value, fromKey?.enter], ['', false])
})

test('problems per row by config.json’s check, path cut off; the patch keeps good rows, canonical', () => {
  const rows: ButtonRow[] = [{ ...key, value: 'ctrl+c' }, { ...key, label: '', value: 'Cmd+C' }, NEW_ROW]
  const problems = buttonProblems(rows)
  assert.deepEqual(Object.keys(problems), ['1', '2'])
  assert.deepEqual(problems[1], ['label: the label is empty', 'value: Cmd+C: Cmd keys never reach a terminal'])
  assert.deepEqual(problems[2], ['value: nothing to type'])
  assert.deepEqual(buttonsPatch(rows), { panel: { buttons: [{ label: 'Stop', type: 'key', value: 'Ctrl+C', enter: false }] } })
})

test('changes count by position, plus rows added or removed; the row summary', () => {
  assert.equal(buttonChanges([key, skill], [key, skill]), 0)
  assert.equal(buttonChanges([skill, key], [key, skill]), 2)
  assert.equal(buttonChanges([key, skill, NEW_ROW], [key, skill]), 1)
  assert.equal(buttonChanges([], [key]), 1)
  assert.equal(rowSummary(key), 'Ctrl+C')
  assert.equal(rowSummary({ ...key, value: '' }), 'no key yet')
  assert.equal(rowSummary({ ...skill, enter: true }), '/ship  ⏎')
  assert.equal(rowSummary({ ...NEW_ROW, value: 'x'.repeat(40), enter: false }), `${'x'.repeat(27)}…`)
})
