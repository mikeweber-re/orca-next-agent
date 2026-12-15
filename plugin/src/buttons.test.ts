import { assert, test } from 'orca/testing'
import { BUTTONS_MAX, checkButton, checkButtons, clampPage, flipPage, pageButtons, pageCount, pressPayload, type PanelButton } from './buttons'

test('a good entry passes; a key combo comes back canonical and drops enter; enter defaults by type', () => {
  assert.deepEqual(checkButton({ label: 'Stop', type: 'key', value: 'ctrl+c', enter: true }, 'b'), { button: { label: 'Stop', type: 'key', value: 'Ctrl+C', enter: false }, problems: [] })
  assert.deepEqual(checkButton({ label: 'Ship', type: 'skill', value: '/ship ' }, 'b').button, { label: 'Ship', type: 'skill', value: '/ship ', enter: false })
  assert.deepEqual(checkButton({ label: 'Go', type: 'prompt', value: 'keep going' }, 'b').button, { label: 'Go', type: 'prompt', value: 'keep going', enter: true })
  assert.deepEqual(checkButton({ label: ' Go ', type: 'prompt', value: 'x', enter: false, color: '#f80' }, 'b').button, { label: 'Go', type: 'prompt', value: 'x', enter: false, color: '#f80' })
})

test('bad entries are left out with a problem naming the path', () => {
  const bad = (v: unknown): string[] => {
    const out = checkButton(v, 'panel.buttons[0]')
    assert.equal(out.button, null)
    return out.problems
  }
  assert.match(bad('Esc')[0] as string, /expected an object/)
  assert.match(bad({ label: '', type: 'key', value: 'Esc' })[0] as string, /^panel\.buttons\[0\]\.label: the label is empty/)
  assert.match(bad({ label: 'x'.repeat(25), type: 'key', value: 'Esc' })[0] as string, /longer than 24/)
  assert.match(bad({ label: 'X', type: 'macro', value: 'Esc' })[0] as string, /\.type: expected one of "key", "skill", "prompt"/)
  assert.match(bad({ label: 'X', type: 'key', value: 'Cmd+C' })[0] as string, /\.value: Cmd\+C: Cmd keys/)
  assert.match(bad({ label: 'X', type: 'prompt', value: '   ' })[0] as string, /\.value: nothing to type/)
  assert.match(bad({ label: 'X', type: 'prompt', value: 'y', enter: 'yes' })[0] as string, /\.enter: expected true or false/)
  assert.match(bad({ label: 'X', type: 'prompt', value: 'y', color: 'red' })[0] as string, /\.color: expected "#rgb"/)
  assert.match(bad({ label: 'X', type: 'prompt', value: 'y', size: 2 })[0] as string, /\.size: unknown key/)
})

test('the list keeps good entries in order, reports bad ones, and caps at the max', () => {
  const { buttons, problems } = checkButtons([{ label: 'A', type: 'key', value: 'Esc' }, { label: 'B', type: 'key', value: 'Cmd+Q' }, { label: 'C', type: 'skill', value: '/x' }], 'p')
  assert.deepEqual(buttons?.map((b) => b.label), ['A', 'C'])
  assert.equal(problems.length, 1)
  assert.match(problems[0] as string, /^p\[1\]\.value/)
  assert.deepEqual(checkButtons({}, 'p'), { buttons: null, problems: ['p: expected an array, got object'] })
  const many = Array.from({ length: BUTTONS_MAX + 2 }, (_, i) => ({ label: `b${i}`, type: 'key', value: 'Esc' }))
  const capped = checkButtons(many, 'p')
  assert.equal(capped.buttons?.length, BUTTONS_MAX)
  assert.match(capped.problems[0] as string, /more than 63/)
})

test('pressPayload: key bytes alone, text with its enter flag', () => {
  assert.deepEqual(pressPayload({ label: 'S', type: 'key', value: 'Shift+Tab', enter: false }), { ok: true, text: '\u001b[Z', enter: false })
  assert.deepEqual(pressPayload({ label: 'S', type: 'skill', value: '/ship ', enter: false }), { ok: true, text: '/ship ', enter: false })
  assert.deepEqual(pressPayload({ label: 'P', type: 'prompt', value: 'go on', enter: true }), { ok: true, text: 'go on', enter: true })
  const refused = pressPayload({ label: 'K', type: 'key', value: 'Cmd+K', enter: false })
  assert.equal(refused.ok, false)
})

test('paging: 9 to a page, clamp, flip wraps both ways, page slices keep the whole-list index', () => {
  assert.equal(pageCount(0), 0)
  assert.equal(pageCount(9), 1)
  assert.equal(pageCount(10), 2)
  assert.equal(clampPage(5, 10), 1)
  assert.equal(clampPage(-1, 10), 0)
  assert.equal(clampPage(3, 0), 0)
  assert.equal(flipPage(0, 1, 19), 1)
  assert.equal(flipPage(2, 1, 19), 0)
  assert.equal(flipPage(0, -1, 19), 2)
  assert.equal(flipPage(0, 1, 0), 0)
  const list: PanelButton[] = Array.from({ length: 11 }, (_, i) => ({ label: `b${i}`, type: 'key', value: 'Esc', enter: false }))
  assert.deepEqual(pageButtons(list, 0).map((p) => p.index), [0, 1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(pageButtons(list, 1).map((p) => [p.index, p.button.label]), [[9, 'b9'], [10, 'b10']])
  assert.deepEqual(pageButtons(list, 7).map((p) => p.index), [9, 10])
})
