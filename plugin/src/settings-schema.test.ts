import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { DEFAULT_CONFIG, intRanges } from './config'
import { CAPABILITY_GATES, defaultAt, permissionsView, SCHEMA_FIELDS } from './settings-schema'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
  capabilities: { kind: string }[]
  contributes: { settings: { key: string; default: unknown }[] }
}

test('every schema default is the real default (config.json or the manifest), so defaults keep old behavior', () => {
  for (const field of SCHEMA_FIELDS) {
    if (field.kind === 'rule') continue
    if (field.source.kind === 'orca') {
      const key = field.source.key
      assert.deepEqual(manifest.contributes.settings.find((s) => s.key === key)?.default, field.default, field.id)
    } else assert.deepEqual(defaultAt(field.source.path), field.default, field.id)
  }
})

test('every int field has the range config.ts clamps to', () => {
  const ranges = intRanges()
  for (const field of SCHEMA_FIELDS) {
    if (field.kind !== 'int' && field.kind !== 'intOrNull') continue
    const path = field.source.kind === 'config' ? field.source.path.join('.') : ''
    assert.deepEqual(ranges.get(path), { min: field.min, max: field.max }, field.id)
  }
})

test('read-only rules are never settable; ids are unique; every field has a label and help', () => {
  const ids = SCHEMA_FIELDS.map((f) => f.id)
  assert.equal(new Set(ids).size, ids.length)
  SCHEMA_FIELDS.forEach((f) => assert.ok(f.label && f.help, f.id))
  SCHEMA_FIELDS.filter((f) => f.kind === 'rule').forEach((f) => assert.equal(f.readOnly, true, f.id))
  const agents = SCHEMA_FIELDS.find((f) => f.id === 'autoForm.agents')
  assert.ok(agents?.kind === 'enumList' && agents.options.includes('claude') && agents.warning?.includes('Only Claude'))
})

test('the permissions view covers exactly the manifest capabilities (plus hooks) and reads each gate', () => {
  assert.deepEqual(
    CAPABILITY_GATES.map((c) => c.capability).filter((c) => c !== 'hooks').sort(),
    manifest.capabilities.map((c) => c.kind).sort()
  )
  const { rows } = permissionsView({ ...DEFAULT_CONFIG, allowTerminalSend: false }, { autoForm: true, pauseAll: true })
  const send = rows.find((r) => r.capability === 'terminal:send')
  assert.deepEqual(send?.gates.find((g) => g.key === 'config:allowTerminalSend'), { key: 'config:allowTerminalSend', on: false })
  assert.deepEqual(send?.gates.find((g) => g.key === 'orca:autoForm'), { key: 'orca:autoForm', on: true })
  assert.deepEqual(send?.gates.find((g) => g.key === '!orca:pauseAll'), { key: '!orca:pauseAll', on: false })
  assert.deepEqual(rows.find((r) => r.capability === 'agent:launch')?.gates, [{ key: 'config:resume.enabled', on: true }])
})
