import { assert, test } from 'orca/testing'

import { addResolved, ANSWER_WINDOW_MS, EMPTY_FEED, resolutionOf, stepFeed, toItems, type FeedItem } from './feed'
import type { PanelRow } from './protocol'

const row = (key: string, since: number, extra: Partial<PanelRow> = {}): PanelRow => ({ key, title: key, state: 'waiting', since, ...extra })

test('toItems: asking rows oldest first, done left out, a tool call over the preview, local only with a terminal', () => {
  const items = toItems(
    [
      row('t_new', 30, { preview: 'Which branch?\n\n> ' }),
      row('t_old', 10, { state: 'blocked', pending: 'Bash `rm -rf build`', workspace: 'api', preview: 'menu' }),
      row('t_done', 5, { state: 'done' }),
      row('far', 20, { host: 'runtime:ffdell', preview: 'a\nb\nc\nd\n' }),
      row('t_blank', 40, { state: 'blocked' })
    ],
    new Set(['t_new', 't_old', 'far', 't_blank'])
  )
  assert.deepEqual(items, [
    { key: 't_old', title: 't_old', place: 'api', since: 10, kind: 'permission', wants: 'Bash `rm -rf build`', local: true },
    { key: 'far', title: 'far', place: 'runtime:ffdell', since: 20, kind: 'question', wants: 'b\nc\nd', local: false },
    { key: 't_new', title: 't_new', since: 30, kind: 'question', wants: 'Which branch?\n> ', local: true },
    { key: 't_blank', title: 't_blank', since: 40, kind: 'permission', wants: '', local: true }
  ])
})

const item = (key: string, since: number): FeedItem => ({ key, title: key, since, kind: 'question', wants: '', local: true })

test('stepFeed moves requests that left into the history, newest first, capped at historySize', () => {
  const a = item('a', 1)
  const b = item('b', 2)
  const c = item('c', 3)
  const asked: string[] = []
  const how = (i: FeedItem) => (asked.push(i.key), i.key === 'a' ? ('approved' as const) : ('self' as const))
  const one = stepFeed(EMPTY_FEED, [a, b, c], how, 100, 30)
  assert.deepEqual(one, { items: [a, b, c], history: [] })
  const two = stepFeed(one, [b], how, 200, 30)
  assert.deepEqual(two.items, [b])
  // c is newer than a in line, so it lands above it.
  assert.deepEqual(two.history, [
    { ...c, how: 'self', at: 200 },
    { ...a, how: 'approved', at: 200 }
  ])
  // Unchanged items ask nothing.
  assert.deepEqual(stepFeed(two, [b], how, 300, 30), two)
  assert.deepEqual(asked, ['a', 'c'])
  const three = stepFeed(two, [], how, 400, 2)
  assert.deepEqual(three.history.map((h) => h.key), ['b', 'c'])
  assert.deepEqual(stepFeed(two, [], how, 400, 0).history, [])
})

test('resolutionOf: a recent panel answer, then a closed terminal, then focus decides', () => {
  const answered = { kind: 'denied' as const, at: 1_000 }
  assert.equal(resolutionOf({ answered, closed: true, focused: true }, 1_000 + ANSWER_WINDOW_MS), 'denied')
  assert.equal(resolutionOf({ answered, closed: true, focused: true }, 1_001 + ANSWER_WINDOW_MS), 'closed')
  assert.equal(resolutionOf({ closed: false, focused: true }, 0), 'terminal')
  assert.equal(resolutionOf({ closed: false, focused: false }, 0), 'self')
})

test('addResolved puts a request that never waited on top, capped; a rule answer counts like a panel answer', () => {
  const denied = { ...item('d', 9), how: 'rule-denied' as const, at: 9 }
  const old = { ...item('o', 1), how: 'self' as const, at: 2 }
  assert.deepEqual(addResolved({ items: [], history: [old] }, denied, 30).history, [denied, old])
  assert.deepEqual(addResolved({ items: [], history: [old] }, denied, 1).history, [denied])
  assert.equal(resolutionOf({ answered: { kind: 'rule-approved', at: 0 }, closed: false, focused: true }, 10), 'rule-approved')
})
