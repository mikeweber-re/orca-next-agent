import { assert, test } from 'orca/testing'
import type { PanelButton } from '../buttons'
import { DEFAULT_CONFIG } from '../config'
import { NO_FOCUS, type ButtonTarget } from '../focus'
import type { Action } from './actions'
import { ArrowRow, ButtonGrid, TargetLine } from './grid-view'
import { initialState, reduce, type Msg } from './state'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf } from './testing'
import { Panel, type On } from './view'

const btn = (i: number): PanelButton => ({ label: `B${i}`, type: i % 2 === 0 ? 'key' : 'prompt', value: i % 2 === 0 ? 'Esc' : `say ${i}`, enter: i % 2 === 1 })
const list = (n: number): PanelButton[] => Array.from({ length: n }, (_, i) => btn(i))
const on: ButtonTarget = { ok: true, target: { terminalId: 't1', title: 'susan', workspace: 'REN-1234' } }

const grid = (buttons: PanelButton[], target: ButtonTarget = on, page = 0) => {
  const msgs: Msg[] = []
  const acts: Action[] = []
  const tree = expand(ButtonGrid({ buttons, target, page, on: { msg: (m) => void msgs.push(m), act: (a) => void acts.push(a) } }))
  return { tree, msgs, acts }
}

test('no buttons: no grid at all', () => {
  assert.deepEqual(grid([]).tree, [])
})

test('one page: up to 9 buttons, no arrows or dots; a press sends index and label', () => {
  const { tree, acts } = grid(list(5))
  assert.equal(findAll(tree, hasClass('na-target')).length, 0)
  assert.equal(textOf(one(expand(TargetLine({ target: on })), hasClass('na-target'))), 'Keys go to susan · REN-1234')
  assert.equal(findAll(tree, hasClass('na-gbtn')).length, 5)
  assert.equal(findAll(tree, hasClass('na-grid-side')).length, 0)
  assert.equal(findAll(tree, hasClass('na-dots')).length, 0)
  const b1 = findAll(tree, hasClass('na-gbtn'))[1]
  assert.equal(b1?.props.disabled, false)
  assert.equal(b1?.props.title, '"say 1" then Enter (prompt) → susan')
  press(b1 as never)
  assert.deepEqual(acts, [{ kind: 'button', index: 1, label: 'B1', shown: on.target.terminalId }])
})

test('past 9: 3x3 pages with side arrows and one dot per page; the second page keeps whole-list indexes', () => {
  const first = grid(list(11))
  assert.equal(findAll(first.tree, hasClass('na-gbtn')).length, 9)
  assert.equal(findAll(first.tree, hasClass('na-grid-side')).length, 2)
  const dots = findAll(first.tree, hasClass('na-dot-btn'))
  assert.equal(dots.length, 2)
  assert.equal(dots[0]?.props['aria-selected'], 'true')
  press(one(first.tree, byLabel('Next page')))
  press(one(first.tree, byLabel('Previous page')))
  press(dots[1] as never)
  assert.deepEqual(first.msgs, [{ type: 'grid-page', by: 1 }, { type: 'grid-page', by: -1 }, { type: 'grid-goto', page: 1 }])

  const second = grid(list(11), on, 1)
  assert.deepEqual(findAll(second.tree, hasClass('na-gbtn')).map((b) => textOf(b)), ['B9', 'B10'])
  press(findAll(second.tree, hasClass('na-gbtn'))[0] as never)
  assert.deepEqual(second.acts, [{ kind: 'button', index: 9, label: 'B9', shown: on.target.terminalId }])
})

test('Left/Right flip pages while the grid has focus; other keys, or one page, do nothing', () => {
  const paged = grid(list(10))
  const wrap = one(paged.tree, hasClass('na-grid-wrap'))
  assert.equal(fire(wrap, 'onKeyDown', { key: 'ArrowRight' }).stopped, true)
  fire(wrap, 'onKeyDown', { key: 'ArrowLeft' })
  fire(wrap, 'onKeyDown', { key: 'a' })
  assert.deepEqual(paged.msgs, [{ type: 'grid-page', by: 1 }, { type: 'grid-page', by: -1 }])
  const single = grid(list(3))
  fire(one(single.tree, hasClass('na-grid-wrap')), 'onKeyDown', { key: 'ArrowRight' })
  assert.deepEqual(single.msgs, [])
})

test('off: every button disabled and the line says why', () => {
  const moved: ButtonTarget = { ok: false, why: 'Focus moved to cody; jump or click back to enable' }
  const { tree } = grid(list(4), moved)
  assert.ok(findAll(tree, hasClass('na-gbtn')).every((b) => b.props.disabled === true))
  const line = one(expand(TargetLine({ target: moved })), hasClass('na-target'))
  assert.ok(hasClass('is-off')(line))
  assert.equal(textOf(line), moved.why)
  assert.equal(textOf(one(expand(TargetLine({ target: NO_FOCUS })), hasClass('na-target'))), 'Jump to a pane first')
})

test('in the panel: under Jump to next and Enter when config has buttons; the reducer flips pages and wraps', () => {
  const draw = (msgs: Msg[]) => {
    const state = msgs.reduce(reduce, initialState(0))
    const o: On = { msg: () => undefined, act: () => undefined, hover: () => undefined, copy: () => undefined }
    return { tree: expand(Panel({ state, on: o })), state }
  }
  const cfg: Msg = { type: 'config', config: { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, buttons: list(12) } } }
  assert.equal(findAll(draw([]).tree, hasClass('na-grid-wrap')).length, 0)
  const shown = draw([cfg, { type: 'buttons', buttons: on }])
  assert.equal(findAll(shown.tree, hasClass('na-gbtn')).length, 9)
  assert.equal(draw([cfg, { type: 'grid-page', by: 1 }]).state.gridPage, 1)
  assert.equal(draw([cfg, { type: 'grid-page', by: 1 }, { type: 'grid-page', by: 1 }]).state.gridPage, 0)
  assert.equal(draw([cfg, { type: 'grid-page', by: -1 }]).state.gridPage, 1)
  assert.equal(draw([cfg, { type: 'grid-goto', page: 9 }]).state.gridPage, 1)
  // Fewer buttons after a config change: the page clamps.
  assert.equal(draw([cfg, { type: 'grid-goto', page: 1 }, { type: 'config', config: DEFAULT_CONFIG }]).state.gridPage, 0)
})

test('the arrow row: ← ↑ ↓ → in one row, each sends its key; all off with the gate', () => {
  const acts: Action[] = []
  const row = expand(ArrowRow({ target: on, on: { msg: () => undefined, act: (a) => void acts.push(a) } }))
  const arrows = findAll(row, hasClass('na-arrow'))
  assert.deepEqual(arrows.map((a) => textOf(a)), ['←', '↑', '↓', '→'])
  arrows.forEach((a) => press(a))
  assert.deepEqual(acts, ['Left', 'Up', 'Down', 'Right'].map((key) => ({ kind: 'arrow', key, shown: on.target.terminalId })))
  assert.equal(arrows[0]?.props.title, 'Left → susan')
  const off = findAll(expand(ArrowRow({ target: NO_FOCUS, on: { msg: () => undefined, act: () => undefined } })), hasClass('na-arrow'))
  assert.ok(off.every((a) => a.props.disabled === true && a.props.title === 'Jump to a pane first'))
})

test('panel.show: each toggle hides its piece; without Enter, Jump to next has the actions row to itself', () => {
  const panel = (show: Partial<typeof DEFAULT_CONFIG.panel.show>, buttons = list(3)) => {
    const config = { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, buttons, show: { ...DEFAULT_CONFIG.panel.show, ...show } } }
    const state = ([{ type: 'config', config }, { type: 'buttons', buttons: on }] as Msg[]).reduce(reduce, initialState(0))
    return expand(Panel({ state, on: { msg: () => undefined, act: () => undefined, hover: () => undefined, copy: () => undefined } }))
  }
  const count = (tree: ReturnType<typeof panel>, cls: string) => findAll(tree, hasClass(cls)).length
  const all = panel({})
  assert.deepEqual([count(all, 'na-enter'), count(all, 'na-arrows'), count(all, 'na-target'), count(all, 'na-grid')], [1, 1, 1, 1])
  // Arrow row right under Jump to next and Enter, then the target line, then the grid.
  const order = findAll(all, (el) => ['na-bar-actions', 'na-arrows', 'na-target', 'na-grid-wrap'].some((c) => hasClass(c)(el))).map((el) => String(el.props.class).split(' ').find((c) => c.startsWith('na-') && c !== 'na-bar-row'))
  assert.deepEqual(order, ['na-bar-actions', 'na-arrows', 'na-target', 'na-grid-wrap'])
  assert.equal(count(panel({ arrows: false }), 'na-arrows'), 0)
  assert.equal(count(panel({ buttons: false }), 'na-grid'), 0)
  assert.equal(count(panel({ target: false }), 'na-target'), 0)
  // Enter alone still names where it goes; with no Enter, arrows or grid there is nothing for a target line to describe.
  assert.equal(count(panel({ arrows: false }, []), 'na-target'), 1)
  assert.equal(count(panel({ arrows: false, enter: false }, []), 'na-target'), 0)
  const solo = panel({ enter: false })
  assert.equal(count(solo, 'na-enter'), 0)
  const actions = one(solo, hasClass('na-bar-actions'))
  assert.ok(hasClass('is-solo')(actions))
  assert.deepEqual(findAll(actions, (el) => el.tag === 'button').map((b) => String(b.props.class)), ['na-next na-big'])
  assert.ok(!hasClass('is-solo')(one(all, hasClass('na-bar-actions'))))
})
