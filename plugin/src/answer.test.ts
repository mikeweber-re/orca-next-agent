import { assert, test } from 'orca/testing'

import { answerTarget } from './answer'
import type { Queue, Waiting } from './queue'

const pane = (extra: Partial<Waiting>): Waiting => ({ paneKey: 'p', workspaceId: 'w', terminalId: 'term_a', title: 'A', state: 'blocked', since: 1, ...extra })

test('answers go only to a local pane with a terminal that is still in line', () => {
  const queue: Queue = new Map([
    ['term_a', pane({})],
    ['p2', pane({ paneKey: 'p2', terminalId: undefined, title: undefined })],
    ['runtime:e|t:l', pane({ title: 'far', terminalId: undefined, remote: { hostId: 'runtime:e', worktreeId: 'wt', tabId: 't', leafId: 'l' } })]
  ])
  assert.deepEqual(answerTarget(queue, 'term_a'), { ok: true, terminalId: 'term_a', label: 'A' })
  assert.deepEqual(answerTarget(queue, 'gone'), { ok: false, message: 'That agent no longer needs you' })
  assert.deepEqual(answerTarget(queue, 'runtime:e|t:l'), { ok: false, message: 'far is on a paired host; jump to it to answer' })
  assert.deepEqual(answerTarget(queue, 'p2'), { ok: false, message: 'Orca named no terminal for p2; jump to it to answer' })
})
