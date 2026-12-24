import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG, type Config } from '../config'
import { keyHints } from '../keys'
import type { PanelLine, PanelRow } from '../protocol'
import type { FormLogRecord } from '../formlog'
import type { PanelEvent } from '../events'
import type { Action } from './actions'
import { initialState, reduce, type Msg, type PanelState } from './state'
import { PANEL_CSS } from './style'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf, type El } from './testing'
import { Panel, type On } from './view'

const MIN = 60_000
const form = 'AskUserQuestion {"questions":[{"question":"PR #4940 (PROJ-3970) is ready for rev…'
const rows: PanelRow[] = [
  { key: 't_a', title: 'a-generic-task-for-coupon-links-with-a-very-long-title', state: 'blocked', since: 0, workspace: 'PROJ-1', project: 'webapp', pending: 'Bash `git push`', preview: 'Push it?' },
  { key: 't_b', title: 'lead', state: 'waiting', since: 9 * MIN, pinned: true, workspace: 'Team', pending: form },
  { key: 't_c', title: 'delta', state: 'done', since: 11 * MIN, host: 'box' }
]
const line: PanelLine = { rows, snoozed: [] }
const panes = {
  working: [{ key: 't_w', title: 'coder', state: 'working' as const, since: 0, agent: 'codex', workspace: 'PROJ-2' }],
  idle: [{ key: 't_i', title: 'sugar', state: 'idle' as const }]
}

/** Draws the panel for a state built from messages, recording what each press asks. */
const draw = (msgs: readonly Msg[], now: number = 12 * MIN) => {
  const state: PanelState = msgs.reduce(reduce, { ...initialState(now), line, panes })
  const sent: Msg[] = []
  const acts: Action[] = []
  const hovered: string[] = []
  const on: On = { msg: (m) => void sent.push(m), act: (a) => void acts.push(a), hover: (key) => void hovered.push(key), copy: () => undefined }
  const tree = expand(Panel({ state, on }))
  return { tree, sent, acts, hovered, state }
}

const withConfig = (patch: (c: Config) => Config): Msg => ({ type: 'config', config: patch(DEFAULT_CONFIG) })
const rowEl = (tree: ReturnType<typeof draw>['tree'], key: string): El => one(tree, (el) => el.props['data-key'] === key && el.props['data-nav'] !== undefined, `row ${key}`)
const item = (tree: ReturnType<typeof draw>['tree'], key: string): El =>
  one(tree, (el) => el.tag === 'li' && findAll(el.children, (c) => c.props['data-key'] === key).length > 0 && hasClass('na-item')(el), `item ${key}`)

test('loading: skeleton under Needs you until the line arrives, no count badge', () => {
  const { tree } = draw([{ type: 'line', line: null as unknown as PanelLine }])
  assert.equal(findAll(tree, byLabel('Loading who is waiting')).length, 1)
  assert.equal(findAll(tree, hasClass('na-badge')).length, 0)
})

test('top bar: Jump to next with the shortcut hint, "N need you" badge, Auto switch writes the setting', () => {
  const { tree, acts } = draw([{ type: 'keys', keys: keyHints('mac') }])
  const next = one(tree, hasClass('na-next'))
  assert.equal(next.props.title, 'Jump to next (Cmd+Shift+U)')
  assert.equal(next.props.disabled, false)
  press(next)
  assert.equal(textOf(one(tree, hasClass('na-badge'))), '3 need you')
  const auto = one(tree, byLabel('Auto jump'))
  assert.equal(auto.props.role, 'switch')
  assert.equal(auto.props['aria-checked'], 'false')
  assert.equal(auto.props.title, 'Auto is off: nothing moves you. Use Jump to next. (Cmd+Shift+Alt+U)')
  press(auto)
  assert.deepEqual(acts, [{ kind: 'next' }, { kind: 'auto', on: true }])
  const other = draw([{ type: 'keys', keys: keyHints('other') }, { type: 'auto', on: true }]).tree
  assert.equal(one(other, hasClass('na-next')).props.title, 'Jump to next (Ctrl+Shift+U)')
  assert.equal(one(other, byLabel('Auto jump')).props['aria-checked'], 'true')
  assert.equal(one(draw([]).tree, hasClass('na-next')).props.title, 'Jump to next')
})

test('top bar: three rows: brand and gear; badge and Auto; then Jump to next and Enter on their own row', () => {
  const { tree } = draw([])
  const title = one(tree, hasClass('na-bar-title'))
  assert.equal(textOf(one(title.children, hasClass('na-brand'))), 'Orca Next Agent')
  assert.equal(findAll(title.children, byLabel('Settings')).length, 1)
  assert.equal(findAll(title.children, hasClass('na-next')).length, 0)
  const controls = one(tree, hasClass('na-bar-controls'))
  assert.equal(findAll(controls.children, hasClass('na-badge')).length, 1)
  assert.equal(findAll(controls.children, byLabel('Auto jump')).length, 1)
  assert.equal(findAll(controls.children, hasClass('na-next')).length, 0)
  assert.equal(findAll(controls.children, hasClass('na-enter')).length, 0)
  const actions = one(tree, hasClass('na-bar-actions'))
  const buttons = findAll(actions.children, hasClass('na-big'))
  assert.deepEqual(buttons.map((b) => textOf(b)), ['Jump to next', 'Enter'])
  assert.ok(hasClass('na-next')(buttons[0]!) && hasClass('na-enter')(buttons[1]!))
  assert.equal(findAll(tree, hasClass('na-bar-row')).length, 3)
  assert.ok(PANEL_CSS.includes('.na-bar--stack { flex-direction: column'))
  assert.ok(PANEL_CSS.includes('.na-big { flex: 1 1 0;'))
  assert.ok(PANEL_CSS.includes('height: 36px'))
})

test('top bar: Enter is disabled until a jump, then names the pane and asks the worker to press Enter', () => {
  const before = draw([])
  const off = one(before.tree, hasClass('na-enter'))
  assert.equal(off.props.disabled, true)
  assert.equal(off.props.title, 'Jump to a pane first')
  const gone = one(draw([{ type: 'enter', enter: { ok: false, why: 'api is gone (its terminal closed)' } }]).tree, hasClass('na-enter'))
  assert.equal(gone.props.disabled, true)
  assert.equal(gone.props.title, 'api is gone (its terminal closed)')
  const { tree, acts } = draw([{ type: 'enter', enter: { ok: true, title: 'api', terminalId: 't1' } }])
  const on = one(tree, hasClass('na-enter'))
  assert.equal(on.props.disabled, false)
  assert.equal(on.props.title, 'Press Enter in api')
  press(on)
  assert.deepEqual(acts, [{ kind: 'enter', shown: 't1' }])
})

test('empty line: "No agent needs you" and a disabled Jump to next', () => {
  const { tree } = draw([{ type: 'line', line: { rows: [], snoozed: [] } }])
  assert.ok(textOf(tree).includes('No agent needs you'))
  assert.equal(one(tree, hasClass('na-next')).props.disabled, true)
})

test('every card starts closed; a row press or its chevron opens it, one at a time', () => {
  const closed = draw([])
  assert.equal(findAll(closed.tree, hasClass('na-body')).length, 0)
  rows.forEach((r) => assert.equal(rowEl(closed.tree, r.key).props['aria-expanded'], 'false'))
  press(rowEl(closed.tree, 't_b'))
  const chev = one(closed.tree, byLabel('Open lead'))
  assert.equal(press(chev).stopped, true)
  assert.deepEqual(closed.sent, [{ type: 'toggle-card', key: 't_b' }, { type: 'toggle-card', key: 't_b' }])
  const open = draw([{ type: 'toggle-card', key: 't_b' }])
  assert.equal(findAll(open.tree, hasClass('na-body')).length, 1)
  assert.equal(rowEl(open.tree, 't_b').props['aria-expanded'], 'true')
  assert.equal(findAll(open.tree, byLabel('Close lead')).length, 1)
})

test('a closed row is one line: dot, title with full text in tooltip and label, state, age, Jump, chevron', () => {
  const { tree } = draw([])
  const row = rowEl(tree, 't_a')
  const classes = row.children.filter((c): c is El => typeof c !== 'string').map((c) => String(c.props.class).split(' ')[0])
  assert.deepEqual(classes, ['na-dot', 'na-title', 'na-state', 'na-age', 'na-jump', 'na-chev'])
  assert.equal(one(row.children, hasClass('na-title')).props.title, rows[0]?.title)
  assert.ok(String(row.props['aria-label']).startsWith(`${rows[0]?.title}, blocked`))
  assert.ok(/\.na-row \{[^}]*grid-template-columns: 7px minmax\(0, 1fr\) auto auto auto auto[^}]*white-space: nowrap/.test(PANEL_CSS))
  assert.ok(/\.na-title \{[^}]*text-overflow: ellipsis[^}]*white-space: nowrap/.test(PANEL_CSS))
})

test('a closed form card shows the first question on its line, never the raw JSON', () => {
  const { tree } = draw([])
  const sub = one(item(tree, 't_b').children, hasClass('na-sub'))
  assert.equal(textOf(sub), 'PR #4940 (PROJ-3970) is ready for rev…')
  assert.ok(!textOf(sub).includes('AskUserQuestion'))
  assert.equal(textOf(one(item(tree, 't_a').children, hasClass('na-sub'))), 'Bash `git push`')
})

const picks = [{ header: 'Model', question: 'Which model?', label: 'Opus (Recommended)' }, { header: 'Size', question: 'Which size?', label: 'Small (Recommended)' }]
const offers: PanelRow[] = [
  { ...(rows[0] as PanelRow), offer: { kind: 'approve', callId: 'c1' } },
  { ...(rows[1] as PanelRow), offer: { kind: 'take', callId: 'c2', picks } },
  rows[2] as PanelRow
]
const offerLine: Msg = { type: 'line', line: { rows: offers, snoozed: [] } }

test('closed row with an offer: one button just before Jump; Approve asks what the open card asks', () => {
  const { tree, acts } = draw([offerLine])
  const row = rowEl(tree, 't_a')
  const classes = row.children.filter((c): c is El => typeof c !== 'string').map((c) => String(c.props.class).split(' ')[0])
  assert.deepEqual(classes, ['na-dot', 'na-title', 'na-state', 'na-age', 'na-rowans', 'na-jump', 'na-chev'])
  assert.ok(hasClass('has-answer')(row))
  const approve = one(row.children, hasClass('na-rowans'))
  assert.equal(approve.props.title, 'Approve: Bash `git push`')
  assert.equal(press(approve).stopped, true)
  assert.ok(!textOf(row).includes('Deny'))
  const open = draw([offerLine, { type: 'toggle-card', key: 't_a' }])
  assert.equal(findAll(rowEl(open.tree, 't_a').children, hasClass('na-rowans')).length, 0)
  press(one(one(open.tree, hasClass('na-body')), (el) => el.tag === 'button' && textOf(el) === 'Approve'))
  assert.deepEqual(acts, [{ kind: 'answer', key: 't_a', answer: { text: '1', enter: false }, as: 'approved', callId: 'c1' }])
  assert.deepEqual(open.acts, acts)
})

test('closed form row: Take recommended names each pick in its tooltip and on the muted line before the press', () => {
  const { tree, acts } = draw([offerLine])
  const take = one(rowEl(tree, 't_b').children, hasClass('na-rowans'))
  assert.equal(take.props['aria-label'], 'Take recommended: lead')
  assert.equal(take.props.title, 'Take recommended: closes the form and types these picks\nWhich model? → Opus\nWhich size? → Small')
  assert.equal(textOf(one(item(tree, 't_b').children, hasClass('na-sub-pick'))), '→ Opus, Small')
  press(take)
  assert.deepEqual(acts, [{ kind: 'take', key: 't_b', callId: 'c2' }])
})

test('closed row without an offer keeps only Jump, whatever its state; feed off hides Approve', () => {
  assert.equal(findAll(draw([]).tree, hasClass('na-rowans')).length, 0)
  const off = draw([offerLine, withConfig((c) => ({ ...c, feed: { ...c.feed, enabled: false } }))]).tree
  assert.equal(findAll(rowEl(off, 't_a').children, hasClass('na-rowans')).length, 0)
})

test('grouped by workspace: one-line headers with the count; the row leaves out the place; flat shows the place', () => {
  const grouped = draw([])
  const heads = findAll(grouped.tree, hasClass('na-group'))
  assert.deepEqual(heads.map((h) => textOf(h)), ['PROJ-1 1', 'Team 1', 'box 1'])
  assert.equal(heads[0]?.props.title, 'PROJ-1 (1)')
  assert.ok(/\.na-group-label \{[^}]*text-overflow: ellipsis/.test(PANEL_CSS))
  const flat = draw([withConfig((c) => ({ ...c, panel: { ...c.panel, groupBy: 'none' } }))])
  assert.equal(findAll(flat.tree, hasClass('na-group')).length, 0)
  assert.ok(textOf(one(item(flat.tree, 't_c').children, hasClass('na-sub'))).includes('on box'))
})

test('Jump on every row; only the top one is filled and names the key; a Jump press does not open the row', () => {
  const { tree, acts } = draw([{ type: 'keys', keys: keyHints('mac') }, { type: 'toggle-section', section: 'working' }, { type: 'toggle-section', section: 'idle' }])
  const jumps = findAll(tree, (el) => hasClass('na-jump')(el) && String(el.props['aria-label']).startsWith('Jump to'))
  assert.equal(jumps.length, 5)
  const filled = findAll(tree, hasClass('na-jump--next'))
  assert.equal(filled.length, 1)
  assert.equal(filled[0]?.props.title, `Jump to ${rows[0]?.title} (Cmd+Shift+U)`)
  assert.equal(press(filled[0] as El).stopped, true)
  press(one(tree, byLabel('Jump to coder')))
  assert.deepEqual(acts, [{ kind: 'jump-line', key: 't_a' }, { kind: 'jump-pane', key: 't_w' }])
})

test('state badge, pin star, and the wait turns amber past notify.afterMinutes', () => {
  const { tree } = draw([])
  assert.equal(textOf(one(rowEl(tree, 't_a').children, hasClass('na-state'))), 'blocked')
  assert.equal(findAll(rowEl(tree, 't_b').children, hasClass('na-pin')).length, 1)
  assert.ok(String(rowEl(tree, 't_b').props['aria-label']).includes('pinned'))
  assert.equal(hasClass('is-late')(one(rowEl(tree, 't_a').children, hasClass('na-age'))), true)
  assert.equal(hasClass('is-late')(one(rowEl(tree, 't_b').children, hasClass('na-age'))), false)
  const quiet = draw([withConfig((c) => ({ ...c, notify: { ...c.notify, enabled: false } }))]).tree
  assert.equal(findAll(quiet, hasClass('is-late')).length, 0)
})

test('hover card on closed rows (workspace, project, host, call, last message); it flips up when told; none once open', () => {
  const { tree, hovered } = draw([{ type: 'flip', key: 't_a' }])
  const card = one(item(tree, 't_a').children, hasClass('na-card'))
  assert.ok(['workspace PROJ-1', 'project webapp', 'wants to run', 'Bash `git push`', 'last message', 'Push it?'].every((t) => textOf(card).includes(t)))
  assert.equal(hasClass('is-flip')(item(tree, 't_a')), true)
  fire(rowEl(tree, 't_a'), 'onMouseEnter', { currentTarget: {} })
  assert.deepEqual(hovered, ['t_a'])
  assert.ok(PANEL_CSS.includes('.na-item.is-flip .na-card { top: auto; bottom: 100%'))
  const open = draw([{ type: 'toggle-card', key: 't_a' }]).tree
  assert.equal(findAll(item(open, 't_a').children, hasClass('na-card')).length, 0)
})

test('open permission card: call captioned above the prompt, Approve, Deny, extra answers, icons, reply box', () => {
  const { tree, acts, sent } = draw([{ type: 'toggle-card', key: 't_a' }])
  const body = one(tree, hasClass('na-body'))
  assert.ok(textOf(body).startsWith('Wants to run Bash `git push` Push it?'))
  const buttons = findAll(body, hasClass('na-btn')).map((b) => textOf(b))
  assert.deepEqual(buttons, ['Approve', 'Deny', 'Yes, always'])
  press(one(body, (el) => textOf(el) === 'Approve' && el.tag === 'button'))
  press(one(body, (el) => textOf(el) === 'Yes, always' && el.tag === 'button'))
  press(one(body, byLabel(`Pin ${rows[0]?.title}`)))
  press(one(body, byLabel(`Snooze ${rows[0]?.title} for 10 min`)))
  press(one(body, byLabel(`Read ${rows[0]?.title} again`)))
  const reply = one(body, byLabel(`Reply to ${rows[0]?.title}`))
  fire(reply, 'onInput', { currentTarget: { value: 'go' } })
  fire(reply, 'onKeyDown', { key: 'Enter', currentTarget: { value: 'go' } })
  fire(reply, 'onKeyDown', { key: 'a', currentTarget: { value: 'goa' } })
  assert.deepEqual(acts, [
    { kind: 'answer', key: 't_a', answer: { text: '1', enter: false }, as: 'approved' },
    { kind: 'answer', key: 't_a', answer: { text: '2', enter: false } },
    { kind: 'hold', key: 't_a', action: 'pin' },
    { kind: 'hold', key: 't_a', action: 'snooze' },
    { kind: 'refresh', key: 't_a' },
    { kind: 'reply', key: 't_a', text: 'go', as: 'replied' }
  ])
  assert.deepEqual(sent.filter((m) => m.type === 'draft'), [{ type: 'draft', key: 't_a', text: 'go' }])
})

test('open question card: plain answer buttons, Unpin on a pinned one, no caption without a prompt', () => {
  const question: Msg = { type: 'line', line: { rows: [{ ...rows[1], pending: undefined } as PanelRow], snoozed: [] } }
  const { tree, acts } = draw([question, { type: 'toggle-card', key: 't_b' }])
  const body = one(tree, hasClass('na-body'))
  assert.deepEqual(findAll(body, hasClass('na-btn')).map((b) => textOf(b)), ['Yes', 'Yes, always', 'No'])
  assert.ok(!textOf(body).includes('Wants to run'))
  press(one(body, byLabel('Unpin lead')))
  assert.deepEqual(acts, [{ kind: 'hold', key: 't_b', action: 'unpin' }])
})

test('paired-host card: no answers and no reply box', () => {
  const { tree } = draw([{ type: 'toggle-card', key: 't_c' }])
  const body = one(tree, hasClass('na-body'))
  assert.equal(findAll(body, hasClass('na-btn')).length, 0)
  assert.equal(findAll(body, (el) => el.tag === 'input').length, 0)
})

test('feed off: no Approve or Deny, replies untagged, no Resolved section', () => {
  const history = [{ key: 'x', title: 'old', since: 0, kind: 'permission' as const, wants: 'Bash `ls`', local: true, how: 'approved' as const, at: 0 }]
  const { tree, acts } = draw([{ type: 'feed', feed: { items: [], history } }, withConfig((c) => ({ ...c, feed: { ...c.feed, enabled: false } })), { type: 'toggle-card', key: 't_a' }])
  const body = one(tree, hasClass('na-body'))
  assert.deepEqual(findAll(body, hasClass('na-btn')).map((b) => textOf(b)), ['Yes', 'Yes, always', 'No'])
  fire(one(body, (el) => el.tag === 'input'), 'onKeyDown', { key: 'Enter', currentTarget: { value: 'hi' } })
  assert.deepEqual(acts, [{ kind: 'reply', key: 't_a', text: 'hi' }])
  assert.equal(findAll(tree, (el) => el.props['data-section'] === 'resolved').length, 0)
})

test('prompt: Show all on a long one toggles full; unreadable and empty terminals say so; a finished turn is marked', () => {
  const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n')
  const withPrompt = (over: Partial<PanelRow>): Msg => ({ type: 'line', line: { rows: [{ ...rows[1], ...over } as PanelRow], snoozed: [] } })
  const a = draw([withPrompt({ preview: long }), { type: 'toggle-card', key: 't_b' }])
  const more = one(a.tree, (el) => el.tag === 'button' && textOf(el) === 'Show all')
  press(more)
  assert.deepEqual(a.sent.at(-1), { type: 'toggle-full', key: 't_b' })
  const b = draw([withPrompt({ preview: long }), { type: 'toggle-card', key: 't_b' }, { type: 'toggle-full', key: 't_b' }])
  assert.equal(findAll(b.tree, (el) => el.tag === 'button' && textOf(el) === 'Show less').length, 1)
  assert.equal(findAll(b.tree, hasClass('is-full')).length, 1)
  assert.ok(textOf(draw([withPrompt({ preview: null }), { type: 'toggle-card', key: 't_b' }]).tree).includes("Can't read this terminal"))
  assert.ok(textOf(draw([withPrompt({ preview: '' }), { type: 'toggle-card', key: 't_b' }]).tree).includes('Nothing here yet'))
  assert.ok(textOf(draw([withPrompt({ state: 'done', preview: 'bye' }), { type: 'toggle-card', key: 't_b' }]).tree).includes('finished, last message'))
  const off = draw([withPrompt({ preview: 'x' }), withConfig((c) => ({ ...c, preview: { ...c.preview, enabled: false } })), { type: 'toggle-card', key: 't_b' }])
  assert.equal(findAll(off.tree, hasClass('na-prompt')).length, 0)
  assert.equal(findAll(off.tree, (el) => String(el.props['aria-label']).startsWith('Read ')).length, 0)
})

test('a problem shows at the top with Dismiss', () => {
  const { tree, sent } = draw([{ type: 'note', note: 'alpha is gone' }])
  assert.ok(textOf(one(tree, hasClass('na-note'))).includes('alpha is gone'))
  press(one(tree, byLabel('Dismiss message')))
  assert.deepEqual(sent, [{ type: 'note', note: null }])
})

test('stalled agents: Resume when known, Dismiss always', () => {
  const stalled = [
    { key: 's1', title: 'juan', lostAt: 0, resumable: true },
    { key: 's2', title: 'ghost', lostAt: 0, resumable: false }
  ]
  const { tree, acts } = draw([{ type: 'stalled', stalled }])
  const box = one(tree, hasClass('na-stalled'))
  assert.ok(textOf(box).includes("Terminal closed, can't resume"))
  assert.equal(findAll(box, byLabel('Resume ghost')).length, 0)
  press(one(box, byLabel('Resume juan')))
  press(one(box, byLabel('Dismiss ghost')))
  assert.deepEqual(acts, [{ kind: 'resume', key: 's1' }, { kind: 'dismiss-stalled', key: 's2' }])
  assert.equal(findAll(draw([]).tree, hasClass('na-stalled')).length, 0)
})

test('Working, Idle, Snoozed, Resolved and More all start folded with their counts, and open on a press', () => {
  const snoozed = [{ ...rows[2], key: 'z', title: 'zed', until: 12 * MIN + 5 * MIN } as PanelRow & { until: number }]
  const history = [{ key: 'x', title: 'old', since: 0, kind: 'permission' as const, wants: 'Bash `ls`', local: true, how: 'approved' as const, at: 0 }]
  const msgs: Msg[] = [{ type: 'line', line: { rows, snoozed, autoApproved: [{ title: 'auto', summary: 'Bash `npm test`', answer: 'Yes', at: 1 }] } }, { type: 'feed', feed: { items: [], history } }]
  const { tree, sent } = draw(msgs)
  const heads = findAll(tree, hasClass('na-fold-head'))
  assert.deepEqual(heads.map((h) => [textOf(h), h.props['aria-expanded']]), [['Working 1', 'false'], ['Idle 1', 'false'], ['Snoozed 1', 'false'], ['Resolved 2', 'false'], ['More', 'false']])
  assert.equal(findAll(tree, hasClass('na-fold-body')).length, 0)
  heads.forEach((h) => press(h))
  assert.deepEqual(sent.map((m) => (m.type === 'toggle-section' ? m.section : m.type)), ['working', 'idle', 'snoozed', 'resolved', 'more'])
  const open = draw([...msgs, ...(['working', 'idle', 'snoozed', 'resolved', 'more'] as const).map((section): Msg => ({ type: 'toggle-section', section }))])
  const text = textOf(open.tree)
  assert.ok(text.includes('coder codex · PROJ-2'))
  assert.equal(findAll(open.tree, byLabel('Codex')).length, 1)
  assert.ok(text.includes('zed done, on box 5m left'))
  assert.ok(text.includes('auto auto-approved: Bash `npm test`, pressed Yes'))
  press(one(open.tree, byLabel('Unsnooze zed')))
  assert.deepEqual(open.acts, [{ kind: 'hold', key: 'z', action: 'unsnooze' }])
  const noSnooze = draw([...msgs, withConfig((c) => ({ ...c, snooze: { ...c.snooze, enabled: false } }))]).tree
  assert.equal(findAll(noSnooze, (el) => el.props['data-section'] === 'snoozed').length, 0)
})

test('More: today\'s waits (loading, none, summed), Group by asks the worker; stats off hides Today', () => {
  const more: Msg = { type: 'toggle-section', section: 'more' }
  assert.equal(findAll(draw([more]).tree, byLabel("Loading today's waits")).length, 1)
  assert.ok(textOf(draw([more, { type: 'today', today: { count: 0, averageMs: 0, longestMs: 0, top: [] } }]).tree).includes('No finished waits today'))
  const summed = draw([more, { type: 'today', today: { count: 2, averageMs: 90_000, longestMs: 120_000, top: [{ title: 'alpha', totalMs: 120_000 }] } }])
  const kv = textOf(one(summed.tree, hasClass('na-kv')))
  assert.ok(kv.startsWith('Waits 2 Average wait') && kv.includes('alpha'))
  const select = one(summed.tree, (el) => el.tag === 'select')
  assert.equal(select.props.value, 'workspace')
  assert.deepEqual(findAll(select, (el) => el.tag === 'option').map((o) => textOf(o)), ['No groups', 'Workspace', 'Project'])
  fire(select, 'onChange', { currentTarget: { value: 'project' } })
  assert.deepEqual(summed.acts, [{ kind: 'group-by', value: 'project' }])
  const off = draw([more, withConfig((c) => ({ ...c, stats: { ...c.stats, enabled: false } }))]).tree
  assert.equal(findAll(off, hasClass('na-today')).length, 0)
})

test('More: the week by session type folds; its table names each type, with waits of no known type as Unknown', () => {
  const more: Msg = { type: 'toggle-section', section: 'more' }
  const open: Msg = { type: 'toggle-section', section: 'week' }
  const week: Msg = {
    type: 'week',
    week: [
      { type: 'reviews', count: 40, medianMs: 90_000, p90Ms: 4 * MIN, withinMinute: 0.25 },
      { type: 'other', count: 3, medianMs: 5_000, p90Ms: 63 * MIN, withinMinute: 2 / 3 },
      { type: '', count: 2, medianMs: 5_000, p90Ms: 5_000, withinMinute: 1 }
    ]
  }
  const types = withConfig((c) => ({ ...c, categories: [{ id: 'reviews', label: 'Code reviews' }] }))
  const folded = draw([more, week])
  assert.equal(findAll(folded.tree, (el) => el.tag === 'table').length, 0)
  press(one(folded.tree, (el) => hasClass('na-fold-head')(el) && textOf(el) === 'Last 7 days by type'))
  assert.deepEqual(folded.sent, [open])
  assert.equal(findAll(draw([more, open]).tree, byLabel('Loading waits by session type')).length, 1)
  assert.ok(textOf(draw([more, open, { type: 'week', week: [] }]).tree).includes('No finished waits yet'))
  const { tree } = draw([more, open, week, types])
  assert.deepEqual(findAll(tree, (el) => el.tag === 'tr').map((r) => r.children.map((c) => textOf(c)).join('|')), [
    'Type|Waits|Median|90%|≤1m',
    'Code reviews|40|1m 30s|4m 0s|25%',
    'Everything else|3|5s|1h 3m|67%',
    'Unknown|2|5s|5s|100%'
  ])
  const off = draw([more, open, week, withConfig((c) => ({ ...c, stats: { ...c.stats, enabled: false } }))]).tree
  assert.equal(findAll(off, (el) => el.props['data-section'] === 'week').length, 0)
})

test('panel.enabled false shows only that it is off, and the gear', () => {
  const { tree } = draw([withConfig((c) => ({ ...c, panel: { ...c.panel, enabled: false } }))])
  assert.equal(textOf(tree), 'Next Agent panel is turned off Turn on panel.enabled in config.json, or in Settings')
})

test('keyboard: rows are focusable with their kind and key, for arrows, Enter and Space', () => {
  const { tree } = draw([])
  const nav = findAll(tree, (el) => el.props['data-nav'] !== undefined)
  assert.deepEqual(nav.map((el) => [el.props['data-nav'], el.props.tabindex]), [['line', '0'], ['line', '0'], ['line', '0']])
  const all = draw([{ type: 'toggle-section', section: 'working' }]).tree
  assert.equal(findAll(all, (el) => el.props['data-nav'] === 'pane').length, 1)
})

test('worker strings are text, never markup', () => {
  const evil: Msg = { type: 'line', line: { rows: [{ key: 'e', title: '<img src=x onerror=alert(1)>', state: 'waiting', since: 0 }], snoozed: [] } }
  const { tree } = draw([evil])
  assert.equal(findAll(tree, (el) => el.tag === 'img').length, 0)
  assert.ok(textOf(tree).includes('<img src=x onerror=alert(1)>'))
})

test('the palette: Orca greys, one generic accent used sparsely, a light variant, and a full-accent class', () => {
  assert.ok(PANEL_CSS.includes('--na-accent: #7c5cff'))
  assert.ok(PANEL_CSS.includes('--na-bg: var(--orca-background, #0a0a0a)'))
  assert.ok(PANEL_CSS.includes('.na-brand { font-weight: 700; letter-spacing: 0.12em; font-size: 10px; color: var(--na-text)'))
  assert.ok(PANEL_CSS.includes('html.light'))
  assert.ok(PANEL_CSS.includes('var(--orca-font-sans'))
  assert.ok(PANEL_CSS.includes('html.na-accent-full .na-brand'))
  assert.ok(!/orange|#ff4f00/i.test(PANEL_CSS))
})

test('the manifest has one panel, queue, and it is this HTML panel', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { panels: { id: string; ui: string; entry: string }[] }
  }
  assert.deepEqual(manifest.contributes.panels.map((p) => [p.id, p.ui, p.entry]), [['queue', 'html', 'src/html/panel.ts']])
})

test('focus-section: the asked section is open and lit (is-flash); needs, working and idle carry data-section', () => {
  const section = (tree: ReturnType<typeof draw>['tree'], id: string): El => one(tree, (el) => el.tag === 'section' && el.props['data-section'] === id, `section ${id}`)
  const { tree } = draw([{ type: 'focus-section', section: 'idle' }])
  assert.ok(hasClass('is-flash')(section(tree, 'idle')))
  assert.ok(hasClass('is-open')(section(tree, 'idle')))
  assert.ok(!hasClass('is-flash')(section(tree, 'needs')))
  assert.ok(!hasClass('is-flash')(section(tree, 'working')))
  const needs = draw([{ type: 'focus-section', section: 'needs' }]).tree
  assert.ok(hasClass('is-flash')(section(needs, 'needs')))
  const done = draw([{ type: 'focus-section', section: 'idle' }, { type: 'flash-done' }]).tree
  assert.equal(findAll(done, hasClass('is-flash')).length, 0)
  assert.ok(PANEL_CSS.includes('.na-section.is-flash'))
})

test('top bar: Auto and Form say on or off in words, a line says what Auto does, and Idle says it is a list', () => {
  const off = draw([{ type: 'settings', values: { autoNext: false, autoForm: false } }]).tree
  assert.deepEqual([textOf(one(off, byLabel('Auto jump'))), textOf(one(off, byLabel('Auto-form')))], ['Auto off', 'Form off'])
  assert.equal(textOf(one(off, hasClass('na-auto-line'))), 'Auto is off: nothing moves you. Use Jump to next.')
  const on = draw([{ type: 'settings', values: { autoNext: true, autoForm: true } }, { type: 'auto', on: true }]).tree
  assert.deepEqual([textOf(one(on, byLabel('Auto jump'))), textOf(one(on, byLabel('Auto-form')))], ['Auto on', 'Form on'])
  assert.match(textOf(one(on, hasClass('na-auto-line'))), /^Auto is on: after you answer the agent a jump brought you to/)
  const idle = findAll(on, hasClass('na-fold-head')).find((h) => textOf(h).startsWith('Idle'))
  assert.match(String(idle?.props.title), /Auto never jumps to them/)
  assert.doesNotMatch(textOf(on), /idle pickup|Pause all/i)
})

test('top bar: the Form switch beside Auto sets its Orca setting', () => {
  const { tree, acts } = draw([{ type: 'settings', values: { autoNext: false, autoForm: false } }])
  const form = one(one(tree, hasClass('na-bar-controls')).children, byLabel('Auto-form'))
  assert.deepEqual([form.props.role, form.props['aria-checked']], ['switch', 'false'])
  press(form)
  assert.deepEqual(acts, [{ kind: 'setting', key: 'autoForm', value: true }])
})

test('layout: top by default draws the bar first with no mirror class; bottom keeps the DOM order and mirrors it with CSS', () => {
  const top = draw([])
  const root = one(top.tree, hasClass('na-root'))
  assert.equal(root.props.class, 'na-root')
  const bottom = draw([withConfig((c) => ({ ...c, panel: { ...c.panel, layout: 'bottom' } }))])
  const mirrored = one(bottom.tree, hasClass('na-root'))
  assert.ok(hasClass('na-root--bottom')(mirrored))
  const kids = mirrored.children.filter((c): c is El => typeof c !== 'string')
  assert.equal(kids[0]?.tag, 'header')
  assert.equal(kids[1]?.tag, 'nav')
  assert.equal(kids[2]?.props['data-section'], 'needs')
  assert.equal(kids.at(-1)?.props['data-section'], 'more')
  assert.ok(PANEL_CSS.includes('.na-root--bottom { flex-direction: column-reverse; height: 100vh; overflow-y: auto;'))
  assert.ok(PANEL_CSS.includes('.na-root--bottom > .na-bar { position: sticky; bottom: 0;'))
  assert.ok(PANEL_CSS.includes('.na-root--bottom .na-list { flex-direction: column-reverse; }'))
  assert.ok(PANEL_CSS.includes('.na-root--bottom .na-body { order: -1;'))
  assert.ok(PANEL_CSS.includes('.na-root--bottom .na-card { top: auto; bottom: 100%;'))
})

const decision = (ts: number, kind: FormLogRecord['decision'], extra: Partial<FormLogRecord> = {}): FormLogRecord => ({
  ts,
  workspace: 'PROJ-7',
  agent: 'claude',
  terminal: 'term_7',
  tool_use_id: `call-${ts}`,
  questions: [{ header: 'Model', text: 'Which model should run the review?', options: ['Opus (Recommended)', 'Sonnet'], pick: kind === 'answered' ? 'Opus (Recommended)' : null }],
  decision: kind,
  why: kind === 'answered' ? 'form closed' : 'deny word: push',
  waitedMs: 300_000,
  path: 'cancel-message',
  ...extra
})
const decisionsMsg = (entries: FormLogRecord[], enabled = true): Msg => ({ type: 'decisions', decisions: { enabled, path: '~/.orca-next-agent/auto-form.jsonl', entries } })

test('tabs: Queue, Decisions and Events under the bar, Queue on at open; a press switches', () => {
  const { tree, sent } = draw([])
  const tabs = findAll(tree, (el) => el.props.role === 'tab')
  assert.deepEqual(tabs.map((t) => [textOf(t), t.props['aria-selected']]), [['Queue', 'true'], ['Decisions', 'false'], ['Events', 'false']])
  press(tabs[1] as El)
  assert.deepEqual(sent, [{ type: 'tab', tab: 'decisions' }])
  assert.equal(findAll(tree, (el) => el.props['data-section'] === 'needs').length, 1)
})

test('Decisions: newest first with time, who, agent, decision, dry run and the picks or why; chips filter; a press opens one in full', () => {
  const entries = [decision(3 * MIN, 'answered'), decision(2 * MIN, 'left-for-mike', { dryRun: true, questions: [{ header: 'Ship', text: 'Push now?', options: ['Yes (Recommended)', 'No'], pick: 'Yes (Recommended)' }] }), decision(MIN, 'cancelled-pending')]
  const { tree, sent } = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries)])
  assert.equal(findAll(tree, (el) => el.props['data-section'] === 'needs').length, 0)
  const items = findAll(tree, hasClass('na-dec'))
  assert.equal(items.length, 3)
  const first = textOf(items[0] as El)
  assert.ok(first.includes('PROJ-7') && first.includes('claude') && first.includes('Answered') && first.includes('Model: Opus (Recommended)'), first)
  const second = textOf(items[1] as El)
  assert.ok(second.includes('dry run') && one(items[1] as El, hasClass('na-dec-result')).props.title === 'Left for you: deny word: push' && second.includes('Ship: Yes (Recommended)') && second.includes('deny word: push'), second)
  assert.ok(textOf(items[2] as El).includes('Cancelled'))
  const chips = findAll(tree, hasClass('na-chip'))
  assert.deepEqual(chips.map((c) => textOf(c)), ['All 3', 'Answered 1', 'Left 1', 'Cancelled 1'])
  press(chips[2] as El)
  press(one(items[0] as El, hasClass('na-dec-head')))
  assert.equal(sent[0]?.type, 'decision-filter')
  assert.equal(sent[1]?.type, 'toggle-decision')
  const left = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries), { type: 'decision-filter', filter: 'left' }]).tree
  assert.equal(findAll(left, hasClass('na-dec')).length, 1)
  const key = sent[1]?.type === 'toggle-decision' ? sent[1].key : ''
  const opened = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries), { type: 'toggle-decision', key }]).tree
  const body = one(opened, hasClass('na-dec-body'))
  assert.ok(textOf(body).includes('Which model should run the review?'))
  assert.deepEqual(findAll(body, (el) => el.tag === 'li').map((li) => [textOf(li), li.props.class]), [['Opus (Recommended)', 'is-pick'], ['Sonnet', '']])
})

test('Decisions: a new line names the tab with repo, workspace and type and says why in plain words; a 0.9.32 line still reads', () => {
  const why = 'session type other has autoForm off'
  const entries = [decision(2 * MIN, 'left-for-mike', { workspace: 'main', why, title: 'ms-main', project: 'mothership', type: 'Other' }), decision(MIN, 'left-for-mike', { workspace: 'main', why })]
  const { tree, sent } = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries)])
  const [fresh, old] = findAll(tree, hasClass('na-dec')) as [El, El]
  assert.equal(textOf(one(fresh, hasClass('na-title'))), 'ms-main')
  assert.equal(textOf(one(fresh, hasClass('na-dec-place'))), 'mothership · main · type Other · claude')
  assert.equal(one(fresh, hasClass('na-dec-result')).props.title, 'Left for you: auto-form is off for this session type (other)')
  assert.equal(textOf(one(old, hasClass('na-title'))), 'main')
  assert.equal(textOf(one(old, hasClass('na-dec-place'))), 'claude')
  assert.equal(one(old, hasClass('na-dec-result')).props.title, 'Left for you: auto-form is off for this session type (other)')
  assert.doesNotMatch(textOf(tree), /left for Mike/i)
  press(one(fresh, hasClass('na-dec-head')))
  const key = sent[0]?.type === 'toggle-decision' ? sent[0].key : ''
  const opened = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries), { type: 'toggle-decision', key }]).tree
  assert.ok(textOf(one(opened, hasClass('na-dec-body'))).includes(`logged as "${why}"`))
})

test('Decisions: lines written with the switch off are marked dry run, left for Mike, and say Auto-form was off', () => {
  const entries = [decision(2 * MIN, 'left-for-mike', { switchOn: false })]
  const { tree, sent } = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries)])
  const mark = one(tree, hasClass('na-dec-dry'))
  assert.deepEqual([textOf(mark), mark.props.title], ['dry run', 'autoForm.dryRun was on and Auto-form was off: nothing was answered'])
  assert.deepEqual(findAll(tree, hasClass('na-chip')).map((c) => textOf(c)), ['All 1', 'Answered 0', 'Left 1', 'Cancelled 0'])
  press(one(tree, hasClass('na-dec-head')))
  const key = sent[0]?.type === 'toggle-decision' ? sent[0].key : ''
  const opened = draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg(entries), { type: 'toggle-decision', key }]).tree
  assert.ok(textOf(one(opened, hasClass('na-dec-body'))).includes('Auto-form was off'))
})

test('Decisions: empty and off states point at the Decision log setting', () => {
  const empty = textOf(draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg([])]).tree)
  assert.ok(empty.includes('No auto-form decisions yet') && empty.includes('Decision log setting'), empty)
  const off = textOf(draw([{ type: 'tab', tab: 'decisions' }, decisionsMsg([], false)]).tree)
  assert.ok(off.includes('The decision log is off') && off.includes('Decision log setting'), off)
  const loading = draw([{ type: 'tab', tab: 'decisions' }]).tree
  assert.equal(findAll(loading, byLabel('Loading decisions')).length, 1)
})

const ev = (id: number, ts: number, extra: Partial<PanelEvent> = {}): PanelEvent => ({ id, ts, kind: 'jump', text: `event ${id}`, auto: false, ...extra })

test('Events tab: newest first, an icon per kind, auto ones marked; only events after the first load animate in', () => {
  const now = 12 * MIN
  const loaded: Msg = { type: 'events', events: [ev(2, now - MIN, { kind: 'auto-jump', text: 'Auto jump to beta', auto: true }), ev(1, now - 2 * MIN)] }
  const { tree } = draw([{ type: 'tab', tab: 'events' }, loaded, { type: 'event-added', event: ev(3, now, { kind: 'toggle', text: 'Auto jump off (shortcut)' }) }])
  const items = findAll(tree, hasClass('na-ev'))
  assert.deepEqual(items.map((i) => textOf(i)), ['Auto jump off (shortcut) 0s', 'Auto jump to beta auto 1m', 'event 1 2m'])
  assert.ok(hasClass('na-ev--toggle')(items[0] as El) && hasClass('is-new')(items[0] as El))
  assert.ok(hasClass('is-auto')(items[1] as El) && !hasClass('is-new')(items[1] as El))
  assert.equal(findAll(items[1] as El, hasClass('na-icon--zap')).length, 1)
  assert.equal(findAll(tree, (el) => el.props['data-section'] === 'needs').length, 0)
  const empty = textOf(draw([{ type: 'tab', tab: 'events' }, { type: 'events', events: [] }]).tree)
  assert.ok(empty.includes('No events yet'))
  assert.ok(/@keyframes na-ev-in \{ from \{ opacity: 0; transform: translateY\(-8px\)/.test(PANEL_CSS))
  assert.ok(PANEL_CSS.includes('@media (prefers-reduced-motion: reduce) { .na-ev.is-new, .na-ticker-item { animation: none; } }'))
})

test('ticker: on the Queue tab the newest two events of the last 8 s; a press opens Events; it hides when old, off, or on another tab', () => {
  const now = 12 * MIN
  const recent: Msg = { type: 'events', events: [ev(3, now - 1_000, { auto: true }), ev(2, now - 2_000), ev(1, now - 3_000)] }
  const { tree, sent } = draw([recent])
  const ticker = one(tree, hasClass('na-ticker'))
  assert.deepEqual(findAll(ticker, hasClass('na-ticker-item')).map((i) => textOf(i)), ['event 3', 'event 2'])
  press(ticker)
  assert.deepEqual(sent, [{ type: 'tab', tab: 'events' }])
  assert.equal(findAll(draw([recent], now + 9_000).tree, hasClass('na-ticker')).length, 0)
  assert.equal(findAll(draw([recent, withConfig((c) => ({ ...c, panel: { ...c.panel, show: { ...c.panel.show, ticker: false } } }))]).tree, hasClass('na-ticker')).length, 0)
  assert.equal(findAll(draw([recent, { type: 'tab', tab: 'decisions' }]).tree, hasClass('na-ticker')).length, 0)
  assert.ok(PANEL_CSS.includes('animation: na-ticker 8s ease-out forwards'))
})

test('reload button: always there, off while an update runs', () => {
  const idle = draw([])
  press(one(idle.tree, byLabel('Update and reload')))
  assert.deepEqual(idle.acts, [{ kind: 'update-reload' }])
  const busy = draw([{ type: 'update', update: { kind: 'updating', current: '0.9.23', latest: '0.9.24' } }])
  assert.equal(one(busy.tree, byLabel('Update and reload')).props.disabled, true)
})

test('update button: hidden while current, Update when available, disabled while updating', () => {
  const updateBtn = (msgs: readonly Msg[]) => findAll(draw(msgs).tree, hasClass('na-update'))
  assert.equal(updateBtn([]).length, 0)
  assert.equal(updateBtn([{ type: 'update', update: { kind: 'current', version: '0.9.20' } }]).length, 0)
  const ready = draw([{ type: 'update', update: { kind: 'available', current: '0.9.20', latest: '0.9.21' } }])
  const btn = one(ready.tree, hasClass('na-update'), 'update button')
  assert.equal(textOf(btn), 'Update 0.9.21')
  fire(btn, 'onClick')
  assert.deepEqual(ready.acts, [{ kind: 'update' }])
  const busy = updateBtn([{ type: 'update', update: { kind: 'updating', current: '0.9.20', latest: '0.9.21' } }])
  assert.equal(busy[0]?.props.disabled, true)
})

test('a pane on a paired host that stopped answering is marked not confirmed, in words; an answering host\'s pane is not', () => {
  const far = { working: [], idle: [{ key: 'runtime:x|t:l', title: 'story', state: 'idle' as const, host: 'DevServer' }, { key: 'runtime:y|t:l', title: 'quiet', state: 'idle' as const, host: 'Lab' }] }
  const { tree } = draw([
    { type: 'panes', panes: far },
    { type: 'toggle-section', section: 'idle' },
    { type: 'hosts', hosts: [{ id: 'runtime:x', name: 'DevServer', answeredAt: 12 * MIN - 4_000, failing: false }, { id: 'runtime:y', name: 'Lab', answeredAt: 0, failing: true }] }
  ])
  assert.ok(textOf(rowEl(tree, 'runtime:y|t:l')).includes('not confirmed · on Lab'))
  assert.ok(String(rowEl(tree, 'runtime:y|t:l').props['aria-label']).includes('not confirmed'))
  assert.ok(!textOf(rowEl(tree, 'runtime:x|t:l')).includes('not confirmed'))
  assert.equal(findAll(tree, hasClass('is-unconfirmed')).length, 1)
})

test('a paired pane row says its host; one small line per paired host, none without any', () => {
  const far = { working: [{ key: 'runtime:x|t:l', title: 'story', state: 'working' as const, since: 0, agent: 'claude', workspace: 'master', host: 'DevServer' }], idle: [] }
  const { tree, acts } = draw([
    { type: 'panes', panes: far },
    { type: 'toggle-section', section: 'working' },
    { type: 'hosts', hosts: [{ id: 'runtime:x', name: 'DevServer', answeredAt: 12 * MIN - 4_000, failing: false }, { id: 'runtime:y', name: 'runtime:y', answeredAt: null, failing: true }] }
  ])
  assert.ok(textOf(rowEl(tree, 'runtime:x|t:l')).includes('claude · master · on DevServer'))
  press(one(tree, byLabel('Jump to story')))
  assert.deepEqual(acts, [{ kind: 'jump-pane', key: 'runtime:x|t:l' }])
  assert.deepEqual(findAll(tree, hasClass('na-host')).map(textOf), ['DevServer answered 4s ago', 'runtime:y failing, never answered'])
  assert.equal(findAll(tree, hasClass('is-failing')).length, 1)
  assert.equal(findAll(draw([]).tree, hasClass('na-hosts')).length, 0)
})

test('context and cache show on rows that have figures, in the hover card, and count down with the clock', () => {
  const agentStats = {
    byKey: {
      t_a: { contextLeftPct: 67, contextUsed: 350_000, contextWindow: 1_000_000, compactWindow: 400_000, cacheExpiresAt: 54 * MIN },
      t_w: { contextLeftPct: 90, cacheExpiresAt: 20 * MIN },
      t_i: { cacheExpiresAt: 5 * MIN }
    },
    readAt: 10 * MIN,
    error: null
  }
  const msgs: Msg[] = [{ type: 'agent-stats', agentStats }, { type: 'toggle-section', section: 'working' }, { type: 'toggle-section', section: 'idle' }]
  const { tree } = draw(msgs)
  const chip = (t: typeof tree, key: string): El => one(item(t, key), hasClass('na-stats'))
  assert.equal(textOf(chip(tree, 't_a')), '67% 42m')
  assert.equal(chip(tree, 't_a').props.title, 'Context: 67% left (350k of 1M used, compacts at 400k)\nPrompt cache: 42m left')
  assert.deepEqual(findAll(chip(tree, 't_a'), hasClass('is-low')).map(textOf), ['67%'])
  assert.deepEqual(findAll(chip(tree, 't_w'), hasClass('is-low')).map(textOf), ['8m'])
  assert.equal(textOf(chip(tree, 't_i')), 'cold')
  assert.ok(hasClass('has-stats')(rowEl(tree, 't_a')))
  assert.ok(!hasClass('has-stats')(rowEl(tree, 't_b')))
  assert.equal(findAll(item(tree, 't_b'), hasClass('na-stats')).length, 0)
  assert.ok(textOf(one(item(tree, 't_a'), hasClass('na-card'))).includes('context 67% left (350k of 1M used, compacts at 400k) cache 42m left'))
  assert.equal(textOf(chip(draw(msgs, 13 * MIN).tree, 't_a')), '67% 41m')
  assert.equal(findAll(tree, hasClass('na-stats-problem')).length, 0)
  const failing = draw([{ type: 'agent-stats', agentStats: { ...agentStats, error: 'exit 1: boom' } }])
  assert.equal(textOf(one(failing.tree, hasClass('na-stats-problem'))), 'Context and cache: exit 1: boom; figures are 2m old')
  assert.equal(textOf(chip(failing.tree, 't_a')), '67% 42m')
})

test('Back row: only once a jump left a pane; names it, its workspace and the key, and goes back on a press', () => {
  assert.equal(findAll(draw([]).tree, hasClass('na-back')).length, 0)
  const back: Msg = { type: 'back', back: { title: 'checkout', workspace: 'Payments' } }
  const { tree, acts } = draw([{ type: 'keys', keys: keyHints('mac') }, back])
  const row = one(tree, hasClass('na-back'))
  assert.equal(textOf(row), 'Back to checkout Payments ⇧⌘Y')
  assert.equal(row.props.title, 'Back to checkout (Cmd+Shift+Y)')
  press(row)
  assert.deepEqual(acts, [{ kind: 'back' }])
  assert.equal(textOf(one(draw([back]).tree, hasClass('na-back'))), 'Back to checkout Payments')
  assert.equal(findAll(draw([back, { type: 'back', back: null }]).tree, hasClass('na-back')).length, 0)
})
