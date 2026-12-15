import { assert, test } from 'orca/testing'

import { DEFAULT_CONFIG, parseConfig, type Config, type SavedTheme } from '../config'
import type { Action } from './actions'
import { initialState, reduce, type Msg, type PanelState } from './state'
import { byLabel, expand, findAll, fire, hasClass, one, press, textOf, type El, type Node } from './testing'
import { PRESETS } from './themes'
import { Panel, type On } from './view'

const LIVE: Config = parseConfig({
  panel: { theme: { accentUsage: 'sparse', dark: { accent: '#ff4f00', muted: '#a1a1a1' }, light: { accent: '#ff4f00', muted: '#6a7282', raise: '#ffede5' } } }
}).config

const dusk: SavedTheme = { name: 'Dusk', accentUsage: 'full', dark: { ...DEFAULT_CONFIG.panel.theme.dark, accent: '#9b7bff' }, light: DEFAULT_CONFIG.panel.theme.light }

const startOf = (config: Config): PanelState =>
  ([{ type: 'config', config }, { type: 'view', view: 'settings' }, { type: 'toggle-group', id: 'theme' }] as Msg[]).reduce(reduce, initialState(0))

/** Draws the panel, lets `run` press things, and answers what was sent, done and copied, plus the state after the sent messages. */
const step = (state: PanelState, run: (tree: Node[]) => void = () => undefined) => {
  const sent: Msg[] = []
  const acts: Action[] = []
  const copied: string[] = []
  const on: On = { msg: (m) => void sent.push(m), act: (a) => void acts.push(a), hover: () => undefined, copy: (t) => void copied.push(t) }
  const tree = expand(Panel({ state, on }))
  run(tree)
  return { tree, sent, acts, copied, next: sent.reduce(reduce, state) }
}

const card = (tree: Node[], name: string): El => one(tree, byLabel(`Theme ${name}`), `card ${name}`)
const bar = (tree: Node[]): El => one(tree, (el) => el.props['data-theme-bar'] !== undefined, 'save bar')
const btn = (tree: Node[], label: string): El => one(tree, byLabel(label), label)

test('the live pre-upgrade look opens as Ember in use, nothing to apply, Apply off', () => {
  const { tree } = step(startOf(LIVE))
  assert.ok(textOf(tree).includes('In use: Ember'))
  assert.ok(hasClass('is-on')(card(tree, 'Ember')))
  assert.ok(textOf(card(tree, 'Ember')).includes('in use'))
  assert.ok(textOf(bar(tree)).includes('Nothing to apply'))
  assert.equal(btn(tree, 'Apply theme').props.disabled, true)
  assert.equal(one(tree, (el) => el.props['data-theme-key'] === 'accent').props['data-theme-key'], 'accent')
  assert.equal(one(tree, byLabel('Accent')).props.value, '#ff4f00')
})

test('a theme matching no preset shows as Custom (not saved)', () => {
  const custom = { ...LIVE, panel: { ...LIVE.panel, theme: { ...LIVE.panel.theme, dark: { ...LIVE.panel.theme.dark, accent: '#e8650f' } } } }
  const { tree } = step(startOf(custom))
  assert.ok(textOf(tree).includes('In use: Custom (not saved)'))
  assert.equal(findAll(tree, hasClass('na-preset-dot')).length, 0)
})

test('picking a preset only drafts it; Apply sends one patch with the theme and its name', () => {
  const picked = step(startOf(LIVE), (tree) => press(card(tree, 'Default'))).next
  assert.equal(picked.config, LIVE)
  const { tree, acts } = step(picked, (t) => press(btn(t, 'Apply theme')))
  assert.ok(textOf(bar(tree)).includes('changes not applied'))
  const def = PRESETS[0] as SavedTheme
  assert.deepEqual(acts, [{ kind: 'config', patch: { panel: { theme: { accentUsage: 'sparse', dark: def.dark, light: def.light }, themeName: 'Default' } }, field: 'theme' }])
})

test('typing a color changes the preview at once; a bad one errors under its row and blocks Apply', () => {
  const typed = step(startOf(LIVE), (tree) => fire(one(tree, byLabel('Accent')), 'onInput', { currentTarget: { value: '#00ff00' } })).next
  const preview = one(step(typed).tree, hasClass('na-tpreview'))
  assert.ok(String(preview.props.style).includes('--p-accent:#00ff00'))
  const bad = step(typed, (tree) => fire(one(tree, byLabel('Accent')), 'onInput', { currentTarget: { value: '#00ff0' } })).next
  const { tree } = step(bad)
  const row = one(tree, (el) => el.props['data-theme-key'] === 'accent')
  assert.ok(hasClass('is-error')(row))
  assert.ok(textOf(row).includes('Use #rgb or #rrggbb'))
  assert.equal(btn(tree, 'Apply theme').props.disabled, true)
  assert.ok(String(one(tree, hasClass('na-tpreview')).props.style).includes('--p-accent:#00ff00'))
})

test('Discard drops the draft and the editor shows the applied theme again', () => {
  const typed = step(startOf(LIVE), (tree) => fire(one(tree, byLabel('Accent')), 'onInput', { currentTarget: { value: '#00ff00' } })).next
  const { sent, next } = step(typed, (tree) => press(btn(tree, 'Discard theme changes')))
  assert.deepEqual(sent, [{ type: 'theme-ui', ui: null }])
  assert.equal(one(step(next).tree, byLabel('Accent')).props.value, '#ff4f00')
})

test('the Light tab edits light colors; Advanced greys opens the seven greys', () => {
  const light = step(startOf(LIVE), (tree) => press(one(tree, (el) => el.props.role === 'radio' && textOf(el) === 'Light'))).next
  const opened = step(light, (tree) => press(one(tree, (el) => hasClass('na-adv')(el) && textOf(el).includes('Advanced greys')))).next
  const { tree } = step(opened)
  assert.ok(textOf(tree).includes('Advanced greys (2 of 7 set)'))
  assert.equal(one(tree, byLabel('Hover')).props.value, '#ffede5')
  assert.equal(findAll(tree, (el) => el.props['data-theme-key'] !== undefined).length, 8)
})

test('Save as asks for a name, refuses a preset name, then writes panel.themes', () => {
  const asking = step(startOf(LIVE), (tree) => press(btn(tree, 'Save theme as'))).next
  const preset = step(asking, (tree) => fire(btn(tree, 'Theme name'), 'onInput', { currentTarget: { value: 'Ember' } })).next
  assert.ok(textOf(step(preset).tree).includes('is a built-in preset'))
  assert.equal(btn(step(preset).tree, 'Save theme').props.disabled, true)
  const named = step(asking, (tree) => fire(btn(tree, 'Theme name'), 'onInput', { currentTarget: { value: 'Night' } })).next
  const { acts, next } = step(named, (tree) => press(btn(tree, 'Save theme')))
  assert.deepEqual(acts, [
    { kind: 'config', patch: { panel: { themes: [{ name: 'Night', accentUsage: 'sparse', dark: { accent: '#ff4f00', muted: '#a1a1a1' }, light: { accent: '#ff4f00', muted: '#6a7282', raise: '#ffede5' } }] } }, field: 'theme:saved' }
  ])
  assert.equal(next.themeUi?.base, 'Night')
  assert.equal(next.themeUi?.saveAs, null)
})

test('saved themes show in the strip; Delete asks first, then writes the list without it', () => {
  const config = { ...LIVE, panel: { ...LIVE.panel, themes: [dusk] } }
  const picked = step(startOf(config), (tree) => press(card(tree, 'Dusk'))).next
  assert.ok(textOf(card(step(picked).tree, 'Dusk')).includes('saved'))
  const asking = step(picked, (tree) => press(btn(tree, 'Delete Dusk'))).next
  const { acts, next } = step(asking, (tree) => press(btn(tree, 'Yes, delete Dusk')))
  assert.deepEqual(acts, [{ kind: 'config', patch: { panel: { themes: [] } }, field: 'theme:saved' }])
  assert.equal(next.themeUi?.base, null)
  assert.equal(findAll(step(startOf(LIVE)).tree, byLabel('Delete Ember')).length, 0)
})

test('Copy JSON copies the draft; Import checks the paste and loads it into the draft', () => {
  const { copied } = step(startOf(LIVE), (tree) => press(btn(tree, 'Copy theme JSON')))
  assert.equal(JSON.parse(copied[0] ?? '').name, 'Ember')
  const open = step(startOf(LIVE), (tree) => press(btn(tree, 'Import a theme'))).next
  const bad = step(open, (tree) => fire(btn(tree, 'Theme JSON'), 'onInput', { currentTarget: { value: '{ "dark": { "accent": "red" } }' } })).next
  assert.ok(textOf(step(bad).tree).includes('theme.dark.accent: expected'))
  assert.equal(btn(step(bad).tree, 'Load imported theme').props.disabled, true)
  const good = step(open, (tree) => fire(btn(tree, 'Theme JSON'), 'onInput', { currentTarget: { value: copied[0]?.replace('Ember', 'Mine').replace('#ff4f00', '#123456') } })).next
  assert.ok(textOf(step(good).tree).includes('Looks valid'))
  const loaded = step(good, (tree) => press(btn(tree, 'Load imported theme'))).next
  assert.equal(loaded.themeUi?.theme.dark.accent, '#123456')
  assert.equal(loaded.themeUi?.importing, null)
  assert.equal(step(loaded, (tree) => press(btn(tree, 'Save theme as'))).next.themeUi?.saveAs, 'Mine')
})

test('the whole-panel switch turns on in the draft; Apply and Saved results show in the bar', () => {
  const whole = step(startOf(LIVE), (tree) => press(btn(tree, 'Preview on the whole panel'))).next
  assert.equal(whole.themeUi?.whole, true)
  const applied = reduce(whole, { type: 'field-saved', id: 'theme' })
  assert.ok(textOf(bar(step(applied).tree)).includes('Applied'))
  const refused = reduce(whole, { type: 'field-error', id: 'theme:saved', message: 'config.set refused: nope' })
  assert.ok(textOf(bar(step(refused).tree)).includes('config.set refused: nope'))
})

test('Back with unapplied changes asks first; Keep editing stays, Discard leaves and drops the draft', () => {
  const clean = step(startOf(LIVE), (tree) => press(btn(tree, 'Back to the queue')))
  assert.deepEqual(clean.sent, [{ type: 'view', view: 'queue' }])
  const typed = step(startOf(LIVE), (tree) => fire(one(tree, byLabel('Accent')), 'onInput', { currentTarget: { value: '#00ff00' } })).next
  const asking = step(typed, (tree) => press(btn(tree, 'Back to the queue'))).next
  assert.equal(asking.view, 'settings')
  assert.ok(textOf(step(asking).tree).includes('Theme changes are not applied'))
  const kept = step(asking, (tree) => press(one(tree, (el) => el.tag === 'button' && textOf(el) === 'Keep editing'))).next
  assert.equal(kept.themeUi?.leaving, false)
  const gone = step(asking, (tree) => press(btn(tree, 'Discard and leave'))).next
  assert.equal(gone.view, 'queue')
  assert.equal(gone.themeUi, null)
})

test('search finds the theme section by its colors', () => {
  const searched = reduce(startOf(LIVE), { type: 'search', text: 'accent' })
  assert.ok(findAll(step(searched).tree, (el) => el.props['data-group'] === 'theme').length === 1)
})
