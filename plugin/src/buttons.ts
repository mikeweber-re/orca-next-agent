// The panel's custom button grid (`panel.buttons` in config.json): what a button is, how config.json's
// check reads one, what a press types, and the grid's 3x3 pages. Pure: src/worker.ts sends, and
// src/html/grid-view.ts and src/html/buttons-view.ts draw.
import { keyBytes, normalizeCombo } from './keybytes'

/** key: a shortcut sent as raw terminal bytes. skill: a slash command typed in. prompt: free text typed in. */
export const BUTTON_TYPES = ['key', 'skill', 'prompt'] as const
export type ButtonType = (typeof BUTTON_TYPES)[number]

export type PanelButton = {
  /** Short text on the button. */
  readonly label: string
  readonly type: ButtonType
  /** The combo for `key` ("Ctrl+C"), else the text to type. */
  readonly value: string
  /** Press Enter after the text (skill and prompt only; a key button sends its key alone). */
  readonly enter: boolean
  /** An accent for the button, "#rgb" or "#rrggbb"; absent: the panel's own. */
  readonly color?: string
}

export const BUTTON_TYPE_LABEL: Readonly<Record<ButtonType, string>> = { key: 'Key', skill: 'Skill', prompt: 'Prompt' }

/** What `enter` is when a button leaves it out: a skill waits for its arguments, a prompt sends. */
export const DEFAULT_ENTER: Readonly<Record<ButtonType, boolean>> = { key: false, skill: false, prompt: true }

export const BUTTON_LABEL_MAX = 24
export const BUTTON_VALUE_MAX = 2000
export const BUTTONS_MAX = 63
/** One page of the grid: 3 rows of 3. */
export const PAGE_SIZE = 9

const KEYS = ['label', 'type', 'value', 'enter', 'color'] as const
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

const typeName = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)

/**
 * One `panel.buttons` entry checked: problems name the path, and a bad entry is left out whole. A key
 * combo is kept in its canonical spelling ("ctrl+c" -> "Ctrl+C"); `enter` on a key button is dropped.
 */
export const checkButton = (value: unknown, path: string): { button: PanelButton | null; problems: string[] } => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { button: null, problems: [`${path}: expected an object like { "label": "Esc", "type": "key", "value": "Esc" }`] }
  }
  const raw = value as Record<string, unknown>
  const unknown = Object.keys(raw)
    .filter((k) => !(KEYS as readonly string[]).includes(k))
    .map((k) => `${path}.${k}: unknown key (use ${KEYS.join(', ')})`)
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  const labelWhy =
    typeof raw.label !== 'string'
      ? `${path}.label: expected text, got ${typeName(raw.label)}`
      : label === ''
        ? `${path}.label: the label is empty`
        : label.length > BUTTON_LABEL_MAX
          ? `${path}.label: longer than ${BUTTON_LABEL_MAX} characters`
          : null
  const type = (BUTTON_TYPES as readonly unknown[]).includes(raw.type) ? (raw.type as ButtonType) : null
  const typeWhy = type ? null : `${path}.type: expected one of ${BUTTON_TYPES.map((t) => JSON.stringify(t)).join(', ')}, got ${JSON.stringify(raw.type)}`
  const valueWhy = valueProblem(type, raw.value)
  const enterWhy = raw.enter === undefined || typeof raw.enter === 'boolean' ? null : `${path}.enter: expected true or false, got ${typeName(raw.enter)}`
  const colorWhy = raw.color === undefined || (typeof raw.color === 'string' && HEX.test(raw.color)) ? null : `${path}.color: expected "#rgb" or "#rrggbb", got ${JSON.stringify(raw.color)}`
  const problems = [...unknown, ...[labelWhy, typeWhy, valueWhy === null ? null : `${path}.value: ${valueWhy}`, enterWhy, colorWhy].filter((p): p is string => p !== null)]
  if (problems.length > 0 || type === null || typeof raw.value !== 'string') return { button: null, problems }
  return {
    button: {
      label,
      type,
      value: type === 'key' ? (normalizeCombo(raw.value) as string) : raw.value,
      enter: type === 'key' ? false : typeof raw.enter === 'boolean' ? raw.enter : DEFAULT_ENTER[type],
      ...(typeof raw.color === 'string' ? { color: raw.color } : {})
    },
    problems: []
  }
}

/** Why a button's value cannot be sent, else null. With no type yet, only the shape is checked. */
export const valueProblem = (type: ButtonType | null, value: unknown): string | null => {
  if (typeof value !== 'string') return `expected text, got ${typeName(value)}`
  if (type === 'key') {
    const bytes = keyBytes(value)
    return bytes.ok ? null : bytes.why
  }
  if (value.trim() === '') return 'nothing to type'
  return value.length > BUTTON_VALUE_MAX ? `longer than ${BUTTON_VALUE_MAX} characters` : null
}

/** The whole `panel.buttons` list: bad entries are left out one problem each, at most BUTTONS_MAX. */
export const checkButtons = (value: unknown, path: string): { buttons: PanelButton[] | null; problems: string[] } => {
  if (!Array.isArray(value)) return { buttons: null, problems: [`${path}: expected an array, got ${typeName(value)}`] }
  const checked = value.map((item, index) => checkButton(item, `${path}[${index}]`))
  const good = checked.flatMap(({ button }) => (button ? [button] : []))
  const over = good.length > BUTTONS_MAX ? [`${path}: more than ${BUTTONS_MAX} buttons; the rest are left out`] : []
  return { buttons: good.slice(0, BUTTONS_MAX), problems: [...checked.flatMap(({ problems }) => problems), ...over] }
}

/** What a press types: a key button's bytes alone, else its text and, when `enter`, Enter. */
export const pressPayload = (button: PanelButton): { readonly ok: true; readonly text: string; readonly enter: boolean } | { readonly ok: false; readonly why: string } => {
  if (button.type !== 'key') return { ok: true, text: button.value, enter: button.enter }
  const bytes = keyBytes(button.value)
  return bytes.ok ? { ok: true, text: bytes.bytes, enter: false } : { ok: false, why: bytes.why }
}

/** The arrow row under Jump to next and Enter: its keys, left to right, with the glyph each shows. */
export const ARROW_KEYS = [
  ['Left', '←'],
  ['Up', '↑'],
  ['Down', '↓'],
  ['Right', '→']
] as const
export type ArrowKey = (typeof ARROW_KEYS)[number][0]

export const isArrowKey = (value: unknown): value is ArrowKey => ARROW_KEYS.some(([k]) => k === value)

/** How many 3x3 pages `count` buttons fill (0 for none). */
export const pageCount = (count: number): number => Math.ceil(count / PAGE_SIZE)

/** A page number kept inside 0..pages-1 (0 when there are none). */
export const clampPage = (page: number, count: number): number => Math.max(0, Math.min(pageCount(count) - 1, page))

/** The page after a flip, wrapping round at either end. */
export const flipPage = (page: number, by: -1 | 1, count: number): number => {
  const pages = pageCount(count)
  return pages === 0 ? 0 : (clampPage(page, count) + by + pages) % pages
}

/** The buttons on one page, with their index in the whole list. */
export const pageButtons = <T>(buttons: readonly T[], page: number): readonly { readonly button: T; readonly index: number }[] => {
  const start = clampPage(page, buttons.length) * PAGE_SIZE
  return buttons.slice(start, start + PAGE_SIZE).map((button, i) => ({ button, index: start + i }))
}
