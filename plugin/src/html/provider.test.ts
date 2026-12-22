import { assert, test } from 'orca/testing'
import { providerMark } from './provider'
import { byLabel, expand, findAll, hasClass, one, textOf } from './testing'

test('known providers get a drawn mark with their name; others their first letter; none known, nothing', () => {
  for (const [agent, name] of [['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity'], ['gemini', 'Gemini']] as const) {
    const mark = one(expand(providerMark(agent)), byLabel(name))
    assert.ok(hasClass(`na-prov--${agent}`)(mark))
    assert.equal(mark.props.title, name)
    assert.equal(findAll(mark, (el) => el.tag === 'path').length, 1)
  }
  assert.equal(textOf(one(expand(providerMark('opencode')), byLabel('opencode'))), 'O')
  assert.equal(textOf(one(expand(providerMark('constructor')), byLabel('constructor'))), 'C')
  assert.equal(providerMark(undefined), null)
})
