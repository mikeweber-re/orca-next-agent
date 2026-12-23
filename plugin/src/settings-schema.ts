// The one settings registry: every knob the gear draws, with its type, default, range, unit, label,
// help and example, grouped into the gear's sections in order. Pure. src/html/settings-view.ts draws it
// (src/html/fields.ts reads and checks values); tests check every default against DEFAULT_CONFIG and
// the manifest, every range against config.ts, and that every config.json leaf is here or file-only.
import type { Config } from './config'
import { DEFAULT_CONFIG } from './config'
import { DEFAULT_DENY_WORDS } from './autoform'
import { BOOL_CONTROLS, BUILTIN_BOT, DEFAULT_CONTROLS, MATCH_LISTS } from './categories'
import type { PanelFile } from './protocol'
import { RESUMABLE } from './stalled'

/** Where a value lives: an Orca setting (manifest `settings`) or a path in config.json. */
export type SchemaSource = { readonly kind: 'orca'; readonly key: string } | { readonly kind: 'config'; readonly path: readonly string[] }

type Base = {
  readonly id: string
  readonly source: SchemaSource
  readonly label: string
  /** One plain line under the label. */
  readonly help: string
  /** A value to type, shown as "Example: ..." and as the input's placeholder. */
  readonly example?: string
  /** Shown under the section's "Advanced" fold. */
  readonly advanced?: true
  /** Shown, never settable from the panel. */
  readonly readOnly?: true
  /** Shown under the control (for example, which agents really wait on the hook). */
  readonly warning?: string
  /** The id of the on/off field this one only matters under; off dims and disables this row. */
  readonly dependsOn?: string
  /** A file the row links to inline ("Open log"). */
  readonly open?: { readonly file: PanelFile; readonly label: string }
}

export type SchemaField =
  | (Base & {
      readonly kind: 'bool'
      readonly default: boolean
      /** Drawn as a wide banner switch, red while on (the kill switch). */
      readonly banner?: true
    })
  | (Base & { readonly kind: 'int'; readonly default: number; readonly min: number; readonly max: number; readonly unit?: string })
  /** A number that may have decimals, at least `min`. */
  | (Base & { readonly kind: 'number'; readonly default: number; readonly min: number; readonly unit?: string })
  /** An int that may be null, which means `nullMeans`; `inherits` is the config path whose value null stands for. */
  | (Base & {
      readonly kind: 'intOrNull'
      readonly default: number | null
      readonly min: number
      readonly max: number
      readonly unit?: string
      readonly nullMeans: string
      readonly inherits?: readonly string[]
    })
  /** A local "HH:MM" to "HH:MM" window, or null (unset). */
  | (Base & { readonly kind: 'hours'; readonly default: null; readonly nullMeans: string })
  /** A multi-select from fixed options; `quiet` are the picks the warning does not apply to. */
  | (Base & { readonly kind: 'enumList'; readonly default: readonly string[]; readonly options: readonly string[]; readonly quiet?: readonly string[] })
  /** Free strings as chips. `builtin` entries cannot be removed from the gear (add-only list). */
  | (Base & { readonly kind: 'strings'; readonly default: readonly string[]; readonly builtin?: readonly string[] })
  /** Read-only text: a rule the plugin keeps fixed on purpose. */
  | (Base & { readonly kind: 'rule'; readonly default: string })
  /** A one-color value ("#rrggbb"), or null for the built-in default. */
  | (Base & { readonly kind: 'color'; readonly default: string | null })
  /** One of fixed strings. */
  | (Base & {
      readonly kind: 'select'
      readonly default: string
      readonly options: readonly string[]
      readonly optionLabels?: Readonly<Record<string, string>>
    })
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

export type FieldKind = SchemaField['kind']

/**
 * One section of the gear. `block` names a custom drawing the view plugs in instead of (or after) the
 * rows: the session types grid, the theme editor, shortcuts and files.
 */
export type SchemaGroup = {
  readonly id: string
  readonly label: string
  /** One line under the section head. */
  readonly intro: string
  readonly fields: readonly SchemaField[]
  readonly block?: 'categories' | 'buttons' | 'theme' | 'shortcuts' | 'files'
}

const orca = (key: string): SchemaSource => ({ kind: 'orca', key })
const cfg = (...path: readonly string[]): SchemaSource => ({ kind: 'config', path })

export const SETTINGS_SCHEMA: readonly SchemaGroup[] = [
  {
    id: 'safety',
    label: 'Safety',
    intro: 'Master switches. These win over everything below.',
    fields: [
      { id: 'pauseAll', source: orca('pauseAll'), kind: 'bool', default: false, banner: true, label: 'Pause all', help: 'Stops auto jump, idle pickup, auto-form and approve rules. Manual jumps still work.' },
      { id: 'allowTerminalSend', source: cfg('allowTerminalSend'), kind: 'bool', default: true, label: 'Type into terminals', help: 'Off: answers, feed buttons, approve rules and auto-form never type into a terminal.' },
      { id: 'autoForm.dryRun', source: cfg('autoForm', 'dryRun'), kind: 'bool', default: false, label: 'Auto-form dry run', help: 'Check forms and log the picks with dryRun: true; answer nothing.' },
      { id: 'rules.enabled', source: cfg('rules', 'enabled'), kind: 'bool', default: false, label: 'Approve and deny rules', help: 'Apply the rule list in config.json. Off: no call is approved or refused by a rule.', open: { file: 'config', label: 'Edit rules' } }
    ]
  },
  {
    id: 'jumping',
    label: 'Jumping',
    intro: 'When and where Next Agent moves your focus.',
    fields: [
      { id: 'autoNext', source: orca('autoNext'), kind: 'bool', default: false, label: 'Auto jump', help: 'After you answer, jump to the next agent that needs you.' },
      { id: 'autoJumpWhenIdle', source: orca('autoJumpWhenIdle'), kind: 'bool', default: false, dependsOn: 'autoNext', label: 'Pick up when idle', help: 'Auto jump also takes a new waiter when you look idle.' },
      { id: 'includeDone', source: orca('includeDone'), kind: 'bool', default: false, label: 'Count finished turns', help: 'Also jump to agents that finished a turn, not only ones that ask.' },
      {
        id: 'jump.order',
        source: cfg('jump', 'order'),
        kind: 'select',
        default: 'oldest',
        options: ['oldest', 'quick'],
        optionLabels: { oldest: 'Oldest first', quick: 'Quick answers first' },
        dependsOn: 'pendingTool.enabled',
        label: 'Order',
        help: 'Quick answers first: permission requests, then forms, then free-text questions. Long waits (Notifications, After) go ahead of those.'
      },
      { id: 'autoJump.idleQuietSeconds', source: cfg('autoJump', 'idleQuietSeconds'), kind: 'int', default: 20, min: 5, max: 600, unit: 's', advanced: true, dependsOn: 'autoJumpWhenIdle', label: 'Idle after', help: 'No focus move for this long before an idle pickup.' },
      { id: 'autoJump.idleCooldownSeconds', source: cfg('autoJump', 'idleCooldownSeconds'), kind: 'int', default: 60, min: 0, max: 3600, unit: 's', advanced: true, dependsOn: 'autoJumpWhenIdle', label: 'Idle cooldown', help: 'No idle pickup within this long of the last jump.' },
      { id: 'autoJump.debounceMs', source: cfg('autoJump', 'debounceMs'), kind: 'int', default: 1500, min: 200, max: 10_000, unit: 'ms', advanced: true, dependsOn: 'autoNext', label: 'Answer settle', help: 'The answered pane must keep working this long before auto jump moves on.' },
      { id: 'autoJump.cooldownMs', source: cfg('autoJump', 'cooldownMs'), kind: 'int', default: 3000, min: 0, max: 60_000, unit: 'ms', advanced: true, dependsOn: 'autoNext', label: 'Jump cooldown', help: 'No auto jump within this long of the previous jump.' },
      { id: 'autoJump.staleMinutes', source: cfg('autoJump', 'staleMinutes'), kind: 'int', default: 10, min: 1, max: 240, unit: 'min', advanced: true, dependsOn: 'autoNext', label: 'Let go after', help: 'Auto jump stops waiting on an unanswered pane after this long.' },
      { id: 'jump.duplicatePressMs', source: cfg('jump', 'duplicatePressMs'), kind: 'int', default: 400, min: 0, max: 2000, unit: 'ms', advanced: true, label: 'Double-press guard', help: 'A second jump press inside this long is ignored.' }
    ]
  },
  {
    id: 'autoForm',
    label: 'Auto-form',
    intro: 'Answers forms where every question has one Recommended pick.',
    fields: [
      { id: 'autoForm', source: orca('autoForm'), kind: 'bool', default: false, label: 'Auto-form', help: 'Answer forms that have one Recommended pick per question, after the delay below.' },
      {
        id: 'autoForm.agents',
        source: cfg('autoForm', 'agents'),
        kind: 'enumList',
        default: ['claude'],
        options: RESUMABLE,
        quiet: ['claude'],
        dependsOn: 'autoForm',
        label: 'Agents',
        help: 'Agents whose forms auto-form may answer.',
        warning: 'Only Claude Code waits on the hook; other agents may go on before auto-form can answer.'
      },
      { id: 'autoForm.activeHours', source: cfg('autoForm', 'activeHours'), kind: 'hours', default: null, nullMeans: 'any time', dependsOn: 'autoForm', label: 'Active hours', help: 'Answer forms only inside this local window; outside, forms are left for you and logged.' },
      { id: 'autoForm.delayMinutes', source: cfg('autoForm', 'delayMinutes'), kind: 'number', default: 5, min: 0, unit: 'min', dependsOn: 'autoForm', label: 'Delay', help: 'Wait this long before answering, so you can answer first. 0 answers at once.' },
      { id: 'autoForm.perHour', source: cfg('autoForm', 'perHour'), kind: 'int', default: 10, min: 0, max: 100, unit: '/h', dependsOn: 'autoForm', label: 'Most per hour', help: 'Answers across all panes in one hour. 0 never answers.' },
      {
        id: 'autoForm.perWorkspaceHour',
        source: cfg('autoForm', 'perWorkspaceHour'),
        kind: 'intOrNull',
        default: null,
        min: 0,
        max: 100,
        unit: '/h',
        nullMeans: 'Same as Most per hour',
        inherits: ['autoForm', 'perHour'],
        dependsOn: 'autoForm',
        label: 'Most per hour, one workspace',
        help: 'Keeps one busy workspace from using the whole hourly budget.'
      },
      { id: 'autoForm.log.enabled', source: cfg('autoForm', 'log', 'enabled'), kind: 'bool', default: true, label: 'Decision log', help: 'One line per form auto-form sees, with its picks or why it left the form.', open: { file: 'autoFormLog', label: 'Open log' } },
      {
        id: 'autoForm.denyWords',
        source: cfg('autoForm', 'denyWords'),
        kind: 'strings',
        default: DEFAULT_DENY_WORDS,
        builtin: DEFAULT_DENY_WORDS,
        example: 'migrate',
        label: 'Deny words',
        help: 'A form that mentions any of these goes to you. Built-in words stay; add your own.'
      },
      {
        id: 'autoForm.allowNote',
        source: cfg('autoForm'),
        kind: 'rule',
        readOnly: true,
        default: 'autoForm.allow in config.json lists the question headers auto-form may answer. Empty: any form that passes the other checks.',
        label: 'Allow list',
        help: 'It only narrows: deny words still win.',
        open: { file: 'config', label: 'Edit list' }
      },
      {
        id: 'autoForm.denySessionsNote',
        source: cfg('autoForm'),
        kind: 'rule',
        readOnly: true,
        default: 'autoForm.denySessions in config.json lists session names whose forms always go to you.',
        label: 'Denied sessions',
        help: 'It wins over session types and the allow list. With any name there, forms from panes agentStats.command gives no session name for go to you too.',
        open: { file: 'config', label: 'Edit list' }
      },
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
    intro: 'Desktop notices for agents that wait too long.',
    fields: [
      { id: 'notify.enabled', source: cfg('notify', 'enabled'), kind: 'bool', default: true, label: 'Long waits', help: 'A desktop notice when an agent has waited a while.' },
      { id: 'notify.afterMinutes', source: cfg('notify', 'afterMinutes'), kind: 'number', default: 10, min: 1, unit: 'min', dependsOn: 'notify.enabled', label: 'After', help: 'Notify once per wait after this long.' },
      { id: 'notify.quietHours', source: cfg('notify', 'quietHours'), kind: 'hours', default: null, nullMeans: 'never quiet', dependsOn: 'notify.enabled', label: 'Quiet hours', help: 'No notices inside this local window; long waits get theirs after.' },
      { id: 'notify.onFirst', source: cfg('notify', 'onFirst'), kind: 'bool', default: false, dependsOn: 'notify.enabled', label: 'First in line', help: 'Also notify when the line goes from empty to one agent.' },
      { id: 'agentStats.coldAlertMinutes', source: cfg('agentStats', 'coldAlertMinutes'), kind: 'int', default: 10, min: 1, max: 55, unit: 'min', label: 'Cache going cold', help: 'One notice when an idle agent has this much prompt cache left. Off until a session type turns on column A; needs agentStats.command in config.json.' }
    ]
  },
  {
    id: 'categories',
    label: 'Session types',
    intro: 'Sort panes into types. First match wins.',
    block: 'categories',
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
  },
  {
    id: 'buttons',
    label: 'Buttons',
    intro: 'The grid under Jump to next and Enter. Presses type into the pane your last jump opened, while it has focus.',
    block: 'buttons',
    fields: []
  },
  {
    id: 'panel',
    label: 'Panel',
    intro: 'What the panel shows.',
    fields: [
      { id: 'panel.enabled', source: cfg('panel', 'enabled'), kind: 'bool', default: true, label: 'Show the panel', help: 'Off: the panel only says it is off, with this gear.' },
      { id: 'panel.show.enter', source: cfg('panel', 'show', 'enter'), kind: 'bool', default: true, label: 'Enter button', help: 'Presses Enter in the pane your last jump opened. Off: Jump to next takes the whole row.' },
      { id: 'panel.show.arrows', source: cfg('panel', 'show', 'arrows'), kind: 'bool', default: true, label: 'Arrow row', help: 'Four buttons (← ↑ ↓ →) that send arrow keys to the pane your last jump opened.' },
      { id: 'panel.show.buttons', source: cfg('panel', 'show', 'buttons'), kind: 'bool', default: true, label: 'Button grid', help: 'Your own buttons (Buttons section). Hidden anyway while there are none.' },
      { id: 'panel.show.target', source: cfg('panel', 'show', 'target'), kind: 'bool', default: true, label: 'Target line', help: 'The line above the grid naming the pane presses go to, or why they are off.' },
      { id: 'panel.show.ticker', source: cfg('panel', 'show', 'ticker'), kind: 'bool', default: true, label: 'Event ticker', help: 'Two lines under the tabs that show each new event (jumps, toggles, auto-form, rules) for a few seconds.' },
      {
        id: 'panel.layout',
        source: cfg('panel', 'layout'),
        kind: 'select',
        default: 'top',
        options: ['top', 'bottom'],
        optionLabels: { top: 'Bar on top', bottom: 'Bar at bottom' },
        label: 'Layout',
        help: 'Bar at bottom mirrors the panel: the bar pinned at the bottom, Needs you just above it, cards opening upward.'
      },
      {
        id: 'panel.groupBy',
        source: cfg('panel', 'groupBy'),
        kind: 'select',
        default: 'workspace',
        options: ['none', 'workspace', 'project'],
        optionLabels: { none: 'None', workspace: 'Workspace', project: 'Project' },
        label: 'Group by',
        help: 'One section per workspace or project, or one flat list.'
      },
      { id: 'preview.enabled', source: cfg('preview', 'enabled'), kind: 'bool', default: true, label: 'Preview', help: 'Show what each waiting agent asks on its open card.' },
      { id: 'preview.lines', source: cfg('preview', 'lines'), kind: 'int', default: 12, min: 1, max: 60, unit: 'lines', dependsOn: 'preview.enabled', label: 'Preview lines', help: 'How many terminal lines a preview shows.' },
      { id: 'preview.cleanup', source: cfg('preview', 'cleanup'), kind: 'bool', default: true, dependsOn: 'preview.enabled', label: 'Tidy preview text', help: 'Drop input boxes, status lines and spinners; show the last message.' },
      { id: 'pendingTool.enabled', source: cfg('pendingTool', 'enabled'), kind: 'bool', default: true, label: 'Show the pending tool call', help: 'The call an agent waits to run, on its row.' },
      { id: 'answers.enabled', source: cfg('answers', 'enabled'), kind: 'bool', default: true, label: 'Answer buttons', help: 'Quick answers on each card. The buttons live in config.json.', open: { file: 'config', label: 'Edit buttons' } },
      { id: 'answers.reply', source: cfg('answers', 'reply'), kind: 'bool', default: true, dependsOn: 'answers.enabled', label: 'Reply box', help: 'A text box that types its text and presses Enter.' },
      { id: 'feed.enabled', source: cfg('feed', 'enabled'), kind: 'bool', default: true, label: 'Approve and deny feed', help: 'Approve and Deny on permission requests, and the Resolved list.' },
      { id: 'feed.historySize', source: cfg('feed', 'historySize'), kind: 'int', default: 30, min: 0, max: 200, unit: 'kept', dependsOn: 'feed.enabled', label: 'Resolved kept', help: 'How many resolved requests the list keeps.' },
      { id: 'pin.enabled', source: cfg('pin', 'enabled'), kind: 'bool', default: true, label: 'Pin', help: 'A Pin button that keeps an agent at the front of the line.' },
      { id: 'snooze.enabled', source: cfg('snooze', 'enabled'), kind: 'bool', default: true, label: 'Snooze', help: 'A Snooze button that hides an agent for a while.' },
      { id: 'snooze.minutes', source: cfg('snooze', 'minutes'), kind: 'number', default: 10, min: 1, unit: 'min', dependsOn: 'snooze.enabled', label: 'Snooze for', help: 'How long a snooze hides an agent.' },
      { id: 'stats.enabled', source: cfg('stats', 'enabled'), kind: 'bool', default: true, label: "Today's stats", help: 'Record each finished wait and show today in the panel.' },
      { id: 'stats.days', source: cfg('stats', 'days'), kind: 'number', default: 7, min: 1, unit: 'days', dependsOn: 'stats.enabled', label: 'Stats kept', help: 'Days of waits to keep, today included.' },
      { id: 'resume.enabled', source: cfg('resume', 'enabled'), kind: 'bool', default: true, label: 'Stalled agents', help: 'Keep agents whose terminal closed while they waited, with Resume.' },
      { id: 'resume.keepMinutes', source: cfg('resume', 'keepMinutes'), kind: 'number', default: 60, min: 1, unit: 'min', dependsOn: 'resume.enabled', label: 'Stalled kept', help: 'How long a lost agent stays in the Stalled list.' }
    ]
  },
  {
    id: 'statusBar',
    label: 'Status bar',
    intro: "Items in Orca's status bar.",
    fields: [
      { id: 'statusBar.needsYou', source: cfg('statusBar', 'needsYou'), kind: 'bool', default: true, label: 'Needs you count', help: 'How many agents wait on you.' },
      { id: 'statusBar.working', source: cfg('statusBar', 'working'), kind: 'bool', default: true, label: 'Working count', help: 'How many agents are working.' },
      { id: 'statusBar.idle', source: cfg('statusBar', 'idle'), kind: 'bool', default: true, label: 'Idle count', help: 'How many agents finished and sit idle.' },
      { id: 'statusBar.autoJump', source: cfg('statusBar', 'autoJump'), kind: 'bool', default: true, label: 'Auto jump state', help: 'The Auto item: on, off or Paused. Click it to toggle.' }
    ]
  },
  {
    id: 'theme',
    label: 'Theme',
    intro: 'Pick a preset or make your own. Nothing changes until you Apply.',
    block: 'theme',
    fields: [
      {
        id: 'panel.theme.accentUsage',
        source: cfg('panel', 'theme', 'accentUsage'),
        kind: 'select',
        default: 'sparse',
        options: ['sparse', 'full'],
        optionLabels: { sparse: 'Sparse', full: 'Full' },
        label: 'Accent use',
        help: 'Sparse: accent on Jump, Needs you, waiting dots, switches and focus. Full: also brand text, borders and hovers.'
      },
      ...(['dark', 'light'] as const).flatMap((mode) =>
        (['accent', 'bg', 'surface', 'raise', 'line', 'lineStrong', 'text', 'muted'] as const).map(
          (key): SchemaField => ({
            id: `panel.theme.${mode}.${key}`,
            source: cfg('panel', 'theme', mode, key),
            kind: 'color',
            default: null,
            ...(key === 'accent' ? {} : { advanced: true as const }),
            example: '#ff4f00',
            label: `${mode === 'dark' ? 'Dark' : 'Light'} ${key}`,
            help: key === 'accent' ? `The accent in ${mode} mode. Empty: the built-in accent.` : `The ${key} color in ${mode} mode. Empty: the built-in grey.`
          })
        )
      )
    ]
  },
  {
    id: 'shortcuts',
    label: 'Shortcuts',
    intro: 'Keys for jumping and toggles.',
    block: 'shortcuts',
    fields: [{ id: 'shortcuts', source: orca('shortcuts'), kind: 'bool', default: true, label: 'Shortcuts on', help: 'Off: the Next Agent keys do nothing.' }]
  },
  {
    id: 'files',
    label: 'Files',
    intro: 'The files behind these settings.',
    block: 'files',
    fields: []
  }
]

export const SCHEMA_FIELDS: readonly SchemaField[] = SETTINGS_SCHEMA.flatMap((g) => g.fields)

/** A field by id; throws on an unknown id (schema ids are fixed, so that is a bug). */
export const fieldById = (id: string): SchemaField => {
  const found = SCHEMA_FIELDS.find((f) => f.id === id)
  if (!found) throw new Error(`no settings field "${id}"`)
  return found
}

/** Every Orca setting key the gear edits. Tests check this against the manifest. */
export const ORCA_KEYS: readonly string[] = SCHEMA_FIELDS.flatMap((f) => (f.source.kind === 'orca' ? [f.source.key] : []))

/**
 * config.json leaves the gear does not draw on purpose: lists of objects and paths that live only in
 * the file (the Files section says so). Tests check every other leaf has a field.
 */
export const FILE_ONLY: readonly string[] = [
  'version',
  'answers.buttons',
  'rules.list',
  'feed.defaultTab',
  'feed.approveAnswer.text',
  'feed.approveAnswer.enter',
  'feed.denyAnswer.text',
  'feed.denyAnswer.enter',
  'autoForm.log.path',
  'autoForm.allow',
  'autoForm.denySessions',
  'agentStats.command',
  'agentStats.pollSeconds',
  'agentStats.timeoutSeconds',
  'categoryDefaults'
]

/** config.json leaves a custom section block draws instead of schema rows (the theme editor's saved themes). */
export const BLOCK_ONLY: readonly string[] = ['panel.themes', 'panel.themeName', 'panel.buttons']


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
  { capability: 'notifications:show', what: 'Desktop notices for long waits and new versions', gates: ['config:notify.enabled'] },
  { capability: 'terminal:read', what: 'Read panes for previews and auto-form checks', gates: ['config:preview.enabled', 'orca:autoForm'] },
  { capability: 'storage:own', what: 'Keep stats, the auto-form audit and a pending update', gates: ['config:stats.enabled'] },
  { capability: 'agent:launch', what: 'Resume an agent whose terminal closed', gates: ['config:resume.enabled'] },
  {
    capability: 'terminal:send',
    what: 'Type answers, approvals, auto-form messages, Enter and the button grid',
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
