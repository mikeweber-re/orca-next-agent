import { assert, test } from 'orca/testing'
import { DEFAULT_CONTROLS, type Category } from '../categories'
import { DEFAULT_CONFIG, type Config } from '../config'
import { runAction, type Action, type Bridge } from './actions'
import { initialState, reduce, TYPES_FIELD, typesDirty, type Msg, type PanelState } from './state'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf, type El, type Node } from './testing'
import { previewAction } from './types-view'
import { Panel, type On } from './view'

const reviews: Category = { id: 'reviews', label: 'Reviews', match: { titles: ['*-review'] }, controls: { autoJump: false } }
const withTypes = (categories: Category[], over: Partial<Config> = {}): Msg => ({ type: 'config', config: { ...DEFAULT_CONFIG, categories, ...over } })
const base: Msg[] = [{ type: 'view', view: 'settings' }, { type: 'toggle-group', id: 'categories' }, withTypes([reviews])]

const draw = (msgs: readonly Msg[]) => {
  const state = msgs.reduce(reduce, initialState(0))
  const sent: Msg[] = []
  const acts: Action[] = []
  const on: On = { msg: (m) => void sent.push(m), act: (a) => void acts.push(a), hover: () => undefined, copy: () => undefined }
  return { tree: expand(Panel({ state, on })), sent, acts, state }
}
const typeRow = (tree: Node[], id: string): El => one(tree, (el) => el.props['data-type'] === id, `type ${id}`)
const cell = (tree: Node[], id: string, col: string): El => one(typeRow(tree, id), (el) => el.props['data-col'] === col, `${id}.${col}`)
const classes = (el: El): string[] => String(el.props.class ?? '').split(/\s+/)
/** Presses, then feeds what the press sent back through the reducer. */
const after = (msgs: readonly Msg[], pick: (tree: Node[]) => El, event: Record<string, unknown> | null = null): Msg[] => {
  const { tree, sent } = draw(msgs)
  if (event) fire(pick(tree), event.handler as string, event)
  else press(pick(tree))
  return [...msgs, ...sent]
}

test('rows in match order: bot (built-in) first, the config rows, Everything else pinned last', () => {
  const { tree } = draw(base)
  const ids = findAll(tree, (el) => el.props['data-type'] !== undefined).map((el) => el.props['data-type'])
  assert.deepEqual(ids, ['bot', 'reviews', 'other'])
  assert.ok(textOf(typeRow(tree, 'bot')).includes('built-in'))
  assert.ok(textOf(typeRow(tree, 'reviews')).includes('titles *-review'))
  assert.ok(textOf(typeRow(tree, 'other')).includes('Everything else'))
  assert.equal(findAll(typeRow(tree, 'other'), (el) => String(el.props['aria-label'] ?? '').startsWith('Move')).length, 0)
  assert.equal(one(tree, byLabel('Move Bots up')).props.disabled, true)
  assert.equal(one(tree, byLabel('Move Reviews down')).props.disabled, true)
})

test('cells: inherited ones are faded, set ones full; a column whose switch is off is hatched with a note', () => {
  const { tree } = draw(base)
  assert.ok(classes(cell(tree, 'reviews', 'queue')).includes('is-inh'))
  assert.ok(!classes(cell(tree, 'reviews', 'autoJump')).includes('is-inh'))
  assert.equal(cell(tree, 'reviews', 'autoJump').props['aria-checked'], 'false')
  assert.ok(!classes(cell(tree, 'other', 'queue')).includes('is-inh'))
  // Auto jump (autoNext) and auto-form are off by default: hatched columns, with a note under the grid.
  assert.ok(classes(cell(tree, 'reviews', 'autoJump')).includes('is-hatch'))
  assert.ok(classes(cell(tree, 'reviews', 'autoForm')).includes('is-hatch'))
  assert.ok(!classes(cell(tree, 'reviews', 'queue')).includes('is-hatch'))
  assert.ok(textOf(tree).includes('Column F has no effect now: Auto-form is off globally.'))
  const on = draw([...base, { type: 'settings', values: { autoNext: true, autoForm: true } }])
  assert.ok(!classes(cell(on.tree, 'reviews', 'autoJump')).includes('is-hatch'))
})

test('a cell click edits the draft; the save bar counts changes; Save sends one config.set patch', async () => {
  const msgs = after(base, (t) => cell(t, 'reviews', 'notify'))
  const { tree, acts, sent, state } = draw(msgs)
  assert.equal(typesDirty(state), 1)
  assert.ok(textOf(tree).includes('1 unsaved change'))
  assert.equal(cell(tree, 'reviews', 'notify').props['aria-checked'], 'false')
  press(one(tree, byLabel('Save session types')))
  assert.deepEqual(sent, [{ type: 'cat-save' }])
  const patch = { categories: [{ ...reviews, controls: { autoJump: false, notify: false } }], categoryDefaults: DEFAULT_CONTROLS }
  assert.deepEqual(acts, [{ kind: 'config', patch, field: TYPES_FIELD }])
  // The worker answers: the draft clears and the bar says saved.
  const saved = { ...DEFAULT_CONFIG, ...patch }
  const bridge = { request: async () => ({ ok: true, config: saved }), setSetting: async () => undefined } as unknown as Bridge
  const answer = await runAction(acts[0] as Action, bridge)
  const done = draw([...msgs, ...sent, ...answer])
  assert.equal(done.state.types, null)
  assert.equal(typesDirty(done.state), 0)
  assert.ok(textOf(done.tree).includes('Session types saved.'))
})

test('Discard drops the draft; a refused save keeps it and shows why in the bar', () => {
  const msgs = after(base, (t) => cell(t, 'reviews', 'notify'))
  const discarded = after(msgs, (t) => one(t, (el) => el.tag === 'button' && textOf(el) === 'Discard'))
  assert.equal(draw(discarded).state.types, null)
  const refused = draw([...msgs, { type: 'cat-save' }, { type: 'field-error', id: TYPES_FIELD, message: 'config.set refused: nope' }])
  assert.equal(typesDirty(refused.state), 1)
  assert.equal(refused.state.typesSaving, false)
  assert.ok(textOf(refused.tree).includes('config.set refused: nope'))
})

test('Back with unsaved changes asks first; Keep editing stays, Discard and leave goes', () => {
  const msgs = after(base, (t) => cell(t, 'reviews', 'notify'))
  const asked = after(msgs, (t) => one(t, byLabel('Back to the queue')))
  const { tree, state } = draw(asked)
  assert.equal(state.view, 'settings')
  assert.ok(textOf(tree).includes('Leave with 1 unsaved change to session types?'))
  const kept = after(asked, (t) => one(t, (el) => el.tag === 'button' && textOf(el) === 'Keep editing'))
  assert.deepEqual([draw(kept).state.view, draw(kept).state.typesConfirm], ['settings', null])
  const left = after(asked, (t) => one(t, (el) => el.tag === 'button' && textOf(el) === 'Discard and leave'))
  assert.deepEqual([draw(left).state.view, draw(left).state.types], ['queue', null])
  // No draft: Back just goes.
  assert.equal(draw(after(base, (t) => one(t, byLabel('Back to the queue')))).state.view, 'queue')
})

test('move buttons reorder the draft; the bot row has no Delete; other rows delete after a confirm', () => {
  const moved = after(base, (t) => one(t, byLabel('Move Reviews up')))
  assert.deepEqual(draw(moved).state.types?.rows.map((r) => r.id), ['reviews', 'bot'])
  const botOpen = after(base, (t) => one(t, byLabel('Edit Bots')))
  const bot = draw(botOpen).tree
  assert.equal(findAll(bot, byLabel('Delete Bots')).length, 0)
  assert.ok(textOf(bot).includes('Built in: switch it off instead of deleting.'))
  assert.equal(findAll(bot, byLabel('Bots: id')).length, 0)
  const opened = after(base, (t) => one(t, byLabel('Edit Reviews')))
  const asking = after(opened, (t) => one(t, byLabel('Delete Reviews')))
  assert.ok(textOf(draw(asking).tree).includes('Delete Reviews?'))
  const gone = after(asking, (t) => one(t, byLabel('Yes, delete Reviews')))
  assert.deepEqual(draw(gone).state.types?.rows.map((r) => r.id), ['bot'])
})

test('the row editor: chip lists with example placeholders, Enter adds, empty and duplicate chips refused', () => {
  const opened = after(base, (t) => one(t, byLabel('Edit Reviews')))
  const { tree } = draw(opened)
  assert.equal(one(tree, byLabel('Add to Titles')).props.placeholder, 'e.g. *-review')
  assert.equal(one(tree, byLabel('Add to Paths')).props.placeholder, 'e.g. ~/work/*')
  assert.ok(textOf(tree).includes('Any field may match.'))
  const added = after(opened, (t) => one(t, byLabel('Add to Workspaces')), { handler: 'onKeyDown', key: 'Enter', currentTarget: { value: 'feature-*' } })
  assert.deepEqual(draw(added).state.types?.rows.find((r) => r.id === 'reviews')?.match.workspaces, ['feature-*'])
  const dupe = after(opened, (t) => one(t, byLabel('Add to Titles')), { handler: 'onKeyDown', key: 'Enter', currentTarget: { value: '*-review' } })
  const shown = draw(dupe)
  assert.ok(textOf(shown.tree).includes('"*-review" is already in the list.'))
  assert.equal(shown.state.types, null)
  const empty = after(opened, (t) => one(t, byLabel('Add to Titles')), { handler: 'onKeyDown', key: 'Enter', currentTarget: { value: '  ' } })
  assert.ok(textOf(draw(empty).tree).includes('Type a word first.'))
  const removed = after(opened, (t) => one(t, byLabel('Remove *-review from Titles')))
  const row = draw(removed)
  assert.deepEqual(row.state.types?.rows.find((r) => r.id === 'reviews')?.match.titles, [])
  assert.ok(textOf(row.tree).includes('No match field yet: this type catches no pane.'))
})

test('the bot editor shows its built-in globs as fixed chips; Add type opens the new row', () => {
  const botOpen = draw(after(base, (t) => one(t, byLabel('Edit Bots')))).tree
  assert.equal(findAll(botOpen, byLabel('Remove structured-agent-session-* from Titles')).length, 0)
  assert.ok(findAll(botOpen, hasClass('is-fixed')).some((el) => textOf(el) === 'structured-agent-session-*'))
  const added = draw(after(base, (t) => one(t, byLabel('Add a session type'))))
  assert.equal(added.state.typesOpen, 'new-type')
  assert.ok(textOf(added.tree).includes('No match field yet'))
})

test('a Needs In line warning marks cells whose auto jump cannot reach the panes', () => {
  const offLine: Category = { id: 'quiet', match: { titles: ['q-*'] }, controls: { queue: false } }
  const { tree } = draw([...base, withTypes([offLine])])
  assert.ok(classes(cell(tree, 'quiet', 'autoJump')).includes('is-warn'))
  assert.ok(!classes(cell(tree, 'quiet', 'notify')).includes('is-warn'))
  const opened = draw([...base, withTypes([offLine]), { type: 'cat-open', id: 'quiet' }])
  assert.ok(textOf(opened.tree).includes('Auto jump is on but In line is off'))
})

test('priority and notify after edit the row, or the defaults on Everything else', () => {
  const opened = after(base, (t) => one(t, byLabel('Edit Reviews')))
  const up = after(opened, (t) => one(t, byLabel('Reviews: priority: more')))
  assert.equal(draw(up).state.types?.rows.find((r) => r.id === 'reviews')?.controls.priority, 1)
  const own = after(opened, (t) => one(t, byLabel('Reviews: notify after same as Notifications')), { handler: 'onChange' })
  assert.equal(draw(own).state.types?.rows.find((r) => r.id === 'reviews')?.controls.notifyAfterMinutes, 10)
  const other = after(base, (t) => one(t, byLabel('Edit Everything else')))
  const down = after(other, (t) => one(t, byLabel('Everything else: priority: less')))
  assert.equal(draw(down).state.types?.defaults.priority, -1)
  const typed = after(opened, (t) => one(t, byLabel('Reviews: priority')), { handler: 'onInput', currentTarget: { value: '50' } })
  assert.ok(textOf(draw(typed).tree).includes('Needs a whole number, -10 to 10.'))
})

test('who lands where: panes with their type chip, "was" when the draft moves them, and the preview request', async () => {
  const panes = [
    { key: 'a', title: 'api-review', id: 'reviews', label: 'Reviews' },
    { key: 'b', title: 'w-docs', id: 'helpers', label: 'Helpers', was: { id: 'other', label: 'Everything else' } }
  ]
  const { tree } = draw([...base, { type: 'cat-preview', panes }])
  assert.ok(textOf(tree).includes('Who lands where 2 panes, 1 move'))
  assert.ok(textOf(one(tree, (el) => el.props['data-pane'] === 'b')).includes('was Everything else'))
  const state: PanelState = draw(base).state
  assert.deepEqual(previewAction(state), { kind: 'types-preview', categories: [reviews], categoryDefaults: DEFAULT_CONTROLS })
  let asked: unknown = null
  const bridge = { request: async (_: string, input: unknown) => ((asked = input), { panes }), setSetting: async () => undefined } as unknown as Bridge
  assert.deepEqual(await runAction(previewAction(state), bridge), [{ type: 'cat-preview', panes }])
  assert.deepEqual(asked, { categories: [reviews], categoryDefaults: DEFAULT_CONTROLS })
})
