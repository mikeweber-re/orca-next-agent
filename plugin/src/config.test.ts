import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { DEFAULT_CONFIG, defaultConfigText, parseConfig, parseConfigText } from './config'
import { findPluginDir } from './config-files'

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
  assert.deepEqual(config, { ...DEFAULT_CONFIG, statusBar: { needsYou: true, autoJump: false } })
})

test('wrong types, bad union values and unknown keys are reported and keep the default', () => {
  const { config, problems } = parseConfig({
    version: 2,
    statusBar: { needsYou: 'no', autoJump: false, extra: 1 },
    panel: 'off',
    colour: 'red'
  })
  assert.deepEqual(config, { ...DEFAULT_CONFIG, statusBar: { needsYou: true, autoJump: false } })
  assert.deepEqual(problems, [
    'colour: unknown key',
    'version: expected one of 1, got 2',
    'statusBar.extra: unknown key',
    'statusBar.needsYou: expected a boolean, got string',
    'panel: expected an object, got string'
  ])
})

test('a file that is not an object or not JSON keeps every default', () => {
  assert.deepEqual(parseConfig([1]), { config: DEFAULT_CONFIG, problems: ['config: expected an object, got array'] })
  assert.deepEqual(parseConfig(null).config, DEFAULT_CONFIG)
  const broken = parseConfigText('{ "panel": ')
  assert.deepEqual(broken.config, DEFAULT_CONFIG)
  assert.equal(broken.problems.length, 1)
  assert.ok(broken.problems[0].startsWith('config.json is not valid JSON'))
})

test('the plugin folder is found from __dirname, __filename or import.meta.url, else null', () => {
  const isPlugin = (d: string): boolean => d === '/p'
  assert.equal(findPluginDir({ dirname: '/p/src' }, isPlugin), '/p')
  assert.equal(findPluginDir({ filename: '/p/src/worker.ts' }, isPlugin), '/p')
  assert.equal(findPluginDir({ metaUrl: 'file:///p/src/worker.ts' }, isPlugin), '/p')
  assert.equal(findPluginDir({ metaUrl: 'orca-plugin://x/worker.ts' }, isPlugin), null)
  assert.equal(findPluginDir({}, isPlugin), null)
})
