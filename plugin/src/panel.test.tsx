import { assert, mockHost, mount, test } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'
import { EMPTY_FEED, type Feed } from './feed'
import * as panel from './panel'
import { formSummary, openKey, resolvedEntries } from './panel'
import type { PanelRow, StalledRow } from './protocol'
import { storageKey } from './stats'

const row = (key: string, extra: Partial<PanelRow> = {}): PanelRow => ({ key, title: key, state: 'waiting', since: 1, ...extra })

test('lists the line, jumps on a press, follows posts, and flips auto jump from the top bar', async () => {
  const jumped: string[] = []
  const host = mockHost({
    settings: { autoNext: false },
    requests: {
      'queue.get': { rows: [row('a', { state: 'blocked', pending: 'Bash `git push --force`', workspace: 'api' }), row('b', { host: 'runtime:ffdell' })], snoozed: [] },
      'queue.jump': ({ key }) => {
        jumped.push(key)
        return { message: key === 'b' ? 'b is on a paired host and Orca did not move to it (gone)' : `Jumped to ${key} (waiting)` }
      },
      'queue.next': { message: 'Jumped to a (waiting)' },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  // The count is a warning badge next to the controls.
  assert.equal(view.find({ type: 'Badge', text: '2 need you' })?.props.tone, 'warning')
  // Grouped by workspace: the group header names the place, so the cards do not.
  // The header is one line: the label truncates, the count keeps its room.
  assert.equal(view.find({ type: 'Text', text: 'api' })?.props.truncate, true)
  assert.ok(view.find({ type: 'Text', text: '(1)' }))
  assert.equal(view.findAll({ type: 'Text', text: 'api' }).length, 1)
  assert.equal(view.find({ type: 'Box', testId: 'a' })?.props.border, true)
  // The state is a badge, and the pending call is one muted line under the title.
  assert.equal(view.find({ type: 'Badge', text: 'blocked' })?.props.tone, 'danger')
  assert.equal(view.find({ type: 'Badge', text: 'waiting' })?.props.tone, 'warning')
  assert.equal(view.find({ type: 'Text', text: 'Bash `git push --force`' })?.props.truncate, true)
  // The title truncates rather than wrap.
  assert.equal(view.find({ type: 'Text', text: 'a' })?.props.truncate, true)
  // Jump to next and every card's Jump are filled accent; the top card's is the biggest.
  assert.deepEqual(
    [view.find({ text: 'Jump to next' })?.props, view.find({ testId: 'jump:a' })?.props, view.find({ testId: 'jump:b' })?.props].map((p) => [p?.tone, p?.variant, p?.size]),
    [
      ['accent', 'solid', 'md'],
      ['accent', 'solid', 'md'],
      ['accent', 'solid', 'sm']
    ]
  )

  await view.press({ testId: 'jump:a' })
  await view.press({ testId: 'jump:b' })
  assert.deepEqual(jumped, ['a', 'b'])
  // A jump that did not work says why, at the top, until the next one works.
  assert.ok(view.find({ type: 'Callout', text: /b is on a paired host/ }))

  await view.press({ text: 'Jump to next' })
  assert.equal(view.find({ text: 'b is on a paired host and Orca did not move to it (gone)' }), null)

  await view.post('queue.changed', { rows: [], snoozed: [] })
  assert.ok(view.find({ text: 'No agent needs you' }))
  assert.equal(view.find({ type: 'Badge', text: '0 need you' })?.props.tone, 'neutral')

  await view.toggle({ label: 'Auto' })
  assert.equal(host.data().settings.autoNext, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('skeleton cards show until the line arrives', async () => {
  // The component alone, without setup: nothing asks the worker, so the line stays unknown.
  const view = await mount({ default: panel.default }, { host: mockHost() })
  assert.equal(view.findAll({ type: 'Skeleton' }).length, 2)
  assert.equal(view.find({ text: /need/ }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a problem shows in a callout at the top with a dismiss button', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a')], snoozed: [] },
      'queue.jump': { message: 'That agent no longer needs you' },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ testId: 'jump:a' })
  assert.equal(view.find({ type: 'Callout' })?.props.tone, 'warning')
  await view.press({ label: 'Dismiss message' })
  assert.equal(view.find({ type: 'Callout' }), null)
  await view.unmount()
})

test('every card starts closed; one opens at a time; closed cards are compact', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { preview: 'a asks' }), row('b', { preview: 'b asks', pending: 'Bash `ls`' }), row('c', { preview: 'c asks' })], snoozed: [] },
      'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const } },
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  const openCards = (): string[] => view.findAll({ type: 'CodeView' }).map((code) => String(code.props.code))
  assert.deepEqual(openCards(), [])
  assert.equal(view.findAll({ type: 'Input' }).length, 0)
  // A closed card shows its pending call as one muted line under the title row, without a label.
  assert.ok(view.find({ type: 'Text', text: 'Bash `ls`' }))
  assert.equal(view.find({ type: 'Code' }), null)
  assert.equal(view.find({ text: /Wants to run/ }), null)

  await view.press({ label: 'Open a' })
  assert.deepEqual(openCards(), ['a asks'])
  assert.ok(view.find({ label: 'Reply to a' }))

  await view.press({ label: 'Open b' })
  assert.deepEqual(openCards(), ['b asks'])
  assert.ok(view.find({ label: 'Reply to b' }))
  assert.equal(view.find({ label: 'Reply to a' }), null)

  await view.press({ label: 'Close b' })
  assert.deepEqual(openCards(), [])
  // A picked card that leaves the line closes; no other card opens in its place.
  await view.press({ label: 'Open c' })
  await view.post('queue.changed', { rows: [row('a', { preview: 'a asks' }), row('b', { preview: 'b asks' })], snoozed: [] })
  assert.deepEqual(openCards(), [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('the panel opens with every card closed, even after one was open', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { preview: 'a asks' })], snoozed: [] },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const first = await mount(panel, { host })
  await first.settled()
  await first.press({ label: 'Open a' })
  assert.equal(first.findAll({ type: 'CodeView' }).length, 1)
  await first.unmount()
  const again = await mount(panel, { host })
  await again.settled()
  assert.equal(again.findAll({ type: 'CodeView' }).length, 0)
  await again.unmount()
})

test('openKey: none by default, the picked one while it is in line, none once it leaves', () => {
  assert.equal(openKey(null, ['a', 'b']), null)
  assert.equal(openKey(null, []), null)
  assert.equal(openKey('b', ['a', 'b']), 'b')
  assert.equal(openKey('x', ['a', 'b']), null)
})

test('a long prompt shows in full on Show all and goes back on Show less', async () => {
  const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { preview: 'line 20', prompt: long }), row('b', { preview: 'short' })], snoozed: [] },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: 'Open a' })
  const code = () => view.find({ label: 'Last message of a' })
  assert.equal(code()?.props.code, long)
  assert.equal(code()?.props.maxHeight, 'sm')
  await view.press({ text: 'Show all' })
  assert.equal(code()?.props.maxHeight, 'none')
  await view.press({ text: 'Show less' })
  assert.equal(code()?.props.maxHeight, 'sm')
  // A short one has no toggle.
  await view.press({ label: 'Open b' })
  assert.equal(view.find({ text: 'Show all' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('the wait time turns warning once it passes notify.afterMinutes', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('old', { since: Date.now() - 11 * 60_000 }), row('new', { since: Date.now() - 60_000 })], snoozed: [] },
      'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const } },
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  const [late, fresh] = view.findAll({ type: 'RelativeTime' })
  assert.equal(late?.props.tone, 'warning')
  assert.equal(fresh?.props.tone, undefined)
  assert.equal(fresh?.props.muted, true)
  await view.unmount()
})

test('a finished turn shows its last message marked finished, unless cleanup is off', async () => {
  const host = mockHost({
    requests: { 'queue.get': { rows: [row('a', { state: 'done', preview: '⏺ All tests pass.' })], snoozed: [] }, 'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED, 'keys.get': { keys: null }, 'stalled.get': { stalled: [] } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: 'Open a' })
  assert.equal(view.find({ label: 'Last message of a, finished' })?.props.code, '⏺ All tests pass.')
  assert.ok(view.find({ text: 'finished, last message' }))
  assert.equal(view.find({ type: 'Badge', text: 'done' })?.props.tone, 'neutral')
  await view.post('config.changed', { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, cleanup: false } })
  assert.ok(view.find({ label: 'Last lines of a' }))
  assert.equal(view.find({ text: 'finished, last message' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a panel turned off in config.json shows only that, and comes back when turned on', async () => {
  const off = { ...DEFAULT_CONFIG, panel: { enabled: false, groupBy: 'workspace' as const } }
  const host = mockHost({ requests: { 'queue.get': { rows: [row('a')], snoozed: [] }, 'config.get': off, 'feed.get': EMPTY_FEED, 'keys.get': { keys: null }, 'stalled.get': { stalled: [] } } })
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

test('pin (a star) and snooze send holds; snoozed agents show under Snoozed with Unsnooze', async () => {
  const holds: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { pinned: true }), row('b')], snoozed: [{ ...row('c'), until: Date.now() + 300_000 }] },
      'queue.hold': ({ key, action }) => (holds.push(`${action} ${key}`), { ok: true, message: 'done' }),
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ type: 'Badge', text: '★' }))
  await view.press({ label: 'Open a' })
  assert.equal(view.find({ label: 'Unpin a' })?.props.icon, 'star')
  assert.equal(view.find({ label: 'Unpin a' })?.props.tone, 'accent')
  await view.press({ label: 'Unpin a' })
  await view.press({ label: 'Open b' })
  assert.equal(view.find({ label: 'Pin b' })?.props.icon, 'star')
  await view.press({ label: 'Pin b' })
  await view.press({ label: 'Snooze b for 10 min' })
  assert.ok(view.find({ type: 'Collapsible', label: 'Snoozed (1)' }))
  // Collapsed until opened.
  assert.equal(view.find({ text: 'Unsnooze' }), null)
  await view.toggle({ type: 'Collapsible', label: 'Snoozed (1)' })
  assert.ok(view.find({ text: /left/ }))
  await view.press({ text: 'Unsnooze' })
  assert.deepEqual(holds, ['unpin a', 'pin b', 'snooze b', 'unsnooze c'])
  assert.equal(view.find({ text: 'done' }), null)

  // Turned off in config.json: no buttons, no Snoozed section.
  await view.post('config.changed', { ...DEFAULT_CONFIG, snooze: { enabled: false, minutes: 10 }, pin: { enabled: false } })
  assert.equal(view.find({ label: 'Pin b' }), null)
  assert.equal(view.find({ label: 'Snooze b for 10 min' }), null)
  assert.equal(view.find({ type: 'Collapsible', label: /^Snoozed/ }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('the open card shows its terminal preview, a refresh re-reads it, and preview.enabled false hides both', async () => {
  const refreshed: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': {
        rows: [row('a', { preview: 'Allow edit to src/a.ts?\n❯ 1. Yes' }), row('b', { preview: null }), row('c', { preview: '' }), row('d')],
        snoozed: []
      },
      'preview.refresh': ({ key }) => (refreshed.push(key), { ok: true }),
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: 'Open a' })
  assert.equal(view.find({ label: 'Last lines of a' })?.props.code, 'Allow edit to src/a.ts?\n❯ 1. Yes')
  assert.equal(view.find({ label: 'Last lines of a' })?.props.maxHeight, 'sm')
  assert.equal(view.findAll({ type: 'CodeView' }).length, 1)
  await view.press({ label: 'Read a again' })
  assert.deepEqual(refreshed, ['a'])

  await view.press({ label: 'Open b' })
  assert.ok(view.find({ text: "Can't read this terminal" }))
  await view.press({ label: 'Open c' })
  assert.ok(view.find({ text: 'Nothing here yet' }))
  await view.press({ label: 'Open d' })
  assert.equal(view.findAll({ type: 'CodeView' }).length, 0)

  await view.press({ label: 'Open a' })
  await view.post('config.changed', { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, enabled: false } })
  assert.equal(view.findAll({ type: 'CodeView' }).length, 0)
  assert.equal(view.find({ label: 'Read a again' }), null)
  assert.ok(view.find({ testId: 'jump:a' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('Today sits in the collapsed More section, sums the waits that ended today, and goes away with stats.enabled false', async () => {
  const now = Date.now()
  const key = storageKey(now)
  const wait = (title: string, duration: number) => ({ title, workspace: 'w', state: 'waiting', start: now - duration, end: now, duration })
  const host = mockHost({
    storage: { [key]: [wait('a', 60_000), wait('b', 180_000), wait('a', 120_000)] },
    requests: { 'queue.get': { rows: [], snoozed: [] }, 'config.get': DEFAULT_CONFIG, 'feed.get': EMPTY_FEED, 'keys.get': { keys: null }, 'stalled.get': { stalled: [] } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Collapsible', label: 'More' })?.props.defaultOpen, false)
  assert.equal(view.find({ type: 'KeyValue' }), null)
  await view.toggle({ type: 'Collapsible', label: 'More' })
  assert.ok(view.find({ text: 'Today' }))
  assert.deepEqual(view.find({ type: 'KeyValue' })?.props.items, [
    { label: 'Waits', value: 3 },
    { label: 'Average wait', value: '2m 0s' },
    { label: 'Longest wait', value: '3m 0s' }
  ])
  assert.deepEqual(view.find({ label: 'Longest waits' })?.props.items, [
    { label: 'a', value: '3m 0s' },
    { label: 'b', value: '3m 0s' }
  ])

  await view.post('config.changed', { ...DEFAULT_CONFIG, stats: { enabled: false, days: 7 } })
  assert.equal(view.find({ text: 'Today' }), null)
  assert.equal(view.find({ type: 'KeyValue' }), null)
  // More still holds Group by.
  assert.ok(view.find({ label: 'Group by' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('stalled agents show in a callout at the top with Resume (when the agent is known) and Dismiss', async () => {
  const lost = (key: string, resumable: boolean): StalledRow => ({ key, title: key, lostAt: 1, resumable })
  const resumed: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [], snoozed: [] },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [lost('s1', true), lost('s2', false)] },
      'stalled.resume': ({ key }) => (resumed.push(key), { message: `${key} already runs in another pane` }),
      'stalled.dismiss': ({ key }) => ({ stalled: [lost('s1', true), lost('s2', false)].filter((s) => s.key !== key) })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Callout' })?.props.title, 'Stalled')
  assert.equal(view.find({ testId: 's2' })?.props.description, "Terminal closed, can't resume")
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
  assert.equal(view.findAll({ type: 'Callout' }).some((c) => c.props.title === 'Stalled'), false)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('groups the line by workspace with a count each, and the Group by menu under More asks the worker to save the choice', async () => {
  const patches: unknown[] = []
  const grouped = (groupBy: 'none' | 'workspace' | 'project') => ({ ...DEFAULT_CONFIG, panel: { enabled: true, groupBy } })
  const host = mockHost({
    requests: {
      'queue.get': {
        rows: [row('a', { since: 5, workspace: 'api', project: 'orca' }), row('b', { since: 2, workspace: 'web', project: 'orca' }), row('c', { since: 9, workspace: 'api', project: 'orca' })],
        snoozed: []
      },
      'config.get': grouped('workspace'),
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] },
      'config.set': ({ patch }) => {
        patches.push(patch)
        return patch.panel?.groupBy === 'project' ? { ok: true, config: grouped('project') } : { ok: false, message: 'config.json is not valid JSON, so it was left alone' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  const header = (label: string, count: number): boolean => view.find({ type: 'Text', text: label })?.props.truncate === true && view.find({ type: 'Text', text: `(${count})` }) !== null
  assert.ok(header('web', 1))
  assert.ok(header('api', 2))
  assert.ok(view.find({ testId: 'c' }))

  // Grouped by workspace, cards leave the workspace out: only the header names it.
  assert.equal(view.findAll({ type: 'Text', text: 'api' }).length, 1)
  // Group by sits in the collapsed More section.
  assert.equal(view.find({ label: 'Group by' }), null)
  await view.toggle({ type: 'Collapsible', label: 'More' })
  await view.select({ label: 'Group by' }, 'project')
  assert.deepEqual(patches, [{ panel: { groupBy: 'project' } }])
  assert.ok(header('orca', 3))
  assert.equal(view.find({ type: 'Text', text: '(2)' }), null)
  // Grouped by project, each card names its workspace in a muted line.
  assert.equal(view.findAll({ type: 'Text', text: 'api' }).length, 2)
  assert.equal(view.find({ type: 'Text', text: 'web' })?.props.muted, true)

  await view.select({ label: 'Group by' }, 'none')
  assert.ok(view.find({ text: 'config.json is not valid JSON, so it was left alone' }))

  await view.post('config.changed', grouped('none'))
  assert.equal(view.find({ type: 'Text', text: 'orca' }), null)
  assert.ok(view.find({ testId: 'a' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('answer buttons and the reply box type into the open local agent; paired-host cards get none', async () => {
  const answers: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a'), row('b', { host: 'runtime:ffdell' })], snoozed: [] },
      'queue.answer': ({ key, text, enter, as }) => (answers.push(`${key} ${JSON.stringify(text)} ${enter}${as ? ` ${as}` : ''}`), { ok: true, message: 'Answered' }),
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: 'Open a' })
  assert.equal(view.findAll({ text: 'Yes' }).length, 1)

  await view.press({ text: 'Yes' })
  await view.press({ text: 'Yes, always' })
  await view.press({ text: 'No' })
  await view.type({ label: 'Reply to a' }, 'use the main branch', { submit: true })
  assert.equal(view.find({ label: 'Reply to a' })?.props.value, '')
  // An empty reply sends nothing.
  await view.submit({ label: 'Reply to a' })
  // With the feed on, a reply tells the Resolved list it was a panel reply.
  assert.deepEqual(answers, ['a "1" false', 'a "2" false', 'a "\\u001b" false', 'a "use the main branch" true replied'])

  await view.press({ label: 'Open b' })
  assert.equal(view.find({ text: 'Yes' }), null)
  assert.equal(view.find({ label: 'Reply to b' }), null)
  await view.press({ label: 'Open a' })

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

const feed: Feed = {
  items: [
    { key: 't_old', title: 'Auth fix', place: 'api', since: 1, kind: 'permission', wants: 'Bash `git push --force`', prompt: 'Bash `git push --force`', local: true },
    { key: 'far', title: 'E2E run', place: 'runtime:ffdell', since: 2, kind: 'permission', wants: 'Edit a.ts', prompt: 'Edit a.ts', local: false },
    { key: 't_q', title: 'Docs', since: 3, kind: 'question', wants: 'Which tone?\n> ', prompt: 'Which tone?\n> ', local: true }
  ],
  history: [{ key: 't_x', title: 'Old one', since: 0, kind: 'permission', wants: 'Bash `ls`', local: true, how: 'denied', at: 5 }]
}
const feedRows = [
  row('t_old', { title: 'Auth fix', state: 'blocked', pending: 'Bash `git push --force`', workspace: 'api' }),
  row('far', { title: 'E2E run', state: 'blocked', host: 'runtime:ffdell', pending: 'Edit a.ts', since: 2 }),
  row('t_q', { title: 'Docs', since: 3, preview: 'Which tone?\n> ' })
]

test('one list: a local permission card gets Approve and Deny (plus answers they do not repeat), questions get the answer buttons', async () => {
  const answers: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: feedRows, snoozed: [] },
      'queue.answer': ({ key, text, enter, as }) => (answers.push(`${key} ${JSON.stringify(text)} ${enter} ${as}`), { ok: true, message: 'Answered' }),
      'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const } },
      'feed.get': feed,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  // No tabs: each agent shows once.
  assert.equal(view.find({ type: 'Tabs' }), null)
  assert.deepEqual(['t_old', 'far', 't_q'].map((key) => view.findAll({ type: 'Box', testId: key }).length), [1, 1, 1])
  await view.press({ label: 'Open Auth fix' })
  assert.ok(view.find({ testId: 'approve:t_old' }))
  assert.ok(view.find({ testId: 'deny:t_old' }))
  // Yes and No type what Approve and Deny type, so only "Yes, always" stays.
  assert.equal(view.find({ text: 'Yes' }), null)
  assert.equal(view.find({ text: 'No' }), null)
  assert.ok(view.find({ text: 'Yes, always' }))

  await view.press({ testId: 'approve:t_old' })
  await view.press({ testId: 'deny:t_old' })
  assert.deepEqual(answers, ['t_old "1" false approved', 't_old "\\u001b" false denied'])

  // Paired host: Jump only.
  await view.press({ label: 'Open E2E run' })
  assert.equal(view.find({ testId: 'approve:far' }), null)
  assert.equal(view.find({ label: 'Reply to E2E run' }), null)
  assert.ok(view.find({ testId: 'jump:far' }))

  // A question: the answer buttons and a reply, no Approve or Deny.
  await view.press({ label: 'Open Docs' })
  assert.equal(view.find({ testId: 'approve:t_q' }), null)
  assert.ok(view.find({ text: 'Yes' }))
  await view.type({ label: 'Reply to Docs' }, 'friendly', { submit: true })
  assert.equal(answers.at(-1), 't_q "friendly" true replied')

  // Custom answers are what the buttons type.
  await view.press({ label: 'Open Auth fix' })
  await view.post('config.changed', { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const }, feed: { ...DEFAULT_CONFIG.feed, approveAnswer: { text: 'y', enter: true } } })
  await view.press({ testId: 'approve:t_old' })
  assert.equal(answers.at(-1), 't_old "y" true approved')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('Resolved is collapsed at the bottom and holds the history and auto-approved calls, newest first', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [], snoozed: [], autoApproved: [{ title: 'live', summary: 'Bash `npm test`', answer: 'Yes', at: 9 }] },
      'config.get': DEFAULT_CONFIG,
      'feed.get': feed,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ text: 'Old one' }), null)
  await view.toggle({ type: 'Collapsible', label: 'Resolved (2)' })
  const items = view.findAll({ type: 'ListItem' })
  assert.deepEqual(
    items.map((item) => [item.key, item.props.description]),
    [
      ['approved:9:live', 'auto-approved: Bash `npm test`, pressed Yes'],
      ['resolved:t_x:5', 'denied in panel, Bash `ls`']
    ]
  )
  // Once the post drops the auto-approved call, only the history is left.
  await view.post('queue.changed', { rows: [], snoozed: [] })
  assert.equal(view.find({ testId: 'approved:9:live' }), null)
  assert.ok(view.find({ type: 'Collapsible', label: 'Resolved (1)' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('resolvedEntries: an auto-approved call the history already holds shows once', () => {
  const entries = resolvedEntries(
    [{ key: 't', title: 'live', since: 1, kind: 'permission', wants: 'Bash `npm test`', local: true, how: 'rule-approved', at: 3 }],
    [
      { title: 'live', summary: 'Bash `npm test`', answer: 'Yes', at: 2 },
      { title: 'other', summary: 'Bash `ls`', answer: 'Yes', at: 4 }
    ]
  )
  assert.deepEqual(
    entries.map((entry) => entry.key),
    ['approved:4:other', 'resolved:t:3']
  )
})

test('feed.enabled false: no Approve, Deny or Resolved, the answer buttons instead; an old defaultTab does nothing', async () => {
  const answers: string[] = []
  const host = mockHost({
    requests: {
      'queue.get': { rows: feedRows, snoozed: [] },
      'queue.answer': ({ key, text, enter, as }) => (answers.push(`${key} ${JSON.stringify(text)} ${enter} ${as}`), { ok: true, message: 'Answered' }),
      'config.get': { ...DEFAULT_CONFIG, feed: { ...DEFAULT_CONFIG.feed, enabled: false, defaultTab: 'line' as const } },
      'feed.get': feed,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Tabs' }), null)
  await view.press({ label: 'Open Auth fix' })
  assert.equal(view.find({ testId: 'approve:t_old' }), null)
  assert.ok(view.find({ text: 'Yes' }))
  assert.equal(view.find({ type: 'Collapsible', label: /^Resolved/ }), null)
  await view.type({ label: 'Reply to Auth fix' }, 'wait', { submit: true })
  assert.deepEqual(answers, ['t_old "wait" true undefined'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('the open card shows the call as a code block, captioned only when a prompt sits under it', async () => {
  const call = { pending: 'Bash `git push`', pendingFull: 'git push origin main' }
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { ...call, preview: 'Push it?' })], snoozed: [] },
      'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const } },
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: 'Open a' })
  assert.ok(view.find({ type: 'Code', text: 'git push origin main' })?.props.block)
  assert.ok(view.find({ text: 'Wants to run' }))
  await view.post('config.changed', { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const }, preview: { ...DEFAULT_CONFIG.preview, enabled: false } })
  assert.ok(view.find({ type: 'Code', text: 'git push origin main' }))
  assert.equal(view.find({ text: 'Wants to run' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Jump to next names this machine\'s key on hover, follows the shortcuts setting, and names none while off', async () => {
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a')], snoozed: [] },
      'config.get': DEFAULT_CONFIG,
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: { next: 'Cmd+Shift+U', toggleAuto: 'Cmd+Shift+Alt+U' } },
      'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ text: 'Jump to next' })?.props.tooltip, 'Jump to next (Cmd+Shift+U)')
  await view.post('keys.changed', { keys: { next: 'Ctrl+Shift+U', toggleAuto: 'Ctrl+Shift+Alt+U' } })
  assert.equal(view.find({ text: 'Jump to next' })?.props.tooltip, 'Jump to next (Ctrl+Shift+U)')
  await view.post('keys.changed', { keys: null })
  assert.equal(view.find({ text: 'Jump to next' })?.props.tooltip, 'Jump to next')
})

test('a closed form card reads as its first question, one line; other calls keep their summary', async () => {
  const form = 'AskUserQuestion {\n  "questions": [\n    {\n      "question": "PR #4940 is ready.\\nReview it?",\n      "options": []\n    }\n  ]\n}'
  const host = mockHost({
    requests: {
      'queue.get': { rows: [row('a', { pending: 'AskUserQuestion {"questions":[{"question":"PR #4940 is rea…', pendingFull: form }), row('b', { pending: 'AskUserQuestion {"questions":[]}' })], snoozed: [] },
      'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy: 'none' as const } },
      'feed.get': EMPTY_FEED,
      'keys.get': { keys: null }, 'stalled.get': { stalled: [] }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.equal(view.find({ type: 'Text', text: 'Form: PR #4940 is ready. Review it?' })?.props.truncate, true)
  assert.ok(view.find({ type: 'Text', text: 'AskUserQuestion {"questions":[]}' }))
  assert.equal(formSummary('Bash `ls`', undefined), 'Bash `ls`')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
