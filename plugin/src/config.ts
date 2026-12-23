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

/** Where the panel's bar sits: `top` (the list under it) or `bottom` (a mirror: the bar at the bottom, the list above it). */
export const PANEL_LAYOUT = ['top', 'bottom'] as const
export type PanelLayout = (typeof PANEL_LAYOUT)[number]

/** Who goes first in line among equals: the longest wait, or the quickest to answer (src/order.ts). */
export const JUMP_ORDER = ['oldest', 'quick'] as const
export type JumpOrder = (typeof JUMP_ORDER)[number]

import { ruleProblem, type Rule } from './rules'
import { allowProblem, DEFAULT_AUTO_FORM, type AutoFormConfig } from './autoform'
import { checkCategory, checkControls, DEFAULT_CONTROLS, migrateAutoFormScope, type Category, type Controls } from './categories'
import { hoursProblem, type Hours } from './hours'
import { checkButtons, type PanelButton } from './buttons'

/** A quick-answer button: `text` is typed into the agent's terminal, then Enter when `enter`. */
export type AnswerButton = { readonly label: string; readonly text: string; readonly enter: boolean }

/** What a feed button types into the agent's terminal: `text`, then Enter when `enter`. */
export type TypedAnswer = { readonly text: string; readonly enter: boolean }

/** The panel's tabs before 0.6.0. Still parsed (`feed.defaultTab`), so older files stay clean, but unused. */
export const FEED_TABS = ['feed', 'line'] as const
export type FeedTab = (typeof FEED_TABS)[number]

/** Panel colors for one mode; each "#rrggbb" or null (null: follow Orca, or the built-in accent). */
export type ThemeColors = {
  readonly accent: string | null
  readonly bg: string | null
  readonly surface: string | null
  readonly raise: string | null
  readonly line: string | null
  readonly lineStrong: string | null
  readonly text: string | null
  readonly muted: string | null
}

export const ACCENT_USAGE = ['sparse', 'full'] as const
export type AccentUsage = (typeof ACCENT_USAGE)[number]

export type PanelTheme = {
  /** sparse: accent on Jump, Needs you, waiting dots, switches, focus and the flash. full: also brand text, borders and hovers. */
  readonly accentUsage: AccentUsage
  readonly dark: ThemeColors
  readonly light: ThemeColors
}

export const NO_COLORS: ThemeColors = { accent: null, bg: null, surface: null, raise: null, line: null, lineStrong: null, text: null, muted: null }

/** A theme kept under a name in `panel.themes`, so the gear can switch back to it. */
export type SavedTheme = PanelTheme & { readonly name: string }

/** Limits on `panel.themes`. */
export const THEME_NAME_MAX = 40
export const THEMES_MAX = 30

/** The color keys every theme mode has, in the order the gear lists them. */
export const THEME_KEYS = ['accent', 'bg', 'surface', 'raise', 'line', 'lineStrong', 'text', 'muted'] as const satisfies readonly (keyof ThemeColors)[]

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** Why `value` is not a theme color ("#rgb", "#rrggbb" or null), else null. */
export const colorProblem = (value: unknown): string | null =>
  value === null || (typeof value === 'string' && HEX.test(value)) ? null : `expected "#rgb" or "#rrggbb", or null, got ${JSON.stringify(value)}`

/** Why `value` is not a theme name (1 to 40 characters, not only spaces), else null. */
export const themeNameProblem = (value: unknown): string | null => {
  if (typeof value !== 'string') return `expected a name, got ${value === null ? 'null' : typeof value}`
  if (value.trim() === '') return 'the name is empty'
  return value.length > THEME_NAME_MAX ? `the name is longer than ${THEME_NAME_MAX} characters` : null
}

/** One mode's colors from a partial object: keys left out are null. Problems name the path. */
const checkColors = (value: unknown, path: string): { colors: ThemeColors | null; problems: string[] } => {
  if (value === undefined) return { colors: NO_COLORS, problems: [] }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { colors: null, problems: [`${path}: expected an object of colors`] }
  const entries = Object.entries(value as Record<string, unknown>)
  const problems = entries.flatMap(([key, v]) => {
    if (!(THEME_KEYS as readonly string[]).includes(key)) return [`${path}.${key}: unknown color (use ${THEME_KEYS.join(', ')})`]
    const why = colorProblem(v)
    return why ? [`${path}.${key}: ${why}`] : []
  })
  return problems.length > 0 ? { colors: null, problems } : { colors: { ...NO_COLORS, ...(value as Partial<ThemeColors>) }, problems: [] }
}

/**
 * A theme object (`{ name?, accentUsage?, dark?, light? }`) checked with the config's own rules:
 * colors are hex or null, missing ones are null, `accentUsage` defaults to sparse. `needName`: the
 * name must be there (saved themes); otherwise it may be left out. Used for `panel.themes` and the
 * gear's JSON import.
 */
export const checkTheme = (value: unknown, path: string, needName: boolean): { theme: SavedTheme | null; problems: string[] } => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { theme: null, problems: [`${path}: expected an object like { "name": ..., "dark": { "accent": "#ff4f00" } }`] }
  const raw = value as Record<string, unknown>
  const unknown = Object.keys(raw).filter((k) => !['name', 'accentUsage', 'dark', 'light'].includes(k)).map((k) => `${path}.${k}: unknown key (use name, accentUsage, dark, light)`)
  const nameWhy = raw.name === undefined && !needName ? null : themeNameProblem(raw.name)
  const usage = raw.accentUsage === undefined ? 'sparse' : raw.accentUsage
  const usageWhy = (ACCENT_USAGE as readonly unknown[]).includes(usage) ? null : `${path}.accentUsage: expected "sparse" or "full", got ${JSON.stringify(raw.accentUsage)}`
  const dark = checkColors(raw.dark, `${path}.dark`)
  const light = checkColors(raw.light, `${path}.light`)
  const problems = [...unknown, ...(nameWhy ? [`${path}.name: ${nameWhy}`] : []), ...(usageWhy ? [usageWhy] : []), ...dark.problems, ...light.problems]
  if (problems.length > 0 || !dark.colors || !light.colors) return { theme: null, problems }
  return { theme: { name: typeof raw.name === 'string' ? raw.name.trim() : '', accentUsage: usage as AccentUsage, dark: dark.colors, light: light.colors }, problems: [] }
}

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
    /** Colors over the built-in look (src/html/theme.ts). */
    readonly theme: PanelTheme
    /** Themes kept by name (the gear's Save as); applying one copies it into `theme`. */
    readonly themes: readonly SavedTheme[]
    /** The preset or saved theme `theme` was applied from; null: none (edited by hand, or before 0.9.7). */
    readonly themeName: string | null
    /** The button grid under Jump to next and Enter (src/buttons.ts), in order; empty: no grid. */
    readonly buttons: readonly PanelButton[]
    /** Which pieces of the bar to draw: Enter, the arrow row, the custom grid, the target line. */
    readonly show: PanelShow
    /** `bottom`: the bar sits at the panel's bottom and the list mirrors above it, Needs you nearest the bar. */
    readonly layout: PanelLayout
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
    /** No notifications inside this local window ("22:00" to "07:00" runs past midnight); null: none. */
    readonly quietHours: Hours | null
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
  /** Context and cache figures on agent rows (src/agentstats.ts). Not `stats`, which is the wait times. */
  readonly agentStats: {
    /** Program and arguments, run with no shell; prints the stats contract v1. Empty: no figures. */
    readonly command: readonly string[]
    /** Seconds between reads, while a panel is in view. */
    readonly pollSeconds: number
    /** The program is stopped after this many seconds. */
    readonly timeoutSeconds: number
    /** Session types with `coldAlert` on get a notice when an idle agent's cache has this many minutes left. */
    readonly coldAlertMinutes: number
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
  /** Master switch for typing into terminals: answers, feed buttons, approve rules, auto-form's Esc and message. */
  readonly allowTerminalSend: boolean
  /** Auto jump and idle pickup timings (src/auto.ts). */
  readonly autoJump: {
    /** No focus move for this long before an idle pickup (seconds). */
    readonly idleQuietSeconds: number
    /** No idle pickup within this long of the last jump (seconds). */
    readonly idleCooldownSeconds: number
    /** How long the answered pane must keep working before auto jump moves on (ms). */
    readonly debounceMs: number
    /** No auto jump within this long of the previous jump (ms). */
    readonly cooldownMs: number
    /** An armed pane no one answered for this long is let go (minutes). */
    readonly staleMinutes: number
  }
  readonly jump: {
    /** A second "jump to next" press inside this many ms is ignored. */
    readonly duplicatePressMs: number
    /** `oldest`: longest wait first. `quick`: permission requests, forms, free-text questions; oldest first inside each. */
    readonly order: JumpOrder
  }
  /** Session types, first match wins (src/categories.ts). The built-in `bot` row is always there. */
  readonly categories: readonly Category[]
  /** The `other` row: controls for panes no category matches, and the start of every row. */
  readonly categoryDefaults: Controls
}

/** `panel.show`: each piece of the bar under Jump to next, on or off. */
export type PanelShow = {
  /** The Enter button beside Jump to next; off: Jump to next takes the whole row. */
  readonly enter: boolean
  /** The arrow row (← ↑ ↓ →). */
  readonly arrows: boolean
  /** The custom button grid (hidden anyway while `panel.buttons` is empty). */
  readonly buttons: boolean
  /** The line naming where Enter, the arrows and the grid type. */
  readonly target: boolean
  /** The two-line ticker under the tabs that shows each new event for a few seconds. */
  readonly ticker: boolean
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  statusBar: { needsYou: true, autoJump: true, working: true, idle: true },
  panel: { enabled: true, groupBy: 'workspace', theme: { accentUsage: 'sparse', dark: NO_COLORS, light: NO_COLORS }, themes: [], themeName: null, buttons: [], show: { enter: true, arrows: true, buttons: true, target: true, ticker: true }, layout: 'top' },
  pendingTool: { enabled: true },
  notify: { enabled: true, afterMinutes: 10, onFirst: false, quietHours: null },
  snooze: { enabled: true, minutes: 10 },
  pin: { enabled: true },
  preview: { enabled: true, lines: 12, cleanup: true },
  stats: { enabled: true, days: 7 },
  agentStats: { command: [], pollSeconds: 15, timeoutSeconds: 20, coldAlertMinutes: 10 },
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
  autoForm: DEFAULT_AUTO_FORM,
  allowTerminalSend: true,
  autoJump: { idleQuietSeconds: 20, idleCooldownSeconds: 60, debounceMs: 1500, cooldownMs: 3000, staleMinutes: 10 },
  jump: { duplicatePressMs: 400, order: 'oldest' },
  categories: [],
  categoryDefaults: DEFAULT_CONTROLS
}

/** What one leaf accepts. `oneOf` covers unions of literals; `int` rounds and clamps a number into its range. */
type Leaf =
  | { readonly kind: 'boolean' }
  | { readonly kind: 'number'; readonly min: number }
  | { readonly kind: 'oneOf'; readonly values: readonly (string | number)[] }
  | { readonly kind: 'int'; readonly min: number; readonly max: number }
  | { readonly kind: 'buttons' }
  | { readonly kind: 'rules' }
  | { readonly kind: 'allowRules' }
  | { readonly kind: 'denyGlobs' }
  | { readonly kind: 'string' }
  | { readonly kind: 'strings' }
  | { readonly kind: 'hours' }
  | { readonly kind: 'color' }
  | { readonly kind: 'intOrNull'; readonly min: number; readonly max: number }
  | { readonly kind: 'categories' }
  | { readonly kind: 'controls' }
  | { readonly kind: 'themes' }
  | { readonly kind: 'themeName' }
  | { readonly kind: 'panelButtons' }
type Spec = { readonly [key: string]: Leaf | Spec }

const bool: Leaf = { kind: 'boolean' }
const typed: Spec = { text: { kind: 'string' }, enter: bool }
const color: Leaf = { kind: 'color' }
const COLORS: Spec = { accent: color, bg: color, surface: color, raise: color, line: color, lineStrong: color, text: color, muted: color }

/** Mirrors `Config`; `parseConfig` checks a file against it. */
const SPEC: Spec = {
  version: { kind: 'oneOf', values: [1] },
  statusBar: { needsYou: bool, autoJump: bool, working: bool, idle: bool },
  panel: { enabled: bool, groupBy: { kind: 'oneOf', values: GROUP_BY }, theme: { accentUsage: { kind: 'oneOf', values: ACCENT_USAGE }, dark: COLORS, light: COLORS }, themes: { kind: 'themes' }, themeName: { kind: 'themeName' }, buttons: { kind: 'panelButtons' }, show: { enter: bool, arrows: bool, buttons: bool, target: bool, ticker: bool }, layout: { kind: 'oneOf', values: PANEL_LAYOUT } },
  pendingTool: { enabled: bool },
  notify: { enabled: bool, afterMinutes: { kind: 'number', min: 1 }, onFirst: bool, quietHours: { kind: 'hours' } },
  snooze: { enabled: bool, minutes: { kind: 'number', min: 1 } },
  pin: { enabled: bool },
  preview: { enabled: bool, lines: { kind: 'int', min: 1, max: 60 }, cleanup: bool },
  stats: { enabled: bool, days: { kind: 'number', min: 1 } },
  agentStats: { command: { kind: 'strings' }, pollSeconds: { kind: 'int', min: 5, max: 600 }, timeoutSeconds: { kind: 'int', min: 1, max: 120 }, coldAlertMinutes: { kind: 'int', min: 1, max: 55 } },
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
    agents: { kind: 'strings' },
    denyWords: { kind: 'strings' },
    allow: { kind: 'allowRules' },
    denySessions: { kind: 'denyGlobs' },
    perHour: { kind: 'int', min: 0, max: 100 },
    perWorkspaceHour: { kind: 'intOrNull', min: 0, max: 100 },
    delayMinutes: { kind: 'number', min: 0 },
    dryRun: bool,
    activeHours: { kind: 'hours' },
    log: { enabled: bool, path: { kind: 'string' } }
  },
  allowTerminalSend: bool,
  autoJump: {
    idleQuietSeconds: { kind: 'int', min: 5, max: 600 },
    idleCooldownSeconds: { kind: 'int', min: 0, max: 3600 },
    debounceMs: { kind: 'int', min: 200, max: 10_000 },
    cooldownMs: { kind: 'int', min: 0, max: 60_000 },
    staleMinutes: { kind: 'int', min: 1, max: 240 }
  },
  jump: { duplicatePressMs: { kind: 'int', min: 0, max: 2000 }, order: { kind: 'oneOf', values: JUMP_ORDER } },
  categories: { kind: 'categories' },
  categoryDefaults: { kind: 'controls' }
}

/** Every int leaf's range by dotted path, for src/settings-schema.ts to check itself against. */
export const intRanges = (): ReadonlyMap<string, { min: number; max: number }> => {
  const walk = (spec: Spec, prefix: string): [string, { min: number; max: number }][] =>
    Object.entries(spec).flatMap(([key, child]) => {
      const path = prefix ? `${prefix}.${key}` : key
      if (!isLeaf(child)) return walk(child, path)
      return child.kind === 'int' || child.kind === 'intOrNull' ? [[path, { min: child.min, max: child.max }]] : []
    })
  return new Map(walk(SPEC, ''))
}

/** Every leaf's dotted path, for src/settings-schema.ts to check its coverage against. */
export const configLeafPaths = (): readonly string[] => {
  const walk = (spec: Spec, prefix: string): string[] =>
    Object.entries(spec).flatMap(([key, child]) => {
      const path = prefix ? `${prefix}.${key}` : key
      return isLeaf(child) ? [path] : walk(child, path)
    })
  return walk(SPEC, '')
}

/** Whether `path` names a leaf (or a whole object) the config knows. */
const knownPath = (path: readonly string[]): boolean => {
  const found = path.reduce<Leaf | Spec | undefined>((node, key) => (node && !isLeaf(node) ? node[key] : undefined), SPEC)
  return path.length > 0 && found !== undefined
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

const clampInt = (leaf: { min: number; max: number }, value: unknown, path: string): LeafResult => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { problem: `${path}: expected a number, got ${typeName(value)}` }
  const clamped = Math.min(leaf.max, Math.max(leaf.min, Math.round(value)))
  return clamped === value ? { value } : { value: clamped, problem: `${path}: ${value} is outside ${leaf.min}..${leaf.max} or not whole; using ${clamped}` }
}

/** An allow list no form passes: a rule for a session type no pane can have. */
const ALLOW_NOTHING = [{ header: '*', type: '(none)' }] as const

/** A deny list that covers every name: what a deny list that can't be read turns into. */
const DENY_ALL = ['*'] as const

const checkLeaf = (leaf: Leaf, value: unknown, path: string): LeafResult => {
  if (leaf.kind === 'hours') {
    if (value === null) return { value: null }
    const why = hoursProblem(value)
    return why ? { problem: `${path}: ${why}` } : { value }
  }
  if (leaf.kind === 'color') {
    // Hex only: the panel writes these into a style sheet, so nothing else may reach it.
    const why = colorProblem(value)
    return why ? { problem: `${path}: ${why}` } : { value }
  }
  if (leaf.kind === 'themeName') {
    if (value === null) return { value: null }
    const why = themeNameProblem(value)
    return why ? { problem: `${path}: ${why}` } : { value }
  }
  if (leaf.kind === 'themes') {
    // Like categories: bad themes are skipped one problem each, a repeated name keeps the first, at most THEMES_MAX.
    if (!Array.isArray(value)) return { problem: `${path}: expected an array, got ${typeName(value)}` }
    const checked = value.map((item, index) => checkTheme(item, `${path}[${index}]`, true))
    const good = checked.flatMap(({ theme }) => (theme ? [theme] : []))
    const key = (t: SavedTheme): string => t.name.toLowerCase()
    const unique = good.filter((t, i) => good.findIndex((u) => key(u) === key(t)) === i)
    const dupes = good.filter((t, i) => good.findIndex((u) => key(u) === key(t)) !== i).map((t) => `${path}: "${t.name}" is listed twice; the first wins`)
    const over = unique.length > THEMES_MAX ? [`${path}: more than ${THEMES_MAX} themes; the rest are skipped`] : []
    const problems = [...checked.flatMap(({ problems }) => problems), ...dupes, ...over]
    return { value: unique.slice(0, THEMES_MAX), ...(problems.length > 0 ? { problem: problems } : {}) }
  }
  if (leaf.kind === 'panelButtons') {
    // Like categories: bad buttons are left out one problem each, the good ones keep their order.
    const { buttons, problems } = checkButtons(value, path)
    if (buttons === null) return { problem: problems }
    return { value: buttons, ...(problems.length > 0 ? { problem: problems } : {}) }
  }
  if (leaf.kind === 'intOrNull') return value === null ? { value: null } : clampInt(leaf, value, path)
  if (leaf.kind === 'categories') {
    if (!Array.isArray(value)) return { problem: `${path}: expected an array, got ${typeName(value)}` }
    const checked = value.map((item, index) => checkCategory(item, `${path}[${index}]`))
    const ids = checked.flatMap(({ row }) => (row ? [row.id] : []))
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${path}: id "${id}" is listed twice; the first wins`)
    const problems = [...checked.flatMap(({ problems }) => problems), ...dupes]
    const rows = checked.flatMap(({ row }) => (row ? [row] : [])).filter((row, i, all) => all.findIndex((r) => r.id === row.id) === i)
    return { value: rows, ...(problems.length > 0 ? { problem: problems } : {}) }
  }
  if (leaf.kind === 'controls') {
    const { value: partial, problems } = checkControls(value, path)
    return { value: { ...DEFAULT_CONTROLS, ...partial }, ...(problems.length > 0 ? { problem: problems } : {}) }
  }
  if (leaf.kind === 'rules') {
    if (!Array.isArray(value)) return { problem: `${path}: expected an array, got ${typeName(value)}` }
    const checked = value.map((item, index) => ({ item, problem: ruleProblem(item), index }))
    const bad = checked.flatMap(({ problem, index }) => (problem ? [`${path}[${index}]: ${problem}; rule skipped`] : []))
    return { value: checked.filter(({ problem }) => problem === null).map(({ item }) => item), ...(bad.length > 0 ? { problem: bad } : {}) }
  }
  if (leaf.kind === 'allowRules') {
    // A list that is all bad must not read as empty: empty allows every form. A rule that matches nothing takes its place.
    if (!Array.isArray(value)) return { value: ALLOW_NOTHING, problem: `${path}: expected an array, got ${typeName(value)}; no form is allowed until it is fixed` }
    const checked = value.map((item, index) => ({ item, problem: allowProblem(item), index }))
    const bad = checked.flatMap(({ problem, index }) => (problem ? [`${path}[${index}]: ${problem}; rule skipped`] : []))
    const good = checked.filter(({ problem }) => problem === null).map(({ item }) => item)
    return { value: good.length === 0 && bad.length > 0 ? ALLOW_NOTHING : good, ...(bad.length > 0 ? { problem: bad } : {}) }
  }
  if (leaf.kind === 'denyGlobs') {
    // One bad entry may be the name that had to be denied, so any problem denies all.
    return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '')
      ? { value }
      : { value: DENY_ALL, problem: `${path}: expected an array of non-empty strings; every session is denied until it is fixed` }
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
  if (leaf.kind === 'int') return clampInt(leaf, value, path)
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
      return [key, { value: value !== undefined ? value : defaults[key], problems: problem === undefined ? [] : [problem].flat() }]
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
  const { raw: current, notes } = migrate(raw)
  const { value, problems } = merge(SPEC, DEFAULT_CONFIG, current, '')
  return { config: value as Config, problems: [...notes, ...problems] }
}

/** The auto-form scope keys before session types (0.9.1 and older). */
export const LEGACY_SCOPE_KEYS = ['workspaces', 'blockWorkspaces'] as const

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null

/**
 * Old `autoForm.workspaces` / `blockWorkspaces` become category rows when the file has no
 * `categories` (blocked first, then allowed); with `categories` they are ignored. One note each way.
 */
export const migrate = (raw: unknown): { raw: unknown; notes: string[] } => {
  if (!isObject(raw) || !isObject(raw.autoForm)) return { raw, notes: [] }
  const form = raw.autoForm
  if (!LEGACY_SCOPE_KEYS.some((k) => k in form)) return { raw, notes: [] }
  const rest = Object.fromEntries(Object.entries(form).filter(([k]) => !(LEGACY_SCOPE_KEYS as readonly string[]).includes(k)))
  if ('categories' in raw) {
    return { raw: { ...raw, autoForm: rest }, notes: ['autoForm.workspaces/blockWorkspaces: ignored, categories is set (move them into a category)'] }
  }
  const allow = strings(form.workspaces)
  const block = strings(form.blockWorkspaces)
  const bad = [...(form.workspaces !== undefined && allow === null ? ['autoForm.workspaces: expected an array of strings; ignored'] : []), ...(form.blockWorkspaces !== undefined && block === null ? ['autoForm.blockWorkspaces: expected an array of strings; ignored'] : [])]
  const rows = migrateAutoFormScope(allow ?? [], block ?? [])
  return {
    raw: { ...raw, autoForm: rest, ...(rows.length > 0 ? { categories: rows } : {}) },
    notes: [...bad, `autoForm.workspaces/blockWorkspaces: read as ${rows.length} category row(s) (${rows.map((r) => r.id).join(', ') || 'none'}); move them into categories`]
  }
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

/** `node` without the key at `path`; parents left empty by it are dropped too. */
const withoutPath = (node: Readonly<Record<string, unknown>>, path: readonly string[]): Record<string, unknown> => {
  const [key, ...rest] = path
  if (key === undefined || !(key in node)) return { ...node }
  if (rest.length === 0) return Object.fromEntries(Object.entries(node).filter(([k]) => k !== key))
  const child = node[key]
  if (!isObject(child)) return { ...node }
  const inner = withoutPath(child, rest)
  return Object.keys(inner).length === 0
    ? Object.fromEntries(Object.entries(node).filter(([k]) => k !== key))
    : { ...node, [key]: inner }
}

/**
 * Removes the key at `path` from the file's text (worker request `config.unset`), so the default
 * applies, now and after a later default change. Refuses an unknown path, `version`, and a file that
 * is not a JSON object. A missing key is fine: the file comes back as it was.
 */
export const unsetConfigText = (text: string | null, path: readonly string[]): PatchResult => {
  if (!knownPath(path) || path[0] === 'version') return { ok: false, message: `config.unset refused: ${path.join('.') || '(empty path)'} is not a config key` }
  if (text === null) return { ok: true, text: defaultConfigText() }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, message: `config.json is not valid JSON, so it was left alone (${error instanceof Error ? error.message : String(error)})` }
  }
  if (!isObject(raw)) return { ok: false, message: 'config.json is not a JSON object, so it was left alone' }
  return { ok: true, text: `${JSON.stringify(withoutPath(raw, path), null, 2)}\n` }
}
