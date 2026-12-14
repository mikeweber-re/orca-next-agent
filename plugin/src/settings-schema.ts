// One schema for the settings knobs added in 0.9.3: each key's type, default, range, label and help,
// so the HTML settings view can render them without knowing them one by one. Pure. Tests check every
// default here against DEFAULT_CONFIG and the manifest, and every range against config.ts.
import type { Config } from './config'
import { DEFAULT_CONFIG } from './config'
import { BOOL_CONTROLS, BUILTIN_BOT, DEFAULT_CONTROLS, MATCH_LISTS } from './categories'
import { RESUMABLE } from './stalled'

/** Where a value lives: an Orca setting (manifest `settings`) or a path in config.json. */
export type SchemaSource = { readonly kind: 'orca'; readonly key: string } | { readonly kind: 'config'; readonly path: readonly string[] }

type Base = {
  readonly id: string
  readonly source: SchemaSource
  readonly label: string
  readonly help: string
  /** Shown under an "Advanced" fold. */
  readonly advanced?: true
  /** Shown, never settable from the panel. */
  readonly readOnly?: true
  /** Shown beside the control (for example, which agents really wait on the hook). */
  readonly warning?: string
}

export type SchemaField =
  | (Base & { readonly kind: 'bool'; readonly default: boolean })
  | (Base & { readonly kind: 'int'; readonly default: number; readonly min: number; readonly max: number; readonly unit?: string })
  /** An int that may be null, which means `nullMeans`. */
  | (Base & { readonly kind: 'intOrNull'; readonly default: number | null; readonly min: number; readonly max: number; readonly nullMeans: string })
  /** A local "HH:MM" to "HH:MM" window, or null (unset). */
  | (Base & { readonly kind: 'hours'; readonly default: null; readonly nullMeans: string })
  /** A multi-select from fixed options. */
  | (Base & { readonly kind: 'enumList'; readonly default: readonly string[]; readonly options: readonly string[] })
  /** Read-only text: a rule the plugin keeps fixed on purpose. */
  | (Base & { readonly kind: 'rule'; readonly default: string })
  /** A one-color value ("#rrggbb"), or null for the built-in default. */
  | (Base & { readonly kind: 'color'; readonly default: string | null })
  /** One of fixed strings. */
  | (Base & { readonly kind: 'select'; readonly default: string; readonly options: readonly string[] })
  /** The session types grid (src/categories.ts): rows in match order, controls as columns, match editors per row. */
  | (Base & {
      readonly kind: 'categories'
      readonly default: readonly []
      readonly controls: readonly string[]
      readonly matchFields: readonly string[]
      readonly builtin: typeof BUILTIN_BOT
      readonly defaults: typeof DEFAULT_CONTROLS
      /** Which global switch masters each control column; the grid greys a column whose master is off. */
      readonly masters: Readonly<Record<string, string>>
    })

export type SchemaGroup = { readonly id: string; readonly label: string; readonly fields: readonly SchemaField[] }

const orca = (key: string): SchemaSource => ({ kind: 'orca', key })
const cfg = (...path: readonly string[]): SchemaSource => ({ kind: 'config', path })

export const SETTINGS_SCHEMA: readonly SchemaGroup[] = [
  {
    id: 'safety',
    label: 'Safety',
    fields: [
      { id: 'pauseAll', source: orca('pauseAll'), kind: 'bool', default: false, label: 'Pause all', help: 'Stops auto jump, idle pickup, auto-form and approve rules. Manual jumps still work.' },
      { id: 'allowTerminalSend', source: cfg('allowTerminalSend'), kind: 'bool', default: true, label: 'Type into terminals', help: 'Off: answers, feed buttons, approve rules and auto-form never type into a terminal.' },
      { id: 'autoForm.dryRun', source: cfg('autoForm', 'dryRun'), kind: 'bool', default: false, label: 'Auto-form dry run', help: 'Check forms and log the picks with dryRun: true; answer nothing.' },
      { id: 'autoForm.activeHours', source: cfg('autoForm', 'activeHours'), kind: 'hours', default: null, nullMeans: 'any time', label: 'Auto-form hours', help: 'Answer forms only inside this local window; outside, forms are left for you and logged.' }
    ]
  },
  {
    id: 'autoForm',
    label: 'Auto-form limits',
    fields: [
      {
        id: 'autoForm.agents',
        source: cfg('autoForm', 'agents'),
        kind: 'enumList',
        default: ['claude'],
        options: RESUMABLE,
        label: 'Agents',
        help: 'Agents whose forms auto-form may answer.',
        warning: 'Only Claude Code waits on the hook; other agents ask before auto-form can answer.'
      },
      { id: 'autoForm.perWorkspaceHour', source: cfg('autoForm', 'perWorkspaceHour'), kind: 'intOrNull', default: null, min: 0, max: 100, nullMeans: 'same as Most per hour', label: 'Most per hour, one workspace', help: 'Keeps one busy workspace from using the whole hourly budget.' },
      {
        id: 'autoForm.recommendedOnly',
        source: cfg('autoForm'),
        kind: 'rule',
        readOnly: true,
        default: 'Every question needs exactly one "(Recommended)" option, single select. Anything else goes to you.',
        label: 'Recommended only',
        help: 'Fixed on purpose: it is the core safety rule.'
      },
      {
        id: 'autoForm.approvalTags',
        source: cfg('autoForm'),
        kind: 'rule',
        readOnly: true,
        default: 'A question tagged with an approval line (bypass ... sha256:) or [chain] always goes to you.',
        label: 'Approval tags',
        help: 'Fixed on purpose: auto-form never answers an approval.'
      }
    ]
  },
  {
    id: 'notify',
    label: 'Notifications',
    fields: [
      { id: 'notify.quietHours', source: cfg('notify', 'quietHours'), kind: 'hours', default: null, nullMeans: 'never quiet', label: 'Quiet hours', help: 'No notifications inside this local window; long waits get their notice after.' }
    ]
  },
  {
    id: 'autoJump',
    label: 'Auto jump timing',
    fields: [
      { id: 'autoJump.idleQuietSeconds', source: cfg('autoJump', 'idleQuietSeconds'), kind: 'int', default: 20, min: 5, max: 600, unit: 's', label: 'Idle after', help: 'No focus move for this long before an idle pickup.' },
      { id: 'autoJump.idleCooldownSeconds', source: cfg('autoJump', 'idleCooldownSeconds'), kind: 'int', default: 60, min: 0, max: 3600, unit: 's', label: 'Idle cooldown', help: 'No idle pickup within this long of the last jump.' },
      { id: 'autoJump.debounceMs', source: cfg('autoJump', 'debounceMs'), kind: 'int', default: 1500, min: 200, max: 10_000, unit: 'ms', advanced: true, label: 'Answer settle', help: 'The answered pane must keep working this long before auto jump moves on.' },
      { id: 'autoJump.cooldownMs', source: cfg('autoJump', 'cooldownMs'), kind: 'int', default: 3000, min: 0, max: 60_000, unit: 'ms', advanced: true, label: 'Jump cooldown', help: 'No auto jump within this long of the previous jump.' },
      { id: 'autoJump.staleMinutes', source: cfg('autoJump', 'staleMinutes'), kind: 'int', default: 10, min: 1, max: 240, unit: 'min', advanced: true, label: 'Let go after', help: 'Auto jump stops waiting on an unanswered pane after this long.' },
      { id: 'jump.duplicatePressMs', source: cfg('jump', 'duplicatePressMs'), kind: 'int', default: 400, min: 0, max: 2000, unit: 'ms', advanced: true, label: 'Double-press guard', help: 'A second jump press inside this long is ignored.' }
    ]
  },
  {
    id: 'theme',
    label: 'Theme',
    fields: [
      { id: 'panel.theme.accentUsage', source: cfg('panel', 'theme', 'accentUsage'), kind: 'select', default: 'sparse', options: ['sparse', 'full'], label: 'Accent usage', help: 'Sparse: accent on Jump, Needs you, waiting dots, switches and focus only. Full: also brand text, borders and hovers.' },
      ...(['dark', 'light'] as const).flatMap((mode) =>
        (['accent', 'bg', 'surface', 'raise', 'line', 'lineStrong', 'text', 'muted'] as const).map(
          (key): SchemaField => ({
            id: `panel.theme.${mode}.${key}`,
            source: cfg('panel', 'theme', mode, key),
            kind: 'color',
            default: null,
            ...(key === 'accent' ? {} : { advanced: true as const }),
            label: `${mode === 'dark' ? 'Dark' : 'Light'} ${key}`,
            help: key === 'accent' ? 'The accent color, "#rrggbb". Empty: the built-in accent.' : `Override the ${key} color, "#rrggbb". Empty: the built-in grey.`
          })
        )
      )
    ]
  },
  {
    id: 'categories',
    label: 'Session types',
    fields: [
      {
        id: 'categories',
        source: cfg('categories'),
        kind: 'categories',
        default: [],
        controls: [...BOOL_CONTROLS, 'priority', 'notifyAfterMinutes'],
        matchFields: [...MATCH_LISTS, 'dispatched'],
        builtin: BUILTIN_BOT,
        defaults: DEFAULT_CONTROLS,
        masters: {
          autoJump: 'orca:autoNext',
          idlePickup: 'orca:autoJumpWhenIdle',
          autoForm: 'orca:autoForm',
          notify: 'config:notify.enabled',
          approveRules: 'config:rules.enabled'
        },
        label: 'Session types',
        help: 'First match wins. Each type can only turn things off for its panes; the global switches stay in charge.'
      }
    ]
  }
]

export const SCHEMA_FIELDS: readonly SchemaField[] = SETTINGS_SCHEMA.flatMap((g) => g.fields)

const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), value)

/** A field's value in the default config (config fields only). */
export const defaultAt = (path: readonly string[]): unknown => at(DEFAULT_CONFIG, path)

/** One capability the manifest asks for, and the runtime switches that hold it back. */
export type PermissionRow = {
  readonly capability: string
  readonly what: string
  readonly gates: readonly { readonly key: string; readonly on: boolean }[]
}

/** What each manifest capability does here and which switch gates it. Checked against the manifest in tests. */
export const CAPABILITY_GATES: readonly { readonly capability: string; readonly what: string; readonly gates: readonly string[] }[] = [
  { capability: 'agent:read', what: 'See agents and their states', gates: [] },
  { capability: 'workspace:read', what: 'Read workspace and project names', gates: [] },
  { capability: 'workspace:write', what: 'Open a workspace to jump to its agent', gates: [] },
  { capability: 'settings:own', what: 'Keep its own Orca settings', gates: [] },
  { capability: 'notifications:show', what: 'Desktop notices for long waits', gates: ['config:notify.enabled'] },
  { capability: 'terminal:read', what: 'Read panes for previews and auto-form checks', gates: ['config:preview.enabled', 'orca:autoForm'] },
  { capability: 'storage:own', what: 'Keep stats and the auto-form audit', gates: ['config:stats.enabled'] },
  { capability: 'agent:launch', what: 'Resume an agent whose terminal closed', gates: ['config:resume.enabled'] },
  {
    capability: 'terminal:send',
    what: 'Type answers, approvals and auto-form messages',
    gates: ['config:allowTerminalSend', 'config:answers.enabled', 'config:feed.enabled', 'config:rules.enabled', 'orca:autoForm', '!orca:pauseAll']
  },
  { capability: 'hooks', what: 'See tool calls (agent.tool.before/after)', gates: ['config:pendingTool.enabled', 'config:rules.enabled', 'orca:autoForm'] }
]

/** A gate's state now: `config:a.b` reads config.json, `orca:key` an Orca setting; `!` means the switch blocks when on. */
const gateOn = (gate: string, config: Config, settings: Readonly<Record<string, unknown>>): boolean => {
  const negate = gate.startsWith('!')
  const name = negate ? gate.slice(1) : gate
  const value = name.startsWith('orca:') ? settings[name.slice(5)] === true : at(config, name.slice(7).split('.')) === true
  return negate ? !value : value
}

/** The read-only permissions view: every capability, and each gate's state now. */
export const permissionsView = (config: Config, settings: Readonly<Record<string, unknown>>): { rows: PermissionRow[] } => ({
  rows: CAPABILITY_GATES.map((c) => ({ capability: c.capability, what: c.what, gates: c.gates.map((key) => ({ key, on: gateOn(key, config, settings) })) }))
})
