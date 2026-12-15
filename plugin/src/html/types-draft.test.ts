import { assert, test } from 'orca/testing'
import { BUILTIN_BOT, DEFAULT_CONTROLS, effectiveCategories, type Category } from '../categories'
import { DEFAULT_CONFIG, parseConfig } from '../config'
import { applyEdit, cellWarning, changeCount, draftFrom, draftProblems, idFromLabel, inherited, matchSummary, moveRow, toPatch, type TypesDraft } from './types-draft'

const cfg = (categories: Category[]) => ({ categories, categoryDefaults: DEFAULT_CONTROLS })
const reviews: Category = { id: 'reviews', label: 'Reviews', match: { titles: ['*-review', 'pr-*'] }, controls: { autoJump: false } }

test('draftFrom puts the built-in bot row first, in full; toPatch leaves it out again when untouched', () => {
  const draft = draftFrom(cfg([reviews]))
  assert.deepEqual(draft.rows.map((r) => r.id), ['bot', 'reviews'])
  assert.deepEqual(draft.rows[0]?.match, BUILTIN_BOT.match)
  assert.deepEqual(toPatch(draft), { categories: [reviews], categoryDefaults: DEFAULT_CONTROLS })
})

test('toPatch saves the bot row as what changed over the built-in, and in place when moved', () => {
  const withGlob = applyEdit(draftFrom(cfg([reviews])), { kind: 'list', row: 'bot', field: 'titles', list: [...(BUILTIN_BOT.match?.titles ?? []), 'bot-*'] })
  const off = applyEdit(withGlob, { kind: 'cell', row: 'bot', key: 'statusItem', value: false })
  const moved = moveRow(off, 'bot', 1)
  const patch = toPatch(moved)
  assert.deepEqual(patch.categories, [reviews, { id: 'bot', match: { titles: ['bot-*'] }, controls: { statusItem: false } }])
  // The saved rows read back to the same draft.
  const back = parseConfig({ categories: patch.categories }).config
  assert.deepEqual(draftFrom(back).rows, moved.rows)
  assert.deepEqual(effectiveCategories(back.categories).map((c) => c.id), ['reviews', 'bot'])
})

test('a cell equal to Everything else drops the key (inherited); a different one sets it; other edits the defaults', () => {
  const draft = draftFrom(cfg([reviews]))
  const row = (d: TypesDraft) => d.rows.find((r) => r.id === 'reviews')
  assert.equal(inherited(row(draft)!, 'queue', draft.defaults), true)
  assert.equal(inherited(row(draft)!, 'autoJump', draft.defaults), false)
  const back = applyEdit(draft, { kind: 'cell', row: 'reviews', key: 'autoJump', value: true })
  assert.deepEqual(row(back)?.controls, {})
  const set = applyEdit(draft, { kind: 'cell', row: 'reviews', key: 'notify', value: false })
  assert.deepEqual(row(set)?.controls, { autoJump: false, notify: false })
  const other = applyEdit(draft, { kind: 'cell', row: 'other', key: 'autoForm', value: true })
  assert.equal(other.defaults.autoForm, true)
  assert.equal(inherited(row(other)!, 'autoForm', other.defaults), true)
})

test('move up and down stays inside the rows (other is never one), and the bot row cannot be deleted', () => {
  const draft = draftFrom(cfg([reviews, { id: 'helpers', match: { titles: ['*-helper'] } }]))
  assert.deepEqual(moveRow(draft, 'helpers', 1).rows.map((r) => r.id), ['bot', 'reviews', 'helpers'])
  assert.deepEqual(moveRow(draft, 'bot', -1).rows.map((r) => r.id), ['bot', 'reviews', 'helpers'])
  assert.deepEqual(moveRow(draft, 'helpers', -1).rows.map((r) => r.id), ['bot', 'helpers', 'reviews'])
  assert.equal(applyEdit(draft, { kind: 'delete', row: 'bot' }), draft)
  assert.deepEqual(applyEdit(draft, { kind: 'delete', row: 'reviews' }).rows.map((r) => r.id), ['bot', 'helpers'])
  assert.ok(!draft.rows.some((r) => r.id === 'other'))
})

test('add and duplicate pick free ids; the bot row keeps its id', () => {
  const draft = draftFrom(cfg([reviews]))
  const added = applyEdit(applyEdit(draft, { kind: 'add' }), { kind: 'add' })
  assert.deepEqual(added.rows.map((r) => r.id), ['bot', 'reviews', 'new-type', 'new-type-2'])
  const dup = applyEdit(draft, { kind: 'duplicate', row: 'reviews' })
  assert.deepEqual(dup.rows.map((r) => [r.id, r.label]), [['bot', 'Bots'], ['reviews', 'Reviews'], ['reviews-copy', 'Reviews copy']])
  assert.equal(applyEdit(draft, { kind: 'id', row: 'bot', id: 'robots' }), draft)
  assert.equal(idFromLabel('  My Reviews! '), 'my-reviews')
})

test('changeCount counts changed rows, removed rows, the order once, and the defaults', () => {
  const saved = draftFrom(cfg([reviews, { id: 'helpers', match: { titles: ['*-helper'] } }]))
  assert.equal(changeCount(saved, saved), 0)
  assert.equal(changeCount(applyEdit(saved, { kind: 'label', row: 'reviews', label: 'PRs' }), saved), 1)
  assert.equal(changeCount(moveRow(saved, 'helpers', -1), saved), 1)
  assert.equal(changeCount(applyEdit(saved, { kind: 'delete', row: 'helpers' }), saved), 1)
  assert.equal(changeCount(applyEdit(applyEdit(saved, { kind: 'add' }), { kind: 'cell', row: 'other', key: 'notify', value: false }), saved), 2)
})

test('draftProblems: empty, doubled, reserved or odd ids and empty labels stop Save; config.json checks run too', () => {
  const draft = draftFrom(cfg([reviews]))
  assert.deepEqual(draftProblems(draft), {})
  const twice = applyEdit(applyEdit(draft, { kind: 'add' }), { kind: 'id', row: 'new-type', id: 'reviews' })
  assert.deepEqual(draftProblems(twice).reviews, ['Two types have the id "reviews".'])
  assert.deepEqual(draftProblems(applyEdit(draft, { kind: 'id', row: 'reviews', id: 'other' })).other?.[0], '"other" is the Everything else row; pick another id.')
  assert.deepEqual(draftProblems(applyEdit(draft, { kind: 'id', row: 'reviews', id: 'a b' }))['a b'], ['Ids use letters, digits and dashes.'])
  assert.deepEqual(draftProblems(applyEdit(draft, { kind: 'label', row: 'reviews', label: ' ' })).reviews, ['The label is empty.'])
  const badGlob = applyEdit(draft, { kind: 'list', row: 'reviews', field: 'titles', list: [' '] })
  assert.deepEqual(draftProblems(badGlob).reviews, ['reviews.match.titles[0]: empty glob; glob ignored'])
})

test('matchSummary and the Needs In line warning', () => {
  assert.equal(matchSummary({ titles: ['*-review', 'pr-*'], agents: ['codex'] }), 'titles *-review +2')
  assert.equal(matchSummary({ dispatched: true }), 'dispatched')
  assert.equal(matchSummary({}), 'matches nothing yet')
  const row = { id: 'x', label: 'X', enabled: true, match: {}, controls: { queue: false } }
  assert.equal(cellWarning(row, 'autoJump', DEFAULT_CONTROLS), 'Needs In line')
  assert.equal(cellWarning(row, 'notify', DEFAULT_CONTROLS), null)
  assert.equal(cellWarning({ ...row, controls: { queue: false, autoJump: false, idlePickup: false } }, 'autoJump', DEFAULT_CONTROLS), null)
  assert.equal(cellWarning(null, 'autoJump', DEFAULT_CONFIG.categoryDefaults), null)
})
