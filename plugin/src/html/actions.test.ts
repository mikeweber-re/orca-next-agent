import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG } from '../config'
import { before, runAction, type Action, type Bridge } from './actions'

type Call = readonly [string, unknown]

const fake = (answers: Readonly<Record<string, unknown>>) => {
  const calls: Call[] = []
  const bridge = {
    request: async (name: string, input?: unknown) => {
      calls.push([name, input])
      const answer = answers[name]
      if (answer instanceof Error) throw answer
      return answer
    },
    setSetting: async (key: string, value: boolean) => void calls.push([`setting:${key}`, value])
  } as unknown as Bridge
  return { bridge, calls }
}

test('jumps and next: a jump that worked clears the note; anything else shows', async () => {
  const { bridge, calls } = fake({ 'queue.next': { message: 'Jumped to alpha' }, 'queue.jump': { message: 'alpha is gone' }, 'panes.jump': { message: 'Jumped to coder' } })
  assert.deepEqual(await runAction({ kind: 'next' }, bridge), [{ type: 'note', note: null }])
  assert.deepEqual(await runAction({ kind: 'jump-line', key: 'a' }, bridge), [{ type: 'note', note: 'alpha is gone' }])
  assert.deepEqual(await runAction({ kind: 'jump-pane', key: 'w' }, bridge), [{ type: 'note', note: null }])
  assert.deepEqual(calls, [['queue.next', undefined], ['queue.jump', { key: 'a' }], ['panes.jump', { key: 'w' }]])
})

test('enter: asks the worker; a press that worked clears the note, a refusal shows', async () => {
  const worked = fake({ 'enter.send': { ok: true, message: 'Pressed Enter in api' } })
  assert.deepEqual(await runAction({ kind: 'enter', shown: 't1' }, worked.bridge), [{ type: 'note', note: null }])
  assert.deepEqual(worked.calls, [['enter.send', { shown: 't1' }]])
  const refused = fake({ 'enter.send': { ok: false, message: 'api is gone (its terminal closed)' } })
  assert.deepEqual(await runAction({ kind: 'enter', shown: null }, refused.bridge), [{ type: 'note', note: 'api is gone (its terminal closed)' }])
})

test('answers and replies type into the pane; Approve and replies say how; an empty reply sends nothing', async () => {
  const { bridge, calls } = fake({ 'queue.answer': { ok: true, message: 'Sent' } })
  await runAction({ kind: 'answer', key: 'a', answer: { text: '1', enter: false }, as: 'approved' }, bridge)
  await runAction({ kind: 'answer', key: 'a', answer: { text: '2', enter: false } }, bridge)
  await runAction({ kind: 'reply', key: 'a', text: 'go on', as: 'replied' }, bridge)
  assert.deepEqual(await runAction({ kind: 'reply', key: 'a', text: '   ' }, bridge), [])
  assert.deepEqual(calls, [
    ['queue.answer', { key: 'a', text: '1', enter: false, as: 'approved' }],
    ['queue.answer', { key: 'a', text: '2', enter: false }],
    ['queue.answer', { key: 'a', text: 'go on', enter: true, as: 'replied' }]
  ])
  assert.deepEqual(before({ kind: 'reply', key: 'a', text: 'go on' }), [{ type: 'draft', key: 'a', text: '' }])
  assert.deepEqual(before({ kind: 'reply', key: 'a', text: ' ' }), [])
  assert.deepEqual(before({ kind: 'next' }), [])
})

test('Approve names its call; Take recommended asks queue.take; a refusal shows', async () => {
  const { bridge, calls } = fake({ 'queue.answer': { ok: true, message: 'Sent' }, 'queue.take': { ok: false, message: 'it no longer waits' } })
  await runAction({ kind: 'answer', key: 'a', answer: { text: '1', enter: false }, as: 'approved', callId: 'c1' }, bridge)
  assert.deepEqual(await runAction({ kind: 'take', key: 'a', callId: 'c2' }, bridge), [{ type: 'note', note: 'it no longer waits' }])
  assert.deepEqual(calls, [
    ['queue.answer', { key: 'a', text: '1', enter: false, as: 'approved', callId: 'c1' }],
    ['queue.take', { key: 'a', callId: 'c2' }]
  ])
})

test('holds, refresh, resume and dismiss reach the worker', async () => {
  const stalled = [{ key: 's', title: 'x', lostAt: 0, resumable: true }]
  const { bridge, calls } = fake({
    'queue.hold': { ok: false, message: 'Not in line' },
    'preview.refresh': { ok: true },
    'stalled.resume': { message: 'Resumed alpha' },
    'stalled.dismiss': { stalled }
  })
  assert.deepEqual(await runAction({ kind: 'hold', key: 'a', action: 'pin' }, bridge), [{ type: 'note', note: 'Not in line' }])
  assert.deepEqual(await runAction({ kind: 'refresh', key: 'a' }, bridge), [])
  assert.deepEqual(await runAction({ kind: 'resume', key: 's' }, bridge), [{ type: 'note', note: null }])
  assert.deepEqual(await runAction({ kind: 'dismiss-stalled', key: 's' }, bridge), [{ type: 'stalled', stalled }])
  assert.deepEqual(calls.map(([name]) => name), ['queue.hold', 'preview.refresh', 'stalled.resume', 'stalled.dismiss'])
})

test('Group by saves through the worker; a bad value sends nothing; a refusal shows', async () => {
  const ok = fake({ 'config.set': { ok: true, config: DEFAULT_CONFIG } })
  assert.deepEqual(await runAction({ kind: 'group-by', value: 'project' }, ok.bridge), [{ type: 'config', config: DEFAULT_CONFIG }, { type: 'note', note: null }])
  assert.deepEqual(ok.calls, [['config.set', { patch: { panel: { groupBy: 'project' } } }]])
  assert.deepEqual(await runAction({ kind: 'group-by', value: 'nope' }, ok.bridge), [])
  const bad = fake({ 'config.set': { ok: false, message: 'config.json is not valid JSON' } })
  assert.deepEqual(await runAction({ kind: 'group-by', value: 'none' }, bad.bridge), [{ type: 'note', note: 'config.json is not valid JSON' }])
})

test('the Auto switch writes the autoNext setting', async () => {
  const { bridge, calls } = fake({})
  assert.deepEqual(await runAction({ kind: 'auto', on: true }, bridge), [{ type: 'auto', on: true }])
  assert.deepEqual(calls, [['setting:autoNext', true]])
})

test('a worker that does not answer shows as a note', async () => {
  const { bridge } = fake({ 'queue.next': new Error('timeout') })
  const action: Action = { kind: 'next' }
  assert.deepEqual(await runAction(action, bridge), [{ type: 'note', note: 'The worker did not answer (timeout)' }])
})
