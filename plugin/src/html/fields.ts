// What the gear needs to know about one schema field (src/settings-schema.ts): its value now, its
// default, whether it differs, how to read what was typed, and the help and default lines. Pure:
// src/html/settings-view.ts draws with it, tests check each kind here.
import type { Config, ConfigPatch } from '../config'
import { toMinutes, type Hours } from '../hours'
import { fieldById, type SchemaField } from '../settings-schema'

export type Checked = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string }

const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), value)

/** A field's value now: the Orca setting or the config.json value, else its default. */
export const valueOf = (field: SchemaField, config: Config, orcaSettings: Readonly<Record<string, unknown>>): unknown => {
  const raw = field.source.kind === 'orca' ? orcaSettings[field.source.key] : at(config, field.source.path)
  return raw === undefined ? field.default : raw
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Whether the value is the field's default (rules never differ). */
export const isDefault = (field: SchemaField, value: unknown): boolean => field.kind === 'rule' || same(value, field.default)

/** The master on/off field this one depends on, when that master is off now. */
export const offMaster = (field: SchemaField, config: Config, orcaSettings: Readonly<Record<string, unknown>>): SchemaField | null => {
  if (!field.dependsOn) return null
  const master = fieldById(field.dependsOn)
  return valueOf(master, config, orcaSettings) === true ? null : master
}

const withUnit = (n: number, unit?: string): string => (unit ? `${n} ${unit}` : String(n))

/** The range part of the default line, and of a range error. */
export const rangeText = (field: SchemaField): string => {
  switch (field.kind) {
    case 'int':
    case 'intOrNull':
      return `${field.min} to ${field.max}`
    case 'number':
      return `${field.min} or more`
    default:
      return ''
  }
}

/** "Default 20 s, 5 to 600." and the like: what the field is when unset. */
export const defaultText = (field: SchemaField): string => {
  switch (field.kind) {
    case 'bool':
      return `Default ${field.default ? 'on' : 'off'}.`
    case 'int':
    case 'number':
      return `Default ${withUnit(field.default, field.unit)}, ${rangeText(field)}.`
    case 'intOrNull':
      return `Default ${field.default === null ? field.nullMeans.toLowerCase() : withUnit(field.default, field.unit)}, ${rangeText(field)}.`
    case 'hours':
      return `Default ${field.nullMeans}.`
    case 'enumList':
      return `Default ${field.default.join(', ') || 'none'}.`
    case 'strings':
      return field.builtin ? `${field.builtin.length} built in.` : `Default ${field.default.length === 0 ? 'none' : field.default.join(', ')}.`
    case 'select':
      return `Default ${field.optionLabels?.[field.default] ?? field.default}.`
    case 'color':
      return 'Default built-in.'
    case 'rule':
    case 'categories':
      return ''
  }
}

const numberProblem = (field: SchemaField & { readonly kind: 'int' | 'number' | 'intOrNull' }): string =>
  `Needs ${field.kind === 'number' ? '' : 'a whole number, '}${rangeText(field)}${field.unit ? ` ${field.unit}` : ''}.`

const readNumber = (field: SchemaField & { readonly kind: 'int' | 'number' | 'intOrNull' }, raw: unknown): Checked => {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  if (text === '' || !/^-?\d*\.?\d+$/.test(text)) return { ok: false, message: numberProblem(field) }
  const n = Number(text)
  if (field.kind !== 'number' && !Number.isInteger(n)) return { ok: false, message: numberProblem(field) }
  if (n < field.min || (field.kind !== 'number' && n > field.max)) return { ok: false, message: numberProblem(field) }
  return { ok: true, value: n }
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** Reads what was typed or picked as the field's value, or says why it is not one. Nothing bad is written. */
export const checkInput = (field: SchemaField, raw: unknown): Checked => {
  switch (field.kind) {
    case 'bool':
      return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, message: 'Needs on or off.' }
    case 'int':
    case 'number':
      return readNumber(field, raw)
    case 'intOrNull':
      return raw === null ? { ok: true, value: null } : readNumber(field, raw)
    case 'hours': {
      if (raw === null) return { ok: true, value: null }
      const h = raw as Partial<Hours>
      if (typeof h !== 'object' || typeof h.from !== 'string' || toMinutes(h.from) === null) return { ok: false, message: 'From needs a time, HH:MM.' }
      if (typeof h.to !== 'string' || toMinutes(h.to) === null) return { ok: false, message: 'To needs a time, HH:MM.' }
      return { ok: true, value: { from: h.from, to: h.to } }
    }
    case 'enumList': {
      if (!Array.isArray(raw)) return { ok: false, message: 'Needs a list.' }
      const unknown = raw.find((x) => !field.options.includes(x as string))
      return unknown === undefined ? { ok: true, value: raw } : { ok: false, message: `"${String(unknown)}" is not a known agent.` }
    }
    case 'strings': {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string' || x.trim() === '')) return { ok: false, message: 'Every entry needs some text.' }
      const lower = raw.map((x: string) => x.trim().toLowerCase())
      const dupe = lower.find((x, i) => lower.indexOf(x) !== i)
      if (dupe !== undefined) return { ok: false, message: `"${dupe}" is in the list twice.` }
      const missing = (field.builtin ?? []).find((b) => !lower.includes(b.toLowerCase()))
      return missing === undefined ? { ok: true, value: raw } : { ok: false, message: `"${missing}" is built in and stays.` }
    }
    case 'select':
      return typeof raw === 'string' && field.options.includes(raw) ? { ok: true, value: raw } : { ok: false, message: `Pick one of ${field.options.join(', ')}.` }
    case 'color': {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (text === '') return { ok: true, value: null }
      return HEX.test(text) ? { ok: true, value: text.toLowerCase() } : { ok: false, message: 'Needs "#rgb" or "#rrggbb", or empty for built-in.' }
    }
    case 'rule':
    case 'categories':
      return { ok: false, message: 'Not settable here.' }
  }
}

/**
 * Adds what was typed in a chip box: one entry, or a comma list (a paste). Empty and duplicate
 * entries are refused with a reason; the list is unchanged then.
 */
export const addChips = (list: readonly string[], typed: string): Checked => {
  const parts = typed.split(',').map((p) => p.trim())
  const fresh = parts.filter((p) => p !== '')
  if (fresh.length === 0) return { ok: false, message: 'Type a word first.' }
  const seen = list.map((x) => x.toLowerCase())
  const dupe = fresh.find((p, i) => seen.includes(p.toLowerCase()) || fresh.findIndex((q) => q.toLowerCase() === p.toLowerCase()) !== i)
  if (dupe !== undefined) return { ok: false, message: `"${dupe}" is already in the list.` }
  return { ok: true, value: [...list, ...fresh] }
}

/** The list without `chip`; built-in entries are refused (deny words are add-only). */
export const removeChip = (field: SchemaField, list: readonly string[], chip: string): Checked =>
  field.kind === 'strings' && (field.builtin ?? []).some((b) => b.toLowerCase() === chip.toLowerCase())
    ? { ok: false, message: `"${chip}" is built in and stays.` }
    : { ok: true, value: list.filter((x) => x !== chip) }

/** Steps a number field by one from `current`, kept in range. */
export const stepped = (field: SchemaField, current: unknown, by: 1 | -1): number | null => {
  if (field.kind !== 'int' && field.kind !== 'number' && field.kind !== 'intOrNull') return null
  const base = typeof current === 'number' ? current : field.min
  const next = (field.kind === 'number' ? base : Math.round(base)) + by
  const max = field.kind === 'number' ? Number.POSITIVE_INFINITY : field.max
  return Math.min(max, Math.max(field.min, next))
}

const hhmm = (minutes: number): string => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** "Active 09:00 to 18:00 (9 h)" for a window; says when it runs past midnight or covers the whole day. */
export const hoursText = (hours: Hours): string => {
  const from = toMinutes(hours.from) ?? 0
  const to = toMinutes(hours.to) ?? 0
  if (from === to) return 'Same time: the whole day.'
  const span = (to - from + 24 * 60) % (24 * 60)
  return `${hours.from} to ${hours.to} (${hhmm(span)})${from > to ? ', runs past midnight' : ''}.`
}

/** A config.json patch that sets one path. */
export const patchAt = (path: readonly string[], value: unknown): ConfigPatch =>
  path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as ConfigPatch

/** The config key a search can find a field by: "autoJump.debounceMs" or the Orca setting key. */
export const keyOf = (field: SchemaField): string => (field.source.kind === 'orca' ? field.source.key : field.source.path.join('.'))

/** Whether a search matches the field's label, help, example or key. Empty matches all. */
export const matches = (field: SchemaField, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return q === '' || [field.label, field.help, field.example ?? '', keyOf(field)].some((text) => text.toLowerCase().includes(q))
}
