import { assert, test } from 'orca/testing'

import { checkTheme, DEFAULT_CONFIG, parseConfig, patchConfigText, type Config, type SavedTheme } from '../config'
import {
  activeName,
  applyPatch,
  changeCount,
  checkSaveName,
  deletePatch,
  exportJson,
  isDirty,
  loadImport,
  parseImport,
  pick,
  PRESETS,
  previewVars,
  savePatch,
  setColor,
  shownTheme,
  startUi
} from './themes'

/** The live look from before 0.9.7: a partial panel.theme and no themes keys. */
const LIVE = parseConfig({
  panel: { theme: { accentUsage: 'sparse', dark: { accent: '#ff4f00', muted: '#a1a1a1' }, light: { accent: '#ff4f00', muted: '#6a7282', raise: '#ffede5' } } }
}).config

const withPanel = (panel: Partial<Config['panel']>, base: Config = DEFAULT_CONFIG): Config => ({ ...base, panel: { ...base.panel, ...panel } })

const dusk: SavedTheme = { name: 'Dusk', accentUsage: 'full', dark: { ...DEFAULT_CONFIG.panel.theme.dark, accent: '#9b7bff' }, light: DEFAULT_CONFIG.panel.theme.light }

test('every preset passes the config checks and Apply of each is a patch config.set takes', () => {
  assert.deepEqual(PRESETS.map((p) => p.name), ['Default', 'Follow Orca', 'Ember'])
  PRESETS.forEach((p) => {
    assert.deepEqual(checkTheme(JSON.parse(exportJson(p.name, p)), 'x', true).problems, [], p.name)
    assert.ok(patchConfigText('{}', applyPatch(p, p.name, DEFAULT_CONFIG)).ok, p.name)
  })
})

test('the live pre-upgrade look shows as Ember in use, with nothing to apply', () => {
  assert.equal(activeName(LIVE), 'Ember')
  const ui = startUi(LIVE)
  assert.equal(ui.base, 'Ember')
  assert.equal(isDirty(ui, LIVE), false)
  assert.deepEqual(shownTheme({ view: 'settings', config: LIVE, themeUi: ui }), LIVE.panel.theme)
})

test('a hand-edited theme is Custom; the defaults are Follow Orca; themeName wins only while it still matches', () => {
  const tweaked = withPanel({ theme: { ...LIVE.panel.theme, dark: { ...LIVE.panel.theme.dark, accent: '#e8650f' } } }, LIVE)
  assert.equal(activeName(tweaked), null)
  assert.equal(activeName(DEFAULT_CONFIG), 'Follow Orca')
  const twin: SavedTheme = { ...LIVE.panel.theme, name: 'My ember' }
  assert.equal(activeName(withPanel({ themes: [twin], themeName: 'My ember' }, LIVE)), 'My ember')
  assert.equal(activeName(withPanel({ themes: [twin], themeName: 'Gone' }, LIVE)), 'Ember')
})

test('export then import gives the same theme back, for every preset and a saved one', () => {
  ;[...PRESETS, dusk].forEach((t) => {
    const read = parseImport(exportJson(t.name, t))
    assert.ok(read.ok, t.name)
    if (read.ok) assert.deepEqual(read.theme, { name: t.name, accentUsage: t.accentUsage, dark: t.dark, light: t.light })
  })
  assert.equal(exportJson('Dusk', dusk), '{\n  "name": "Dusk",\n  "accentUsage": "full",\n  "dark": {\n    "accent": "#9b7bff"\n  }\n}')
})

test('import says what is wrong first, or sums up what it read', () => {
  const message = (text: string): string => {
    const r = parseImport(text)
    return r.ok ? r.summary : r.message
  }
  assert.ok(message('').startsWith('Paste a theme'))
  assert.ok(message('{ nope').startsWith('Not JSON:'))
  assert.equal(message('[1]'), 'theme: expected an object like { "name": ..., "dark": { "accent": "#ff4f00" } }')
  assert.equal(message('{ "dark": { "accent": "#12345" } }'), 'theme.dark.accent: expected "#rgb" or "#rrggbb", or null, got "#12345"')
  assert.equal(message('{ "dark": { "glow": "#123" } }'), 'theme.dark.glow: unknown color (use accent, bg, surface, raise, line, lineStrong, text, muted)')
  assert.equal(message('{ "accentUsage": "loud" }'), 'theme.accentUsage: expected "sparse" or "full", got "loud"')
  assert.equal(message('{ "name": "Dusk", "accentUsage": "sparse", "dark": { "accent": "#9b7bff" } }'), 'Looks valid: 1 color, dark only, sparse accent.')
  assert.equal(message('{}'), 'Looks valid: 0 colors, no colors: Orca greys, sparse accent.')
})

test('Save as names: not empty, not a preset, 40 characters at most, 30 themes at most; a saved name is replaced', () => {
  assert.deepEqual(checkSaveName('  ', []), { ok: false, message: 'Give it a name.' })
  assert.deepEqual(checkSaveName('ember', []), { ok: false, message: '"ember" is a built-in preset; pick another name.' })
  assert.deepEqual(checkSaveName('x'.repeat(41), []), { ok: false, message: 'Keep it to 40 characters.' })
  assert.deepEqual(checkSaveName(' dusk ', [dusk]), { ok: true, name: 'dusk', replaces: true })
  const full = Array.from({ length: 30 }, (_, i) => ({ ...dusk, name: `T${i}` }))
  assert.equal(checkSaveName('New', full).ok, false)
  assert.equal(checkSaveName('T3', full).ok, true)
})

test('Save as writes the list with the theme in place or at the end, compact', () => {
  const other = { ...dusk, name: 'Other' }
  assert.deepEqual(savePatch([dusk, other], { ...dusk, accentUsage: 'sparse' }), {
    panel: { themes: [{ name: 'Dusk', accentUsage: 'sparse', dark: { accent: '#9b7bff' } }, { name: 'Other', accentUsage: 'full', dark: { accent: '#9b7bff' } }] }
  })
  const patch = savePatch([], dusk)
  assert.ok(patchConfigText('{}', patch).ok)
})

test('Apply names the theme only while the draft still matches it', () => {
  const ember = PRESETS[2] as SavedTheme
  assert.deepEqual(applyPatch(ember, 'Ember', DEFAULT_CONFIG), { panel: { theme: { accentUsage: 'sparse', dark: ember.dark, light: ember.light }, themeName: 'Ember' } })
  const edited = setColor(pick(startUi(DEFAULT_CONFIG), ember), 'dark', 'accent', '#E8650F')
  assert.equal(edited.theme.dark.accent, '#e8650f')
  assert.equal(applyPatch(edited.theme, edited.base, DEFAULT_CONFIG).panel?.themeName, null)
})

test('Delete drops the theme; one in use keeps its colors and loses its name', () => {
  const config = withPanel({ themes: [dusk, { ...dusk, name: 'Other' }], themeName: 'Dusk' })
  assert.deepEqual(deletePatch(config, 'dusk'), { panel: { themes: [{ name: 'Other', accentUsage: 'full', dark: { accent: '#9b7bff' } }], themeName: null } })
  assert.deepEqual(deletePatch(config, 'Other'), { panel: { themes: [{ name: 'Dusk', accentUsage: 'full', dark: { accent: '#9b7bff' } }] } })
})

test('color boxes: a color goes into the draft, empty means built-in, anything else waits with its reason', () => {
  const ui = startUi(LIVE)
  const bad = setColor(ui, 'dark', 'muted', '#a1a1g1')
  assert.deepEqual(bad.edits['dark.muted'], { raw: '#a1a1g1', error: 'Use #rgb or #rrggbb, like #a1a1a1, or leave it empty for built-in.' })
  assert.equal(bad.theme.dark.muted, '#a1a1a1')
  const fixed = setColor(bad, 'dark', 'muted', '#888')
  assert.deepEqual(fixed.edits, {})
  assert.equal(fixed.theme.dark.muted, '#888')
  assert.equal(setColor(ui, 'light', 'raise', '').theme.light.raise, null)
  assert.equal(changeCount(fixed.theme, LIVE.panel.theme), 1)
  assert.equal(isDirty(fixed, LIVE), true)
})

test('an import loads into the draft only, with its name offered for Save as', () => {
  const read = parseImport('{ "name": "Dusk", "dark": { "accent": "#9b7bff" } }')
  assert.ok(read.ok)
  if (!read.ok) return
  const ui = loadImport({ ...startUi(LIVE), importing: 'x' }, read.theme)
  assert.equal(ui.base, null)
  assert.equal(ui.suggest, 'Dusk')
  assert.equal(ui.importing, null)
  assert.equal(ui.theme.dark.accent, '#9b7bff')
})

test('the whole-panel preview paints the draft only in the gear with the switch on', () => {
  const draft = { ...pick(startUi(LIVE), PRESETS[0] as SavedTheme), whole: true }
  assert.deepEqual(shownTheme({ view: 'settings', config: LIVE, themeUi: draft }), draft.theme)
  assert.deepEqual(shownTheme({ view: 'queue', config: LIVE, themeUi: draft }), LIVE.panel.theme)
  assert.deepEqual(shownTheme({ view: 'settings', config: LIVE, themeUi: { ...draft, whole: false } }), LIVE.panel.theme)
})

test('preview variables: the draft colors, built-in ones where it has none', () => {
  const vars = previewVars(LIVE.panel.theme, 'light')
  assert.ok(vars.includes('--p-accent:#ff4f00'))
  assert.ok(vars.includes('--p-raise:#ffede5'))
  assert.ok(vars.includes('--p-bg:#ffffff'))
  assert.ok(previewVars(DEFAULT_CONFIG.panel.theme, 'dark').includes('--p-accent:#7c5cff'))
})
