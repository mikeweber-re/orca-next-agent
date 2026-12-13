import { assert, mockHost, mount, test } from 'orca/testing'

import * as panel from './panel'
import type { PanelRow } from './protocol'

const row = (key: string, extra: Partial<PanelRow> = {}): PanelRow => ({ key, title: key, state: 'waiting', since: 1, ...extra })

test('lists the line, jumps on a press, follows posts, and flips auto jump', async () => {
  const jumped: string[] = []
  const host = mockHost({
    settings: { autoNext: false },
    requests: {
      'queue.get': { rows: [row('a'), row('b', { host: 'runtime:ffdell' })] },
      'queue.jump': ({ key }) => {
        jumped.push(key)
        return { message: key === 'b' ? 'b is on a paired host and Orca did not move to it (gone)' : `Jumped to ${key} (waiting)` }
      },
      'queue.next': { message: 'Jumped to a (waiting)' }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '2 need you' }))
  assert.equal(view.find({ testId: 'b' })?.props.description, 'waiting on runtime:ffdell')

  await view.press({ testId: 'a' })
  await view.press({ testId: 'b' })
  assert.deepEqual(jumped, ['a', 'b'])
  // A jump that did not work says why.
  assert.ok(view.find({ text: 'b is on a paired host and Orca did not move to it (gone)' }))

  await view.press({ text: 'Jump to next' })
  assert.equal(view.find({ text: 'b is on a paired host and Orca did not move to it (gone)' }), null)

  await view.post('queue.changed', { rows: [] })
  assert.ok(view.find({ text: 'No agent needs you' }))

  await view.toggle({ label: 'Auto jump after you answer' })
  assert.equal(host.data().settings.autoNext, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
