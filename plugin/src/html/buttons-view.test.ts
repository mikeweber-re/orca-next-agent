import { assert, test } from 'orca/testing'
import type { PanelButton } from '../buttons'
import { DEFAULT_CONFIG, type Config } from '../config'
import { runAction, type Action, type Bridge } from './actions'
import { BUTTONS_FIELD, buttonsDirty, initialState, reduce, type Msg } from './state'
import { byLabel, expand, findAll, fire, one, press, textOf, type El, type Node } from './testing'
import { Panel, type On } from './view'

const stop: PanelButton = { label: 'Stop', type: 'key', value: 'Ctrl+C', enter: false }
const ship: PanelButton = { label: 'Ship', type: 'skill', value: '/ship ', enter: false }
const withButtons = (buttons: PanelButton[]): Msg => ({ type: 'config', config: { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, buttons } } as Config })
const base: Msg[] = [{ type: 'view', view: 'settings' }, { type: 'toggle-group', id: 'buttons' }, withButtons([stop, ship])]

const draw = (msgs: readonly Msg[]) => {
  const state = msgs.reduce(reduce, initialState(0))
  const sent: Msg[] = []
  const acts: Action[] = []
  const on: On = { msg: (m) => void sent.push(m), act: (a) => void acts.push(a), hover: () => undefined, copy: () => undefined }
  return { tree: expand(Panel({ state, on })), sent, acts, state }
}
const after = (msgs: readonly Msg[], pick: (tree: Node[]) => El, event: Record<string, unknown> | null = null): Msg[] => {
  const { tree, sent } = draw(msgs)
  if (event) fire(pick(tree), event.handler as string, event)
  else press(pick(tree))
  return [...msgs, ...sent]
}
const button = (text: string) => (el: El): boolean => el.tag === 'button' && textOf(el) === text

test('the Buttons section lists each button with its type and what it sends; none says the grid stays hidden', () => {
  const { tree } = draw(base)
  const rows = findAll(tree, (el) => el.props['data-button'] !== undefined)
  assert.deepEqual(rows.map((r) => textOf(r)), ['▲ ▼ Stop Key Ctrl+C', '▲ ▼ Ship Skill /ship'])
  assert.equal(one(tree, byLabel('Move Stop up')).props.disabled, true)
  assert.equal(one(tree, byLabel('Move Ship down')).props.disabled, true)
  const empty = draw([base[0] as Msg, base[1] as Msg])
  assert.ok(textOf(empty.tree).includes('No buttons yet.'))
})

test('add opens a new prompt row; edits go to the draft; Apply sends one config.set patch and the bar says saved', async () => {
  const added = after(base, (t) => one(t, byLabel('Add a button')))
  const a = draw(added)
  assert.equal(a.state.btnOpen, 2)
  assert.ok(textOf(a.tree).includes('value: nothing to type'))
  // A problem keeps Apply off.
  assert.equal(one(a.tree, byLabel('Apply buttons')).props.disabled, true)
  const labeled = after(added, (t) => one(t, byLabel('New button: label')), { handler: 'onInput', currentTarget: { value: 'Go' } })
  const typed = after(labeled, (t) => one(t, byLabel('Go: text')), { handler: 'onInput', currentTarget: { value: 'keep going' } })
  const { tree, state } = draw(typed)
  assert.equal(buttonsDirty(state), 1)
  assert.equal(one(tree, byLabel('Go: press Enter after')).props.checked, true)
  assert.ok(textOf(tree).includes('Buttons: 1 unsaved change'))
  const applied = draw(typed)
  press(one(applied.tree, byLabel('Apply buttons')))
  assert.deepEqual(applied.sent, [{ type: 'btn-save' }])
  const patch = { panel: { buttons: [stop, ship, { label: 'Go', type: 'prompt', value: 'keep going', enter: true }] } }
  assert.deepEqual(applied.acts, [{ kind: 'config', patch, field: BUTTONS_FIELD }])
  const saved = { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, buttons: patch.panel.buttons } }
  const bridge = { request: async () => ({ ok: true, config: saved }), setSetting: async () => undefined } as unknown as Bridge
  const answer = await runAction(applied.acts[0] as Action, bridge)
  const done = draw([...typed, ...applied.sent, ...answer])
  assert.equal(done.state.btnDraft, null)
  assert.ok(textOf(done.tree).includes('Buttons saved.'))
})

test('the key recorder: Record, then a press becomes the combo; a bare modifier waits; a refused combo shows why', () => {
  const opened = after(base, (t) => one(t, byLabel('Edit Stop')))
  const recording = after(opened, (t) => one(t, byLabel('Stop: record a key')))
  assert.equal(draw(recording).state.btnRecording, 0)
  const held = after(recording, (t) => one(t, byLabel('Stop: key')), { handler: 'onKeyDown', key: 'Shift', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false })
  assert.equal(draw(held).state.btnRecording, 0)
  const got = after(recording, (t) => one(t, byLabel('Stop: key')), { handler: 'onKeyDown', key: 'Tab', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false })
  const g = draw(got)
  assert.equal(g.state.btnDraft?.[0]?.value, 'Shift+Tab')
  assert.equal(g.state.btnRecording, null)
  const cmd = after(recording, (t) => one(t, byLabel('Stop: key')), { handler: 'onKeyDown', key: 'k', shiftKey: false, ctrlKey: false, altKey: false, metaKey: true })
  const c = draw(cmd)
  assert.equal(c.state.btnDraft?.[0]?.value, 'Cmd+K')
  assert.ok(textOf(c.tree).includes('Cmd keys never reach a terminal'))
  assert.equal(one(c.tree, byLabel('Apply buttons')).props.disabled, true)
})

test('type picker resets the value and enter; reorder; delete asks first; Discard drops the draft', () => {
  const opened = after(base, (t) => one(t, byLabel('Edit Ship')))
  const toPrompt = after(opened, (t) => one(t, button('Prompt')))
  assert.deepEqual([draw(toPrompt).state.btnDraft?.[1]?.type, draw(toPrompt).state.btnDraft?.[1]?.enter], ['prompt', true])
  const moved = after(opened, (t) => one(t, byLabel('Move Ship up')))
  const m = draw(moved)
  assert.deepEqual(m.state.btnDraft?.map((r) => r.label), ['Ship', 'Stop'])
  assert.equal(m.state.btnOpen, 0)
  const asking = after(opened, (t) => one(t, byLabel('Delete Ship')))
  assert.ok(textOf(draw(asking).tree).includes('Delete Ship?'))
  const gone = after(asking, (t) => one(t, byLabel('Yes, delete Ship')))
  assert.deepEqual(draw(gone).state.btnDraft?.map((r) => r.label), ['Stop'])
  const discarded = after(gone, (t) => one(t, byLabel('Discard button changes')))
  assert.equal(draw(discarded).state.btnDraft, null)
})

test('Back with unapplied buttons asks first; a refused Apply keeps the draft and shows why', () => {
  const moved = after(base, (t) => one(t, byLabel('Move Ship up')))
  const asked = after(moved, (t) => one(t, byLabel('Back to the queue')))
  const { tree, state } = draw(asked)
  assert.equal(state.view, 'settings')
  assert.ok(textOf(tree).includes('Leave with 2 unsaved changes to buttons?'))
  const left = after(asked, (t) => one(t, button('Discard and leave')))
  assert.deepEqual([draw(left).state.view, draw(left).state.btnDraft], ['queue', null])
  const refused = draw([...moved, { type: 'btn-save' }, { type: 'field-error', id: BUTTONS_FIELD, message: 'config.set refused: nope' }])
  assert.equal(buttonsDirty(refused.state), 2)
  assert.equal(refused.state.btnSaving, false)
  assert.ok(textOf(refused.tree).includes('config.set refused: nope'))
})

test('color: a hex sets it, a bad one shows why, Clear removes it', () => {
  const opened = after(base, (t) => one(t, byLabel('Edit Stop')))
  const set = after(opened, (t) => one(t, byLabel('Stop: color')), { handler: 'onInput', currentTarget: { value: '#0a0' } })
  assert.equal(draw(set).state.btnDraft?.[0]?.color, '#0a0')
  const bad = after(opened, (t) => one(t, byLabel('Stop: color')), { handler: 'onInput', currentTarget: { value: 'green' } })
  assert.equal(draw(bad).state.edits['btn:0:color']?.error, 'Use #rgb or #rrggbb.')
  const cleared = after(set, (t) => one(t, byLabel('Stop: clear color')))
  assert.equal(draw(cleared).state.btnDraft?.[0]?.color, null)
})
