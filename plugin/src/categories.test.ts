import { assert, test } from 'orca/testing'

import { BUILTIN_BOT, checkCategory, classify, DEFAULT_CONTROLS, effectiveCategories, glob, landings, matches, migrateAutoFormScope, typeLabel, type PaneFacts } from './categories'
import { ordered, type Queue, type Waiting } from './queue'

const pane = (over: Partial<PaneFacts> = {}): PaneFacts => ({
  title: 'agent',
  workspace: 'PROJ-1 thing',
  workspaceIds: ['w1'],
  path: '/repos/site',
  project: 'site',
  agent: 'claude',
  hostId: null,
  dispatched: false,
  ...over
})

test('no categories: every pane is other with the defaults (old behavior), except the built-in bot', () => {
  assert.deepEqual(classify(pane(), [], DEFAULT_CONTROLS), { id: 'other', label: 'Other', controls: DEFAULT_CONTROLS })
  const bot = classify(pane({ title: 'structured-agent-session-1b2c' }), [], DEFAULT_CONTROLS)
  assert.equal(bot.id, 'bot')
  assert.deepEqual([bot.controls.queue, bot.controls.count, bot.controls.autoJump, bot.controls.statusItem, bot.controls.approveRules], [false, false, false, true, true])
  assert.equal(classify(pane({ dispatched: true }), [], DEFAULT_CONTROLS).id, 'bot')
})

test('first match wins; fields are OR-ed; omitted controls come from the defaults', () => {
  const rows = [
    { id: 'helpers', match: { titles: ['*-helper'] }, controls: { autoJump: false } },
    { id: 'tickets', match: { workspaces: ['PROJ-*'] }, controls: { autoForm: true, priority: 5 } }
  ]
  const helper = classify(pane({ title: 'x-helper' }), rows, DEFAULT_CONTROLS)
  assert.deepEqual([helper.id, helper.controls.autoJump, helper.controls.autoForm, helper.controls.queue], ['helpers', false, false, true])
  const ticket = classify(pane(), rows, DEFAULT_CONTROLS)
  assert.deepEqual([ticket.id, ticket.controls.autoForm, ticket.controls.priority], ['tickets', true, 5])
})

test('match fields: titles, workspaces (name or id), paths, projects, agents, hosts, dispatched', () => {
  assert.ok(matches({ workspaces: ['w1'] }, pane()))
  assert.ok(matches({ paths: ['/repos/*'] }, pane()))
  assert.ok(matches({ projects: ['SITE'] }, pane()))
  assert.ok(matches({ agents: ['codex'] }, pane({ agent: 'codex' })))
  assert.ok(matches({ hosts: ['local'] }, pane()))
  assert.ok(!matches({ hosts: ['paired'] }, pane()))
  assert.ok(matches({ hosts: ['paired'] }, pane({ hostId: 'runtime:box' })))
  assert.ok(matches({ hosts: ['runtime:b*'] }, pane({ hostId: 'runtime:box' })))
  assert.ok(matches({ dispatched: true }, pane({ dispatched: true })))
  assert.ok(!matches({ dispatched: true }, pane()))
  assert.ok(!matches({}, pane()))
  assert.ok(!matches(undefined, pane()))
  // Unknown facts never match a glob, even "*".
  assert.ok(!matches({ paths: ['*'] }, pane({ path: null })))
  assert.ok(glob('a*C', 'abc') && !glob('a.c', 'abc'))
})

test('a listed bot row extends the built-in: extra globs, its controls, its place; enabled false switches it off', () => {
  const rows = [{ id: 'first', match: { titles: ['x'] } }, { id: 'bot', match: { projects: ['bots-*'] }, controls: { statusItem: false } }]
  const list = effectiveCategories(rows)
  assert.deepEqual(list.map((r) => r.id), ['first', 'bot'])
  assert.deepEqual(list[1].match?.titles, BUILTIN_BOT.match?.titles)
  assert.deepEqual(list[1].match?.projects, ['bots-*'])
  const bot = classify(pane({ project: 'bots-nightly' }), rows, DEFAULT_CONTROLS)
  assert.deepEqual([bot.id, bot.controls.queue, bot.controls.statusItem], ['bot', false, false])
  const off = classify(pane({ title: 'structured-agent-session-1' }), [{ id: 'bot', enabled: false }], DEFAULT_CONTROLS)
  assert.equal(off.id, 'other')
})

test('priority breaks ties in jump order after pins and state rank', () => {
  const w = (key: string, since: number, title: string): [string, Waiting] => [key, { paneKey: key, workspaceId: null, terminalId: key, title, state: 'waiting', since }]
  const queue: Queue = new Map([w('a', 1, 'low'), w('b', 2, 'high'), w('c', 3, 'low')])
  const prio = (x: Waiting): number => (x.title === 'high' ? 5 : 0)
  assert.deepEqual(ordered(queue).map((x) => x.paneKey), ['a', 'b', 'c'])
  assert.deepEqual(ordered(queue, new Set(), prio).map((x) => x.paneKey), ['b', 'a', 'c'])
  assert.deepEqual(ordered(queue, new Set(['c']), prio).map((x) => x.paneKey), ['c', 'b', 'a'])
})

test('migration: old auto-form scope becomes blocked then allowed rows', () => {
  assert.deepEqual(migrateAutoFormScope(['PROJ-*'], ['home']), [
    { id: 'blocked', label: 'Blocked (from autoForm.blockWorkspaces)', match: { workspaces: ['home'] }, controls: { autoForm: false } },
    { id: 'auto-form', label: 'Auto-form (from autoForm.workspaces)', match: { workspaces: ['PROJ-*'] }, controls: { autoForm: true } }
  ])
  assert.deepEqual(migrateAutoFormScope([], []), [])
})

test('checkCategory: bad globs are ignored with a problem; bad rows are skipped; controls are checked and clamped', () => {
  const { row, problems } = checkCategory({ id: 'x', match: { titles: ['ok', '', 3], color: [] }, controls: { queue: 'no', priority: 500, notifyAfterMinutes: 0, nope: 1 } }, 'categories[0]')
  assert.deepEqual(row, { id: 'x', match: { titles: ['ok'] }, controls: { priority: 100 } })
  assert.deepEqual(problems, [
    'categories[0].match.titles[1]: empty glob; glob ignored',
    'categories[0].match.titles[2]: expected a string; glob ignored',
    'categories[0].match.color: unknown key',
    'categories[0].controls.queue: expected a boolean',
    'categories[0].controls.priority: 500 is outside -100..100 or not whole; using 100',
    'categories[0].controls.notifyAfterMinutes: expected a number at least 1, or null',
    'categories[0].controls.nope: unknown key'
  ])
  assert.equal(checkCategory({ match: {} }, 'c').row, null)
  assert.equal(checkCategory({ id: 'other' }, 'c').row, null)
  assert.equal(checkCategory('x', 'c').row, null)
})

test('typeLabel: the label, else the id; Bots and Everything else have names; a deleted type keeps its id', () => {
  const rows = [{ id: 'reviews', label: 'Reviews' }, { id: 'plain' }]
  assert.deepEqual(['reviews', 'plain', 'bot', 'other', 'gone'].map((id) => typeLabel(id, rows)), ['Reviews', 'plain', 'Bots', 'Everything else', 'gone'])
})

test('landings: each pane under the draft and now; `was` only when it moves; the fallback is Everything else', () => {
  const panes = [
    { key: 'a', title: 'api-review', facts: pane({ title: 'api-review' }) },
    { key: 'b', title: 'plain', facts: pane({ title: 'plain', workspace: 'misc', workspaceIds: [] }) }
  ]
  const draft = { rows: [{ id: 'reviews', label: 'Reviews', match: { titles: ['*-review'] } }], defaults: DEFAULT_CONTROLS }
  const now = { rows: [], defaults: DEFAULT_CONTROLS }
  assert.deepEqual(landings(panes, draft, now), [
    { key: 'a', title: 'api-review', id: 'reviews', label: 'Reviews', was: { id: 'other', label: 'Everything else' } },
    { key: 'b', title: 'plain', id: 'other', label: 'Everything else' }
  ])
  assert.equal(landings(panes, draft, now, 1).length, 1)
})
