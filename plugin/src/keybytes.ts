// Key combos as raw terminal bytes, for the panel's `key` buttons (src/buttons.ts). Pure. A combo is
// "Ctrl+C", "Shift+Tab", "Esc", "Up", "F5" and so on: modifiers first, joined by "+", then one key.
// Combos a terminal cannot tell apart from another key (Ctrl+Shift+C, Ctrl+1) or never sees (Cmd) are
// refused with a reason the editor shows.

export type KeyBytes = { readonly ok: true; readonly bytes: string } | { readonly ok: false; readonly why: string }

const ESC = '\u001b'

/** Modifiers in the order a combo names them. */
export const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Cmd'] as const
export type Modifier = (typeof MODIFIERS)[number]

/** Spellings a person may type for a modifier. */
const MODIFIER_ALIASES: Readonly<Record<string, Modifier>> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  meta: 'Alt',
  shift: 'Shift',
  cmd: 'Cmd',
  command: 'Cmd',
  super: 'Cmd',
  win: 'Cmd'
}

/** Named keys and their plain bytes. */
const NAMED: Readonly<Record<string, string>> = {
  Esc: ESC,
  Enter: '\r',
  Tab: '\t',
  Space: ' ',
  Backspace: '\u007f',
  Delete: `${ESC}[3~`,
  Insert: `${ESC}[2~`,
  Up: `${ESC}[A`,
  Down: `${ESC}[B`,
  Right: `${ESC}[C`,
  Left: `${ESC}[D`,
  Home: `${ESC}[H`,
  End: `${ESC}[F`,
  PageUp: `${ESC}[5~`,
  PageDown: `${ESC}[6~`,
  F1: `${ESC}OP`,
  F2: `${ESC}OQ`,
  F3: `${ESC}OR`,
  F4: `${ESC}OS`,
  F5: `${ESC}[15~`,
  F6: `${ESC}[17~`,
  F7: `${ESC}[18~`,
  F8: `${ESC}[19~`,
  F9: `${ESC}[20~`,
  F10: `${ESC}[21~`,
  F11: `${ESC}[23~`,
  F12: `${ESC}[24~`
}

/** Other spellings of named keys (a browser's `KeyboardEvent.key` among them). */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  escape: 'Esc',
  esc: 'Esc',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  space: 'Space',
  ' ': 'Space',
  spacebar: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  pgup: 'PageUp',
  pgdn: 'PageDown'
}

/** Keys whose xterm sequence takes a modifier parameter: `ESC [ 1 ; m X`. */
const CURSOR_FINAL: Readonly<Record<string, string>> = { Up: 'A', Down: 'B', Right: 'C', Left: 'D', Home: 'H', End: 'F' }

/** Keys that are a `~` sequence and take a modifier parameter: `ESC [ n ; m ~`. */
const TILDE_CODE: Readonly<Record<string, number>> = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 }

/** The one printable character a key stands for, or null for a named key. */
const printable = (key: string): string | null => ([...key].length === 1 && key !== ' ' ? key : null)

/** One key name in its canonical spelling ("escape" -> "Esc", "f5" -> "F5", "c" -> "C"), or null. */
const canonicalKey = (raw: string): string | null => {
  if (raw === ' ') return 'Space'
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const alias = KEY_ALIASES[trimmed.toLowerCase()]
  if (alias) return alias
  if (/^f([1-9]|1[0-2])$/i.test(trimmed)) return trimmed.toUpperCase()
  const ch = printable(trimmed)
  if (ch === null) return null
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch
}

export type ParsedCombo = { readonly mods: ReadonlySet<Modifier>; readonly key: string }

/** Splits "ctrl+shift+tab" into its modifiers and key; "+" itself may be the key ("Ctrl++"). */
export const parseCombo = (combo: string): { readonly ok: true; readonly combo: ParsedCombo } | { readonly ok: false; readonly why: string } => {
  const text = combo.trim()
  if (text === '') return { ok: false, why: 'No key yet' }
  const plusKey = text.endsWith('++') || text === '+'
  const head = plusKey ? text.slice(0, text === '+' ? 0 : -2) : text
  const parts = head === '' ? [] : head.split('+')
  const keyPart = plusKey ? '+' : (parts.pop() ?? '')
  const mods = new Set<Modifier>()
  for (const part of parts) {
    const mod = MODIFIER_ALIASES[part.trim().toLowerCase()]
    if (!mod) return { ok: false, why: `"${part.trim()}" is not a modifier (use ${MODIFIERS.join(', ')})` }
    if (mods.has(mod)) return { ok: false, why: `${mod} is named twice` }
    mods.add(mod)
  }
  if (MODIFIER_ALIASES[keyPart.trim().toLowerCase()]) return { ok: false, why: `${keyPart.trim()} alone is not a key; add one after it` }
  const key = canonicalKey(keyPart)
  if (key === null) return { ok: false, why: `"${keyPart.trim()}" is not a key this button can send` }
  return { ok: true, combo: { mods, key } }
}

/** A combo in the one spelling the editor shows and config.json keeps: "Ctrl+Shift+Tab". */
export const formatCombo = ({ mods, key }: ParsedCombo): string => [...MODIFIERS.filter((m) => mods.has(m)), key].join('+')

/** The canonical spelling of a typed combo, or null when it does not parse. */
export const normalizeCombo = (combo: string): string | null => {
  const parsed = parseCombo(combo)
  return parsed.ok ? formatCombo(parsed.combo) : null
}

/** Ctrl with a character: its control byte, or null when the terminal has none for it. */
const ctrlByte = (ch: string): string | null => {
  if (/^[A-Z]$/.test(ch)) return String.fromCharCode(ch.charCodeAt(0) - 64)
  const table: Readonly<Record<string, number>> = { '@': 0, '[': 27, '\\': 28, ']': 29, '^': 30, _: 31, '?': 127 }
  const code = table[ch]
  return code === undefined ? null : String.fromCharCode(code)
}

/** The bytes a terminal gets for this combo, or why there are none. */
export const comboBytes = ({ mods, key }: ParsedCombo): KeyBytes => {
  const name = formatCombo({ mods, key })
  if (mods.has('Cmd')) return { ok: false, why: `${name}: Cmd keys never reach a terminal` }
  const ctrl = mods.has('Ctrl')
  const alt = mods.has('Alt')
  const shift = mods.has('Shift')
  const altPrefix = alt ? ESC : ''
  const ch = printable(key)
  if (ch !== null) {
    if (ctrl) {
      if (shift && /^[A-Z]$/.test(ch)) return { ok: false, why: `${name}: a terminal reads it the same as Ctrl+${ch}; use that` }
      const byte = ctrlByte(ch)
      return byte === null ? { ok: false, why: `${name}: a terminal has no Ctrl code for "${ch}"` } : { ok: true, bytes: `${altPrefix}${byte}` }
    }
    if (shift && !/^[A-Z]$/.test(ch)) return { ok: false, why: `${name}: write the shifted character itself (e.g. "!" for Shift+1)` }
    const letter = /^[A-Z]$/.test(ch) ? (shift ? ch : ch.toLowerCase()) : ch
    return { ok: true, bytes: `${altPrefix}${letter}` }
  }
  if (key === 'Space') {
    if (shift) return { ok: false, why: `${name}: a terminal reads it as Space` }
    return { ok: true, bytes: `${altPrefix}${ctrl ? '\u0000' : ' '}` }
  }
  if (key === 'Tab') {
    if (ctrl) return { ok: false, why: `${name}: a terminal has no code for Ctrl+Tab` }
    return { ok: true, bytes: `${altPrefix}${shift ? `${ESC}[Z` : '\t'}` }
  }
  if (key === 'Enter' || key === 'Esc' || key === 'Backspace') {
    if (ctrl || shift) return { ok: false, why: `${name}: a terminal reads it as plain ${key}` }
    return { ok: true, bytes: `${altPrefix}${NAMED[key]}` }
  }
  // xterm's modifier parameter: 1 + Shift 1 + Alt 2 + Ctrl 4.
  const param = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0)
  const final = CURSOR_FINAL[key]
  if (final) return { ok: true, bytes: param === 1 ? (NAMED[key] as string) : `${ESC}[1;${param}${final}` }
  const tilde = TILDE_CODE[key]
  if (tilde !== undefined) return { ok: true, bytes: param === 1 ? `${ESC}[${tilde}~` : `${ESC}[${tilde};${param}~` }
  if (/^F[1-4]$/.test(key)) return { ok: true, bytes: param === 1 ? (NAMED[key] as string) : `${ESC}[1;${param}${'PQRS'[Number(key.slice(1)) - 1]}` }
  return { ok: false, why: `${name}: not a key this button can send` }
}

/** A typed combo straight to its bytes, or why not. */
export const keyBytes = (combo: string): KeyBytes => {
  const parsed = parseCombo(combo)
  return parsed.ok ? comboBytes(parsed.combo) : { ok: false, why: parsed.why }
}

/** What the key recorder reads from a browser key press. */
export type KeyPress = {
  readonly key: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
  /** The physical key ("KeyC", "Digit1"): Alt on a Mac changes `key` ("ç"), so the recorder reads this then. */
  readonly code?: string
}

/** The key a physical code names, for presses where Alt changed the character. */
const fromCode = (code: string | undefined): string | null => {
  if (!code) return null
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1] as string
  const digit = /^Digit([0-9])$/.exec(code)
  return digit ? (digit[1] as string) : null
}

/**
 * A key press as a combo ("Ctrl+C"), for the editor's key recorder; null for a bare modifier press
 * (the person is still holding keys). A shifted character keeps the character and drops Shift
 * ("!" not "Shift+1"); a shifted letter keeps Shift ("Shift+A").
 */
export const comboFromPress = (press: KeyPress): string | null => {
  if (['Control', 'Alt', 'Shift', 'Meta', 'OS', 'AltGraph', 'CapsLock'].includes(press.key)) return null
  // Alt on a Mac turns C into "ç" (or a dead key): the physical key says which it was.
  const altered = press.altKey || press.key === 'Dead' || press.key === 'Unidentified'
  const keyName = altered ? (fromCode(press.code) ?? press.key) : press.key
  const key = canonicalKey(keyName)
  if (key === null) return null
  const ch = printable(key)
  const shiftKept = press.shiftKey && (ch === null || /^[A-Z]$/.test(ch))
  const mods = new Set<Modifier>([...(press.ctrlKey ? (['Ctrl'] as const) : []), ...(press.altKey ? (['Alt'] as const) : []), ...(shiftKept ? (['Shift'] as const) : []), ...(press.metaKey ? (['Cmd'] as const) : [])])
  return formatCombo({ mods, key })
}
