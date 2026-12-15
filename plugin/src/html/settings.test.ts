import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { configLeafPaths, DEFAULT_CONFIG, type Config } from '../config'
import { keyHints } from '../keys'
import { FILE_ONLY, ORCA_KEYS, SCHEMA_FIELDS, SETTINGS_SCHEMA } from '../settings-schema'
import type { Action } from './actions'
import { runAction, type Bridge } from './actions'
import { SHORTCUTS_PATH } from './settings-view'
import { initialState, reduce, type Msg } from './state'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf, type El, type Node } from './testing'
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
  return { tree: expand(Panel({ state, on })), sent, acts, copied, state }
}
const settings: Msg = { type: 'view', view: 'settings' }
const open = (id: string): Msg => ({ type: 'toggle-group', id })
const withConfig = (patch: (c: Config) => Config): Msg => ({ type: 'config', config: patch(DEFAULT_CONFIG) })
const row = (tree: Node[], id: string): El => one(tree, (el) => el.props['data-field'] === id, `row ${id}`)
const classes = (el: El): string[] => String(el.props.class ?? '').split(/\s+/)

// --- The schema is the one registry ---

test('every Orca setting the manifest declares has a field, and no field names one it does not', () => {
  assert.deepEqual([...ORCA_KEYS].sort(), manifest.contributes.settings.map((s) => s.key).sort())
})

test('every config.json leaf has a field or is on the file-only list, and nothing is on both', () => {
  const drawn = new Set(SCHEMA_FIELDS.flatMap((f) => (f.source.kind === 'config' && f.kind !== 'rule' ? [f.source.path.join('.')] : [])))
  const missing = configLeafPaths().filter((p) => !drawn.has(p) && !FILE_ONLY.includes(p))
  assert.deepEqual(missing, [])
  assert.deepEqual(FILE_ONLY.filter((p) => drawn.has(p)), [])
  assert.deepEqual(FILE_ONLY.filter((p) => !configLeafPaths().includes(p)), [])
})

test('sections come in the planned order, each with an intro; every dependsOn names an on/off field', () => {
  assert.deepEqual(SETTINGS_SCHEMA.map((g) => g.label), ['Safety', 'Jumping', 'Auto-form', 'Notifications', 'Session types', 'Panel', 'Status bar', 'Theme', 'Shortcuts', 'Files'])
  SETTINGS_SCHEMA.forEach((g) => assert.ok(g.intro.length > 0, g.id))
  SCHEMA_FIELDS.filter((f) => f.dependsOn).forEach((f) => assert.equal(SCHEMA_FIELDS.find((m) => m.id === f.dependsOn)?.kind, 'bool', f.id))
})

test('no office words in labels, help or examples', () => {
  const text = SCHEMA_FIELDS.map((f) => `${f.label} ${f.help} ${f.example ?? ''}`).join(' ')
  assert.ok(!/\b(REN|INC)-\d|\bbeth\b|\bboss\b|\bsusan\b/i.test(text))
})

// --- The view ---

test('the gear opens settings; groups start closed and stay open for the session; Back returns', () => {
  const queue = draw([{ type: 'line', line: { rows: [], snoozed: [] } }])
  press(one(queue.tree, byLabel('Settings')))
  assert.deepEqual(queue.sent, [{ type: 'view', view: 'settings' }])
  const view = draw([settings])
  const heads = findAll(view.tree, hasClass('na-fold-head'))
  assert.deepEqual(heads.map((h) => h.props['aria-expanded']), SETTINGS_SCHEMA.map(() => 'false'))
  assert.ok(textOf(heads[1] as El).startsWith('Jumping 3 + 6 advanced'))
  assert.equal(findAll(view.tree, hasClass('na-field')).length, 0)
  press(one(view.tree, byLabel('Back to the queue')))
  assert.deepEqual(view.sent, [{ type: 'view', view: 'queue' }])
  const reopened = [settings, open('panel'), { type: 'view', view: 'queue' }, settings] as Msg[]
  assert.deepEqual(reopened.reduce(reduce, initialState(0)).groups, ['panel'])
})

test('a turned-off panel still has the gear, so it can be turned back on', () => {
  const off = draw([withConfig((c) => ({ ...c, panel: { ...c.panel, enabled: false } }))])
  assert.equal(findAll(off.tree, byLabel('Settings')).length, 1)
})

test('each row has label, help with the default and range, and the intro shows under the head', () => {
  const { tree } = draw([settings, { type: 'settings', values: { autoNext: true, autoJumpWhenIdle: true } }, open('jumping'), open('jumping:advanced')])
  assert.ok(textOf(tree).includes('When and where Next Agent moves your focus.'))
  const idle = row(tree, 'autoJump.idleQuietSeconds')
  assert.equal(textOf(one(idle, hasClass('na-field-label'))), 'Idle after')
  assert.ok(textOf(one(idle, hasClass('na-field-help'))).includes('Default 20 s, 5 to 600.'))
  assert.equal(textOf(one(idle, hasClass('na-unit'))), 's')
  assert.equal(one(idle, byLabel('Idle after')).props.value, '20')
})

test('switches write Orca settings or config.json, tagged with their row', () => {
  const { tree, acts } = draw([settings, { type: 'settings', values: { autoNext: true } }, open('jumping'), open('statusBar')])
  press(one(tree, byLabel('Auto jump')))
  press(one(tree, byLabel('Working count')))
  assert.deepEqual(acts, [
    { kind: 'setting', key: 'autoNext', value: false, field: 'autoNext' },
    { kind: 'config', patch: { statusBar: { working: false } }, field: 'statusBar.working' }
  ])
})

test('a bad number shows its error under its own row, red, and nothing is written; Escape puts it back', () => {
  const { tree, acts, sent } = draw([settings, open('jumping'), open('jumping:advanced')])
  const box = one(row(tree, 'autoJump.debounceMs'), byLabel('Answer settle'))
  fire(box, 'onInput', { currentTarget: { value: '90' } })
  fire(box, 'onChange', { currentTarget: { value: '90' } })
  assert.deepEqual(acts, [])
  assert.deepEqual(sent.at(-1), { type: 'field-edit', id: 'autoJump.debounceMs', raw: '90', error: 'Needs a whole number, 200 to 10000 ms.' })
  const shown = draw([settings, open('jumping'), open('jumping:advanced'), ...sent])
  const bad = row(shown.tree, 'autoJump.debounceMs')
  assert.ok(classes(bad).includes('is-error'))
  assert.equal(one(bad, byLabel('Answer settle')).props.value, '90')
  assert.ok(textOf(one(bad, hasClass('na-field-err'))).includes('Needs a whole number, 200 to 10000 ms.'))
  assert.equal(findAll(row(shown.tree, 'autoJump.cooldownMs'), hasClass('na-field-err')).length, 0)
  assert.equal(findAll(shown.tree, hasClass('na-note')).length, 0)
  fire(one(bad, byLabel('Answer settle')), 'onKeyDown', { key: 'Escape' })
  assert.deepEqual(shown.sent.at(-1), { type: 'field-clear', id: 'autoJump.debounceMs' })
  const cleared = draw([settings, open('jumping'), open('jumping:advanced'), ...sent, { type: 'field-clear', id: 'autoJump.debounceMs' }])
  assert.equal(one(row(cleared.tree, 'autoJump.debounceMs'), byLabel('Answer settle')).props.value, '1500')
})

test('a good number saves on change; - and + step and save; "Saved" shows until saved-done', () => {
  const { tree, acts } = draw([settings, open('jumping'), open('jumping:advanced')])
  const r = row(tree, 'autoJump.idleQuietSeconds')
  fire(one(r, byLabel('Idle after')), 'onChange', { currentTarget: { value: '45' } })
  fire(one(r, byLabel('Idle after')), 'onChange', { currentTarget: { value: '20' } })
  press(one(r, byLabel('Idle after: more')))
  press(one(r, byLabel('Idle after: less')))
  assert.deepEqual(acts, [
    { kind: 'config', patch: { autoJump: { idleQuietSeconds: 45 } }, field: 'autoJump.idleQuietSeconds' },
    { kind: 'config', patch: { autoJump: { idleQuietSeconds: 21 } }, field: 'autoJump.idleQuietSeconds' },
    { kind: 'config', patch: { autoJump: { idleQuietSeconds: 19 } }, field: 'autoJump.idleQuietSeconds' }
  ])
  const saved = draw([settings, open('jumping'), open('jumping:advanced'), { type: 'field-saved', id: 'autoJump.idleQuietSeconds' }])
  assert.equal(textOf(one(row(saved.tree, 'autoJump.idleQuietSeconds'), hasClass('na-field-ok'))), 'Saved')
  const gone = draw([settings, open('jumping'), open('jumping:advanced'), { type: 'field-saved', id: 'autoJump.idleQuietSeconds' }, { type: 'saved-done', id: 'autoJump.idleQuietSeconds' }])
  assert.equal(findAll(gone.tree, hasClass('na-field-ok')).length, 0)
})

test('reset shows only off the default, marks the row changed, and removes the key (or sets the Orca default)', () => {
  const plain = draw([settings, open('jumping'), open('jumping:advanced')])
  assert.equal(findAll(plain.tree, hasClass('na-reset')).length, 0)
  assert.ok(!classes(row(plain.tree, 'autoJump.debounceMs')).includes('is-changed'))
  const changed = draw([
    settings,
    { type: 'settings', values: { includeDone: true } },
    withConfig((c) => ({ ...c, autoJump: { ...c.autoJump, debounceMs: 2000 } })),
    open('jumping'),
    open('jumping:advanced')
  ])
  const r = row(changed.tree, 'autoJump.debounceMs')
  assert.ok(classes(r).includes('is-changed'))
  press(one(r, byLabel('Reset Answer settle')))
  press(one(changed.tree, byLabel('Reset Count finished turns')))
  assert.deepEqual(changed.acts, [
    { kind: 'unset', path: ['autoJump', 'debounceMs'], field: 'autoJump.debounceMs' },
    { kind: 'setting', key: 'includeDone', value: false, field: 'includeDone' }
  ])
})

test('rows under a master that is off are dimmed, disabled, and say which switch to turn on', () => {
  const off = draw([settings, open('jumping'), open('jumping:advanced')])
  const idle = row(off.tree, 'autoJumpWhenIdle')
  assert.ok(classes(idle).includes('is-off'))
  assert.equal(one(idle, byLabel('Pick up when idle')).props.disabled, true)
  assert.ok(textOf(one(idle, hasClass('na-field-help'))).includes('Off: turn on Auto jump first.'))
  assert.ok(classes(row(off.tree, 'autoJump.idleQuietSeconds')).includes('is-off'))
  assert.ok(!classes(row(off.tree, 'jump.duplicatePressMs')).includes('is-off'))
  const on = draw([settings, { type: 'settings', values: { autoNext: true } }, open('jumping')])
  assert.ok(!classes(row(on.tree, 'autoJumpWhenIdle')).includes('is-off'))
})

test('search filters rows by label, help and key, opens matching sections, and says when nothing matches', () => {
  const hit = draw([settings, { type: 'search', text: 'settle' }])
  assert.deepEqual(findAll(hit.tree, (el) => el.props['data-field'] !== undefined).map((el) => el.props['data-field']), ['autoJump.debounceMs'])
  assert.deepEqual(findAll(hit.tree, hasClass('na-fold-head')).map((h) => h.props['aria-expanded']), ['true'])
  const byKey = draw([settings, { type: 'search', text: 'historySize' }])
  assert.deepEqual(findAll(byKey.tree, (el) => el.props['data-field'] !== undefined).map((el) => el.props['data-field']), ['feed.historySize'], 'by key')
  const none = draw([settings, { type: 'search', text: 'xyzzy' }])
  assert.ok(textOf(none.tree).includes('No setting matches "xyzzy".'), textOf(none.tree))
  fire(one(none.tree, byLabel('Search settings')), 'onInput', { currentTarget: { value: 'idle' } })
  assert.deepEqual(none.sent, [{ type: 'search', text: 'idle' }])
  assert.equal(reduce(reduce(initialState(0), { type: 'search', text: 'x' }), settings).search, '')
})

test('hours: a switch sets a first window or clears it; times save; the read-back says past midnight', () => {
  const { tree, acts } = draw([settings, { type: 'settings', values: { autoForm: true } }, open('autoForm')])
  press(one(tree, byLabel('Active hours: set a window')))
  assert.deepEqual(acts.at(-1), { kind: 'config', patch: { autoForm: { activeHours: { from: '09:00', to: '18:00' } } }, field: 'autoForm.activeHours' })
  const set = draw([settings, { type: 'settings', values: { autoForm: true } }, withConfig((c) => ({ ...c, autoForm: { ...c.autoForm, activeHours: { from: '22:00', to: '07:00' } } })), open('autoForm')])
  const r = row(set.tree, 'autoForm.activeHours')
  assert.ok(textOf(r).includes('22:00 to 07:00 (9 h), runs past midnight.'))
  fire(one(r, byLabel('Active hours: to')), 'onChange', { currentTarget: { value: '06:00' } })
  press(one(r, byLabel('Active hours: set a window')))
  assert.deepEqual(set.acts, [
    { kind: 'config', patch: { autoForm: { activeHours: { from: '22:00', to: '06:00' } } }, field: 'autoForm.activeHours' },
    { kind: 'config', patch: { autoForm: { activeHours: null } }, field: 'autoForm.activeHours' }
  ])
})

test('agents: chosen chips with remove, a pick list of the rest, and the hook warning only for other agents', () => {
  const { tree, acts } = draw([settings, { type: 'settings', values: { autoForm: true } }, open('autoForm')])
  const r = row(tree, 'autoForm.agents')
  assert.equal(findAll(r, hasClass('na-field-warn')).length, 0)
  fire(one(r, byLabel('Add to Agents')), 'onChange', { currentTarget: { value: 'codex' } })
  press(one(r, byLabel('Remove claude')))
  assert.deepEqual(acts, [
    { kind: 'config', patch: { autoForm: { agents: ['claude', 'codex'] } }, field: 'autoForm.agents' },
    { kind: 'config', patch: { autoForm: { agents: [] } }, field: 'autoForm.agents' }
  ])
  const two = draw([settings, { type: 'settings', values: { autoForm: true } }, withConfig((c) => ({ ...c, autoForm: { ...c.autoForm, agents: ['claude', 'codex'] } })), open('autoForm')])
  assert.ok(textOf(row(two.tree, 'autoForm.agents')).includes('Only Claude Code waits on the hook'))
  const options = findAll(one(row(two.tree, 'autoForm.agents'), byLabel('Add to Agents')), (el) => el.tag === 'option').map((o) => o.props.value)
  assert.ok(!options.includes('codex') && !options.includes('claude') && options.includes('gemini'))
})

test('deny words: Enter adds, a pasted list splits, a duplicate is refused under the row, built-ins have no remove', () => {
  const mine = withConfig((c) => ({ ...c, autoForm: { ...c.autoForm, denyWords: [...c.autoForm.denyWords, 'mine'] } }))
  const { tree, acts, sent } = draw([settings, mine, open('autoForm')])
  const r = row(tree, 'autoForm.denyWords')
  const box = one(r, byLabel('Add to Deny words'))
  assert.equal(box.props.placeholder, 'e.g. migrate')
  fire(box, 'onKeyDown', { key: 'Enter', currentTarget: { value: 'migrate' } })
  fire(box, 'onInput', { currentTarget: { value: 'a, b' } })
  fire(box, 'onKeyDown', { key: 'Enter', currentTarget: { value: 'prod' } })
  const words = DEFAULT_CONFIG.autoForm.denyWords
  assert.deepEqual(acts, [
    { kind: 'config', patch: { autoForm: { denyWords: [...words, 'mine', 'migrate'] } }, field: 'autoForm.denyWords' },
    { kind: 'config', patch: { autoForm: { denyWords: [...words, 'mine', 'a', 'b'] } }, field: 'autoForm.denyWords' }
  ])
  assert.deepEqual(sent.at(-1), { type: 'field-edit', id: 'autoForm.denyWords', raw: 'prod', error: '"prod" is already in the list.' })
  assert.equal(findAll(r, byLabel('Remove mine')).length, 1)
  assert.equal(findAll(r, byLabel('Remove merge')).length, 0)
  const shown = draw([settings, mine, open('autoForm'), open('autoForm.denyWords:builtin')])
  assert.equal(findAll(row(shown.tree, 'autoForm.denyWords'), hasClass('is-fixed')).length, words.length)
})

test('intOrNull: "Same as" checked greys the box with the inherited value; unchecking writes it', () => {
  const { tree, acts } = draw([settings, { type: 'settings', values: { autoForm: true } }, open('autoForm')])
  const r = row(tree, 'autoForm.perWorkspaceHour')
  const same = one(r, byLabel('Same as Most per hour'))
  assert.equal(same.props.checked, true)
  assert.equal(one(r, byLabel('Most per hour, one workspace')).props.value, '10')
  assert.equal(one(r, byLabel('Most per hour, one workspace')).props.disabled, true)
  fire(same, 'onChange')
  assert.deepEqual(acts, [{ kind: 'config', patch: { autoForm: { perWorkspaceHour: 10 } }, field: 'autoForm.perWorkspaceHour' }])
})

test('selects of 2 or 3 options are segmented; rules are lock lines; Pause all is a banner, red when on', () => {
  const { tree, acts } = draw([settings, { type: 'settings', values: { pauseAll: true } }, open('panel'), open('autoForm'), open('safety')])
  const seg = one(row(tree, 'panel.groupBy'), (el) => el.props.role === 'radiogroup')
  assert.deepEqual(findAll(seg, (el) => el.props.role === 'radio').map((b) => [textOf(b), b.props['aria-checked']]), [['None', 'false'], ['Workspace', 'true'], ['Project', 'false']])
  press(one(seg, (el) => textOf(el) === 'Project' && el.tag === 'button'))
  assert.deepEqual(acts, [{ kind: 'config', patch: { panel: { groupBy: 'project' } }, field: 'panel.groupBy' }])
  assert.ok(textOf(row(tree, 'autoForm.recommendedOnly')).includes('Fixed on purpose'))
  assert.equal(findAll(row(tree, 'autoForm.recommendedOnly'), (el) => el.tag === 'button' || el.tag === 'input').length, 0)
  const pause = row(tree, 'pauseAll')
  assert.ok(classes(pause).includes('na-field--banner') && classes(pause).includes('is-danger'))
})

test('colors: a hex box with a picker; bad hex errors under the row; empty means built-in', () => {
  const { tree, acts, sent } = draw([settings, open('theme')])
  const r = row(tree, 'panel.theme.dark.accent')
  fire(one(r, byLabel('Dark accent')), 'onChange', { currentTarget: { value: 'red' } })
  fire(one(r, byLabel('Dark accent')), 'onChange', { currentTarget: { value: '#FF4F00' } })
  fire(one(r, byLabel('Dark accent: pick')), 'onChange', { currentTarget: { value: '#00ff00' } })
  assert.deepEqual(sent[0], { type: 'field-edit', id: 'panel.theme.dark.accent', raw: 'red', error: 'Needs "#rgb" or "#rrggbb", or empty for built-in.' })
  assert.deepEqual(acts, [
    { kind: 'config', patch: { panel: { theme: { dark: { accent: '#ff4f00' } } } }, field: 'panel.theme.dark.accent' },
    { kind: 'config', patch: { panel: { theme: { dark: { accent: '#00ff00' } } } }, field: 'panel.theme.dark.accent' }
  ])
  assert.ok(classes(one(r, hasClass('na-swatch'))).includes('is-builtin'))
})

test('a refused write shows under its row; a saved one says Saved; unset asks the worker', async () => {
  const calls: unknown[] = []
  const bridge = (answer: unknown): Bridge =>
    ({ request: async (...args: unknown[]) => (calls.push(args), answer), setSetting: async () => undefined }) as unknown as Bridge
  const refused = await runAction({ kind: 'config', patch: { autoJump: { debounceMs: 2 } }, field: 'autoJump.debounceMs' }, bridge({ ok: false, message: 'config.set refused: nope' }))
  assert.deepEqual(refused, [{ type: 'field-error', id: 'autoJump.debounceMs', message: 'config.set refused: nope' }])
  const ok = await runAction({ kind: 'unset', path: ['autoJump', 'debounceMs'], field: 'autoJump.debounceMs' }, bridge({ ok: true, config: DEFAULT_CONFIG }))
  assert.deepEqual(ok, [{ type: 'config', config: DEFAULT_CONFIG }, { type: 'field-saved', id: 'autoJump.debounceMs' }])
  assert.deepEqual(calls.at(-1), ['config.unset', { path: ['autoJump', 'debounceMs'] }])
  const set = await runAction({ kind: 'setting', key: 'autoNext', value: true, field: 'autoNext' }, bridge(null))
  assert.deepEqual(set, [{ type: 'setting', key: 'autoNext', value: true }, { type: 'field-saved', id: 'autoNext' }])
  const shown = draw([settings, open('jumping'), open('jumping:advanced'), ...refused])
  assert.ok(textOf(one(row(shown.tree, 'autoJump.debounceMs'), hasClass('na-field-err'))).includes('config.set refused: nope'))
})

test('Shortcuts: each key in use (none when cleared), the on switch, and a Copy for where to change them', () => {
  const keys = { ...keyHints('mac'), toggleAutoForm: null }
  const { tree, copied } = draw([settings, { type: 'keys', keys }, open('shortcuts')])
  const text = textOf(tree)
  assert.ok(text.includes('Jump to next Cmd+Shift+U'))
  assert.ok(text.includes('Auto jump Cmd+Shift+Alt+U'))
  assert.ok(text.includes('Auto-form none'))
  assert.ok(text.includes(`Change keys in ${SHORTCUTS_PATH}`))
  assert.equal(findAll(tree, byLabel('Shortcuts on')).length, 1)
  press(one(tree, byLabel('Copy where to change keys')))
  assert.deepEqual(copied, [SHORTCUTS_PATH])
})

test('Files: Open asks the worker; a refused path shows with Copy; rows say what lives only in the file', async () => {
  const { tree, acts } = draw([settings, open('files')])
  assert.ok(textOf(tree).includes('answer buttons, approve and deny rules'))
  press(one(tree, byLabel('Open config.json')))
  press(one(tree, byLabel('Open Auto-form log')))
  assert.deepEqual(acts, [{ kind: 'open-file', file: 'config' }, { kind: 'open-file', file: 'autoFormLog' }])
  const refused = { ok: false, path: '/home/me/.orca-next-agent/config.json', message: 'Orca did not open it (not_permitted)' }
  const bridge = { request: async () => refused, setSetting: async () => undefined } as unknown as Bridge
  const msgs = await runAction({ kind: 'open-file', file: 'config' }, bridge)
  assert.deepEqual(msgs, [{ type: 'file', file: { path: refused.path, message: refused.message } }])
  const shown = draw([settings, open('files'), ...msgs])
  assert.equal(one(shown.tree, byLabel('File path')).props.value, refused.path)
  press(one(shown.tree, byLabel('Copy path')))
  assert.deepEqual(shown.copied, [refused.path])
})

test('Decision log links its file inline; session types offer config.json until the grid lands', () => {
  const { tree, acts } = draw([settings, open('autoForm'), open('categories')])
  press(one(tree, byLabel('Open log (Decision log)')))
  press(one(tree, byLabel('Open config.json (session types)')))
  assert.deepEqual(acts, [{ kind: 'open-file', file: 'autoFormLog' }, { kind: 'open-file', file: 'config' }])
})
