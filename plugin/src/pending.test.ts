import { assert, test } from 'orca/testing'

import { finishCall, formatToolCall, forgetTerminal, MAX_SUMMARY, rememberCall, type PendingCalls } from './pending'

test('Bash shows its command on one line, Edit and Write their path', () => {
  assert.equal(formatToolCall('Bash', { command: 'git push --force' }), 'Bash `git push --force`')
  assert.equal(formatToolCall('Bash', { command: 'cd x &&\n  make\ttest', description: 'd' }), 'Bash `cd x && make test`')
  assert.equal(formatToolCall('Edit', { file_path: '/repo/src/a.ts', old_string: 'a', new_string: 'b' }), 'Edit /repo/src/a.ts')
  assert.equal(formatToolCall('Write', { file_path: '/repo/b.md', content: 'x' }), 'Write /repo/b.md')
})

test('other tools, and inputs missing the usual field, show the name and the start of the JSON', () => {
  assert.equal(formatToolCall('Grep', { pattern: 'todo' }), 'Grep {"pattern":"todo"}')
  assert.equal(formatToolCall('Bash', { cmd: 'ls' }), 'Bash {"cmd":"ls"}')
  assert.equal(formatToolCall('Edit', 'raw'), 'Edit "raw"')
  assert.equal(formatToolCall('shell', ['ls', '-la']), 'shell ["ls","-la"]')
  assert.equal(formatToolCall('TodoRead', {}), 'TodoRead')
  assert.equal(formatToolCall('TodoRead', null), 'TodoRead')
})

test('every summary is capped and ends in an ellipsis when cut', () => {
  const long = formatToolCall('Bash', { command: 'x'.repeat(300) })
  assert.equal(long.length, MAX_SUMMARY)
  assert.ok(long.startsWith('Bash `xxx') && long.endsWith('…`'))
  const json = formatToolCall('WebFetch', { url: `https://e.com/${'a'.repeat(300)}` })
  assert.equal(json.length, MAX_SUMMARY)
  assert.ok(json.endsWith('…'))
  assert.equal(formatToolCall('Write', { file_path: `/${'d/'.repeat(100)}` }, 20).length, 20)
})

test('calls are kept per terminal; after clears only the same call id, and calls without a terminal are ignored', () => {
  const call = { terminalId: 't1', tool: 'Bash', input: { command: 'ls' }, callId: 'c1' }
  const calls = rememberCall(new Map(), call)
  assert.deepEqual([...calls], [['t1', { summary: 'Bash `ls`', callId: 'c1' }]])
  assert.equal(rememberCall(calls, { tool: 'Bash', input: {} }), calls)
  assert.equal(finishCall(calls, { ...call, callId: 'c2' }), calls)
  assert.equal(finishCall(calls, { ...call, terminalId: 't2' }), calls)
  assert.equal(finishCall(calls, call).size, 0)
  // Without a call id on either side, the terminal decides.
  assert.equal(finishCall(calls, { terminalId: 't1', tool: 'Bash', input: {} }).size, 0)
  assert.equal(finishCall(rememberCall(new Map(), { ...call, callId: undefined }), call).size, 0)
  const empty: PendingCalls = new Map()
  assert.equal(forgetTerminal(empty, 't1'), empty)
  assert.equal(forgetTerminal(calls, 't1').size, 0)
})
