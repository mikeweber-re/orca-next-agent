import { assert, mockHost, mount, test } from 'orca/testing'

import { DEFAULT_CONFIG as BASE_CONFIG, type Config } from './config'
import { EMPTY_FEED } from './feed'
import * as panel from './panel'
import type { PanelRow, StalledRow } from './protocol'
import { storageKey } from './stats'

/** These tests read the Line tab; the feed's own tests are at the end. */
const DEFAULT_CONFIG: Config = { ...BASE_CONFIG, feed: { ...BASE_CONFIG.feed, defaultTab: 'line' } }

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
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '2 need you' }))
  assert.equal(view.find({ testId: 'b' })?.props.description, 'waiting on runtime:ffdell')
  assert.equal(view.find({ testId: 'a' })?.props.description, 'waiting · wants to run: Bash `git push --force`')

  await view.press({ testId: 'jump:a' })
  await view.press({ testId: 'jump:b' })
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

test('a finished turn shows its last message marked finished, unless cleanup is off', async () => {
  const host = mockHost({
    requests: { 'queue.get': { rows: [row('a', { state: 'done', preview: '⏺ All tests pass.' })], snoozed: [] }, 'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED, 'stalled.get': { stalled: [] } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ label: 'Last message of a, finished' })?.props.code, '⏺ All tests pass.')
  assert.ok(view.find({ text: 'finished · last message' }))
  await view.post('config.changed', { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, cleanup: false } })
  assert.ok(view.find({ label: 'Last lines of a' }))
  assert.equal(view.find({ text: 'finished · last message' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a panel turned off in config.json shows only that, and comes back when turned on', async () => {
  const off = { ...DEFAULT_CONFIG, panel: { enabled: false, groupBy: 'workspace' as const } }
  const host = mockHost({ requests: { 'queue.get': { rows: [row('a')], snoozed: [] }, 'config.get': off, 'feed.get': EMPTY_FEED, 'stalled.get': { stalled: [] } } })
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
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] }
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
  assert.equal(view.findAll({ type: 'Collapsible' }).some((c) => String(c.props.title).startsWith('Snoozed')), false)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('each card shows its terminal preview, a refresh re-reads it, and preview.enabled false hides both', async () => {
  const refreshed: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': {
        rows: [row('a', { preview: 'Allow edit to src/a.ts?\n❯ 1. Yes' }), row('b', { preview: null }), row('c', { preview: '' }), row('d')],
        snoozed: []
      },
      'preview.refresh': ({ key }) => (refreshed.push(key), { ok: true }),
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ label: 'Last lines of a' })?.props.code, 'Allow edit to src/a.ts?\n❯ 1. Yes')
  assert.equal(view.find({ label: 'Last lines of a' })?.props.maxHeight, 'sm')
  assert.ok(view.find({ text: 'No preview: Orca could not read this terminal.' }))
  assert.ok(view.find({ text: 'The terminal shows nothing yet.' }))
  assert.equal(view.find({ label: 'Last lines of d' }), null)
  assert.equal(view.findAll({ type: 'CodeView' }).length, 1)

  await view.press({ label: 'Read a again' })
  assert.deepEqual(refreshed, ['a'])

  await view.post('config.changed', { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, enabled: false } })
  assert.equal(view.findAll({ type: 'CodeView' }).length, 0)
  assert.equal(view.find({ label: 'Read a again' }), null)
  assert.ok(view.find({ testId: 'jump:a' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('the collapsed Today section sums the waits that ended today, and goes away with stats.enabled false', async () => {
  const now = Date.now()
  const key = storageKey(now)
  const wait = (title: string, duration: number) => ({ title, workspace: 'w', state: 'waiting', start: now - duration, end: now, duration })
  const host = mockHost({
    storage: { [key]: [wait('a', 60_000), wait('b', 180_000), wait('a', 120_000)] },
    requests: { 'queue.get': { rows: [], snoozed: [] }, 'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED, 'stalled.get': { stalled: [] } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Collapsible' })?.props.title, 'Today')
  assert.equal(view.find({ type: 'Collapsible' })?.props.defaultOpen, false)
  assert.equal(view.find({ type: 'KeyValue' }), null)
  await view.toggle({ type: 'Collapsible' })
  assert.deepEqual(view.find({ type: 'KeyValue' })?.props.items, [
    { label: 'Waits', value: 3 },
    { label: 'Average wait', value: '2m 0s' },
    { label: 'Longest wait', value: '3m 0s' }
  ])
  assert.deepEqual(view.find({ label: 'Waited longest in total' })?.props.items, [
    { label: 'a', value: '3m 0s' },
    { label: 'b', value: '3m 0s' }
  ])

  await view.post('config.changed', { ...DEFAULT_CONFIG, stats: { enabled: false, days: 7 } })
  assert.equal(view.find({ type: 'Collapsible' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('stalled agents show under Stalled with Resume (when the agent is known) and Dismiss', async () => {
  const lost = (key: string, resumable: boolean): StalledRow => ({ key, title: key, lostAt: 1, resumable })
  const resumed: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [], snoozed: [] },
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [lost('s1', true), lost('s2', false)] },
      'stalled.resume': ({ key }) => (resumed.push(key), { message: `${key} already runs in another pane` }),
      'stalled.dismiss': ({ key }) => ({ stalled: [lost('s1', true), lost('s2', false)].filter((s) => s.key !== key) })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: 'Stalled' }))
  assert.equal(view.find({ testId: 's2' })?.props.description, 'terminal closed · Orca did not say which agent, so no Resume')
  // Only the known agent gets a Resume button; both get Dismiss.
  assert.equal(view.findAll({ text: 'Resume' }).length, 1)
  assert.equal(view.findAll({ text: 'Dismiss' }).length, 2)

  await view.press({ text: 'Resume' })
  assert.deepEqual(resumed, ['s1'])
  assert.ok(view.find({ text: 's1 already runs in another pane' }))

  await view.press({ text: 'Dismiss' })
  assert.equal(view.find({ testId: 's1' }), null)
  assert.ok(view.find({ testId: 's2' }))

  await view.post('stalled.changed', { stalled: [] })
  assert.equal(view.find({ text: 'Stalled' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('groups the line by workspace with a count each, and the Group by menu asks the worker to save the choice', async () => {
  const patches: unknown[] = []
  const grouped = (groupBy: 'none' | 'workspace' | 'project') => ({ ...DEFAULT_CONFIG, panel: { enabled: true, groupBy } })
  const host = mockHost({
    requests: {
      'queue.get': {
        rows: [row('a', { since: 5, workspace: 'api', project: 'orca' }), row('b', { since: 2, workspace: 'web', project: 'orca' }), row('c', { since: 9, workspace: 'api', project: 'orca' })],
        snoozed: []
      },
      'config.get': grouped('workspace'), 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] },
      'config.set': ({ patch }) => {
        patches.push(patch)
        return patch.panel?.groupBy === 'project' ? { ok: true, config: grouped('project') } : { ok: false, message: 'config.json is not valid JSON, so it was left alone' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: 'web (1)' }))
  assert.ok(view.find({ text: 'api (2)' }))
  assert.ok(view.find({ testId: 'c' }))

  await view.select({ label: 'Group by' }, 'project')
  assert.deepEqual(patches, [{ panel: { groupBy: 'project' } }])
  assert.ok(view.find({ text: 'orca (3)' }))
  assert.equal(view.find({ text: 'api (2)' }), null)

  await view.select({ label: 'Group by' }, 'none')
  assert.ok(view.find({ text: 'config.json is not valid JSON, so it was left alone' }))

  await view.post('config.changed', grouped('none'))
  assert.equal(view.find({ text: 'orca (3)' }), null)
  assert.ok(view.find({ testId: 'a' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('answer buttons and the reply box type into local agents; paired-host cards get none', async () => {
  const answers: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a'), row('b', { host: 'runtime:ffdell' })], snoozed: [] },
      'queue.answer': ({ key, text, enter }) => (answers.push(`${key} ${JSON.stringify(text)} ${enter}`), { ok: key !== 'x', message: 'Answered' }),
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.findAll({ text: 'Yes' }).length, 1)
  assert.equal(view.find({ label: 'Reply to b' }), null)

  await view.press({ text: 'Yes' })
  await view.press({ text: 'Yes, always' })
  await view.press({ text: 'No' })
  await view.type({ label: 'Reply to a' }, 'use the main branch', { submit: true })
  assert.equal(view.find({ label: 'Reply to a' })?.props.value, '')
  // An empty reply sends nothing.
  await view.submit({ label: 'Reply to a' })
  assert.deepEqual(answers, ['a "1" false', 'a "2" false', 'a "\\u001b" false', 'a "use the main branch" true'])

  await view.post('config.changed', {
    ...DEFAULT_CONFIG,
    answers: { enabled: true, buttons: [{ label: 'Continue', text: 'continue', enter: true }], reply: false }
  })
  assert.equal(view.find({ text: 'Yes' }), null)
  assert.equal(view.find({ label: 'Reply to a' }), null)
  await view.press({ text: 'Continue' })
  assert.equal(answers.at(-1), 'a "continue" true')

  await view.post('config.changed', { ...DEFAULT_CONFIG, answers: { ...DEFAULT_CONFIG.answers, enabled: false } })
  assert.equal(view.find({ text: 'Yes' }), null)
  assert.equal(view.find({ label: 'Reply to a' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('calls approve rules answered show as auto-approved until a post drops them', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [], snoozed: [], autoApproved: [{ title: 'live', summary: 'Bash `npm test`', answer: 'Yes', at: 1 }] },
      'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  const item = view.find({ testId: 'approved:1:live' })
  assert.equal(item?.props.title, 'auto-approved: Bash `npm test`')
  assert.equal(item?.props.description, 'live · pressed Yes')
  await view.post('queue.changed', { rows: [], snoozed: [] })
  assert.equal(view.find({ testId: 'approved:1:live' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

const feedItems = {
  items: [
    { key: 't_old', title: 'Auth fix', place: 'api', since: 1, kind: 'permission' as const, wants: 'Bash `git push --force`', local: true },
    { key: 'far', title: 'E2E run', place: 'runtime:ffdell', since: 2, kind: 'permission' as const, wants: 'Edit a.ts', local: false },
    { key: 't_q', title: 'Docs', since: 3, kind: 'question' as const, wants: 'Which tone?\n> ', local: true }
  ],
  history: [{ key: 't_x', title: 'Old one', since: 0, kind: 'permission' as const, wants: 'Bash `ls`', local: true, how: 'denied' as const, at: 5 }]
}

test('the Feed tab opens first: Approve and Deny type the configured answers, Reply types with Enter, paired hosts get Jump only', async () => {
  const answers: string[] = []
  const jumped: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('t_old')], snoozed: [] },
      'queue.answer': ({ key, text, enter, as }) => (answers.push(`${key} ${JSON.stringify(text)} ${enter} ${as}`), { ok: true, message: 'Answered' }),
      'queue.jump': ({ key }) => (jumped.push(key), { message: `Jumped to ${key} (waiting)` }),
      'config.get': BASE_CONFIG,
      'feed.get': feedItems,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.valueOf({ type: 'Tabs' }), 'feed')
  assert.ok(view.find({ text: '3 waiting on you · oldest first' }))
  assert.equal(view.find({ testId: 'feed:t_old' })?.props.description, 'permission · api')
  assert.ok(view.find({ text: 'Wants to run: Bash `git push --force`' }))
  assert.equal(view.find({ label: 'What Docs asks' })?.props.code, 'Which tone?\n> ')
  // Paired host: Jump only. A question: no Approve or Deny.
  assert.equal(view.find({ testId: 'approve:far' }), null)
  assert.equal(view.find({ label: 'Reply to E2E run' }), null)
  assert.equal(view.find({ testId: 'approve:t_q' }), null)
  assert.ok(view.find({ label: 'Reply to Docs' }))

  await view.press({ testId: 'approve:t_old' })
  await view.press({ testId: 'deny:t_old' })
  await view.type({ label: 'Reply to Docs' }, 'friendly', { submit: true })
  await view.press({ testId: 'feed-jump:far' })
  assert.deepEqual(answers, ['t_old "1" false approved', 't_old "\\u001b" false denied', 't_q "friendly" true replied'])
  assert.deepEqual(jumped, ['far'])

  // Resolved is collapsed until opened.
  assert.equal(view.find({ text: 'Old one' }), null)
  assert.equal(view.find({ type: 'Collapsible' })?.props.title, 'Resolved (1)')
  await view.toggle({ type: 'Collapsible' })
  assert.equal(view.find({ testId: 'resolved:t_x:5' })?.props.description, 'denied in panel · Bash `ls`')

  // Custom answers are what the buttons type.
  await view.post('config.changed', { ...BASE_CONFIG, feed: { ...BASE_CONFIG.feed, approveAnswer: { text: 'y', enter: true } } })
  await view.press({ testId: 'approve:t_old' })
  assert.equal(answers.at(-1), 't_old "y" true approved')

  await view.post('feed.changed', { items: [], history: [] })
  assert.ok(view.find({ text: 'Nothing is waiting on you' }))
  await view.select({ type: 'Tabs' }, 'line')
  assert.ok(view.find({ testId: 't_old' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('feed.enabled false shows the line without tabs; defaultTab line opens on the line', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a')], snoozed: [] },
      'config.get': { ...BASE_CONFIG, feed: { ...BASE_CONFIG.feed, enabled: false } },
      'feed.get': feedItems,
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Tabs' }), null)
  assert.ok(view.find({ testId: 'a' }))
  await view.post('config.changed', DEFAULT_CONFIG)
  assert.equal(view.valueOf({ type: 'Tabs' }), 'line')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
