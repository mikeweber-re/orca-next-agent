import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG } from '../config'
import { keyHints } from '../keys'
import type { Action } from './actions'
import { runAction, type Bridge } from './actions'
import { ORCA_KEYS, parseInput, patchAt, SETTING_GROUPS, SHORTCUTS_FIELD, valueOf, type SettingField } from './settings'
import { SHORTCUTS_PATH } from './settings-view'
import { initialState, reduce, type Msg } from './state'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf } from './testing'
import { Panel, type On } from './view'

const manifest = JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')) as {
  contributes: { settings: { key: string }[] }
}

const draw = (msgs: readonly Msg[]) => {
  const state = msgs.reduce(reduce, initialState(0))
  const sent: Msg[] = []
  const acts: Action[] = []
  const copied: string[] = []
  const on: On = { msg: (m) => void sent.push(m), act: (a) => void acts.push(a), hover: () => undefined, copy: (t) => void copied.push(t) }
  return { tree: expand(Panel({ state, on })), sent, acts, copied }
}
const settings: Msg = { type: 'view', view: 'settings' }
const allFields: readonly SettingField[] = [...SETTING_GROUPS.flatMap((g) => g.fields), SHORTCUTS_FIELD]

test('every Orca setting the manifest declares has a field, and no field names one it does not', () => {
  assert.deepEqual([...ORCA_KEYS].sort(), manifest.contributes.settings.map((s) => s.key).sort())
})

test('every config.json field points at a real option of the matching kind', () => {
  allFields.forEach((field) => {
    if (field.source.kind !== 'config') return
    const raw = field.source.path.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], DEFAULT_CONFIG)
    const kind = field.control === 'bool' ? 'boolean' : field.control === 'number' ? 'number' : field.control === 'select' ? 'string' : 'object'
    assert.equal(typeof raw, kind, field.id)
  })
})

test('valueOf reads Orca settings and config.json; parseInput checks numbers, options and lists', () => {
  const af = allFields.find((f) => f.id === 'af.workspaces') as SettingField
  const delay = allFields.find((f) => f.id === 'af.delay') as SettingField
  const lines = allFields.find((f) => f.id === 'preview.lines') as SettingField
  const group = allFields.find((f) => f.id === 'panel.groupBy') as SettingField
  const auto = allFields.find((f) => f.id === 'autoNext') as SettingField
  assert.deepEqual(valueOf(af, DEFAULT_CONFIG, {}), ['REN-*'])
  assert.equal(valueOf(delay, DEFAULT_CONFIG, {}), 5)
  assert.equal(valueOf(auto, DEFAULT_CONFIG, {}), false)
  assert.equal(valueOf(auto, DEFAULT_CONFIG, { autoNext: true }), true)
  assert.deepEqual(parseInput(af, ' REN-*, office ,, '), ['REN-*', 'office'])
  assert.equal(parseInput(delay, '0'), 0)
  assert.equal(parseInput(delay, '-1'), null)
  assert.equal(parseInput(delay, ''), null)
  assert.equal(parseInput(lines, '61'), null)
  assert.equal(parseInput(lines, '2.5'), null)
  assert.equal(parseInput(lines, '20'), 20)
  assert.equal(parseInput(group, 'project'), 'project')
  assert.equal(parseInput(group, 'nope'), null)
  assert.deepEqual(patchAt(['autoForm', 'log', 'enabled'], false), { autoForm: { log: { enabled: false } } })
})

test('the gear opens settings; every group starts closed; Back returns to the queue', () => {
  const queue = draw([{ type: 'line', line: { rows: [], snoozed: [] } }])
  press(one(queue.tree, byLabel('Settings')))
  assert.deepEqual(queue.sent, [{ type: 'view', view: 'settings' }])
  const view = draw([settings])
  const heads = findAll(view.tree, hasClass('na-fold-head'))
  assert.deepEqual(heads.map((h) => [textOf(h), h.props['aria-expanded']]), [
    ['Jumping', 'false'], ['Auto-form', 'false'], ['Notifications', 'false'], ['Panel', 'false'], ['Status bar', 'false'], ['Shortcuts', 'false'], ['Files', 'false']
  ])
  assert.equal(findAll(view.tree, hasClass('na-field')).length, 0)
  press(one(view.tree, byLabel('Back to the queue')))
  assert.deepEqual(view.sent, [{ type: 'view', view: 'queue' }])
  const reopened = [settings, { type: 'toggle-group', id: 'panel' }, { type: 'view', view: 'queue' }, settings] as Msg[]
  assert.deepEqual(reopened.reduce(reduce, initialState(0)).groups, [])
})

test('a turned-off panel still has the gear, so it can be turned back on', () => {
  const off = draw([{ type: 'config', config: { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, enabled: false } } }])
  assert.equal(findAll(off.tree, byLabel('Settings')).length, 1)
})

test('switches write Orca settings or config.json; numbers, lists and selects write parsed values; bad input says why', () => {
  const open = (id: string): Msg => ({ type: 'toggle-group', id })
  const { tree, acts, sent } = draw([settings, { type: 'settings', values: { autoNext: true, autoForm: false } }, open('jumping'), open('autoForm'), open('panel'), open('statusBar')])
  const auto = one(tree, byLabel('Auto jump'))
  assert.equal(auto.props['aria-checked'], 'true')
  press(auto)
  press(one(tree, (el) => el.props['aria-label'] === 'Auto-form' && el.props.role === 'switch'))
  press(one(tree, byLabel('Working')))
  fire(one(tree, byLabel('Delay (min)')), 'onChange', { currentTarget: { value: '2' } })
  fire(one(tree, byLabel('Workspaces')), 'onChange', { currentTarget: { value: 'REN-*, PROJ-*' } })
  fire(one(tree, byLabel('Group by')), 'onChange', { currentTarget: { value: 'none' } })
  fire(one(tree, byLabel('Preview lines')), 'onChange', { currentTarget: { value: '99' } })
  assert.deepEqual(acts, [
    { kind: 'setting', key: 'autoNext', value: false },
    { kind: 'setting', key: 'autoForm', value: true },
    { kind: 'config', patch: { statusBar: { working: false } } },
    { kind: 'config', patch: { autoForm: { delayMinutes: 2 } } },
    { kind: 'config', patch: { autoForm: { workspaces: ['REN-*', 'PROJ-*'] } } },
    { kind: 'config', patch: { panel: { groupBy: 'none' } } }
  ])
  assert.deepEqual(sent.at(-1), { type: 'note', note: 'Preview lines: needs a whole number, 1 to 60' })
  const rows = findAll(tree, hasClass('na-field'))
  assert.ok(rows.length > 20)
  rows.forEach((row) => assert.ok(findAll(row, hasClass('na-field-label')).length === 1))
})

test('Shortcuts: each key in use (none when cleared), the on switch, and where to change them', () => {
  const keys = { ...keyHints('mac'), toggleAutoForm: null }
  const { tree } = draw([settings, { type: 'keys', keys }, { type: 'toggle-group', id: 'shortcuts' }])
  const text = textOf(tree)
  assert.ok(text.includes('Jump to next Cmd+Shift+U'))
  assert.ok(text.includes('Auto jump Cmd+Shift+Alt+U'))
  assert.ok(text.includes('Auto-form none'))
  assert.ok(text.includes(`Change keys in ${SHORTCUTS_PATH}`))
  assert.equal(findAll(tree, byLabel('Shortcuts on')).length, 1)
})

test('Files: Open asks the worker; a refused path shows with Copy', async () => {
  const { tree, acts } = draw([settings, { type: 'toggle-group', id: 'files' }])
  press(one(tree, byLabel('Open config.json')))
  press(one(tree, byLabel('Open Auto-form log')))
  assert.deepEqual(acts, [{ kind: 'open-file', file: 'config' }, { kind: 'open-file', file: 'autoFormLog' }])
  const refused = { ok: false, path: '/home/me/.orca-next-agent/config.json', message: 'Orca did not open it (not_permitted)' }
  const bridge = { request: async () => refused, setSetting: async () => undefined } as unknown as Bridge
  const msgs = await runAction({ kind: 'open-file', file: 'config' }, bridge)
  assert.deepEqual(msgs, [{ type: 'file', file: { path: refused.path, message: refused.message } }])
  const shown = draw([settings, { type: 'toggle-group', id: 'files' }, ...msgs])
  assert.equal(one(shown.tree, byLabel('File path')).props.value, refused.path)
  press(one(shown.tree, byLabel('Copy path')))
  assert.deepEqual(shown.copied, [refused.path])
  const opened = await runAction({ kind: 'open-file', file: 'config' }, { request: async () => ({ ...refused, ok: true }), setSetting: async () => undefined } as unknown as Bridge)
  assert.deepEqual(opened, [{ type: 'file', file: null }, { type: 'note', note: null }])
})
