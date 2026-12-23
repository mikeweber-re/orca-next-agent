import { assert, test } from 'orca/testing'

import { backState, leave, stepBack, TRAIL_MAX, type BackEntry } from './back'

const pane = (key: string): BackEntry => ({ key, title: key.toUpperCase(), workspace: 'W', workspaceId: 'w', remote: null })
const keys = (trail: readonly BackEntry[]): string[] => trail.map((e) => e.key)

test('leave: adds the pane a jump left; not for an unknown pane, the same pane, or one already on top', () => {
  const one = leave([], pane('a'), 'b')
  assert.deepEqual(keys(one), ['a'])
  assert.deepEqual(keys(leave(one, pane('b'), 'c')), ['a', 'b'])
  assert.equal(leave(one, null, 'c'), one)
  assert.equal(leave(one, pane('b'), 'b'), one)
  assert.equal(leave(one, pane('a'), 'c'), one)
})

test('leave: keeps the newest panes at the cap', () => {
  const full = Array.from({ length: TRAIL_MAX + 3 }, (_, i) => `p${i}`).reduce<readonly BackEntry[]>((t, k) => leave(t, pane(k), 'x'), [])
  assert.equal(full.length, TRAIL_MAX)
  assert.equal(full[0]?.key, 'p3')
})

test('stepBack: the newest pane that is not in front, one at a time, then null', () => {
  const trail = [pane('a'), pane('b')]
  const first = stepBack(trail, 'c')
  assert.equal(first?.entry.key, 'b')
  assert.deepEqual(keys(first?.rest ?? []), ['a'])
  assert.equal(stepBack(trail, 'b')?.entry.key, 'a')
  assert.equal(stepBack([pane('a')], 'a'), null)
  assert.deepEqual(backState(trail, null), { title: 'B', workspace: 'W' })
  assert.equal(backState([], null), null)
})
