import { assert, mockHost, mount, test } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'
import * as panel from './panel'
import type { PanelRow } from './protocol'

const row = (key: string, extra: Partial<PanelRow> = {}): PanelRow => ({ key, title: key, state: 'waiting', since: 1, ...extra })

test('lists the line, jumps on a press, follows posts, and flips auto jump', async () => {
  const jumped: string[] = []
  const host = mockHost({
    settings: { autoNext: false },
    requests: {
      'queue.get': { rows: [row('a', { pending: 'Bash `git push --force`' }), row('b', { host: 'runtime:ffdell' })], snoozed: [] },
      'queue.jump': ({ key }) => {
        jumped.push(key)
        return { message: key === 'b' ? 'b is on a paired host and Orca did not move to it (gone)' : `Jumped to ${key} (waiting)` }
      },
      'queue.next': { message: 'Jumped to a (waiting)' },
      'config.get': DEFAULT_CONFIG
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '2 need you' }))
  assert.equal(view.find({ testId: 'b' })?.props.description, 'waiting on runtime:ffdell')
  assert.equal(view.find({ testId: 'a' })?.props.description, 'waiting · wants to run: Bash `git push --force`')

  await view.press({ label: 'Jump to a' })
  await view.press({ label: 'Jump to b' })
  assert.deepEqual(jumped, ['a', 'b'])
  // A jump that did not work says why.
  assert.ok(view.find({ text: 'b is on a paired host and Orca did not move to it (gone)' }))

  await view.press({ text: 'Jump to next' })
  assert.equal(view.find({ text: 'b is on a paired host and Orca did not move to it (gone)' }), null)

  await view.post('queue.changed', { rows: [], snoozed: [] })
  assert.ok(view.find({ text: 'No agent needs you' }))

  await view.toggle({ label: 'Auto jump after you answer' })
  assert.equal(host.data().settings.autoNext, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('a panel turned off in config.json shows only that, and comes back when turned on', async () => {
  const off = { ...DEFAULT_CONFIG, panel: { enabled: false } }
  const host = mockHost({ requests: { 'queue.get': { rows: [row('a')], snoozed: [] }, 'config.get': off } })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'EmptyState' })?.props.title, 'Next Agent panel is turned off')
  assert.equal(view.find({ testId: 'a' }), null)
  assert.equal(view.find({ text: 'Jump to next' }), null)

  await view.post('config.changed', DEFAULT_CONFIG)
  assert.equal(view.find({ type: 'EmptyState' }), null)
  assert.ok(view.find({ testId: 'a' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('pin and snooze buttons send holds; snoozed agents show under Snoozed with Unsnooze', async () => {
  const holds: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { pinned: true }), row('b')], snoozed: [{ ...row('c'), until: Date.now() + 300_000 }] },
      'queue.hold': ({ key, action }) => (holds.push(`${action} ${key}`), { ok: true, message: 'done' }),
      'config.get': DEFAULT_CONFIG
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ testId: 'a' })?.props.description, 'pinned, waiting')
  await view.press({ label: 'Unpin a' })
  await view.press({ label: 'Pin b' })
  await view.press({ label: 'Snooze b for 10 min' })
  assert.ok(view.find({ type: 'Collapsible' }))
  assert.equal(view.find({ type: 'Collapsible' })?.props.title, 'Snoozed (1)')
  // Collapsed until opened.
  assert.equal(view.find({ text: 'Unsnooze' }), null)
  await view.toggle({ type: 'Collapsible' })
  assert.ok(view.find({ text: /left/ }))
  await view.press({ text: 'Unsnooze' })
  assert.deepEqual(holds, ['unpin a', 'pin b', 'snooze b', 'unsnooze c'])
  assert.equal(view.find({ text: 'done' }), null)

  // Turned off in config.json: no buttons, no Snoozed section.
  await view.post('config.changed', { ...DEFAULT_CONFIG, snooze: { enabled: false, minutes: 10 }, pin: { enabled: false } })
  assert.equal(view.find({ label: 'Pin b' }), null)
  assert.equal(view.find({ label: 'Snooze b for 10 min' }), null)
  assert.equal(view.find({ type: 'Collapsible' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
