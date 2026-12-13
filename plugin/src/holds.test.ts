import { assert, test } from 'orca/testing'

import { asleep, awake, nextExpiry, NO_HOLDS, pin, prune, snooze, unpin, unsnooze } from './holds'
import { applyEvent, ordered, pickNext, type Queue, type StatusEvent } from './queue'

const ev = (paneKey: string, state: StatusEvent['state'], at: number): StatusEvent => ({ workspaceId: 'w', paneKey, state, receivedAt: at })
const build = (events: StatusEvent[], start: Queue = new Map()): Queue => events.reduce<Queue>((q, e) => applyEvent(q, e, true), start)
const keys = (q: Queue, pinned: ReadonlySet<string> = new Set()): string[] => ordered(q, pinned).map((w) => w.paneKey)
const MIN = 60_000

test('pinned agents go first, oldest first among them, then the usual order', () => {
  const q = build([ev('a', 'waiting', 10), ev('b', 'done', 5), ev('c', 'blocked', 30), ev('d', 'done', 20)])
  const holds = pin(pin(NO_HOLDS, q, 'd'), q, 'c')
  assert.deepEqual(keys(q, holds.pinned), ['d', 'c', 'a', 'b'])
  assert.equal(pickNext(q, null, holds.pinned)?.paneKey, 'd')
  assert.deepEqual(keys(q, unpin(holds, 'd').pinned), ['c', 'a', 'b', 'd'])
  // A key not in line is not pinned.
  assert.equal(pin(NO_HOLDS, q, 'zz').pinned.size, 0)
})

test('a pin ends when its agent leaves the line', () => {
  const q = build([ev('a', 'waiting', 1), ev('b', 'waiting', 2)])
  const holds = pin(NO_HOLDS, q, 'b')
  assert.deepEqual([...prune(holds, q, 0).pinned], ['b'])
  assert.deepEqual([...prune(holds, build([ev('b', 'working', 3)], q), 0).pinned], [])
})

test('a snoozed agent leaves the line until its time runs out', () => {
  const q = build([ev('a', 'waiting', 1), ev('b', 'waiting', 2)])
  const holds = snooze(NO_HOLDS, q, 'a', 1_000, 10)
  assert.deepEqual([...awake(q, holds, 1_000).keys()], ['b'])
  assert.deepEqual(asleep(q, holds, 1_000).map((w) => [w.key, w.until]), [['a', 1_000 + 10 * MIN]])
  assert.equal(nextExpiry(holds), 1_000 + 10 * MIN)
  // Expired: back in line, and prune drops it.
  const later = 1_000 + 10 * MIN
  assert.deepEqual([...awake(q, holds, later).keys()], ['a', 'b'])
  assert.equal(prune(holds, q, later).snoozed.size, 0)
  assert.equal(nextExpiry(prune(holds, q, later)), null)
  // Unsnooze ends it at once.
  assert.deepEqual([...awake(q, unsnooze(holds, 'a'), 1_000).keys()], ['a', 'b'])
})

test('a snooze ends early when the agent changes state', () => {
  const q = build([ev('a', 'waiting', 1)])
  const holds = snooze(NO_HOLDS, q, 'a', 0, 10)
  // A repeat of the same state keeps the snooze.
  assert.equal(awake(build([ev('a', 'waiting', 5)], q), holds, 1).size, 0)
  // It answered itself (working), then asked something new: back in line.
  const asked = build([ev('a', 'working', 5), ev('a', 'waiting', 6)], q)
  assert.deepEqual([...awake(asked, holds, 7).keys()], ['a'])
  assert.equal(prune(holds, asked, 7).snoozed.size, 0)
  // Waiting to blocked is a change too.
  assert.deepEqual([...awake(build([ev('a', 'blocked', 5)], q), holds, 7).keys()], ['a'])
  // Gone from the line: the snooze goes too.
  assert.equal(prune(holds, new Map(), 7).snoozed.size, 0)
})
