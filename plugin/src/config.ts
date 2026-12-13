// The client config in `~/.orca-next-agent/config.json`: its shape, defaults and a forgiving parser.
// Pure: no file access here (see src/config-files.ts). Orca Settings keep `includeDone`, `autoNext`
// and `shortcuts`; this file holds everything else.
//
// Adding an option: add it to `Config`, `DEFAULT_CONFIG` and `SPEC`, and document it in
// `plugin/.orca-next-agent/config.example.jsonc` (src/config.test.ts checks the example parses to exactly
// `DEFAULT_CONFIG`).

export type Config = {
  /** Shape version, so a later shape can migrate an older file. */
  readonly version: 1
  readonly statusBar: {
    /** Show the "N agents need you" item. */
    readonly needsYou: boolean
    /** Show the "Auto: on/off" item. */
    readonly autoJump: boolean
  }
  readonly panel: {
    /** Draw the sidebar panel's list. Off: the panel says it is turned off, and the worker stops posting rows to it. */
    readonly enabled: boolean
  }
  readonly pendingTool: {
    /** Show the tool call each agent is waiting to run on its panel row. */
    readonly enabled: boolean
  }
  readonly notify: {
    /** Send desktop notifications for long waits. */
    readonly enabled: boolean
    /** Notify once per wait after an agent has waited this many minutes (at least 1). */
    readonly afterMinutes: number
    /** Also notify when the line goes from empty to one agent. */
    readonly onFirst: boolean
  }
  readonly snooze: {
    /** Show the panel's Snooze button. Off: no agent is snoozed. */
    readonly enabled: boolean
    /** How long a snooze hides an agent, in minutes (at least 1). */
    readonly minutes: number
  }
  readonly pin: {
    /** Show the panel's Pin button. Off: no agent is pinned. */
    readonly enabled: boolean
  }
  readonly preview: {
    /** Show the last lines of each waiting agent's terminal under its card in the panel. */
    readonly enabled: boolean
    /** How many lines to show, 1 to 60. */
    readonly lines: number
  }
  readonly stats: {
    /** Record every finished wait and show today's stats in the panel. */
    readonly enabled: boolean
    /** How many days of waits to keep, today included (at least 1). */
    readonly days: number
  }
  readonly resume: {
    /** Keep agents whose terminal closed while they waited, and offer Resume in the panel. */
    readonly enabled: boolean
    /** Minutes a lost agent stays in the panel's Stalled section (at least 1). */
    readonly keepMinutes: number
  }
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  statusBar: { needsYou: true, autoJump: true },
  panel: { enabled: true },
  pendingTool: { enabled: true },
  notify: { enabled: true, afterMinutes: 10, onFirst: false },
  snooze: { enabled: true, minutes: 10 },
  pin: { enabled: true },
  preview: { enabled: true, lines: 12 },
  stats: { enabled: true, days: 7 },
  resume: { enabled: true, keepMinutes: 60 }
}

/** What one leaf accepts. `oneOf` covers unions of literals; `int` rounds and clamps a number into its range. */
type Leaf =
  | { readonly kind: 'boolean' }
  | { readonly kind: 'number'; readonly min: number }
  | { readonly kind: 'oneOf'; readonly values: readonly (string | number)[] }
  | { readonly kind: 'int'; readonly min: number; readonly max: number }
type Spec = { readonly [key: string]: Leaf | Spec }

const bool: Leaf = { kind: 'boolean' }

/** Mirrors `Config`; `parseConfig` checks a file against it. */
const SPEC: Spec = {
  version: { kind: 'oneOf', values: [1] },
  statusBar: { needsYou: bool, autoJump: bool },
  panel: { enabled: bool },
  pendingTool: { enabled: bool },
  notify: { enabled: bool, afterMinutes: { kind: 'number', min: 1 }, onFirst: bool },
  snooze: { enabled: bool, minutes: { kind: 'number', min: 1 } },
  pin: { enabled: bool },
  preview: { enabled: bool, lines: { kind: 'int', min: 1, max: 60 } },
  stats: { enabled: bool, days: { kind: 'number', min: 1 } },
  resume: { enabled: bool, keepMinutes: { kind: 'number', min: 1 } }
}

export type ParsedConfig = { readonly config: Config; readonly problems: readonly string[] }

const isLeaf = (spec: Leaf | Spec): spec is Leaf => typeof spec.kind === 'string'

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const typeName = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)

/** A leaf's value (`value` set) or why it keeps the default; an out-of-range `int` gets both. */
type LeafResult = { readonly value?: unknown; readonly problem?: string }

const checkLeaf = (leaf: Leaf, value: unknown, path: string): LeafResult => {
  if (leaf.kind === 'boolean') return typeof value === 'boolean' ? { value } : { problem: `${path}: expected a boolean, got ${typeName(value)}` }
  if (leaf.kind === 'int') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { problem: `${path}: expected a number, got ${typeName(value)}` }
    const clamped = Math.min(leaf.max, Math.max(leaf.min, Math.round(value)))
    return clamped === value ? { value } : { value: clamped, problem: `${path}: ${value} is outside ${leaf.min}..${leaf.max} or not whole; using ${clamped}` }
  }
  if (leaf.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { problem: `${path}: expected a number, got ${typeName(value)}` }
    return value >= leaf.min ? { value } : { problem: `${path}: expected at least ${leaf.min}, got ${value}` }
  }
  return leaf.values.includes(value as string | number)
    ? { value }
    : { problem: `${path}: expected one of ${leaf.values.map((v) => JSON.stringify(v)).join(', ')}, got ${JSON.stringify(value)}` }
}

/** Lays `raw` over `defaults` key by key, following `spec`. Bad or missing values keep the default. */
const merge = (spec: Spec, defaults: Readonly<Record<string, unknown>>, raw: unknown, prefix: string): ParsedConfigLoose => {
  const at = (key: string): string => (prefix ? `${prefix}.${key}` : key)
  if (!isObject(raw)) {
    return { value: defaults, problems: [`${prefix || 'config'}: expected an object, got ${typeName(raw)}`] }
  }
  const unknown = Object.keys(raw)
    .filter((key) => !(key in spec))
    .map((key) => `${at(key)}: unknown key`)
  const parts = Object.entries(spec).map(([key, child]): [string, ParsedConfigLoose] => {
    if (!(key in raw)) return [key, { value: defaults[key], problems: [] }]
    if (isLeaf(child)) {
      const { value, problem } = checkLeaf(child, raw[key], at(key))
      return [key, { value: value ?? defaults[key], problems: problem ? [problem] : [] }]
    }
    return [key, merge(child, defaults[key] as Readonly<Record<string, unknown>>, raw[key], at(key))]
  })
  return {
    value: Object.fromEntries(parts.map(([key, part]) => [key, part.value])),
    problems: [...unknown, ...parts.flatMap(([, part]) => part.problems)]
  }
}

type ParsedConfigLoose = { readonly value: unknown; readonly problems: readonly string[] }

/**
 * A partial config file laid over the defaults. Never throws: wrong types, values outside a union
 * and unknown keys are reported in `problems` and the default stays.
 */
export const parseConfig = (raw: unknown): ParsedConfig => {
  const { value, problems } = merge(SPEC, DEFAULT_CONFIG, raw, '')
  return { config: value as Config, problems }
}

/** Parses the file's text; a JSON syntax error is one problem and every default stays. */
export const parseConfigText = (text: string): ParsedConfig => {
  try {
    return parseConfig(JSON.parse(text))
  } catch (error) {
    return { config: DEFAULT_CONFIG, problems: [`config.json is not valid JSON (${error instanceof Error ? error.message : String(error)})`] }
  }
}

/** The file written on first run: every default, pretty-printed. */
export const defaultConfigText = (): string => `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`
