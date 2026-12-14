// The client config in `~/.orca-next-agent/config.json`: its shape, defaults and a forgiving parser.
// Pure: no file access here (see src/config-files.ts). Orca Settings keep `includeDone`, `autoNext`
// and `shortcuts`; this file holds everything else.
//
// Adding an option: add it to `Config`, `DEFAULT_CONFIG` and `SPEC`, and document it in
// `plugin/.orca-next-agent/config.example.jsonc` (src/config.test.ts checks the example parses to exactly
// `DEFAULT_CONFIG`).

/** How the panel groups who is waiting. */
export const GROUP_BY = ['none', 'workspace', 'project'] as const
export type GroupBy = (typeof GROUP_BY)[number]

import { ruleProblem, type Rule } from './rules'
import { DEFAULT_AUTO_FORM, type AutoFormConfig } from './autoform'

/** A quick-answer button: `text` is typed into the agent's terminal, then Enter when `enter`. */
export type AnswerButton = { readonly label: string; readonly text: string; readonly enter: boolean }

/** What a feed button types into the agent's terminal: `text`, then Enter when `enter`. */
export type TypedAnswer = { readonly text: string; readonly enter: boolean }

/** The panel's tabs before 0.6.0. Still parsed (`feed.defaultTab`), so older files stay clean, but unused. */
export const FEED_TABS = ['feed', 'line'] as const
export type FeedTab = (typeof FEED_TABS)[number]

export type Config = {
  /** Shape version, so a later shape can migrate an older file. */
  readonly version: 1
  readonly statusBar: {
    /** Show the "N agents need you" item. */
    readonly needsYou: boolean
    /** Show the "Auto" item. */
    readonly autoJump: boolean
    /** Show the count of working agents. */
    readonly working: boolean
    /** Show the count of finished, idle agents. */
    readonly idle: boolean
  }
  readonly panel: {
    /** Draw the sidebar panel's list. Off: the panel says it is turned off, and the worker stops posting rows to it. */
    readonly enabled: boolean
    /** One section per workspace or per project, or one flat list. */
    readonly groupBy: GroupBy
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
    /** Show what each waiting agent asks on its open card in the panel. */
    readonly enabled: boolean
    /** How many lines to show with `cleanup` off, 1 to 60; with it on, the full prompt holds at least these. */
    readonly lines: number
    /** Drop agent TUI chrome (input box, status and footer lines, spinners); a finished turn shows its last message. */
    readonly cleanup: boolean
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
  readonly answers: {
    /** Show answer buttons (and the reply box when `reply`) on each local agent's card. */
    readonly enabled: boolean
    /** The buttons, in order. The defaults fit Claude Code's permission menu. */
    readonly buttons: readonly AnswerButton[]
    /** Show a text box that types its text into the terminal and presses Enter. */
    readonly reply: boolean
  }
  readonly rules: {
    /** Apply `list`. Off: no call is refused or approved by the plugin. */
    readonly enabled: boolean
    /** Approve and deny rules; deny wins (see src/rules.ts). */
    readonly list: readonly Rule[]
  }
  readonly feed: {
    /** Show Approve and Deny on permission requests, and the Resolved section. Off: neither, and the worker refuses those answers. */
    readonly enabled: boolean
    /** Accepted but unused since 0.6.0: the panel has no tabs. */
    readonly defaultTab: FeedTab
    /** How many resolved requests the feed keeps, in worker memory (0 to 200). */
    readonly historySize: number
    /** What Approve types. The default fits Claude Code's permission menu (1 is Yes). */
    readonly approveAnswer: TypedAnswer
    /** What Deny types. The default is Esc, which cancels every Claude Code permission menu. */
    readonly denyAnswer: TypedAnswer
  }
  /** Where and how auto-form may answer forms (src/autoform.ts). The Orca setting `autoForm` turns it on. */
  readonly autoForm: AutoFormConfig
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  statusBar: { needsYou: true, autoJump: true, working: true, idle: true },
  panel: { enabled: true, groupBy: 'workspace' },
  pendingTool: { enabled: true },
  notify: { enabled: true, afterMinutes: 10, onFirst: false },
  snooze: { enabled: true, minutes: 10 },
  pin: { enabled: true },
  preview: { enabled: true, lines: 12, cleanup: true },
  stats: { enabled: true, days: 7 },
  resume: { enabled: true, keepMinutes: 60 },
  answers: {
    enabled: true,
    // Claude Code's permission menu takes the digit alone (no Enter): 1 is Yes, 2 is "Yes, and
    // don't ask again" for this kind of call. Its No is 3 or 4 depending on the menu, so No is Esc
    // (cancel), which every menu takes.
    buttons: [
      { label: 'Yes', text: '1', enter: false },
      { label: 'Yes, always', text: '2', enter: false },
      { label: 'No', text: '\u001b', enter: false }
    ],
    reply: true
  },
  rules: { enabled: false, list: [] },
  feed: {
    enabled: true,
    defaultTab: 'feed',
    historySize: 30,
    approveAnswer: { text: '1', enter: false },
    denyAnswer: { text: '\u001b', enter: false }
  },
  autoForm: DEFAULT_AUTO_FORM
}

/** What one leaf accepts. `oneOf` covers unions of literals; `int` rounds and clamps a number into its range. */
type Leaf =
  | { readonly kind: 'boolean' }
  | { readonly kind: 'number'; readonly min: number }
  | { readonly kind: 'oneOf'; readonly values: readonly (string | number)[] }
  | { readonly kind: 'int'; readonly min: number; readonly max: number }
  | { readonly kind: 'buttons' }
  | { readonly kind: 'rules' }
  | { readonly kind: 'string' }
  | { readonly kind: 'strings' }
type Spec = { readonly [key: string]: Leaf | Spec }

const bool: Leaf = { kind: 'boolean' }
const typed: Spec = { text: { kind: 'string' }, enter: bool }

/** Mirrors `Config`; `parseConfig` checks a file against it. */
const SPEC: Spec = {
  version: { kind: 'oneOf', values: [1] },
  statusBar: { needsYou: bool, autoJump: bool, working: bool, idle: bool },
  panel: { enabled: bool, groupBy: { kind: 'oneOf', values: GROUP_BY } },
  pendingTool: { enabled: bool },
  notify: { enabled: bool, afterMinutes: { kind: 'number', min: 1 }, onFirst: bool },
  snooze: { enabled: bool, minutes: { kind: 'number', min: 1 } },
  pin: { enabled: bool },
  preview: { enabled: bool, lines: { kind: 'int', min: 1, max: 60 }, cleanup: bool },
  stats: { enabled: bool, days: { kind: 'number', min: 1 } },
  resume: { enabled: bool, keepMinutes: { kind: 'number', min: 1 } },
  answers: { enabled: bool, buttons: { kind: 'buttons' }, reply: bool },
  rules: { enabled: bool, list: { kind: 'rules' } },
  feed: {
    enabled: bool,
    defaultTab: { kind: 'oneOf', values: FEED_TABS },
    historySize: { kind: 'int', min: 0, max: 200 },
    approveAnswer: typed,
    denyAnswer: typed
  },
  autoForm: {
    workspaces: { kind: 'strings' },
    blockWorkspaces: { kind: 'strings' },
    agents: { kind: 'strings' },
    denyWords: { kind: 'strings' },
    perHour: { kind: 'int', min: 0, max: 100 },
    delayMinutes: { kind: 'number', min: 0 },
    log: { enabled: bool, path: { kind: 'string' } }
  }
}

export type ParsedConfig = { readonly config: Config; readonly problems: readonly string[] }

const isLeaf = (spec: Leaf | Spec): spec is Leaf => typeof spec.kind === 'string'

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const typeName = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)

/**
 * A leaf's value (`value` set) or why it keeps the default; an out-of-range `int` gets both, and so
 * does a rule list with bad rules (they are skipped, one problem each).
 */
type LeafResult = { readonly value?: unknown; readonly problem?: string | readonly string[] }

const isButton = (value: unknown): value is AnswerButton =>
  isObject(value) && typeof value.label === 'string' && value.label !== '' && typeof value.text === 'string' && typeof value.enter === 'boolean'

const checkLeaf = (leaf: Leaf, value: unknown, path: string): LeafResult => {
  if (leaf.kind === 'rules') {
    if (!Array.isArray(value)) return { problem: `${path}: expected an array, got ${typeName(value)}` }
    const checked = value.map((item, index) => ({ item, problem: ruleProblem(item), index }))
    const bad = checked.flatMap(({ problem, index }) => (problem ? [`${path}[${index}]: ${problem}; rule skipped`] : []))
    return { value: checked.filter(({ problem }) => problem === null).map(({ item }) => item), ...(bad.length > 0 ? { problem: bad } : {}) }
  }
  if (leaf.kind === 'buttons') {
    if (!Array.isArray(value)) return { problem: `${path}: expected an array, got ${typeName(value)}` }
    const bad = value.findIndex((item) => !isButton(item))
    return bad === -1 ? { value } : { problem: `${path}[${bad}]: expected { label: non-empty string, text: string, enter: boolean }` }
  }
  if (leaf.kind === 'strings') {
    return Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? { value }
      : { problem: `${path}: expected an array of strings, got ${typeName(value)}` }
  }
  if (leaf.kind === 'string') return typeof value === 'string' ? { value } : { problem: `${path}: expected a string, got ${typeName(value)}` }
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
      return [key, { value: value ?? defaults[key], problems: problem === undefined ? [] : [problem].flat() }]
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

type DeepPartial<T> = { readonly [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

/** What the panel may change in `config.json` (worker request `config.set`). `version` is the file's own. */
export type ConfigPatch = DeepPartial<Omit<Config, 'version'>>

const deepMerge = (base: Readonly<Record<string, unknown>>, patch: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries([
    ...Object.entries(base),
    ...Object.entries(patch).map(([key, value]): [string, unknown] => [
      key,
      isObject(value) && isObject(base[key]) ? deepMerge(base[key] as Readonly<Record<string, unknown>>, value) : value
    ])
  ])

export type PatchResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string }

/**
 * Lays `patch` over the file's current text and returns the text to write. Everything else in the
 * file stays as the person wrote it (even keys the plugin does not know). Refuses a patch
 * `parseConfig` finds a problem in, and a file that is not a JSON object, rather than overwrite it.
 */
export const patchConfigText = (text: string | null, patch: ConfigPatch): PatchResult => {
  const problems = parseConfig(patch).problems
  if (problems.length > 0) return { ok: false, message: `config.set refused: ${problems.join('; ')}` }
  let raw: unknown
  try {
    raw = text === null ? DEFAULT_CONFIG : JSON.parse(text)
  } catch (error) {
    return { ok: false, message: `config.json is not valid JSON, so it was left alone (${error instanceof Error ? error.message : String(error)})` }
  }
  if (!isObject(raw)) return { ok: false, message: 'config.json is not a JSON object, so it was left alone' }
  return { ok: true, text: `${JSON.stringify(deepMerge(raw, patch), null, 2)}\n` }
}
