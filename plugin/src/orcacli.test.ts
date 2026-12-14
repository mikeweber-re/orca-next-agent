import { assert, test } from 'orca/testing'

import { nodeOrcaCli, refused, sendArgs } from './orcacli'

test('orca terminal send args: an array, raw text without --enter, --enter for the message', () => {
  assert.deepEqual(sendArgs('term_1', '\u001b', false), ['terminal', 'send', '--terminal', 'term_1', '--text', '\u001b', '--json'])
  assert.deepEqual(sendArgs('term_1', '[auto-form] a; b "c"', true), ['terminal', 'send', '--terminal', 'term_1', '--text', '[auto-form] a; b "c"', '--enter', '--json'])
  assert.equal(refused('{"result":{"accepted":false}}'), true)
  assert.equal(refused('{"result":{"accepted":true}}'), false)
})

test('a missing orca CLI answers why, and never throws', async () => {
  const cli = nodeOrcaCli(['/nonexistent/orca-cli-for-test'], () => true)
  const result = await cli('term_1', '\u001b', false)
  assert.deepEqual(result, { ok: false, error: 'orca CLI not found (/nonexistent/orca-cli-for-test)' })
})
