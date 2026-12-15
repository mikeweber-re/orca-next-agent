import { assert, test } from 'orca/testing'
import { activePane, allTerminals, enterFromGate, gateState, layoutsOf, NO_FOCUS, targetLine } from './focus'

/** The CLI's shape: one layout per workspace, a group of tabs, a tab holding a pane-split of terminals. */
const layout = (worktree: string, activeTabId: string, tabs: unknown[]): unknown => ({ worktreeId: worktree, root: { type: 'group', activeTabId, tabs } })
const tab = (tabId: string, title: string, activeLeafId: string, panes: unknown): unknown => ({ tabId, title, activeLeafId, panes })
const term = (handle: string, leafId: string, title: string | null, active = false): unknown => ({ type: 'terminal', handle, leafId, title, active })
const split = (first: unknown, second: unknown): unknown => ({ type: 'pane-split', direction: 'row', first, second })

const layouts = [
  layout('wt-a', 'tab-2', [tab('tab-1', 'shell', 'l1', term('t1', 'l1', 'zsh')), tab('tab-2', 'agents', 'l3', split(term('t2', 'l2', 'susan'), term('t3', 'l3', 'beth')))]),
  layout('wt-b', 'tab-9', [tab('tab-9', 'other', 'l9', term('t9', 'l9', 'cody'))])
]

test('the focused workspace’s active tab, then that tab’s active leaf inside a pane-split', () => {
  assert.deepEqual(activePane(layouts, ['t1', 't2', 't3']), { terminalId: 't3', title: 'beth' })
  assert.deepEqual(activePane(layouts, ['t9']), { terminalId: 't9', title: 'cody' })
})

test('a pane with no title takes its tab’s; no leaf match falls back to the pane marked active', () => {
  const l = [layout('w', 'a', [tab('a', 'Tab title', 'missing', split(term('x1', 'k1', null), term('x2', 'k2', null, true)))])]
  assert.deepEqual(activePane(l, ['x1', 'x2']), { terminalId: 'x2', title: 'Tab title' })
})

test('null with no ids, no layout holding them (paired host), or junk input', () => {
  assert.equal(activePane(layouts, []), null)
  assert.equal(activePane(layouts, ['nope']), null)
  assert.equal(activePane({}, ['t1']), null)
  assert.equal(activePane(null, ['t1']), null)
})

test('split tab groups: the first group whose active pane is in the focused workspace', () => {
  const groups = [{ root: { type: 'split', first: { type: 'group', activeTabId: 'g1', tabs: [tab('g1', 'left', 'm1', term('m1', 'm1', 'left'))] }, second: { type: 'group', activeTabId: 'g2', tabs: [tab('g2', 'right', 'm2', term('m2', 'm2', 'right'))] } } }]
  assert.deepEqual(activePane(groups, ['m1', 'm2']), { terminalId: 'm1', title: 'left' })
  assert.deepEqual(activePane(groups, ['m2']), { terminalId: 'm2', title: 'right' })
})

test('allTerminals lists every handle; layoutsOf reads the CLI answer or says why not', () => {
  assert.deepEqual([...allTerminals(layouts)].sort(), ['t1', 't2', 't3', 't9'])
  assert.deepEqual(layoutsOf(JSON.stringify({ ok: true, result: { terminals: [], visualLayouts: layouts } })), { ok: true, layouts })
  assert.deepEqual(layoutsOf(JSON.stringify({ visualLayouts: [] })), { ok: true, layouts: [] })
  assert.deepEqual(layoutsOf(JSON.stringify({ ok: false, error: { message: 'no runtime' } })), { ok: false, why: 'orca CLI: no runtime' })
  assert.equal(layoutsOf('{}').ok, false)
  assert.match((layoutsOf('nope') as { why: string }).why, /bad JSON/)
})

test('the target line: arrow, title and workspace; else the reason', () => {
  assert.equal(targetLine({ ok: true, target: { terminalId: 't', title: 'susan', workspace: 'REN-1234' } }), '→ susan · REN-1234')
  assert.equal(targetLine({ ok: true, target: { terminalId: 't', title: 'susan', workspace: '' } }), '→ susan')
  assert.equal(targetLine(NO_FOCUS), NO_FOCUS.why)
})

test('gateState: off before a jump; on while the jump’s pane has focus; off with why when focus is elsewhere or unknown', () => {
  const live = () => true
  const jump = { terminalId: 't3', title: 'beth', remote: false }
  const focusOn = (terminalId: string, title: string) => ({ terminalId, title, workspace: 'REN-1' })
  assert.deepEqual(gateState(null, live, focusOn('t3', 'beth'), null), { ok: false, why: 'Jump to a pane first' })
  assert.deepEqual(gateState(jump, live, focusOn('t3', 'zsh'), null), { ok: true, target: { terminalId: 't3', title: 'beth', workspace: 'REN-1' } })
  assert.deepEqual(gateState(jump, live, focusOn('t2', 'susan'), null), { ok: false, why: 'Focus moved to susan; jump or click back to enable' })
  assert.deepEqual(gateState(jump, live, null, 'Can’t tell'), { ok: false, why: 'Can’t tell' })
  assert.deepEqual(gateState(jump, live, null, null), { ok: false, why: 'Click into beth to enable' })
  assert.match((gateState(jump, () => false, focusOn('t3', 'beth'), null) as { why: string }).why, /beth is gone/)
  assert.match((gateState({ terminalId: null, title: 'far', remote: true }, live, focusOn('t3', 'x'), null) as { why: string }).why, /paired host/)
  assert.deepEqual(enterFromGate(gateState(jump, live, focusOn('t3', 'beth'), null)), { ok: true, title: 'beth' })
  assert.deepEqual(enterFromGate({ ok: false, why: 'nope' }), { ok: false, why: 'nope' })
})
