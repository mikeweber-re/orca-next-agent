import { assert, test } from 'orca/testing'

import { applyEvent, type Queue, type StatusEvent } from './queue'
import {
  addWaits,
  aggregate,
  byDay,
  dayOf,
  expiredKeys,
  finishedWaits,
  formatDuration,
  MAX_PER_DAY,
  parseWaits,
  storageKey,
  type Wait
} from './stats'

const at = (day: number, h: number, m = 0): number => new Date(2026, 11, day, h, m).getTime()
const MIN = 60_000

const wait = (title: string, start: number, end: number): Wait => ({ title, workspace: 'w', state: 'waiting', start, end, duration: end - start })

const ev = (paneKey: string, state: StatusEvent['state'], receivedAt: number, extra: Partial<StatusEvent> = {}): StatusEvent => ({
  workspaceId: 'w',
  paneKey,
  state,
  receivedAt,
  ...extra
})

const build = (events: StatusEvent[]): Queue => events.reduce<Queue>((q, e) => applyEvent(q, e, true), new Map())

test('a pane that leaves the line or changes resting state ends its wait; one still waiting does not', () => {
  const before = build([ev('a', 'waiting', 100, { title: 'A' }), ev('b', 'blocked', 200), ev('c', 'waiting', 300)])
  const after = build([ev('b', 'done', 900), ev('c', 'waiting', 300)])
  assert.deepEqual(finishedWaits(before, after, 1000), [
    { title: 'A', workspace: 'w', state: 'waiting', start: 100, end: 1000, duration: 900 },
    { title: 'b', workspace: 'w', state: 'blocked', start: 200, end: 1000, duration: 800 }
  ])
})

test('a pane re-keyed from its pane key to its terminal id is the same wait', () => {
  const before = build([ev('tab:leaf', 'waiting', 100)])
  const after = applyEvent(before, ev('tab:leaf', 'waiting', 150, { terminalId: 'term_a' }), true)
  assert.deepEqual([...after.keys()], ['term_a'])
  assert.deepEqual(finishedWaits(before, after, 200), [])
})

test('a wait that crosses midnight is stored and counted on the day it ended', () => {
  const late = wait('night', at(13, 23, 50), at(14, 0, 10))
  const days = byDay([late, wait('day', at(13, 9), at(13, 9, 5))])
  assert.deepEqual([...days.keys()], [storageKey(at(14, 12)), storageKey(at(13, 12))])
  assert.deepEqual(days.get('stats.2026-12-14'), [late])
  assert.equal(aggregate([late], '2026-12-13').count, 0)
  assert.deepEqual(aggregate([late], '2026-12-14'), { count: 1, averageMs: 20 * MIN, longestMs: 20 * MIN, top: [{ title: 'night', totalMs: 20 * MIN }] })
})

test("today's stats: count, average, longest, and the 3 agents that waited longest in total", () => {
  const waits = [
    wait('a', at(13, 9), at(13, 9, 10)),
    wait('b', at(13, 9), at(13, 9, 30)),
    wait('a', at(13, 10), at(13, 10, 25)),
    wait('c', at(13, 11), at(13, 11, 5)),
    wait('d', at(13, 11), at(13, 11, 2)),
    wait('old', at(12, 11), at(12, 13))
  ]
  assert.deepEqual(aggregate(waits, dayOf(at(13, 12))), {
    count: 5,
    averageMs: 14.4 * MIN,
    longestMs: 30 * MIN,
    top: [
      { title: 'a', totalMs: 35 * MIN },
      { title: 'b', totalMs: 30 * MIN },
      { title: 'c', totalMs: 5 * MIN }
    ]
  })
  assert.deepEqual(aggregate([], '2026-12-13'), { count: 0, averageMs: 0, longestMs: 0, top: [] })
})

test('a day keeps at most MAX_PER_DAY waits, newest last', () => {
  const many = Array.from({ length: MAX_PER_DAY }, (_, i) => wait(`w${i}`, i, i + 1))
  const next = addWaits(many, [wait('new', 0, 1)])
  assert.equal(next.length, MAX_PER_DAY)
  assert.equal(next[0].title, 'w1')
  assert.equal(next.at(-1)?.title, 'new')
})

test('only stats days older than the kept window expire', () => {
  const keys = ['stats.2026-12-06', 'stats.2026-12-07', 'stats.2026-12-13', 'other.2026-01-01']
  assert.deepEqual(expiredKeys(keys, at(13, 12), 7), ['stats.2026-12-06'])
  assert.deepEqual(expiredKeys(keys, at(13, 12), 1), ['stats.2026-12-06', 'stats.2026-12-07'])
})

test('stored values that are not waits are skipped', () => {
  const good = wait('a', 1, 2)
  assert.deepEqual(parseWaits([good, { title: 'x' }, null, { ...good, state: 'working' }]), [good])
  assert.deepEqual(parseWaits(null), [])
  assert.deepEqual(parseWaits({ a: 1 }), [])
})

test('durations read as seconds, minutes and seconds, or hours and minutes', () => {
  assert.equal(formatDuration(45_000), '45s')
  assert.equal(formatDuration(4 * MIN + 12_000), '4m 12s')
  assert.equal(formatDuration(63 * MIN), '1h 3m')
})
