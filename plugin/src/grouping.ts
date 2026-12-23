// Which workspace and project each waiting agent belongs to, and the panel's groups. Pure: no Orca calls.
import type { GroupBy, JumpOrder } from './config'
import type { PanelRow } from './protocol'
import { worktreePath, type RemoteLabels, type Waiting } from './queue'

/** One workspace as `workspace.list` (and `project.list`, for the project name) describes it. */
export type WorkspaceName = { readonly name: string; readonly project: string | null; readonly path?: string | null }
/** Keyed by the `workspace.list` id. */
export type Names = ReadonlyMap<string, WorkspaceName>

type ListedWorkspace = { readonly id: string; readonly name: string; readonly project?: string | null; readonly projectId?: string | null; readonly path?: string | null }
type ListedProject = { readonly id: string; readonly name: string }

/** Builds the name cache. A row without `project` takes its project's name from `project.list` by `projectId`. */
export const toNames = (workspaces: readonly ListedWorkspace[], projects: readonly ListedProject[] = []): Names => {
  const projectName = new Map(projects.map((p) => [p.id, p.name]))
  return new Map(
    workspaces.map((w) => [
      w.id,
      { name: w.name, project: w.project ?? (w.projectId ? projectName.get(w.projectId) : undefined) ?? null, ...(w.path ? { path: w.path } : {}) }
    ])
  )
}

/** Workspaces whose project name only `project.list` can give. */
export const needsProjectList = (workspaces: readonly ListedWorkspace[]): boolean =>
  workspaces.some((w) => !w.project && Boolean(w.projectId))

/** The id `workspace.list` gives this pane's workspace: the list id for this machine, the worktree id on a paired host. */
export const workspaceIdOf = (w: Waiting): string | null =>
  w.remote ? w.remote.worktreeId : (w.workspaceListId ?? w.workspaceId)

export type RemotePlace = { readonly workspace: string | null; readonly project: string | null; readonly path: string | null }

/** A paired pane's place: Orca's own names first, else what the host's `agent.list` says. */
export const remotePlace = (worktreeId: string | null, labels: RemoteLabels, names: Names): RemotePlace => {
  const found = worktreeId === null ? undefined : names.get(worktreeId)
  return {
    workspace: found?.name ?? labels.workspace ?? null,
    project: found?.project ?? labels.repo ?? null,
    path: found?.path ?? (worktreeId === null ? null : worktreePath(worktreeId))
  }
}

/** The workspace and project names for a row, when the cache (or the pane's paired host) names them. */
export const namesFor = (w: Waiting, names: Names): { workspace?: string; project?: string } => {
  if (w.remote) {
    const { workspace, project } = remotePlace(w.remote.worktreeId, w.labels ?? {}, names)
    return { ...(workspace ? { workspace } : {}), ...(project ? { project } : {}) }
  }
  const id = workspaceIdOf(w)
  const found = id === null ? undefined : names.get(id)
  if (!found) return {}
  return { workspace: found.name, ...(found.project ? { project: found.project } : {}) }
}

/**
 * True when some pane's workspace is missing from the cache: time to read `workspace.list` again.
 * `unlisted` holds paired worktree ids the last read did not name: asking again would not help.
 */
export const hasMiss = (queue: Iterable<Waiting>, names: Names, unlisted: ReadonlySet<string> = new Set()): boolean =>
  [...queue].some((w) => {
    const id = workspaceIdOf(w)
    return id !== null && !names.has(id) && !(w.remote && unlisted.has(id))
  })

export type PanelGroup = { readonly key: string; readonly label: string; readonly rows: readonly PanelRow[] }

/** The group a row falls in. An unknown name falls back to the paired host, then to "Unknown …". */
const labelOf = (row: PanelRow, by: Exclude<GroupBy, 'none'>): string =>
  (by === 'project' ? row.project : row.workspace) ?? row.host ?? `Unknown ${by}`

/**
 * Splits rows (already in jump order) into groups. Rows keep their order inside a group; groups come
 * in the order of their oldest waiting agent (smallest `since`), ties in the order they first
 * appear. With `order` quick, groups come in the order of their first row instead, so the next agent
 * to jump to is on top. `none` gives one group holding every row.
 */
export const groupRows = (rows: readonly PanelRow[], by: GroupBy, order: JumpOrder = 'oldest'): readonly PanelGroup[] => {
  if (by === 'none') return rows.length === 0 ? [] : [{ key: 'all', label: 'All', rows }]
  const groups = rows.reduce((acc, row) => {
    const label = labelOf(row, by)
    return new Map([...acc, [label, [...(acc.get(label) ?? []), row]]])
  }, new Map<string, readonly PanelRow[]>())
  const oldest = (list: readonly PanelRow[]): number => Math.min(...list.map((r) => r.since))
  const inJumpOrder = [...groups].map(([label, list]) => ({ key: label, label, rows: list }))
  return order === 'quick' ? inJumpOrder : inJumpOrder.sort((a, b) => oldest(a.rows) - oldest(b.rows))
}
