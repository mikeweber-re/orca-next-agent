import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { notAllowed } from './autoform'
import { DEFAULT_CONFIG, defaultConfigText, parseConfig, parseConfigText, patchConfigText, unsetConfigText } from './config'

/** Drops `//` and `/* *\/` comments outside strings: enough JSONC for the example file. */
const stripComments = (text: string): string =>
  text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, str: string | undefined) => str ?? '')

test('config.example.jsonc documents exactly the defaults', () => {
  const text = readFileSync(new URL('../.orca-next-agent/config.example.jsonc', import.meta.url), 'utf8')
  assert.deepEqual(parseConfig(JSON.parse(stripComments(text))), { config: DEFAULT_CONFIG, problems: [] })
  assert.deepEqual(JSON.parse(stripComments(text)), DEFAULT_CONFIG)
})

test('an empty object, and the generated file, give the defaults with no problems', () => {
  assert.deepEqual(parseConfig({}), { config: DEFAULT_CONFIG, problems: [] })
  assert.deepEqual(parseConfigText(defaultConfigText()), { config: DEFAULT_CONFIG, problems: [] })
})

test('a partial file overrides only the keys it has', () => {
  const { config, problems } = parseConfig({ statusBar: { autoJump: false } })
  assert.deepEqual(problems, [])
  assert.deepEqual(config, { ...DEFAULT_CONFIG, statusBar: { needsYou: true, autoJump: false, working: true, idle: true } })
})

test('wrong types, bad union values and unknown keys are reported and keep the default', () => {
  const { config, problems } = parseConfig({
    version: 2,
    statusBar: { needsYou: 'no', autoJump: false, extra: 1 },
    panel: 'off',
    colour: 'red'
  })
  assert.deepEqual(config, { ...DEFAULT_CONFIG, statusBar: { needsYou: true, autoJump: false, working: true, idle: true } })
  assert.deepEqual(problems, [
    'colour: unknown key',
    'version: expected one of 1, got 2',
    'statusBar.extra: unknown key',
    'statusBar.needsYou: expected a boolean, got string',
    'panel: expected an object, got string'
  ])
})

test('preview.lines is rounded and clamped to 1..60; a non-number keeps the default', () => {
  assert.deepEqual(parseConfig({ preview: { lines: 30 } }), { config: { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, lines: 30 } }, problems: [] })
  const high = parseConfig({ preview: { lines: 500 } })
  assert.equal(high.config.preview.lines, 60)
  assert.deepEqual(high.problems, ['preview.lines: 500 is outside 1..60 or not whole; using 60'])
  assert.equal(parseConfig({ preview: { lines: 0 } }).config.preview.lines, 1)
  assert.equal(parseConfig({ preview: { lines: 7.6 } }).config.preview.lines, 8)
  const text = parseConfig({ preview: { enabled: false, lines: 'many' } })
  assert.deepEqual(text.config.preview, { ...DEFAULT_CONFIG.preview, enabled: false })
  assert.deepEqual(text.problems, ['preview.lines: expected a number, got string'])
})

test('a file that is not an object or not JSON keeps every default', () => {
  assert.deepEqual(parseConfig([1]), { config: DEFAULT_CONFIG, problems: ['config: expected an object, got array'] })
  assert.deepEqual(parseConfig(null).config, DEFAULT_CONFIG)
  const broken = parseConfigText('{ "panel": ')
  assert.deepEqual(broken.config, DEFAULT_CONFIG)
  assert.equal(broken.problems.length, 1)
  assert.ok(broken.problems[0].startsWith('config.json is not valid JSON'))
})

test('notify.afterMinutes takes a number of at least 1; anything else keeps 10', () => {
  assert.equal(parseConfig({ notify: { afterMinutes: 2.5 } }).config.notify.afterMinutes, 2.5)
  assert.deepEqual(parseConfig({ notify: { afterMinutes: 0 } }), {
    config: DEFAULT_CONFIG,
    problems: ['notify.afterMinutes: expected at least 1, got 0']
  })
  assert.deepEqual(parseConfig({ notify: { afterMinutes: '5' } }).problems, ['notify.afterMinutes: expected a number, got string'])
})

test('snooze.minutes takes a number of at least 1', () => {
  assert.deepEqual(parseConfig({ snooze: { minutes: 2.5 } }).config.snooze, { enabled: true, minutes: 2.5 })
  const bad = parseConfig({ snooze: { minutes: 0 }, pin: { enabled: 'yes' } })
  assert.deepEqual(bad.config, DEFAULT_CONFIG)
  assert.deepEqual(bad.problems, ['snooze.minutes: expected at least 1, got 0', 'pin.enabled: expected a boolean, got string'])
  assert.equal(parseConfig({ snooze: { minutes: '5' } }).problems[0], 'snooze.minutes: expected a number, got string')
})

test('stats.days takes a number of at least 1', () => {
  assert.deepEqual(parseConfig({ stats: { days: 30 } }).config.stats, { enabled: true, days: 30 })
  const { config, problems } = parseConfig({ stats: { days: 0, enabled: false } })
  assert.deepEqual(config.stats, { enabled: false, days: 7 })
  assert.deepEqual(problems, ['stats.days: expected at least 1, got 0'])
})

test('patchConfigText writes the patch and keeps the rest of the file, unknown keys too', () => {
  const file = JSON.stringify({ statusBar: { needsYou: false }, panel: { enabled: true }, note: 'mine' })
  const result = patchConfigText(file, { panel: { groupBy: 'project' } })
  assert.ok(result.ok)
  assert.deepEqual(JSON.parse(result.ok ? result.text : ''), { statusBar: { needsYou: false }, panel: { enabled: true, groupBy: 'project' }, note: 'mine' })
  const fresh = patchConfigText(null, { panel: { groupBy: 'none' } })
  assert.deepEqual(parseConfigText(fresh.ok ? fresh.text : '').config, { ...DEFAULT_CONFIG, panel: { ...DEFAULT_CONFIG.panel, groupBy: 'none' } })
})

test('patchConfigText refuses a bad value and leaves a broken file alone', () => {
  const bad = patchConfigText('{}', { panel: { groupBy: 'host' as never } })
  assert.deepEqual(bad, { ok: false, message: 'config.set refused: panel.groupBy: expected one of "none", "workspace", "project", got "host"' })
  assert.equal(patchConfigText('{ nope', { panel: { groupBy: 'none' } }).ok, false)
  assert.equal(patchConfigText('[1]', { panel: { groupBy: 'none' } }).ok, false)
})

test('unsetConfigText removes one key so its default applies, drops emptied parents, and refuses unknown paths', () => {
  const file = JSON.stringify({ autoJump: { debounceMs: 2000, cooldownMs: 10 }, jump: { duplicatePressMs: 100 }, note: 'mine' })
  const one = unsetConfigText(file, ['autoJump', 'debounceMs'])
  assert.deepEqual(JSON.parse(one.ok ? one.text : ''), { autoJump: { cooldownMs: 10 }, jump: { duplicatePressMs: 100 }, note: 'mine' })
  const emptied = unsetConfigText(file, ['jump', 'duplicatePressMs'])
  assert.deepEqual(JSON.parse(emptied.ok ? emptied.text : ''), { autoJump: { debounceMs: 2000, cooldownMs: 10 }, note: 'mine' })
  const missing = unsetConfigText(file, ['notify', 'quietHours'])
  assert.deepEqual(JSON.parse(missing.ok ? missing.text : ''), JSON.parse(file))
  assert.deepEqual(parseConfigText(one.ok ? one.text : '').config.autoJump.debounceMs, DEFAULT_CONFIG.autoJump.debounceMs)
  assert.deepEqual(unsetConfigText(file, ['autoJump', 'nope']), { ok: false, message: 'config.unset refused: autoJump.nope is not a config key' })
  assert.equal(unsetConfigText(file, ['version']).ok, false)
  assert.equal(unsetConfigText(file, []).ok, false)
  assert.equal(unsetConfigText('{ nope', ['autoJump', 'debounceMs']).ok, false)
  assert.equal(unsetConfigText('[1]', ['autoJump', 'debounceMs']).ok, false)
  const fresh = unsetConfigText(null, ['autoJump', 'debounceMs'])
  assert.equal(fresh.ok && fresh.text, defaultConfigText())
})

test('answers.buttons keeps the default list when it is not an array or an item is bad', () => {
  const custom = [{ label: 'Go', text: 'go', enter: true }]
  assert.deepEqual(parseConfig({ answers: { buttons: custom } }).config.answers.buttons, custom)
  const notArray = parseConfig({ answers: { buttons: 'yes' } })
  assert.deepEqual(notArray.config.answers.buttons, DEFAULT_CONFIG.answers.buttons)
  assert.deepEqual(notArray.problems, ['answers.buttons: expected an array, got string'])
  const badItem = parseConfig({ answers: { buttons: [...custom, { label: '', text: 'x', enter: false }] } })
  assert.deepEqual(badItem.config.answers.buttons, DEFAULT_CONFIG.answers.buttons)
  assert.deepEqual(badItem.problems, ['answers.buttons[1]: expected { label: non-empty string, text: string, enter: boolean }'])
})

test('rules are off with no rules by default; bad rules and invalid regexes are reported and skipped', () => {
  assert.deepEqual(DEFAULT_CONFIG.rules, { enabled: false, list: [] })
  const good = { action: 'deny', tool: 'Bash', match: 'git push --force', reason: 'no' }
  const { config, problems } = parseConfig({
    rules: { enabled: true, list: [good, { action: 'approve', tool: 'Bash', match: '(' }, { action: 'allow', tool: 'Bash' }, 'x'] }
  })
  assert.deepEqual(config.rules, { enabled: true, list: [good] })
  assert.equal(problems.length, 3)
  assert.ok(problems[0].startsWith('rules.list[1]: match: not a valid regular expression'))
  assert.ok(problems[0].endsWith('; rule skipped'))
  assert.deepEqual(problems.slice(1), [
    'rules.list[2]: action: expected "approve" or "deny", got "allow"; rule skipped',
    'rules.list[3]: expected an object; rule skipped'
  ])
  assert.deepEqual(parseConfig({ rules: { list: {} } }).problems, ['rules.list: expected an array, got object'])
  assert.equal(patchConfigText('{}', { rules: { list: [{ action: 'deny', tool: 'Bash', match: '[' }] } }).ok, false)
})

test('new knobs: defaults keep old behavior', () => {
  const c = DEFAULT_CONFIG
  assert.deepEqual(
    [c.allowTerminalSend, c.autoForm.dryRun, c.autoForm.activeHours, c.autoForm.perWorkspaceHour, c.notify.quietHours, c.categories, c.jump.duplicatePressMs],
    [true, false, null, null, null, [], 400]
  )
  assert.deepEqual(c.autoJump, { debounceMs: 1500, cooldownMs: 3000, staleMinutes: 10 })
  assert.equal(c.categoryDefaults.autoForm, false)
  assert.equal(c.panel.theme.accentUsage, 'sparse')
})

test('a file with retired keys loads quietly: every other setting and session type stays', () => {
  const { config, problems } = parseConfig({
    ...DEFAULT_CONFIG,
    autoJump: { idleQuietSeconds: 45, idleCooldownSeconds: 90, debounceMs: 2000, cooldownMs: 5000, staleMinutes: 20 },
    feed: { ...DEFAULT_CONFIG.feed, defaultTab: 'line', historySize: 12 },
    snooze: { enabled: true, minutes: 7 },
    categories: [
      { id: 'reviews', match: { titles: ['*-review'] }, controls: { autoJump: false, idlePickup: false, priority: 3 } },
      { id: 'quiet', match: { workspaces: ['home'] }, controls: { idlePickup: false } }
    ],
    categoryDefaults: { ...DEFAULT_CONFIG.categoryDefaults, idlePickup: true, autoForm: true }
  })
  assert.deepEqual(problems, [])
  assert.deepEqual(config, {
    ...DEFAULT_CONFIG,
    autoJump: { debounceMs: 2000, cooldownMs: 5000, staleMinutes: 20 },
    feed: { ...DEFAULT_CONFIG.feed, historySize: 12 },
    snooze: { enabled: true, minutes: 7 },
    categories: [
      { id: 'reviews', match: { titles: ['*-review'] }, controls: { autoJump: false, priority: 3 } },
      { id: 'quiet', match: { workspaces: ['home'] } }
    ],
    categoryDefaults: { ...DEFAULT_CONFIG.categoryDefaults, autoForm: true }
  })
  // Retired names count only where they were: elsewhere, and for typos beside them, the key is still reported.
  assert.deepEqual(parseConfig({ idleQuietSeconds: 5, autoJump: { idleQuiet: 5 } }).problems, ['idleQuietSeconds: unknown key', 'autoJump.idleQuiet: unknown key'])
})

test('new knobs: ranges clamp with a problem; bad hours, colors and categories keep the default', () => {
  const { config, problems } = parseConfig({
    autoJump: { debounceMs: 1, staleMinutes: 9999 },
    jump: { duplicatePressMs: -5 },
    autoForm: { perWorkspaceHour: 3.6, activeHours: { from: '9', to: '17:00' } },
    notify: { quietHours: { from: '22:00', to: '07:00' } },
    panel: { theme: { dark: { accent: 'red; } body { x', bg: '#0a0a0a' } } },
    categories: [{ id: 'a', match: { titles: [''] } }, { id: 'a' }]
  })
  assert.deepEqual([config.autoJump.debounceMs, config.autoJump.staleMinutes, config.jump.duplicatePressMs, config.autoForm.perWorkspaceHour], [200, 240, 0, 4])
  assert.equal(config.autoForm.activeHours, null)
  assert.deepEqual(config.notify.quietHours, { from: '22:00', to: '07:00' })
  assert.deepEqual([config.panel.theme.dark.accent, config.panel.theme.dark.bg], [null, '#0a0a0a'])
  assert.deepEqual(config.categories, [{ id: 'a', match: { titles: [] } }])
  assert.deepEqual(problems, [
    'panel.theme.dark.accent: expected "#rgb" or "#rrggbb", or null, got "red; } body { x"',
    'autoForm.perWorkspaceHour: 3.6 is outside 0..100 or not whole; using 4',
    'autoForm.activeHours: from: expected "HH:MM" (00:00 to 23:59), got "9"',
    'autoJump.debounceMs: 1 is outside 200..10000 or not whole; using 200',
    'autoJump.staleMinutes: 9999 is outside 1..240 or not whole; using 240',
    'jump.duplicatePressMs: -5 is outside 0..2000 or not whole; using 0',
    'categories[0].match.titles[0]: empty glob; glob ignored',
    'categories: id "a" is listed twice; the first wins'
  ])
})

test('migration: old autoForm.workspaces/blockWorkspaces become categories once, with a note; ignored next to categories', () => {
  const old = parseConfig({ autoForm: { workspaces: ['PROJ-*'], blockWorkspaces: ['home'], perHour: 3 } })
  assert.deepEqual(old.config.categories.map((c) => c.id), ['blocked', 'auto-form'])
  assert.equal(old.config.autoForm.perHour, 3)
  assert.deepEqual(old.problems, ['autoForm.workspaces/blockWorkspaces: read as 2 category row(s) (blocked, auto-form); move them into categories'])
  const both = parseConfig({ autoForm: { workspaces: ['PROJ-*'] }, categories: [] })
  assert.deepEqual(both.config.categories, [])
  assert.deepEqual(both.problems, ['autoForm.workspaces/blockWorkspaces: ignored, categories is set (move them into a category)'])
})

// --- Saved themes (panel.themes, panel.themeName) ---

const LIVE_EMBER = {
  panel: {
    enabled: true,
    groupBy: 'workspace',
    theme: { accentUsage: 'sparse', dark: { accent: '#ff4f00', muted: '#a1a1a1' }, light: { accent: '#ff4f00', muted: '#6a7282', raise: '#ffede5' } }
  }
}

test('a file from before saved themes (partial panel.theme, no themes keys) parses clean and keeps its colors', () => {
  const { config, problems } = parseConfig(LIVE_EMBER)
  assert.deepEqual(problems, [])
  assert.deepEqual(config.panel.themes, [])
  assert.equal(config.panel.themeName, null)
  assert.equal(config.panel.theme.dark.accent, '#ff4f00')
  assert.equal(config.panel.theme.light.raise, '#ffede5')
  assert.equal(config.panel.theme.dark.bg, null)
})

test('saved themes: partial colors fill with null; bad ones are skipped one problem each; a repeated name keeps the first', () => {
  const { config, problems } = parseConfig({
    panel: {
      themes: [
        { name: 'Dusk', dark: { accent: '#9b7bff' } },
        { name: 'dusk', accentUsage: 'full' },
        { name: '', dark: {} },
        { name: 'Bad', dark: { accent: 'red' } },
        { name: 'Odd', glow: true },
        'x'
      ],
      themeName: 'Dusk'
    }
  })
  assert.deepEqual(config.panel.themes.map((t) => t.name), ['Dusk'])
  assert.deepEqual(config.panel.themes[0], { name: 'Dusk', accentUsage: 'sparse', dark: { ...DEFAULT_CONFIG.panel.theme.dark, accent: '#9b7bff' }, light: DEFAULT_CONFIG.panel.theme.light })
  assert.equal(config.panel.themeName, 'Dusk')
  assert.deepEqual(problems, [
    'panel.themes[2].name: the name is empty',
    'panel.themes[3].dark.accent: expected "#rgb" or "#rrggbb", or null, got "red"',
    'panel.themes[4].glow: unknown key (use name, accentUsage, dark, light)',
    'panel.themes[5]: expected an object like { "name": ..., "dark": { "accent": "#ff4f00" } }',
    'panel.themes: "dusk" is listed twice; the first wins'
  ])
})

test('saved themes: names are 1 to 40 characters and at most 30 themes are kept', () => {
  const long = parseConfig({ panel: { themes: [{ name: 'x'.repeat(41) }], themeName: 'y'.repeat(41) } })
  assert.deepEqual(long.config.panel.themes, [])
  assert.equal(long.config.panel.themeName, null)
  assert.equal(long.problems.length, 2)
  const many = parseConfig({ panel: { themes: Array.from({ length: 31 }, (_, i) => ({ name: `T${i}` })) } })
  assert.equal(many.config.panel.themes.length, 30)
  assert.deepEqual(many.problems, ['panel.themes: more than 30 themes; the rest are skipped'])
})

test('config.set refuses a bad saved theme and writes a good one, leaving the rest of the file', () => {
  assert.equal(patchConfigText('{}', { panel: { themes: [{ name: 'A', accentUsage: 'sparse', dark: { accent: 'nope' } }] } } as never).ok, false)
  const ok = patchConfigText(JSON.stringify(LIVE_EMBER), { panel: { themes: [{ name: 'A', accentUsage: 'full' }], themeName: 'A' } } as never)
  assert.ok(ok.ok)
  const written = JSON.parse(ok.ok ? ok.text : '')
  assert.deepEqual(written.panel.theme, LIVE_EMBER.panel.theme)
  assert.deepEqual(written.panel.themes, [{ name: 'A', accentUsage: 'full' }])
})

test('panel.buttons: empty by default; good entries kept in order and canonical; bad ones left out with a problem each', () => {
  assert.deepEqual(DEFAULT_CONFIG.panel.buttons, [])
  const { config, problems } = parseConfig({
    panel: {
      buttons: [
        { label: 'Stop', type: 'key', value: 'ctrl+c' },
        { label: 'Bad', type: 'key', value: 'Cmd+C' },
        { label: 'Ship', type: 'skill', value: '/ship ' },
        { label: 'Go', type: 'prompt', value: 'keep going', color: '#0a0' }
      ]
    }
  })
  assert.deepEqual(config.panel.buttons, [
    { label: 'Stop', type: 'key', value: 'Ctrl+C', enter: false },
    { label: 'Ship', type: 'skill', value: '/ship ', enter: false },
    { label: 'Go', type: 'prompt', value: 'keep going', enter: true, color: '#0a0' }
  ])
  assert.equal(problems.length, 1)
  assert.match(problems[0] as string, /panel\.buttons\[1\]\.value: Cmd\+C/)
  const wrong = parseConfig({ panel: { buttons: 'Esc' } })
  assert.deepEqual(wrong.config.panel.buttons, [])
  assert.match(wrong.problems[0] as string, /panel\.buttons: expected an array/)
})

test('panel.buttons: a patch with a bad button is refused; a good one is written', () => {
  const bad = patchConfigText('{}', { panel: { buttons: [{ label: 'X', type: 'key', value: 'Cmd+Q' }] } })
  assert.equal(bad.ok, false)
  const good = patchConfigText('{}', { panel: { buttons: [{ label: 'Esc', type: 'key', value: 'Esc', enter: false }] } })
  assert.ok(good.ok)
})

test('panel.show: all on by default; each key on its own; a wrong type keeps the default', () => {
  assert.deepEqual(DEFAULT_CONFIG.panel.show, { enter: true, arrows: true, buttons: true, target: true, ticker: true })
  assert.deepEqual(parseConfig({ panel: { show: { enter: false } } }).config.panel.show, { enter: false, arrows: true, buttons: true, target: true, ticker: true })
  const bad = parseConfig({ panel: { show: { arrows: 'no' } } })
  assert.equal(bad.config.panel.show.arrows, true)
  assert.equal(bad.problems.length, 1)
})

test('autoForm.allow: bad rules are skipped with a problem; a list that is all bad allows nothing, never everything', () => {
  const some = parseConfig({ autoForm: { allow: [{ header: 'Resume' }, { header: '' }, { header: 'x', tpye: 'y' }] } })
  assert.deepEqual(some.config.autoForm.allow, [{ header: 'Resume' }])
  assert.equal(some.problems.length, 2)
  for (const allow of ['Resume', [{ heder: 'Resume' }]]) {
    const none = parseConfig({ autoForm: { allow } })
    assert.equal(none.problems.length, 1)
    assert.ok(notAllowed([{ question: 'q', header: 'Resume', options: [] }], none.config.autoForm.allow, 'office') !== null)
  }
})

test('autoForm.denySessions: a bad list denies every session, never none', () => {
  assert.deepEqual(parseConfig({ autoForm: { denySessions: ['solo'] } }).config.autoForm.denySessions, ['solo'])
  assert.deepEqual(parseConfig({}).config.autoForm.denySessions, [])
  for (const denySessions of ['solo', ['solo', 3], ['solo', ' '], null]) {
    const { config } = parseConfig({ autoForm: { denySessions } })
    assert.deepEqual(config.autoForm.denySessions, ['*'], JSON.stringify(denySessions))
  }
})
