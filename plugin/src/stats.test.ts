import { assert, test } from 'orca/testing'

import { applyEvent, type Queue, type StatusEvent } from './queue'
import {
  addWaits,
  bucketOf,
  byDay,
  EMPTY_DAY,
  expiredKeys,
  finishedWaits,
  formatDuration,
  MAX_AGENTS_PER_DAY,
  NO_TYPE,
  parseDay,
  roughDuration,
  storageKey,
  summarize,
  waitsByType,
  weekKeys,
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
  const finished = finishedWaits(before, after, 1000, (w) => (w.title === 'A' ? 'reviews' : 'other'))
  assert.deepEqual(finished.map((f) => f.wait), [
    { title: 'A', type: 'reviews', workspace: 'w', state: 'waiting', start: 100, end: 1000, duration: 900 },
    { title: 'b', type: 'other', workspace: 'w', state: 'blocked', start: 200, end: 1000, duration: 800 }
  ])
  assert.deepEqual(finished.map((f) => [f.pane.paneKey, f.next?.state]), [['a', undefined], ['b', 'done']])
})

test('a pane re-keyed from its pane key to its terminal id is the same wait', () => {
  const before = build([ev('tab:leaf', 'waiting', 100)])
  const after = applyEvent(before, ev('tab:leaf', 'waiting', 150, { terminalId: 'term_a' }), true)
  assert.deepEqual([...after.keys()], ['term_a'])
  assert.deepEqual(finishedWaits(before, after, 200, () => 'other'), [])
})

test('a wait that crosses midnight is stored and counted on the day it ended', () => {
  const late = wait('night', at(13, 23, 50), at(14, 0, 10))
  const days = byDay([late, wait('day', at(13, 9), at(13, 9, 5))])
  assert.deepEqual([...days.keys()], [storageKey(at(14, 12)), storageKey(at(13, 12))])
  assert.deepEqual(days.get('stats.2026-12-14'), [late])
  assert.deepEqual(summarize(addWaits(EMPTY_DAY, [late])), { count: 1, averageMs: 20 * MIN, longestMs: 20 * MIN, top: [{ title: 'night', totalMs: 20 * MIN }] })
})

test("today's stats: count, average, longest, and the 3 agents that waited longest in total", () => {
  const waits = [
    wait('a', at(13, 9), at(13, 9, 10)),
    wait('b', at(13, 9), at(13, 9, 30)),
    wait('a', at(13, 10), at(13, 10, 25)),
    wait('c', at(13, 11), at(13, 11, 5)),
    wait('d', at(13, 11), at(13, 11, 2))
  ]
  assert.deepEqual(summarize(addWaits(EMPTY_DAY, waits)), {
    count: 5,
    averageMs: 14.4 * MIN,
    longestMs: 30 * MIN,
    top: [
      { title: 'a', totalMs: 35 * MIN },
      { title: 'b', totalMs: 30 * MIN },
      { title: 'c', totalMs: 5 * MIN }
    ]
  })
  assert.deepEqual(summarize(EMPTY_DAY), { count: 0, averageMs: 0, longestMs: 0, top: [] })
})

test('a day of 2,000 waits counts every one, and stays small', () => {
  // The two longest come first: a list cut to the newest waits would lose them.
  const waits = [wait('slow', 0, 90 * MIN), wait('slow', 0, 80 * MIN), ...Array.from({ length: 1_998 }, (_, i) => wait(`w${i % 50}`, 0, MIN))]
  const day = waits.reduce((d, w) => addWaits(d, [w]), EMPTY_DAY)
  const stats = summarize(day)
  assert.equal(stats.count, 2_000)
  assert.equal(stats.longestMs, 90 * MIN)
  assert.equal(stats.averageMs, Math.round(((170 + 1_998) * MIN) / 2_000))
  assert.deepEqual(stats.top[0], { title: 'slow', totalMs: 170 * MIN })
  assert.deepEqual(day.types[NO_TYPE], { [bucketOf(80 * MIN)]: 1, [bucketOf(90 * MIN)]: 1, 0: 1_998 })
  assert.ok(JSON.stringify(day).length < 2_000)
})

test('agent titles are capped, smallest totals first, so the worst day fits one storage value', () => {
  const waits = Array.from({ length: MAX_AGENTS_PER_DAY + 50 }, (_, i) => wait(`${i} ${'\u{1F600}'.repeat(200)}`, 0, (i + 1) * 1_000))
  const day = addWaits(EMPTY_DAY, waits)
  assert.equal(Object.keys(day.agents).length, MAX_AGENTS_PER_DAY)
  assert.equal(day.count, waits.length)
  assert.equal(summarize(day).top[0]?.totalMs, waits.length * 1_000)
  assert.ok(new TextEncoder().encode(JSON.stringify(day)).length < 200_000)
})

test('duration buckets: a minute is an edge, and each is about 4% wide', () => {
  assert.equal(bucketOf(MIN), 0)
  assert.equal(bucketOf(MIN + 1), 1)
  assert.equal(bucketOf(2 * MIN), 16)
  assert.equal(bucketOf(0), bucketOf(1_000))
})

test('waits by type: counts, median, 90th percentile and the share within a minute, over several days', () => {
  const typed = (type: string, ms: number): Wait => ({ ...wait('a', 0, ms), type })
  // 1,000 waits of 1 s to 1,000 s on one day, past what a day's list used to hold.
  const busy = addWaits(EMPTY_DAY, Array.from({ length: 1_000 }, (_, i) => typed('reviews', (i + 1) * 1_000)))
  const quiet = addWaits(EMPTY_DAY, [typed('other', MIN), typed('other', MIN + 1)])
  const old = parseDay(Array.from({ length: 5 }, () => wait('b', 0, 10 * MIN)))
  const rows = waitsByType([busy, quiet, EMPTY_DAY, old])
  assert.deepEqual(rows.map((r) => [r.type, r.count, r.withinMinute]), [['reviews', 1_000, 0.06], ['other', 2, 0.5], [NO_TYPE, 5, 0]])
  const near = (got: number, want: number): void => assert.ok(Math.abs(got / want - 1) < 0.022, `${got} is not within 2.2% of ${want}`)
  near(rows[0]?.medianMs ?? 0, 500_000)
  near(rows[0]?.p90Ms ?? 0, 900_000)
  near(rows[2]?.medianMs ?? 0, 10 * MIN)
  // The same type on two days is one row.
  assert.deepEqual(waitsByType([quiet, quiet]).map((r) => [r.type, r.count]), [['other', 4]])
  assert.deepEqual(waitsByType([]), [])
})

test('the report covers seven local days, today first', () => {
  const keys = weekKeys(at(13, 12))
  assert.equal(keys.length, 7)
  assert.deepEqual([keys[0], keys[6]], ['stats.2026-12-13', 'stats.2026-12-07'])
})

test('only stats days older than the kept window expire', () => {
  const keys = ['stats.2026-12-06', 'stats.2026-12-07', 'stats.2026-12-13', 'other.2026-01-01']
  assert.deepEqual(expiredKeys(keys, at(13, 12), 7), ['stats.2026-12-06'])
  assert.deepEqual(expiredKeys(keys, at(13, 12), 1), ['stats.2026-12-06', 'stats.2026-12-07'])
})

test('a day stored as a list of waits reads as the same totals; new waits add to it', () => {
  const list = [wait('a', 0, 5 * MIN), wait('b', 0, MIN)]
  const day = parseDay(list)
  assert.deepEqual(day, addWaits(EMPTY_DAY, list))
  assert.deepEqual(summarize(addWaits(day, [wait('b', 0, 6 * MIN)])).top, [{ title: 'b', totalMs: 7 * MIN }, { title: 'a', totalMs: 5 * MIN }])
  // What comes back from storage is what went in.
  assert.deepEqual(parseDay(JSON.parse(JSON.stringify(day))), day)
})

test('stored values that are not waits are skipped, and anything else is an empty day', () => {
  const good = wait('a', 1, 2)
  assert.deepEqual(parseDay([good, { title: 'x' }, null, { ...good, state: 'working' }]), addWaits(EMPTY_DAY, [good]))
  assert.deepEqual(parseDay(null), EMPTY_DAY)
  assert.deepEqual(parseDay({ a: 1 }), EMPTY_DAY)
  assert.deepEqual(parseDay({ ...EMPTY_DAY, count: 'many' }), EMPTY_DAY)
})

test('durations read as seconds, minutes and seconds, or hours and minutes', () => {
  assert.equal(formatDuration(45_000), '45s')
  assert.equal(formatDuration(4 * MIN + 12_000), '4m 12s')
  assert.equal(formatDuration(63 * MIN), '1h 3m')
  assert.deepEqual([4 * MIN + 12_000, 25 * MIN + 12_000, 63 * MIN].map(roughDuration), ['4m 12s', '25m', '1h 3m'])
})

test('a day keeps its totals when a pane is titled like an object member', () => {
  const wait = { title: 'constructor', workspace: null, state: 'waiting' as const, start: 0, end: 5_000, duration: 5_000, type: 'other' }
  const day = parseDay(JSON.parse(JSON.stringify(addWaits(EMPTY_DAY, [wait, { ...wait, title: 'toString' }]))))
  assert.equal(summarize(day).count, 2)
  assert.deepEqual(summarize(day).top.map((t) => t.totalMs), [5_000, 5_000])
})
