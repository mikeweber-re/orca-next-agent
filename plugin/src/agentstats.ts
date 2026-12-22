// Context and cache figures for agent rows, from a program the person names in config.json
// (`agentStats.command`). It prints the Agent Cards stats contract v1 (orca-agent-cards
// docs/CONTRACTS.md): a JSON array, one object per agent, joined on the Orca terminal handle. The
// parser is a copy of that repo's contract.ts, so neither repo imports the other. Pure: src/orcacli.ts
// runs the program.

/** A free-form value a source adds; the expanded card lists them. */
export type ExtraValue = string | number | boolean | null

/** One agent's stats, as the source sent them, checked. Times are epoch seconds. */
export type AgentStats = {
  /** The Orca terminal handle (`term_...`), what `agents.list` calls `terminalId`. */
  readonly handle: string
  /** The agent's session id, when the source knows it. */
  readonly sessionId?: string
  /** The source's own name for this agent (a session or seat name). */
  readonly session?: string
  /** A display title; wins over Orca's title. */
  readonly label?: string
  readonly contextUsed?: number
  readonly contextWindow?: number
  /** Percent of the context window left (0 to 100). Derived from used and window when absent. */
  readonly contextLeftPct?: number
  /** Where the agent compacts, in tokens, when it does so before the window is full. */
  readonly compactWindow?: number
  /** When the prompt cache goes cold (epoch s). */
  readonly cacheExpiresAt?: number
  readonly cacheTtlSec?: number
  /** When the agent's last turn ended (epoch s). */
  readonly lastTurnAt?: number
  readonly model?: string
  readonly stopReason?: string
  readonly extra?: Readonly<Record<string, ExtraValue>>
}

export type ParsedStats = { readonly stats: readonly AgentStats[]; readonly problems: readonly string[] }

type Json = unknown
type Fields = Readonly<Record<string, Json>>

const isRecord = (value: Json): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

const NUMBER_FIELDS = ['contextUsed', 'contextWindow', 'contextLeftPct', 'compactWindow', 'cacheExpiresAt', 'cacheTtlSec', 'lastTurnAt'] as const
const STRING_FIELDS = ['sessionId', 'session', 'label', 'model', 'stopReason'] as const
type NumberField = (typeof NUMBER_FIELDS)[number]
type StringField = (typeof STRING_FIELDS)[number]
const KNOWN = new Set<string>(['handle', 'extra', ...NUMBER_FIELDS, ...STRING_FIELDS])

const isExtraValue = (value: Json): value is ExtraValue =>
  value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))

/** One entry, or why it was dropped. Bad optional fields are left out (with a problem); a missing handle drops the entry. */
export const parseEntry = (value: Json, where: string): { stats: AgentStats | null; problems: string[] } => {
  if (!isRecord(value)) return { stats: null, problems: [`${where}: not an object`] }
  const handle = value.handle
  if (typeof handle !== 'string' || handle.trim() === '') return { stats: null, problems: [`${where}: no handle`] }
  const problems: string[] = []
  const numbers = NUMBER_FIELDS.flatMap((key): [NumberField, number][] => {
    const v = value[key]
    if (v === undefined || v === null) return []
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return [[key, v]]
    problems.push(`${where}: ${key} is not a number of 0 or more`)
    return []
  })
  const strings = STRING_FIELDS.flatMap((key): [StringField, string][] => {
    const v = value[key]
    if (v === undefined || v === null || v === '') return []
    if (typeof v === 'string') return [[key, v]]
    problems.push(`${where}: ${key} is not a string`)
    return []
  })
  const extra = parseExtra(value.extra, where, problems)
  const unknown = Object.keys(value).filter((key) => !KNOWN.has(key))
  if (unknown.length > 0) problems.push(`${where}: unknown field(s) ${unknown.join(', ')} (put them in extra)`)
  const stats: AgentStats = {
    handle,
    ...Object.fromEntries(strings),
    ...Object.fromEntries(numbers.map(([key, v]) => [key, key === 'contextLeftPct' ? Math.min(v, 100) : v])),
    ...(extra ? { extra } : {})
  }
  return { stats, problems }
}

const parseExtra = (value: Json, where: string, problems: string[]): Readonly<Record<string, ExtraValue>> | undefined => {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) {
    problems.push(`${where}: extra is not an object`)
    return undefined
  }
  const kept = Object.entries(value).filter((entry): entry is [string, ExtraValue] => isExtraValue(entry[1]))
  if (kept.length < Object.keys(value).length) problems.push(`${where}: extra values must be strings, numbers, booleans or null`)
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

/**
 * A source's whole answer: an array of entries (or one entry, for a file per agent). Later
 * entries for the same handle replace earlier ones.
 */
export const parseStats = (value: Json, where = 'stats'): ParsedStats => {
  const list = Array.isArray(value) ? value : isRecord(value) ? [value] : null
  if (list === null) return { stats: [], problems: [`${where}: expected a JSON array of objects`] }
  const parsed = list.map((item, index) => parseEntry(item, Array.isArray(value) ? `${where}[${index}]` : where))
  const byHandle = new Map(parsed.flatMap(({ stats }) => (stats ? [[stats.handle, stats] as const] : [])))
  return { stats: [...byHandle.values()], problems: parsed.flatMap(({ problems }) => problems) }
}

/** Text from a command or file, parsed. */
export const parseStatsText = (text: string, where = 'stats'): ParsedStats => {
  try {
    return parseStats(JSON.parse(text) as Json, where)
  } catch (error) {
    return { stats: [], problems: [`${where}: not JSON (${error instanceof Error ? error.message : String(error)})`] }
  }
}

/** Percent of the window left: the source's figure, else derived from used and window, else unknown. */
export const leftPct = (stats: Pick<AgentStats, 'contextLeftPct' | 'contextUsed' | 'contextWindow'>): number | undefined =>
  stats.contextLeftPct ??
  (stats.contextUsed !== undefined && stats.contextWindow ? Math.max(0, 100 - (stats.contextUsed / stats.contextWindow) * 100) : undefined)

// --- What the panel gets ---

/** One agent's figures as its row shows them. Times are ms, sizes tokens. */
export type RowStats = {
  readonly contextLeftPct?: number
  readonly contextUsed?: number
  readonly contextWindow?: number
  /** Where the agent compacts, when that is before the window is full. */
  readonly compactWindow?: number
  /** When the prompt cache goes cold (ms). */
  readonly cacheExpiresAt?: number
  /** How long the cache lasts after a turn (ms). */
  readonly cacheTtlMs?: number
}

/** `byKey`: by terminal id, which is a local row's key. `error`: why the last read failed; the figures are then the ones before it. */
export type AgentStatsPayload = {
  readonly byKey: Readonly<Record<string, RowStats>>
  /** When the source last answered (ms); null before its first answer, and with no source. */
  readonly readAt: number | null
  readonly error: string | null
}

export const NO_AGENT_STATS: AgentStatsPayload = { byKey: {}, readAt: null, error: null }

const toRowStats = (s: AgentStats): RowStats => {
  const left = leftPct(s)
  return {
    ...(left !== undefined ? { contextLeftPct: left } : {}),
    ...(s.contextUsed !== undefined ? { contextUsed: s.contextUsed } : {}),
    ...(s.contextWindow !== undefined ? { contextWindow: s.contextWindow } : {}),
    ...(s.compactWindow !== undefined ? { compactWindow: s.compactWindow } : {}),
    ...(s.cacheExpiresAt !== undefined ? { cacheExpiresAt: s.cacheExpiresAt * 1000 } : {}),
    ...(s.cacheTtlSec !== undefined ? { cacheTtlMs: s.cacheTtlSec * 1000 } : {})
  }
}

/** The figures by terminal id; an agent with none to show is left out. */
export const toByKey = (stats: readonly AgentStats[]): Readonly<Record<string, RowStats>> =>
  Object.fromEntries(stats.map((s) => [s.handle, toRowStats(s)] as const).filter(([, row]) => row.contextLeftPct !== undefined || row.cacheExpiresAt !== undefined))
