import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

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
  assert.deepEqual(c.autoJump, { idleQuietSeconds: 20, idleCooldownSeconds: 60, debounceMs: 1500, cooldownMs: 3000, staleMinutes: 10 })
  assert.equal(c.categoryDefaults.autoForm, false)
  assert.equal(c.panel.theme.accentUsage, 'sparse')
})

test('new knobs: ranges clamp with a problem; bad hours, colors and categories keep the default', () => {
  const { config, problems } = parseConfig({
    autoJump: { idleQuietSeconds: 1, staleMinutes: 9999 },
    jump: { duplicatePressMs: -5 },
    autoForm: { perWorkspaceHour: 3.6, activeHours: { from: '9', to: '17:00' } },
    notify: { quietHours: { from: '22:00', to: '07:00' } },
    panel: { theme: { dark: { accent: 'red; } body { x', bg: '#0a0a0a' } } },
    categories: [{ id: 'a', match: { titles: [''] } }, { id: 'a' }]
  })
  assert.deepEqual([config.autoJump.idleQuietSeconds, config.autoJump.staleMinutes, config.jump.duplicatePressMs, config.autoForm.perWorkspaceHour], [5, 240, 0, 4])
  assert.equal(config.autoForm.activeHours, null)
  assert.deepEqual(config.notify.quietHours, { from: '22:00', to: '07:00' })
  assert.deepEqual([config.panel.theme.dark.accent, config.panel.theme.dark.bg], [null, '#0a0a0a'])
  assert.deepEqual(config.categories, [{ id: 'a', match: { titles: [] } }])
  assert.deepEqual(problems, [
    'panel.theme.dark.accent: expected "#rgb" or "#rrggbb", or null, got "red; } body { x"',
    'autoForm.perWorkspaceHour: 3.6 is outside 0..100 or not whole; using 4',
    'autoForm.activeHours: from: expected "HH:MM" (00:00 to 23:59), got "9"',
    'autoJump.idleQuietSeconds: 1 is outside 5..600 or not whole; using 5',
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
