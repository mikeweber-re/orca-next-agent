// The session types grid's draft (src/html/types-view.ts draws it). Pure: the rows in match order
// as the grid edits them, the `other` row's controls, and how the draft goes back into config.json
// (`categories` + `categoryDefaults`, one `config.set` patch). The built-in `bot` row is drawn in full
// but saved as what the person changed over the built-in (src/categories.ts `effectiveCategories`).
import {
  BOOL_CONTROLS,
  BOT_ID,
  BUILTIN_BOT,
  checkCategory,
  effectiveCategories,
  MATCH_LISTS,
  OTHER_ID,
  type Category,
  type CategoryMatch,
  type Controls
} from '../categories'
import type { Config } from '../config'

export type BoolControl = (typeof BOOL_CONTROLS)[number]
export type MatchList = (typeof MATCH_LISTS)[number]

/** One type as the grid edits it. `controls` holds only what the row sets; the rest comes from `other`. */
export type TypeRow = {
  readonly id: string
  readonly label: string
  readonly enabled: boolean
  readonly match: CategoryMatch
  readonly controls: Partial<Controls>
}

export type TypesDraft = { readonly rows: readonly TypeRow[]; readonly defaults: Controls }

/** One change the grid makes; `row` is a type id, or `other` for the defaults row where it applies. */
export type TypeEdit =
  | { readonly kind: 'cell'; readonly row: string; readonly key: BoolControl; readonly value: boolean }
  | { readonly kind: 'label'; readonly row: string; readonly label: string }
  | { readonly kind: 'id'; readonly row: string; readonly id: string }
  | { readonly kind: 'enabled'; readonly row: string; readonly enabled: boolean }
  | { readonly kind: 'list'; readonly row: string; readonly field: MatchList; readonly list: readonly string[] }
  | { readonly kind: 'dispatched'; readonly row: string; readonly on: boolean }
  | { readonly kind: 'priority'; readonly row: string; readonly priority: number }
  | { readonly kind: 'notify-after'; readonly row: string; readonly minutes: number | null }
  | { readonly kind: 'add' }
  | { readonly kind: 'duplicate'; readonly row: string }
  | { readonly kind: 'delete'; readonly row: string }

export const PRIORITY_MIN = -10
export const PRIORITY_MAX = 10

const toRow = (c: Category): TypeRow => ({
  id: c.id,
  label: c.label ?? c.id,
  enabled: c.enabled !== false,
  match: nonEmpty(c.match ?? {}),
  controls: c.controls ?? {}
})

/** The draft as config.json has it now: the built-in `bot` row in place and in full. */
export const draftFrom = (config: Pick<Config, 'categories' | 'categoryDefaults'>): TypesDraft => ({
  rows: effectiveCategories(config.categories).map(toRow),
  defaults: config.categoryDefaults
})

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const nonEmpty = (match: CategoryMatch): CategoryMatch =>
  Object.fromEntries(Object.entries(match).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : v !== undefined))) as CategoryMatch

/** The bot row as config.json should hold it: only globs and controls beyond the built-in. */
const botDelta = (row: TypeRow): Category => {
  const builtinMatch = BUILTIN_BOT.match ?? {}
  const extra = Object.fromEntries(
    MATCH_LISTS.map((k) => [k, (row.match[k] ?? []).filter((g) => !(builtinMatch[k] ?? []).includes(g))])
  ) as CategoryMatch
  const dispatched = row.match.dispatched !== builtinMatch.dispatched ? { dispatched: row.match.dispatched ?? false } : {}
  const match = nonEmpty({ ...extra, ...dispatched })
  const builtinControls = BUILTIN_BOT.controls ?? {}
  const controls = Object.fromEntries(Object.entries(row.controls).filter(([k, v]) => !same(builtinControls[k as keyof Controls], v)))
  return {
    id: BOT_ID,
    ...(row.label !== BUILTIN_BOT.label ? { label: row.label } : {}),
    ...(row.enabled ? {} : { enabled: false }),
    ...(Object.keys(match).length > 0 ? { match } : {}),
    ...(Object.keys(controls).length > 0 ? { controls } : {})
  }
}

const toCategory = (row: TypeRow): Category => {
  if (row.id === BOT_ID) return botDelta(row)
  const match = nonEmpty(row.match)
  return {
    id: row.id,
    ...(row.label !== row.id ? { label: row.label } : {}),
    ...(row.enabled ? {} : { enabled: false }),
    ...(Object.keys(match).length > 0 ? { match } : {}),
    ...(Object.keys(row.controls).length > 0 ? { controls: row.controls } : {})
  }
}

/**
 * The draft as one `config.set` patch. The bot row is left out when it is first and unchanged, so a
 * file that never listed it stays that way.
 */
export const toPatch = (draft: TypesDraft): { categories: Category[]; categoryDefaults: Controls } => {
  const rows = draft.rows.map(toCategory)
  const plainBot = (c: Category, i: number): boolean => i === 0 && c.id === BOT_ID && Object.keys(c).length === 1
  return { categories: rows.filter((c, i) => !plainBot(c, i)), categoryDefaults: draft.defaults }
}

/** How many rows differ from the saved config (order counts once), for "N unsaved changes". */
export const changeCount = (draft: TypesDraft, saved: TypesDraft): number => {
  const byId = new Map(saved.rows.map((r) => [r.id, r]))
  const rowChanges = draft.rows.filter((r) => !same(r, byId.get(r.id))).length
  const removed = saved.rows.filter((r) => !draft.rows.some((d) => d.id === r.id)).length
  const kept = draft.rows.filter((r) => byId.has(r.id)).map((r) => r.id)
  const order = same(kept, saved.rows.filter((r) => kept.includes(r.id)).map((r) => r.id)) ? 0 : 1
  return rowChanges + removed + order + (same(draft.defaults, saved.defaults) ? 0 : 1)
}

/** A control's value for a row, its own or the `other` row's. */
export const effective = (row: TypeRow | null, defaults: Controls): Controls => ({ ...defaults, ...(row?.controls ?? {}) })

/** Drawn faded: the row's value is the same as Everything else. */
export const inherited = (row: TypeRow, key: BoolControl, defaults: Controls): boolean => effective(row, defaults)[key] === defaults[key]

/** A cell that cannot do anything: auto jump and idle pickup only reach panes that are in line. */
export const cellWarning = (row: TypeRow | null, key: BoolControl, defaults: Controls): string | null => {
  const c = effective(row, defaults)
  return (key === 'autoJump' || key === 'idlePickup') && c[key] && !c.queue ? 'Needs In line' : null
}

/** "titles *-review +1": the first match field with its first glob, and how many more there are. */
export const matchSummary = (match: CategoryMatch): string => {
  const lists = MATCH_LISTS.filter((k) => (match[k] ?? []).length > 0)
  const total = lists.reduce((n, k) => n + (match[k] ?? []).length, 0) + (match.dispatched ? 1 : 0)
  if (total === 0) return 'matches nothing yet'
  const first = lists[0]
  const head = first ? `${first} ${(match[first] ?? [])[0]}` : 'dispatched'
  return total > 1 ? `${head} +${total - 1}` : head
}

/** An id from a label: lower case, letters, digits and dashes. */
export const idFromLabel = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const freeId = (base: string, rows: readonly TypeRow[]): string => {
  const start = base === '' || base === OTHER_ID ? 'type' : base
  const taken = new Set([...rows.map((r) => r.id), OTHER_ID])
  if (!taken.has(start)) return start
  let n = 2
  while (taken.has(`${start}-${n}`)) n += 1
  return `${start}-${n}`
}

const mapRow = (draft: TypesDraft, id: string, change: (row: TypeRow) => TypeRow): TypesDraft => ({
  ...draft,
  rows: draft.rows.map((r) => (r.id === id ? change(r) : r))
})

/** A cell click: a value equal to Everything else drops the key, so the row inherits again. */
const setControl = (row: TypeRow, key: keyof Controls, value: unknown, defaults: Controls): TypeRow => {
  const rest = Object.fromEntries(Object.entries(row.controls).filter(([k]) => k !== key))
  const keep = row.id === BOT_ID && key in (BUILTIN_BOT.controls ?? {})
  return { ...row, controls: same(value, defaults[key]) && !keep ? rest : { ...rest, [key]: value } }
}

/** One edit applied. Unknown rows, deleting the built-in row, and edits that would break it are ignored. */
export const applyEdit = (draft: TypesDraft, edit: TypeEdit): TypesDraft => {
  switch (edit.kind) {
    case 'cell':
      return edit.row === OTHER_ID
        ? { ...draft, defaults: { ...draft.defaults, [edit.key]: edit.value } }
        : mapRow(draft, edit.row, (r) => setControl(r, edit.key, edit.value, draft.defaults))
    case 'label':
      return mapRow(draft, edit.row, (r) => ({ ...r, label: edit.label }))
    case 'id':
      return edit.row === BOT_ID ? draft : mapRow(draft, edit.row, (r) => ({ ...r, id: edit.id.trim() }))
    case 'enabled':
      return mapRow(draft, edit.row, (r) => ({ ...r, enabled: edit.enabled }))
    case 'list':
      return mapRow(draft, edit.row, (r) => ({ ...r, match: { ...r.match, [edit.field]: [...edit.list] } }))
    case 'dispatched':
      return mapRow(draft, edit.row, (r) => ({ ...r, match: { ...r.match, dispatched: edit.on } }))
    case 'priority':
      return edit.row === OTHER_ID
        ? { ...draft, defaults: { ...draft.defaults, priority: edit.priority } }
        : mapRow(draft, edit.row, (r) => setControl(r, 'priority', edit.priority, draft.defaults))
    case 'notify-after':
      return edit.row === OTHER_ID
        ? { ...draft, defaults: { ...draft.defaults, notifyAfterMinutes: edit.minutes } }
        : mapRow(draft, edit.row, (r) => setControl(r, 'notifyAfterMinutes', edit.minutes, draft.defaults))
    case 'add': {
      const id = freeId('new-type', draft.rows)
      return { ...draft, rows: [...draft.rows, { id, label: 'New type', enabled: true, match: {}, controls: {} }] }
    }
    case 'duplicate': {
      const at = draft.rows.findIndex((r) => r.id === edit.row)
      const source = draft.rows[at]
      if (!source) return draft
      const copy: TypeRow =
        source.id === BOT_ID
          ? { ...source, id: freeId('bot-copy', draft.rows), label: `${source.label} copy` }
          : { ...source, id: freeId(`${source.id}-copy`, draft.rows), label: `${source.label} copy` }
      return { ...draft, rows: [...draft.rows.slice(0, at + 1), copy, ...draft.rows.slice(at + 1)] }
    }
    case 'delete':
      return edit.row === BOT_ID ? draft : { ...draft, rows: draft.rows.filter((r) => r.id !== edit.row) }
  }
}

/** Moves a row up (-1) or down (+1) in match order; `other` is not a row here, so it stays last. */
export const moveRow = (draft: TypesDraft, id: string, by: -1 | 1): TypesDraft => {
  const from = draft.rows.findIndex((r) => r.id === id)
  const to = from + by
  if (from === -1 || to < 0 || to >= draft.rows.length) return draft
  const rows = [...draft.rows]
  const [row] = rows.splice(from, 1)
  rows.splice(to, 0, row as TypeRow)
  return { ...draft, rows }
}

/**
 * What stops Save, per row id: a bad or doubled id, and whatever config.json's own check says
 * (src/categories.ts `checkCategory`). Rows that match nothing are fine to save; the grid says so.
 */
export const draftProblems = (draft: TypesDraft): Readonly<Record<string, readonly string[]>> => {
  const out: Record<string, string[]> = {}
  const add = (id: string, problem: string): void => void (out[id] = [...(out[id] ?? []), problem])
  draft.rows.forEach((row, i) => {
    if (row.id === '') add(row.id, 'The id is empty.')
    else if (row.id === OTHER_ID) add(row.id, '"other" is the Everything else row; pick another id.')
    else if (!/^[a-z0-9][a-z0-9-]*$/i.test(row.id)) add(row.id, 'Ids use letters, digits and dashes.')
    if (draft.rows.findIndex((r) => r.id === row.id) !== i) add(row.id, `Two types have the id "${row.id}".`)
    if (row.label.trim() === '') add(row.id, 'The label is empty.')
    checkCategory(toCategory(row), row.id).problems.forEach((p) => add(row.id, p))
  })
  return out
}
