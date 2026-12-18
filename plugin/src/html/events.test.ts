import { assert, test } from 'orca/testing'
import { EVENT_KINDS, EVENTS_CAP, type PanelEvent } from '../events'
import { EVENT_ICON, lastId, mergeEvents, TICKER_MS, tickerEvents } from './events'

const event = (id: number, ts: number = id * 1_000): PanelEvent => ({ id, ts, kind: 'jump', text: `e${id}`, auto: false })

test('mergeEvents: newest first by id, each once, capped', () => {
  assert.deepEqual(mergeEvents([event(2), event(1)], [event(3), event(2)]).map((e) => e.id), [3, 2, 1])
  const many = Array.from({ length: EVENTS_CAP + 3 }, (_, i) => event(i + 1))
  assert.equal(mergeEvents([], many).length, EVENTS_CAP)
  assert.deepEqual([lastId([event(4), event(9)]), lastId([])], [9, 0])
})

test('tickerEvents: the newest two from the last 8 s; none once they are older', () => {
  const events = [event(3, 20_000), event(2, 19_000), event(1, 18_000)]
  assert.equal(TICKER_MS, 8_000)
  assert.deepEqual(tickerEvents(events, 21_000).map((e) => e.id), [3, 2])
  assert.deepEqual(tickerEvents(events, 27_500).map((e) => e.id), [3])
  assert.deepEqual(tickerEvents(events, 28_000), [])
})

test('every kind has an icon', () => {
  EVENT_KINDS.forEach((kind) => assert.ok(EVENT_ICON[kind], kind))
})
