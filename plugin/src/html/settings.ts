// The settings view's fields: every Orca setting the manifest declares and the config.json options
// that are one value each. Pure: src/html/view.ts draws them, src/html/actions.ts writes them (Orca
// settings through `orca.settings.set`, config.json through the worker's `config.set`, so the status
// bar and the worker follow either way). Lists of objects (answer buttons, rules) stay in the file.
import type { Config, ConfigPatch } from '../config'
import { GROUP_LABEL } from './model'

/** Where a field's value lives. */
export type FieldSource = { readonly kind: 'orca'; readonly key: string } | { readonly kind: 'config'; readonly path: readonly string[] }

type Base = { readonly id: string; readonly label: string; readonly hint?: string; readonly source: FieldSource }

export type SettingField =
  | (Base & { readonly control: 'bool' })
  | (Base & { readonly control: 'number'; readonly min: number; readonly max?: number; readonly int?: true })
  | (Base & { readonly control: 'select'; readonly options: readonly { readonly value: string; readonly label: string }[] })
  /** Strings, typed comma-separated. */
  | (Base & { readonly control: 'list' })

export type SettingGroup = { readonly id: string; readonly label: string; readonly fields: readonly SettingField[] }

const orca = (key: string): FieldSource => ({ kind: 'orca', key })
const file = (...path: readonly string[]): FieldSource => ({ kind: 'config', path })

export const SETTING_GROUPS: readonly SettingGroup[] = [
  {
    id: 'jumping',
    label: 'Jumping',
    fields: [
      { id: 'autoNext', label: 'Auto jump', hint: 'After you answer, jump to the next agent', source: orca('autoNext'), control: 'bool' },
      { id: 'autoJumpWhenIdle', label: 'When idle', hint: 'Auto jump also picks up a new waiter when you look idle', source: orca('autoJumpWhenIdle'), control: 'bool' },
      { id: 'includeDone', label: 'Count finished turns', hint: 'Also jump to agents that finished a turn', source: orca('includeDone'), control: 'bool' }
    ]
  },
  {
    id: 'autoForm',
    label: 'Auto-form',
    fields: [
      { id: 'autoForm', label: 'Auto-form', hint: 'Answer forms that have one Recommended pick each', source: orca('autoForm'), control: 'bool' },
      { id: 'af.workspaces', label: 'Workspaces', hint: 'Globs, comma-separated', source: file('autoForm', 'workspaces'), control: 'list' },
      { id: 'af.block', label: 'Never in', hint: 'Globs, comma-separated', source: file('autoForm', 'blockWorkspaces'), control: 'list' },
      { id: 'af.agents', label: 'Agents', source: file('autoForm', 'agents'), control: 'list' },
      { id: 'af.delay', label: 'Delay (min)', hint: '0 answers at once', source: file('autoForm', 'delayMinutes'), control: 'number', min: 0 },
      { id: 'af.perHour', label: 'Most per hour', source: file('autoForm', 'perHour'), control: 'number', min: 0, max: 100, int: true },
      { id: 'af.log', label: 'Decision log', source: file('autoForm', 'log', 'enabled'), control: 'bool' }
    ]
  },
  {
    id: 'notify',
    label: 'Notifications',
    fields: [
      { id: 'notify.enabled', label: 'Long waits', hint: 'Desktop notice when an agent waits long', source: file('notify', 'enabled'), control: 'bool' },
      { id: 'notify.after', label: 'After (min)', source: file('notify', 'afterMinutes'), control: 'number', min: 1 },
      { id: 'notify.first', label: 'First in line', hint: 'Also when the line goes from empty to one', source: file('notify', 'onFirst'), control: 'bool' }
    ]
  },
  {
    id: 'panel',
    label: 'Panel',
    fields: [
      { id: 'panel.enabled', label: 'Show the panel', source: file('panel', 'enabled'), control: 'bool' },
      {
        id: 'panel.groupBy',
        label: 'Group by',
        source: file('panel', 'groupBy'),
        control: 'select',
        options: (['none', 'workspace', 'project'] as const).map((value) => ({ value, label: GROUP_LABEL[value] }))
      },
      { id: 'pendingTool', label: 'Pending call', hint: 'Show the call an agent waits to run', source: file('pendingTool', 'enabled'), control: 'bool' },
      { id: 'preview.enabled', label: 'Preview', hint: 'Show what each agent asks', source: file('preview', 'enabled'), control: 'bool' },
      { id: 'preview.lines', label: 'Preview lines', source: file('preview', 'lines'), control: 'number', min: 1, max: 60, int: true },
      { id: 'preview.cleanup', label: 'Clean up preview', source: file('preview', 'cleanup'), control: 'bool' },
      { id: 'answers.enabled', label: 'Answer buttons', source: file('answers', 'enabled'), control: 'bool' },
      { id: 'answers.reply', label: 'Reply box', source: file('answers', 'reply'), control: 'bool' },
      { id: 'feed.enabled', label: 'Approve, Deny, Resolved', source: file('feed', 'enabled'), control: 'bool' },
      { id: 'feed.history', label: 'Resolved kept', source: file('feed', 'historySize'), control: 'number', min: 0, max: 200, int: true },
      { id: 'pin.enabled', label: 'Pin', source: file('pin', 'enabled'), control: 'bool' },
      { id: 'snooze.enabled', label: 'Snooze', source: file('snooze', 'enabled'), control: 'bool' },
      { id: 'snooze.minutes', label: 'Snooze (min)', source: file('snooze', 'minutes'), control: 'number', min: 1 },
      { id: 'stats.enabled', label: "Today's stats", source: file('stats', 'enabled'), control: 'bool' },
      { id: 'stats.days', label: 'Stats kept (days)', source: file('stats', 'days'), control: 'number', min: 1 },
      { id: 'resume.enabled', label: 'Stalled and Resume', source: file('resume', 'enabled'), control: 'bool' },
      { id: 'resume.keep', label: 'Stalled kept (min)', source: file('resume', 'keepMinutes'), control: 'number', min: 1 },
      { id: 'rules.enabled', label: 'Approve and deny rules', hint: 'The rules themselves live in config.json', source: file('rules', 'enabled'), control: 'bool' }
    ]
  },
  {
    id: 'statusBar',
    label: 'Status bar',
    fields: [
      { id: 'sb.needsYou', label: 'Needs you', source: file('statusBar', 'needsYou'), control: 'bool' },
      { id: 'sb.working', label: 'Working', source: file('statusBar', 'working'), control: 'bool' },
      { id: 'sb.idle', label: 'Idle', source: file('statusBar', 'idle'), control: 'bool' },
      { id: 'sb.auto', label: 'Auto', source: file('statusBar', 'autoJump'), control: 'bool' }
    ]
  }
]

/** The Orca setting that turns the shortcuts on; the shortcuts group draws it beside the keys. */
export const SHORTCUTS_FIELD: SettingField = { id: 'shortcuts', label: 'Shortcuts on', source: orca('shortcuts'), control: 'bool' }

/** Every Orca setting key the view edits. src/html/settings.test.ts checks this against the manifest. */
export const ORCA_KEYS: readonly string[] = [...SETTING_GROUPS.flatMap((g) => g.fields), SHORTCUTS_FIELD]
  .map((f) => f.source)
  .flatMap((s) => (s.kind === 'orca' ? [s.key] : []))

export type FieldValue = boolean | number | string | readonly string[]

const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), value)

/** A field's current value; an Orca setting not read yet counts as off. */
export const valueOf = (field: SettingField, config: Config, orcaSettings: Readonly<Record<string, unknown>>): FieldValue => {
  const raw = field.source.kind === 'orca' ? orcaSettings[field.source.key] : at(config, field.source.path)
  switch (field.control) {
    case 'bool':
      return raw === true
    case 'number':
      return typeof raw === 'number' ? raw : field.min
    case 'select':
      return typeof raw === 'string' ? raw : (field.options[0]?.value ?? '')
    case 'list':
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  }
}

/** "a, b" for a list field. */
export const listText = (value: readonly string[]): string => value.join(', ')

/**
 * What the person typed or picked, as the field's value; null when it is not one (an empty or
 * out-of-range number, an unknown option), so nothing is written.
 */
export const parseInput = (field: SettingField, input: string | boolean): FieldValue | null => {
  switch (field.control) {
    case 'bool':
      return typeof input === 'boolean' ? input : null
    case 'number': {
      if (typeof input !== 'string' || input.trim() === '') return null
      const n = Number(input)
      if (!Number.isFinite(n) || (field.int && !Number.isInteger(n))) return null
      return n < field.min || (field.max !== undefined && n > field.max) ? null : n
    }
    case 'select':
      return typeof input === 'string' && field.options.some((o) => o.value === input) ? input : null
    case 'list':
      return typeof input === 'string'
        ? input
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part !== '')
        : null
  }
}

/** A config.json patch that sets one path. */
export const patchAt = (path: readonly string[], value: FieldValue): ConfigPatch =>
  path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as ConfigPatch
