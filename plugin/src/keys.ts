// The shortcut names the hints show. Orca's own keyboard shortcut settings can rebind or clear
// every key command (they write `~/.orca/keybindings.json`), so the hints read that file and name
// the key in use. With no change there, they name the manifest's keys: the manifest binds Cmd and
// Ctrl on every platform (see README "Shortcuts"), and a hint names one, Cmd on macOS, Ctrl
// elsewhere.

export type KeyPlatform = 'mac' | 'other'

/** The commands that carry a key, as the manifest names them. */
export const KEY_COMMANDS = ['next-key', 'back-key', 'toggle-auto-key', 'toggle-auto-form-key'] as const
export type KeyCommand = (typeof KEY_COMMANDS)[number]

/** What each shortcut is called on this machine; null when it has no key (cleared in Orca). */
export type KeyHints = {
  /** The `next-key` command. */
  readonly next: string | null
  /** The `back-key` command. */
  readonly back: string | null
  /** The `toggle-auto-key` command. */
  readonly toggleAuto: string | null
  /** The `toggle-auto-form-key` command. */
  readonly toggleAutoForm: string | null
}

/** `process.platform` to the two hint styles: only `darwin` is a Mac. */
export const keyPlatform = (platform: string): KeyPlatform => (platform === 'darwin' ? 'mac' : 'other')

/** The manifest's default keys, as the hints name them per platform. `manifest.test.ts` checks they match. */
export const DEFAULT_KEYS: Readonly<Record<KeyPlatform, Readonly<Record<KeyCommand, string>>>> = {
  mac: { 'next-key': 'Cmd+Shift+U', 'back-key': 'Cmd+Shift+Y', 'toggle-auto-key': 'Cmd+Shift+Alt+U', 'toggle-auto-form-key': 'Cmd+Shift+Alt+F' },
  other: { 'next-key': 'Ctrl+Shift+U', 'back-key': 'Ctrl+Shift+K', 'toggle-auto-key': 'Ctrl+Shift+Alt+U', 'toggle-auto-form-key': 'Ctrl+Shift+Alt+F' }
}

/** The user's keys per command from Orca's keybindings file; a command left out keeps its default. */
export type KeyOverrides = Readonly<Partial<Record<KeyCommand, readonly string[]>>>

/** `Mod` is Cmd on macOS and Ctrl elsewhere, as Orca reads it. */
export const keyName = (key: string, platform: KeyPlatform): string =>
  key
    .split('+')
    .map((part) => (part.toLowerCase() === 'mod' ? (platform === 'mac' ? 'Cmd' : 'Ctrl') : part))
    .join('+')

/** The key each hint names: the first one the user set in Orca, none if they cleared it, else the default. */
export const keyHints = (platform: KeyPlatform, overrides: KeyOverrides = {}): KeyHints => {
  const pick = (command: KeyCommand): string | null => {
    const set = overrides[command]
    if (set === undefined) return DEFAULT_KEYS[platform][command]
    return set.length > 0 ? keyName(set[0], platform) : null
  }
  return { next: pick('next-key'), back: pick('back-key'), toggleAuto: pick('toggle-auto-key'), toggleAutoForm: pick('toggle-auto-form-key') }
}

/** "Jump to next (Cmd+Shift+U)", or the bare label when there is no key to name. */
export const withKey = (label: string, key: string | null | undefined): string => (key ? `${label} (${key})` : label)

const MAC_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'] as const
const MAC_SIGN: Readonly<Record<(typeof MAC_ORDER)[number], string>> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘' }

/** A Mac key in signs, for tight spots: "Cmd+Shift+Y" is "⇧⌘Y". A key without Cmd stays as it is. */
export const shortKey = (key: string): string => {
  const parts = key.split('+')
  if (!parts.includes('Cmd')) return key
  const mods = MAC_ORDER.filter((m) => parts.includes(m))
  return [...mods.map((m) => MAC_SIGN[m]), ...parts.filter((p) => !(MAC_ORDER as readonly string[]).includes(p))].join('')
}

// ----- Orca's keybindings file (`~/.orca/keybindings.json`, Orca 1.4.310) -----
//
// { "version": 1, "keybindings": { "<action>": ["Mod+K"] }, "platforms": { "darwin": {...}, "linux": {...}, "win32": {...} } }
// Orca uses `keybindings` (or the top level, in older files, when `keybindings` is absent), then
// the current platform's section over it. A plugin command's action is
// `plugin:<plugin key>/<command id>`; the plugin key is `<publisher>.<id>` (`local.next-agent` for
// a dev folder). An empty list clears the key. Read from Orca's app bundle, not its docs.

/** Orca's name for a platform section. */
export type OrcaPlatform = 'darwin' | 'linux' | 'win32'

export const orcaPlatform = (platform: string): OrcaPlatform => (platform === 'darwin' || platform === 'win32' ? platform : 'linux')

const ROOT_KEYS = new Set(['version', 'keybindings', 'platforms', 'migrations'])

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Drops comments and trailing commas outside strings, as Orca's JSONC reader allows them. */
export const stripJsonc = (text: string): string => {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out.push(text.slice(i, j + 1))
      i = j + 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else if (c === ',' && /^\s*[}\]]/.test(text.slice(i + 1))) {
      i++
    } else {
      out.push(c)
      i++
    }
  }
  return out.join('')
}

const PLUGIN_ACTION = /^plugin:[^/.]+\.next-agent\/([^/]+)$/

const isKeyCommand = (id: string | undefined): id is KeyCommand => (KEY_COMMANDS as readonly string[]).includes(id ?? '')

const isKeyList = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((k) => typeof k === 'string')

/**
 * This plugin's key changes from the keybindings file's text (null: no file), and anything wrong
 * with it. Matches any publisher (`local.next-agent`, a catalog install): the worker can't learn
 * its own plugin key. When two installs disagree on a command, that command keeps its default.
 */
export const parseKeyOverrides = (
  text: string | null,
  platform: OrcaPlatform
): { readonly overrides: KeyOverrides; readonly problem: string | null } => {
  if (text === null) return { overrides: {}, problem: null }
  let doc: unknown
  try {
    doc = JSON.parse(stripJsonc(text))
  } catch (error) {
    return { overrides: {}, problem: `not JSON (${error instanceof Error ? error.message : String(error)})` }
  }
  if (!isRecord(doc)) return { overrides: {}, problem: 'not a JSON object' }
  const common = isRecord(doc.keybindings)
    ? doc.keybindings
    : doc.keybindings === undefined
      ? Object.fromEntries(Object.entries(doc).filter(([k]) => !ROOT_KEYS.has(k)))
      : {}
  const platforms = isRecord(doc.platforms) ? doc.platforms : {}
  const own = isRecord(platforms[platform]) ? platforms[platform] : {}
  // The platform section over the common one, per action, as Orca merges them.
  const merged: Readonly<Record<string, unknown>> = { ...common, ...own }
  const found = Object.entries(merged).flatMap(([action, keys]) => {
    const command = PLUGIN_ACTION.exec(action)?.[1]
    return isKeyCommand(command) && isKeyList(keys) ? [[command, keys] as const] : []
  })
  const byCommand = found.reduce<ReadonlyMap<KeyCommand, readonly (readonly string[])[]>>(
    (acc, [command, list]) => new Map([...acc, [command, [...(acc.get(command) ?? []), list]]]),
    new Map()
  )
  const clashes = [...byCommand].filter(([, lists]) => new Set(lists.map((l) => JSON.stringify(l))).size > 1).map(([c]) => c)
  const overrides: KeyOverrides = Object.fromEntries(
    [...byCommand].filter(([command]) => !clashes.includes(command)).map(([command, lists]) => [command, lists[0]])
  )
  const problem = clashes.length > 0 ? `two Next Agent installs set different keys for ${clashes.join(', ')}; defaults shown` : null
  return { overrides, problem }
}
