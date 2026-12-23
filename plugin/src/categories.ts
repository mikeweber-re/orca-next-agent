// Session types: one ordered list of categories, first match wins. Each category narrows what Next
// Agent does for the panes in it (queue, counts, auto jump, auto-form, notifications,
// approve rules). Pure: no Orca calls; src/worker.ts gathers each pane's facts and asks `classify`.
//
// Global switches stay the masters (Orca autoNext, autoForm, rules.enabled,
// notify.enabled, allowTerminalSend): a category can only turn things off for its panes.

/** What a category may match on. Any listed field may match (fields are OR'd); globs are case-insensitive, `*` is any run. */
export type CategoryMatch = {
  readonly titles?: readonly string[]
  readonly workspaces?: readonly string[]
  readonly paths?: readonly string[]
  readonly projects?: readonly string[]
  readonly agents?: readonly string[]
  /** `local`, `paired`, or a glob on a paired host's id. */
  readonly hosts?: readonly string[]
  /** true: the pane runs a dispatched task (Orca's `agents.list` `task`). */
  readonly dispatched?: boolean
}

export type Controls = {
  /** In the jump line and the panel's list. */
  readonly queue: boolean
  /** Counted in the needs-you, working and idle status bar items. */
  readonly count: boolean
  /** Auto jump may jump to it. */
  readonly autoJump: boolean
  /** Auto-form may answer its forms. */
  readonly autoForm: boolean
  /** Long-wait notifications. */
  readonly notify: boolean
  /** Approve rules may answer its permission prompts (deny rules always apply). */
  readonly approveRules: boolean
  /** Counted in its own status bar item ("bots N"). */
  readonly statusItem: boolean
  /** A desktop notice before an idle pane's prompt cache goes cold (needs `agentStats.command`). */
  readonly coldAlert: boolean
  /** Ties in jump order: higher goes first (after pins, within the same state rank). */
  readonly priority: number
  /** Overrides notify.afterMinutes for its panes; null keeps it. */
  readonly notifyAfterMinutes: number | null
}

export type ControlKey = keyof Controls
export const BOOL_CONTROLS = ['queue', 'count', 'autoJump', 'autoForm', 'notify', 'approveRules', 'statusItem', 'coldAlert'] as const
/** Controls that no longer exist; older files still hold them, so they are ignored without a problem. */
const RETIRED_CONTROLS: readonly string[] = ['idlePickup']
export const MATCH_LISTS = ['titles', 'workspaces', 'paths', 'projects', 'agents', 'hosts'] as const

/** One row of `categories` in config.json. Omitted controls fall back to `categoryDefaults`. */
export type Category = {
  readonly id: string
  readonly label?: string
  /** false: the row is skipped (a built-in row can be switched off this way, not deleted). */
  readonly enabled?: boolean
  readonly match?: CategoryMatch
  readonly controls?: Partial<Controls>
}

/** The `other` row: what panes no category matches get, and what every row starts from. */
export const DEFAULT_CONTROLS: Controls = {
  queue: true,
  count: true,
  autoJump: true,
  autoForm: false,
  notify: true,
  approveRules: true,
  statusItem: false,
  coldAlert: false,
  priority: 0,
  notifyAfterMinutes: null
}

export const OTHER_ID = 'other'
export const BOT_ID = 'bot'

/**
 * The one built-in row, generic on purpose: orchestration launches (a dispatched task) and Orca's
 * structured agent sessions. Out of the line and the counts, with their own status bar item.
 */
export const BUILTIN_BOT: Category = {
  id: BOT_ID,
  label: 'Bots',
  match: { titles: ['structured-agent-session-*'], dispatched: true },
  controls: { queue: false, count: false, autoJump: false, autoForm: false, notify: false, statusItem: true, coldAlert: false }
}

/** What the worker knows about one pane. Unknown fields are null. */
export type PaneFacts = {
  readonly title: string | null
  readonly workspace: string | null
  readonly workspaceIds: readonly string[]
  readonly path: string | null
  readonly project: string | null
  readonly agent: string | null
  /** null: this machine; else the paired host's id. */
  readonly hostId: string | null
  readonly dispatched: boolean
}

export type Resolved = { readonly id: string; readonly label: string; readonly controls: Controls }

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const compiled = new Map<string, RegExp>()
/** `*` is any run of characters, the rest literal; whole string, any case. Compiled patterns are cached. */
export const glob = (pattern: string, text: string): boolean => {
  const key = pattern.trim()
  let re = compiled.get(key)
  if (!re) {
    re = new RegExp(`^${key.split('*').map(escape).join('.*')}$`, 'i')
    if (compiled.size > 500) compiled.clear()
    compiled.set(key, re)
  }
  return re.test(text.trim())
}

/** Why a glob is not usable, or null. Empty or whitespace-only globs would match nothing useful. */
export const globProblem = (pattern: unknown): string | null =>
  typeof pattern !== 'string' ? 'expected a string' : pattern.trim() === '' ? 'empty glob' : null

const anyGlob = (globs: readonly string[] | undefined, texts: readonly (string | null)[]): boolean =>
  (globs ?? []).some((g) => texts.some((t) => t !== null && t !== '' && glob(g, t)))

const hostMatches = (globs: readonly string[] | undefined, hostId: string | null): boolean =>
  (globs ?? []).some((g) => {
    const want = g.trim().toLowerCase()
    if (want === 'local') return hostId === null
    if (want === 'paired') return hostId !== null
    return hostId !== null && glob(g, hostId)
  })

/** Whether the pane matches the row. A row with no match fields matches nothing. */
export const matches = (match: CategoryMatch | undefined, pane: PaneFacts): boolean => {
  if (!match) return false
  return (
    anyGlob(match.titles, [pane.title]) ||
    anyGlob(match.workspaces, [pane.workspace, ...pane.workspaceIds]) ||
    anyGlob(match.paths, [pane.path]) ||
    anyGlob(match.projects, [pane.project]) ||
    anyGlob(match.agents, [pane.agent]) ||
    hostMatches(match.hosts, pane.hostId) ||
    (match.dispatched === true && pane.dispatched)
  )
}

const mergeMatch = (a: CategoryMatch | undefined, b: CategoryMatch | undefined): CategoryMatch => ({
  ...Object.fromEntries(MATCH_LISTS.map((k) => [k, [...(a?.[k] ?? []), ...(b?.[k] ?? [])]])),
  ...(a?.dispatched !== undefined || b?.dispatched !== undefined ? { dispatched: b?.dispatched ?? a?.dispatched } : {})
})

/**
 * The rows in match order. The built-in `bot` row goes first unless config lists a row with id
 * `bot`: then it sits where that row is, with that row's extra globs added and its controls laid over.
 */
export const effectiveCategories = (rows: readonly Category[]): readonly Category[] => {
  const userBot = rows.find((r) => r.id === BOT_ID)
  const bot: Category = userBot
    ? {
        ...BUILTIN_BOT,
        ...userBot,
        match: mergeMatch(BUILTIN_BOT.match, userBot.match),
        controls: { ...BUILTIN_BOT.controls, ...userBot.controls }
      }
    : BUILTIN_BOT
  const listed = rows.filter((r) => r.id !== OTHER_ID).map((r) => (r.id === BOT_ID ? bot : r))
  return userBot ? listed : [bot, ...listed]
}

/** The first enabled row the pane matches, or `other`. */
export const classify = (pane: PaneFacts, rows: readonly Category[], defaults: Controls): Resolved => {
  const row = effectiveCategories(rows).find((r) => r.enabled !== false && matches(r.match, pane))
  if (!row) return { id: OTHER_ID, label: 'Other', controls: defaults }
  return { id: row.id, label: row.label ?? row.id, controls: { ...defaults, ...row.controls } }
}

/** Old `autoForm.workspaces` / `blockWorkspaces` as category rows: blocked first, then allowed. */
export const migrateAutoFormScope = (allow: readonly string[], block: readonly string[]): Category[] => [
  ...(block.length > 0 ? [{ id: 'blocked', label: 'Blocked (from autoForm.blockWorkspaces)', match: { workspaces: [...block] }, controls: { autoForm: false } }] : []),
  ...(allow.length > 0 ? [{ id: 'auto-form', label: 'Auto-form (from autoForm.workspaces)', match: { workspaces: [...allow] }, controls: { autoForm: true } }] : [])
]

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One checked row and what was wrong with it (bad globs are dropped, one problem each). */
export type CheckedRow = { readonly row: Category | null; readonly problems: readonly string[] }

const ROW_KEYS = ['id', 'label', 'enabled', 'match', 'controls']

/** Checks one config row; a row with no usable id is skipped. Bad globs and controls are dropped with a problem. */
export const checkCategory = (raw: unknown, path: string): CheckedRow => {
  if (!isObject(raw)) return { row: null, problems: [`${path}: expected an object; row skipped`] }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') return { row: null, problems: [`${path}.id: expected a non-empty string; row skipped`] }
  if (raw.id === OTHER_ID) return { row: null, problems: [`${path}: "other" is the fallback row; set categoryDefaults instead; row skipped`] }
  const problems: string[] = Object.keys(raw)
    .filter((k) => !ROW_KEYS.includes(k))
    .map((k) => `${path}.${k}: unknown key`)
  const label = typeof raw.label === 'string' ? raw.label : undefined
  if (raw.label !== undefined && label === undefined) problems.push(`${path}.label: expected a string`)
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : undefined
  if (raw.enabled !== undefined && enabled === undefined) problems.push(`${path}.enabled: expected a boolean`)
  const match: Record<string, unknown> = {}
  if (raw.match !== undefined) {
    if (!isObject(raw.match)) problems.push(`${path}.match: expected an object`)
    else {
      for (const [key, value] of Object.entries(raw.match)) {
        if (key === 'dispatched') {
          if (typeof value === 'boolean') match.dispatched = value
          else problems.push(`${path}.match.dispatched: expected a boolean`)
        } else if ((MATCH_LISTS as readonly string[]).includes(key)) {
          if (!Array.isArray(value)) {
            problems.push(`${path}.match.${key}: expected an array of globs`)
            continue
          }
          const good = value.filter((g, i) => {
            const why = globProblem(g)
            if (why) problems.push(`${path}.match.${key}[${i}]: ${why}; glob ignored`)
            return why === null
          })
          match[key] = good
        } else problems.push(`${path}.match.${key}: unknown key`)
      }
    }
  }
  const controls = checkControls(raw.controls, `${path}.controls`)
  return {
    row: {
      id: raw.id,
      ...(label !== undefined ? { label } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(Object.keys(match).length > 0 ? { match: match as CategoryMatch } : {}),
      ...(Object.keys(controls.value).length > 0 ? { controls: controls.value } : {})
    },
    problems: [...problems, ...controls.problems]
  }
}

/** Controls as config.json gives them: booleans, `priority` -100..100, `notifyAfterMinutes` at least 1 or null. */
export const checkControls = (raw: unknown, path: string): { value: Partial<Controls>; problems: string[] } => {
  if (raw === undefined) return { value: {}, problems: [] }
  if (!isObject(raw)) return { value: {}, problems: [`${path}: expected an object`] }
  const value: Record<string, unknown> = {}
  const problems: string[] = []
  for (const [key, v] of Object.entries(raw)) {
    if (RETIRED_CONTROLS.includes(key)) continue
    if ((BOOL_CONTROLS as readonly string[]).includes(key)) {
      if (typeof v === 'boolean') value[key] = v
      else problems.push(`${path}.${key}: expected a boolean`)
    } else if (key === 'priority') {
      if (typeof v !== 'number' || !Number.isFinite(v)) problems.push(`${path}.priority: expected a number`)
      else {
        const clamped = Math.min(100, Math.max(-100, Math.round(v)))
        if (clamped !== v) problems.push(`${path}.priority: ${v} is outside -100..100 or not whole; using ${clamped}`)
        value.priority = clamped
      }
    } else if (key === 'notifyAfterMinutes') {
      if (v === null) value.notifyAfterMinutes = null
      else if (typeof v === 'number' && Number.isFinite(v) && v >= 1) value.notifyAfterMinutes = v
      else problems.push(`${path}.notifyAfterMinutes: expected a number at least 1, or null`)
    } else problems.push(`${path}.${key}: unknown key`)
  }
  return { value: value as Partial<Controls>, problems }
}

/** What the settings view calls the `other` row. */
export const OTHER_LABEL = 'Everything else'

/** What the panel calls the type with this id; a type no longer in config.json goes by its id. */
export const typeLabel = (id: string, rows: readonly Category[]): string =>
  id === OTHER_ID ? OTHER_LABEL : (effectiveCategories(rows).find((r) => r.id === id)?.label ?? id)

/** One pane the worker knows, for `landings`. */
export type KnownPane = { readonly key: string; readonly title: string; readonly facts: PaneFacts }

/** One pane under a draft: the type it lands in, and the one it leaves when that differs. */
export type Landing = {
  readonly key: string
  readonly title: string
  readonly id: string
  readonly label: string
  readonly was?: { readonly id: string; readonly label: string }
}

const named = (r: Resolved): { id: string; label: string } => ({ id: r.id, label: r.id === OTHER_ID ? OTHER_LABEL : r.label })

/**
 * "Who lands where": each pane's type under the draft rows, and under the rows in use now. Pure; the
 * worker's `categories.preview` feeds it the panes it knows. At most `limit` panes, in the order given.
 */
export const landings = (
  panes: readonly KnownPane[],
  draft: { readonly rows: readonly Category[]; readonly defaults: Controls },
  now: { readonly rows: readonly Category[]; readonly defaults: Controls },
  limit: number = 60
): Landing[] =>
  panes.slice(0, limit).map(({ key, title, facts }) => {
    const next = named(classify(facts, draft.rows, draft.defaults))
    const before = named(classify(facts, now.rows, now.defaults))
    return { key, title, ...next, ...(before.id !== next.id ? { was: before } : {}) }
  })
