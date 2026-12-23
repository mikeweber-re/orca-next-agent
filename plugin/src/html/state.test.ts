import { assert, test } from 'orca/testing'
import { initialState, openKey, reduce, SECTIONS } from './state'

const line = { rows: [{ key: 'a', title: 'alpha', state: 'waiting' as const, since: 0 }], snoozed: [] }

test('the panel opens with every card and section closed and no note', () => {
  const state = initialState(5)
  assert.equal(state.open, null)
  assert.deepEqual(state.sections, [])
  assert.deepEqual(state.full, [])
  assert.equal(state.note, null)
  assert.equal(state.now, 5)
  assert.deepEqual([...SECTIONS], ['working', 'idle', 'snoozed', 'resolved', 'more', 'week'])
})

test('one card open at a time: toggling opens it, toggling again or another closes or moves it', () => {
  const s0 = reduce(initialState(0), { type: 'line', line })
  const s1 = reduce(s0, { type: 'toggle-card', key: 'a' })
  assert.equal(openKey(s1), 'a')
  assert.equal(reduce(s1, { type: 'toggle-card', key: 'a' }).open, null)
  assert.equal(reduce(s1, { type: 'toggle-card', key: 'b' }).open, 'b')
})

test('a card that left the line counts as closed', () => {
  const s1 = reduce(reduce(initialState(0), { type: 'line', line }), { type: 'toggle-card', key: 'a' })
  assert.equal(openKey(reduce(s1, { type: 'line', line: { rows: [], snoozed: [] } })), null)
})

test('sections, full prompts, drafts, flips, notes and ticks', () => {
  const s = [
    { type: 'toggle-section', section: 'more' },
    { type: 'toggle-section', section: 'idle' },
    { type: 'toggle-section', section: 'more' },
    { type: 'toggle-full', key: 'a' },
    { type: 'draft', key: 'a', text: 'hi' },
    { type: 'flip', key: 'a' },
    { type: 'note', note: 'oops' },
    { type: 'auto', on: true },
    { type: 'tick', now: 99 }
  ].reduce((acc, msg) => reduce(acc, msg as Parameters<typeof reduce>[1]), initialState(0))
  assert.deepEqual(s.sections, ['idle'])
  assert.deepEqual(s.full, ['a'])
  assert.deepEqual(s.drafts, { a: 'hi' })
  assert.equal(s.flipUp, 'a')
  assert.equal(s.note, 'oops')
  assert.equal(s.auto, true)
  assert.equal(s.now, 99)
  assert.deepEqual(reduce(s, { type: 'toggle-full', key: 'a' }).full, [])
})

test('a status bar click (focus-section) leaves settings, opens that section, and lights it until flash-done', () => {
  const settings = reduce(initialState(0), { type: 'view', view: 'settings' })
  const working = reduce(settings, { type: 'focus-section', section: 'working' })
  assert.equal(working.view, 'queue')
  assert.deepEqual(working.sections, ['working'])
  assert.deepEqual(working.flash, { section: 'working', n: 1 })
  // Again on the same section: still open once, a new flash so the panel scrolls again.
  const again = reduce(working, { type: 'focus-section', section: 'working' })
  assert.deepEqual(again.sections, ['working'])
  assert.deepEqual(again.flash, { section: 'working', n: 2 })
  // Needs you never folds.
  assert.deepEqual(reduce(initialState(0), { type: 'focus-section', section: 'needs' }).sections, [])
  assert.equal(reduce(again, { type: 'flash-done' }).flash, null)
})

test('tabs: Queue at open, kept while the panel is open (settings and back included); a status bar click goes back to Queue', () => {
  const s0 = initialState(0)
  assert.equal(s0.tab, 'queue')
  const s1 = reduce(s0, { type: 'tab', tab: 'decisions' })
  assert.equal(reduce(reduce(s1, { type: 'view', view: 'settings' }), { type: 'view', view: 'queue' }).tab, 'decisions')
  assert.equal(reduce(s1, { type: 'focus-section', section: 'working' }).tab, 'queue')
  const s2 = reduce(reduce(s1, { type: 'decision-filter', filter: 'left' }), { type: 'toggle-decision', key: 'k' })
  assert.deepEqual([s2.decisionFilter, s2.decisionOpen], ['left', 'k'])
  assert.equal(reduce(s2, { type: 'toggle-decision', key: 'k' }).decisionOpen, null)
})

test('events: the first load fixes liveFrom; added events merge in newest first, each once', () => {
  const e = (id: number) => ({ id, ts: id, kind: 'jump' as const, text: `e${id}`, auto: false })
  const s1 = reduce(initialState(0), { type: 'events', events: [e(2), e(1)] })
  assert.equal(s1.liveFrom, 2)
  const s2 = reduce(reduce(s1, { type: 'event-added', event: e(3) }), { type: 'event-added', event: e(3) })
  assert.deepEqual(s2.events?.map((x) => x.id), [3, 2, 1])
  assert.equal(reduce(s2, { type: 'events', events: [e(3)] }).liveFrom, 2)
  const early = reduce(initialState(0), { type: 'event-added', event: e(5) })
  assert.deepEqual([early.events?.map((x) => x.id), early.liveFrom], [[5], null])
})
