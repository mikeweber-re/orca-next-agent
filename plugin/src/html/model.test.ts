import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG, type Config } from '../config'
import type { FeedItem, ResolvedItem } from '../feed'
import type { PanelRow } from '../protocol'
import {
  ago,
  answerChoices,
  cardFlips,
  chordMatches,
  flipsUp,
  formQuestion,
  holdIcons,
  hostStatus,
  isLate,
  moveFocus,
  needYou,
  offersReply,
  promptView,
  resolvedEntries,
  rowKeyIntent,
  rowPlace,
  screenOrder,
  summaryOf
} from './model'

const row = (over: Partial<PanelRow> = {}): PanelRow => ({ key: 't1', title: 'alpha', state: 'waiting', since: 0, ...over })
const config = (patch: (c: Config) => Config = (c) => c): Config => patch(DEFAULT_CONFIG)

test('ago reads seconds, minutes, hours and days; needYou counts', () => {
  assert.deepEqual([ago(-5), ago(59_000), ago(4 * 60_000), ago(3 * 3_600_000), ago(72 * 3_600_000)], ['0s', '59s', '4m', '3h', '3d'])
  assert.deepEqual([needYou(0), needYou(1), needYou(3)], ['0 need you', '1 needs you', '3 need you'])
})

test('formQuestion: the first question of a form, from the whole call or the cut summary; null for other calls', () => {
  const full = `AskUserQuestion ${JSON.stringify({ questions: [{ question: 'PR #4940 is ready.\nMerge it?', options: [] }, { question: 'second' }] }, null, 2)}`
  assert.equal(formQuestion({ pending: 'AskUserQuestion {"questions":[{"question":"PR #4940 is r…', pendingFull: full }), 'PR #4940 is ready. Merge it?')
  assert.equal(formQuestion({ pending: 'AskUserQuestion {"questions":[{"question":"Coupon \\"thread\\": what should the field…' }), 'Coupon "thread": what should the field…')
  assert.equal(formQuestion({ pending: 'Bash `git push`' }), null)
  assert.equal(formQuestion({}), null)
  assert.equal(formQuestion({ pending: 'AskUserQuestion {"questions":[]}' }), null)
})

test('summaryOf: the form question first, else the pending call, else nothing', () => {
  assert.equal(summaryOf({ pending: 'AskUserQuestion {"questions":[{"question":"Ship it?"}]}' }), 'Ship it?')
  assert.equal(summaryOf({ pending: 'Bash `npm test`' }), 'Bash `npm test`')
  assert.equal(summaryOf({}), null)
})

test('rowPlace: grouped by workspace the row leaves the place out; else the paired host or workspace', () => {
  assert.equal(rowPlace(row({ workspace: 'PROJ-1' }), 'workspace'), undefined)
  assert.equal(rowPlace(row({ workspace: 'PROJ-1' }), 'none'), 'PROJ-1')
  assert.equal(rowPlace(row({ workspace: 'PROJ-1', host: 'box' }), 'project'), 'on box')
  // Under a workspace's header a paired row still says its host; under the host's own header it need not.
  assert.equal(rowPlace(row({ workspace: 'PROJ-1', host: 'box' }), 'workspace'), 'on box')
  assert.equal(rowPlace(row({ host: 'box' }), 'workspace'), undefined)
})

test('hostStatus: when the host last answered, or that it is failing', () => {
  assert.equal(hostStatus({ id: 'h', name: 'box', answeredAt: 1_000, failing: false }, 5_000), 'answered 4s ago')
  assert.equal(hostStatus({ id: 'h', name: 'box', answeredAt: 0, failing: true }, 180_000), 'failing, last answered 3m ago')
  assert.equal(hostStatus({ id: 'h', name: 'box', answeredAt: null, failing: true }, 0), 'failing, never answered')
  assert.equal(hostStatus({ id: 'h', name: 'box', answeredAt: null, failing: false }, 0), 'not asked yet')
})

test('isLate: past notify.afterMinutes with notifications on', () => {
  assert.equal(isLate(row(), config(), 9 * 60_000), false)
  assert.equal(isLate(row(), config(), 10 * 60_000), true)
  assert.equal(isLate(row(), config((c) => ({ ...c, notify: { ...c.notify, enabled: false } })), 60 * 60_000), false)
})

test('promptView: none while unread or off, unreadable, empty, text with a finished mark and long flag', () => {
  assert.equal(promptView(row(), config()).kind, 'none')
  assert.equal(promptView(row({ preview: 'x' }), config((c) => ({ ...c, preview: { ...c.preview, enabled: false } }))).kind, 'none')
  assert.equal(promptView(row({ preview: null }), config()).kind, 'unreadable')
  assert.equal(promptView(row({ preview: '' }), config()).kind, 'empty')
  const done = promptView(row({ state: 'done', preview: 'tail', prompt: 'a\nb\nc\nd\ne\nf\ng\nh\ni' }), config())
  assert.deepEqual(done, { kind: 'text', text: 'a\nb\nc\nd\ne\nf\ng\nh\ni', label: 'Last message of alpha, finished', finished: true, long: true })
  const lines = promptView(row({ preview: 'one' }), config())
  assert.ok(lines.kind === 'text' && lines.label === 'Last lines of alpha' && !lines.long && !lines.finished)
  const noCleanup = promptView(row({ state: 'done', preview: 'x' }), config((c) => ({ ...c, preview: { ...c.preview, cleanup: false } })))
  assert.ok(noCleanup.kind === 'text' && !noCleanup.finished)
})

test('answerChoices: Approve and Deny plus buttons they do not repeat on a local permission; plain buttons on a question; a paired host only when answerable', () => {
  const permission = answerChoices(row({ state: 'blocked', pending: 'Bash `x`' }), config(), undefined)
  assert.deepEqual(permission.map((c) => c.label), ['Approve', 'Deny', 'Yes, always'])
  assert.deepEqual(permission.slice(0, 2).map((c) => c.as), ['approved', 'denied'])
  assert.deepEqual(answerChoices(row(), config(), undefined).map((c) => c.label), ['Yes', 'Yes, always', 'No'])
  assert.deepEqual(answerChoices(row({ host: 'box', state: 'blocked' }), config(), undefined), [])
  assert.deepEqual(answerChoices(row({ host: 'box', state: 'blocked', answerable: true }), config(), { local: false } as FeedItem).map((c) => c.label), ['Approve', 'Deny', 'Yes, always'])
  const noFeed = config((c) => ({ ...c, feed: { ...c.feed, enabled: false } }))
  assert.deepEqual(answerChoices(row({ state: 'blocked' }), noFeed, undefined).map((c) => c.label), ['Yes', 'Yes, always', 'No'])
  const remoteItem = { local: false } as FeedItem
  assert.deepEqual(answerChoices(row({ state: 'blocked' }), config(), remoteItem).map((c) => c.label), ['Yes', 'Yes, always', 'No'])
  const off = config((c) => ({ ...c, answers: { ...c.answers, enabled: false } }))
  assert.deepEqual(answerChoices(row(), off, undefined), [])
})

test('offersReply: local panes with answers and replies on', () => {
  assert.equal(offersReply(row(), config(), undefined), true)
  assert.equal(offersReply(row({ host: 'box' }), config(), undefined), false)
  assert.equal(offersReply(row({ host: 'box', answerable: true }), config(), undefined), true)
  assert.equal(offersReply(row(), config(), { local: false } as FeedItem), false)
  assert.equal(offersReply(row(), config((c) => ({ ...c, answers: { ...c.answers, reply: false } })), undefined), false)
})

test('holdIcons follow preview, pin and snooze switches', () => {
  assert.deepEqual(holdIcons(config()), ['refresh', 'pin', 'snooze'])
  assert.deepEqual(holdIcons(config((c) => ({ ...c, preview: { ...c.preview, enabled: false }, snooze: { ...c.snooze, enabled: false } }))), ['pin'])
})

test('resolvedEntries: newest first, an auto-approved call the history holds shows once', () => {
  const history: ResolvedItem[] = [
    { key: 'a', title: 'alpha', since: 0, kind: 'permission', wants: 'Bash `npm test`', local: true, how: 'rule-approved', at: 10 },
    { key: 'b', title: 'bravo', since: 0, kind: 'permission', wants: 'Bash `rm`', local: true, how: 'denied', at: 30 }
  ]
  const entries = resolvedEntries(history, [
    { title: 'alpha', summary: 'Bash `npm test`', answer: 'Yes', at: 5 },
    { title: 'delta', summary: 'Bash `ls`', answer: 'Yes', at: 20 }
  ])
  assert.deepEqual(entries.map((e) => [e.title, e.icon]), [['bravo', 'close'], ['delta', 'check'], ['alpha', 'check']])
  assert.equal(entries[0]?.description, 'denied in panel, Bash `rm`')
})

test('moveFocus and rowKeyIntent: arrows, Home and End move; Enter jumps; Space and side arrows open', () => {
  assert.deepEqual([moveFocus(0, 3, 'ArrowDown'), moveFocus(2, 3, 'ArrowDown'), moveFocus(0, 3, 'ArrowUp'), moveFocus(1, 3, 'End'), moveFocus(2, 3, 'Home')], [1, 2, 0, 2, 0])
  assert.equal(moveFocus(0, 3, 'a'), null)
  assert.equal(moveFocus(0, 0, 'ArrowDown'), null)
  assert.deepEqual(['Enter', ' ', 'ArrowRight', 'ArrowLeft', 'x'].map(rowKeyIntent), ['jump', 'toggle', 'toggle', 'toggle', null])
})

test('chordMatches: the hint text matches exactly that press, by physical key', () => {
  const press = (over: Partial<Parameters<typeof chordMatches>[1]>) => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, code: 'KeyU', ...over })
  assert.equal(chordMatches('Cmd+Shift+U', press({ metaKey: true, shiftKey: true })), true)
  assert.equal(chordMatches('Cmd+Shift+U', press({ metaKey: true, shiftKey: true, altKey: true })), false)
  assert.equal(chordMatches('Cmd+Shift+Alt+U', press({ metaKey: true, shiftKey: true, altKey: true })), true)
  assert.equal(chordMatches('Ctrl+Shift+U', press({ ctrlKey: true, shiftKey: true })), true)
  assert.equal(chordMatches('Ctrl+Shift+U', press({ metaKey: true, shiftKey: true })), false)
  assert.equal(chordMatches('Ctrl+Shift+U', press({ ctrlKey: true, shiftKey: true, code: 'KeyI' })), false)
  assert.equal(chordMatches('', press({})), false)
  assert.equal(chordMatches(null, press({ metaKey: true, shiftKey: true })), false)
})

test('flipsUp: a card that would run past the bottom opens upward when there is more room above', () => {
  assert.equal(flipsUp(10, 36, 600), false)
  assert.equal(flipsUp(540, 566, 600), true)
  assert.equal(flipsUp(40, 66, 120), false)
})

test('cardFlips: top layout flips up near the bottom; bottom layout flips down near the top', () => {
  assert.equal(cardFlips('top', 540, 566, 600), true)
  assert.equal(cardFlips('top', 10, 36, 600), false)
  assert.equal(cardFlips('bottom', 540, 566, 600), false)
  assert.equal(cardFlips('bottom', 10, 36, 600), true)
  assert.equal(cardFlips('bottom', 80, 106, 120), false)
})

test('screenOrder: sorts by top on screen, ties keep their order', () => {
  const rows = [{ id: 'a', top: 300 }, { id: 'b', top: 100 }, { id: 'c', top: 100 }, { id: 'd', top: 0 }]
  assert.deepEqual(screenOrder(rows, (r) => r.top).map((r) => r.id), ['d', 'b', 'c', 'a'])
})
