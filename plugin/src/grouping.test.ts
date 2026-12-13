import { assert, test } from 'orca/testing'

import { groupRows, hasMiss, namesFor, needsProjectList, toNames } from './grouping'
import type { PanelRow } from './protocol'
import type { Waiting } from './queue'

const row = (key: string, since: number, extra: Partial<PanelRow> = {}): PanelRow => ({ key, title: key, state: 'waiting', since, ...extra })

test('group by workspace: jump order inside a group, groups by their oldest agent, a count per group', () => {
  // Jump order: asking first oldest first, then done.
  const rows = [row('a', 30, { workspace: 'api' }), row('b', 40, { workspace: 'web' }), row('c', 50, { workspace: 'api' }), row('d', 10, { workspace: 'web', state: 'done' })]
  assert.deepEqual(
    groupRows(rows, 'workspace').map((g) => [g.label, g.rows.map((r) => r.key)]),
    [
      ['web', ['b', 'd']],
      ['api', ['a', 'c']]
    ]
  )
})

test('group by project; unknown names fall back to the paired host, then to Unknown', () => {
  const rows = [
    row('a', 1, { workspace: 'w1', project: 'orca' }),
    row('b', 2, { workspace: 'w2', project: 'orca' }),
    row('c', 3, { workspace: 'w3' }),
    row('d', 4, { host: 'runtime:ffdell' }),
    row('e', 5, { host: 'runtime:ffdell', workspace: 'remote-w', project: 'remote-p' })
  ]
  assert.deepEqual(
    groupRows(rows, 'project').map((g) => [g.label, g.rows.map((r) => r.key)]),
    [
      ['orca', ['a', 'b']],
      ['Unknown project', ['c']],
      ['runtime:ffdell', ['d']],
      ['remote-p', ['e']]
    ]
  )
  assert.deepEqual(groupRows(rows, 'workspace').map((g) => g.label), ['w1', 'w2', 'w3', 'runtime:ffdell', 'remote-w'])
})

test('none is one group with every row; no rows, no groups', () => {
  const rows = [row('a', 2), row('b', 1)]
  assert.deepEqual(groupRows(rows, 'none'), [{ key: 'all', label: 'All', rows }])
  assert.deepEqual(groupRows([], 'none'), [])
  assert.deepEqual(groupRows([], 'workspace'), [])
})

test('names come from workspace.list, project names from project.list when a row lacks them', () => {
  const workspaces = [
    { id: 'w1', name: 'one', project: 'orca', projectId: 'p1' },
    { id: 'w2', name: 'two', projectId: 'p2' },
    { id: 'w3', name: 'three', project: null }
  ]
  assert.equal(needsProjectList(workspaces), true)
  assert.equal(needsProjectList([workspaces[0], workspaces[2]]), false)
  const names = toNames(workspaces, [{ id: 'p2', name: 'site' }])
  assert.deepEqual([...names], [
    ['w1', { name: 'one', project: 'orca' }],
    ['w2', { name: 'two', project: 'site' }],
    ['w3', { name: 'three', project: null }]
  ])

  const local: Waiting = { paneKey: 'p', workspaceId: 'event-id', workspaceListId: 'w1', terminalId: 't', title: 'x', state: 'waiting', since: 1 }
  const remote: Waiting = { ...local, workspaceId: null, workspaceListId: undefined, remote: { hostId: 'runtime:h', worktreeId: 'w2', tabId: 't', leafId: null } }
  const lost: Waiting = { ...local, workspaceListId: undefined, workspaceId: 'gone' }
  assert.deepEqual(namesFor(local, names), { workspace: 'one', project: 'orca' })
  assert.deepEqual(namesFor(remote, names), { workspace: 'two', project: 'site' })
  assert.deepEqual(namesFor({ ...local, workspaceListId: 'w3' }, names), { workspace: 'three' })
  assert.deepEqual(namesFor(lost, names), {})
  assert.equal(hasMiss([local, remote], names), false)
  assert.equal(hasMiss([local, lost], names), true)
  assert.equal(hasMiss([{ ...local, workspaceListId: undefined, workspaceId: null }], names), false)
})
