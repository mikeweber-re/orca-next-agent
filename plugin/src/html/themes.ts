// Theme presets, saved themes and the theme editor's draft. Pure: src/html/theme-editor.ts draws
// with it, src/html/panel.ts asks which theme to paint, tests check each step here. The applied
// theme is always `panel.theme`; `panel.themes` keeps named ones and `panel.themeName` says which
// one `panel.theme` came from (src/config.ts checks all three).
import {
  checkTheme,
  NO_COLORS,
  THEME_KEYS,
  THEME_NAME_MAX,
  THEMES_MAX,
  themeNameProblem,
  type AccentUsage,
  type Config,
  type ConfigPatch,
  type PanelTheme,
  type SavedTheme,
  type ThemeColors
} from '../config'

export type ThemeMode = 'dark' | 'light'
export type ThemeKey = (typeof THEME_KEYS)[number]

/** A built-in theme, with the line its card shows under the name. */
export type Preset = SavedTheme & { readonly note: string }

/** The look the panel falls back to outside Orca (src/html/style.ts), set explicitly. */
const FIXED_GREYS: Readonly<Record<ThemeMode, ThemeColors>> = {
  dark: { ...NO_COLORS, bg: '#0a0a0a', surface: '#171717', line: '#262626', text: '#fafafa' },
  light: { ...NO_COLORS, bg: '#ffffff', surface: '#f5f5f5', line: '#e5e5e5', text: '#0a0a0a' }
}

export const PRESETS: readonly Preset[] = [
  { name: 'Default', note: 'built-in', accentUsage: 'sparse', ...FIXED_GREYS },
  { name: 'Follow Orca', note: 'Orca greys', accentUsage: 'sparse', dark: NO_COLORS, light: NO_COLORS },
  {
    name: 'Ember',
    note: 'orange, sparse',
    accentUsage: 'sparse',
    dark: { ...NO_COLORS, accent: '#ff4f00', muted: '#a1a1a1' },
    light: { ...NO_COLORS, accent: '#ff4f00', muted: '#6a7282', raise: '#ffede5' }
  }
]

/** What the gear calls each color. */
export const KEY_LABELS: Readonly<Record<ThemeKey, string>> = {
  accent: 'Accent',
  bg: 'Background',
  surface: 'Rows',
  raise: 'Hover',
  line: 'Lines',
  lineStrong: 'Strong lines',
  text: 'Text',
  muted: 'Muted text'
}

/** The colors the panel shows when a key is null, for the preview (Orca's greys are not known here). */
const BUILTIN: Readonly<Record<ThemeMode, Readonly<Record<ThemeKey, string>>>> = {
  dark: { accent: '#7c5cff', bg: '#0a0a0a', surface: '#171717', raise: 'color-mix(in srgb, var(--p-surface) 88%, var(--p-text))', line: '#262626', lineStrong: 'color-mix(in srgb, var(--p-line) 70%, var(--p-text))', text: '#fafafa', muted: '#a1a1a1' },
  light: { accent: '#6941e0', bg: '#ffffff', surface: '#f5f5f5', raise: 'color-mix(in srgb, var(--p-surface) 92%, var(--p-text))', line: '#e5e5e5', lineStrong: 'color-mix(in srgb, var(--p-line) 80%, var(--p-text))', text: '#0a0a0a', muted: '#6a7282' }
}

const PREVIEW_VARS: Readonly<Record<ThemeKey, string>> = {
  accent: '--p-accent',
  bg: '--p-bg',
  surface: '--p-surface',
  raise: '--p-raise',
  line: '--p-line',
  lineStrong: '--p-line-strong',
  text: '--p-text',
  muted: '--p-muted'
}

// --- Comparing and naming ---

const low = (value: string | null): string | null => (value === null ? null : value.toLowerCase())

/** Same accent use and the same colors (case does not matter). */
export const sameTheme = (a: PanelTheme, b: PanelTheme): boolean =>
  a.accentUsage === b.accentUsage && (['dark', 'light'] as const).every((m) => THEME_KEYS.every((k) => low(a[m][k]) === low(b[m][k])))

/** How many values differ: accent use, then each color in each mode. */
export const changeCount = (a: PanelTheme, b: PanelTheme): number =>
  (a.accentUsage === b.accentUsage ? 0 : 1) + (['dark', 'light'] as const).reduce((n, m) => n + THEME_KEYS.filter((k) => low(a[m][k]) !== low(b[m][k])).length, 0)

export const asPanelTheme = ({ accentUsage, dark, light }: PanelTheme): PanelTheme => ({ accentUsage, dark, light })

/** Presets first, then the saved themes. */
export const allThemes = (config: Config): readonly SavedTheme[] => [...PRESETS, ...config.panel.themes]

export const isPreset = (name: string): boolean => PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())

export const findTheme = (config: Config, name: string | null): SavedTheme | null =>
  name === null ? null : (allThemes(config).find((t) => t.name.toLowerCase() === name.toLowerCase()) ?? null)

/**
 * The name of the theme in use: `themeName` while its colors still match `panel.theme`, else the
 * first preset or saved theme with the same colors, else null ("Custom": edited by hand).
 */
export const activeName = (config: Config): string | null => {
  const applied = config.panel.theme
  const named = findTheme(config, config.panel.themeName)
  if (named && sameTheme(named, applied)) return named.name
  return allThemes(config).find((t) => sameTheme(t, applied))?.name ?? null
}

// --- Export and import ---

const compactColors = (colors: ThemeColors): Partial<ThemeColors> =>
  Object.fromEntries(THEME_KEYS.flatMap((k) => (colors[k] === null ? [] : [[k, colors[k]]])))

/** A theme as the file and the clipboard keep it: colors left out are null. */
export const compact = (theme: SavedTheme): Readonly<Record<string, unknown>> => {
  const dark = compactColors(theme.dark)
  const light = compactColors(theme.light)
  return {
    name: theme.name,
    accentUsage: theme.accentUsage,
    ...(Object.keys(dark).length > 0 ? { dark } : {}),
    ...(Object.keys(light).length > 0 ? { light } : {})
  }
}

/** What Copy JSON puts on the clipboard. */
export const exportJson = (name: string, theme: PanelTheme): string => JSON.stringify(compact({ ...asPanelTheme(theme), name }), null, 2)

export type Imported = { readonly ok: true; readonly theme: SavedTheme; readonly summary: string } | { readonly ok: false; readonly message: string }

const colorCount = (theme: PanelTheme): number => (['dark', 'light'] as const).reduce((n, m) => n + THEME_KEYS.filter((k) => theme[m][k] !== null).length, 0)

const modesText = (theme: PanelTheme): string => {
  const has = (m: ThemeMode): boolean => THEME_KEYS.some((k) => theme[m][k] !== null)
  return has('dark') && has('light') ? 'dark and light' : has('dark') ? 'dark only' : has('light') ? 'light only' : 'no colors: Orca greys'
}

/** Reads pasted JSON with the config's own checks; answers the first problem, or a summary. */
export const parseImport = (text: string): Imported => {
  if (text.trim() === '') return { ok: false, message: 'Paste a theme, like { "name": "Dusk", "dark": { "accent": "#9b7bff" } }.' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, message: `Not JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  const { theme, problems } = checkTheme(raw, 'theme', false)
  if (!theme) return { ok: false, message: problems[0] ?? 'Not a theme.' }
  const n = colorCount(theme)
  return { ok: true, theme, summary: `Looks valid: ${n} color${n === 1 ? '' : 's'}, ${modesText(theme)}, ${theme.accentUsage} accent.` }
}

// --- Saving ---

export type NameCheck = { readonly ok: true; readonly name: string; readonly replaces: boolean } | { readonly ok: false; readonly message: string }

/** Whether `typed` can be a saved theme's name; an existing saved name is replaced. */
export const checkSaveName = (typed: string, saved: readonly SavedTheme[]): NameCheck => {
  const name = typed.trim()
  const why = themeNameProblem(name)
  if (why) return { ok: false, message: why === 'the name is empty' ? 'Give it a name.' : `Keep it to ${THEME_NAME_MAX} characters.` }
  if (isPreset(name)) return { ok: false, message: `"${name}" is a built-in preset; pick another name.` }
  const replaces = saved.some((t) => t.name.toLowerCase() === name.toLowerCase())
  if (!replaces && saved.length >= THEMES_MAX) return { ok: false, message: `${THEMES_MAX} themes is the most; delete one first.` }
  return { ok: true, name, replaces }
}

/** The saved list with `theme` in it: in place of one with the same name, else at the end. */
export const withSaved = (saved: readonly SavedTheme[], theme: SavedTheme): readonly SavedTheme[] => {
  const at = saved.findIndex((t) => t.name.toLowerCase() === theme.name.toLowerCase())
  return at === -1 ? [...saved, theme] : saved.map((t, i) => (i === at ? theme : t))
}

/** The patch for Apply: the whole theme (every color, so old keys are cleared) and its name. */
export const applyPatch = (theme: PanelTheme, base: string | null, config: Config): ConfigPatch => {
  const named = findTheme(config, base)
  return { panel: { theme: asPanelTheme(theme), themeName: named && sameTheme(named, theme) ? named.name : null } }
}

/** The patch for Save as. */
export const savePatch = (saved: readonly SavedTheme[], theme: SavedTheme): ConfigPatch =>
  ({ panel: { themes: withSaved(saved, theme).map(compact) } }) as ConfigPatch

/** The patch for Delete; a deleted theme that was in use keeps its colors but loses its name. */
export const deletePatch = (config: Config, name: string): ConfigPatch =>
  ({
    panel: {
      themes: config.panel.themes.filter((t) => t.name.toLowerCase() !== name.toLowerCase()).map(compact),
      ...(config.panel.themeName !== null && config.panel.themeName.toLowerCase() === name.toLowerCase() ? { themeName: null } : {})
    }
  }) as ConfigPatch

// --- The draft ---

/** One color box mid-edit: the text shown and why it is not in the draft yet. */
export type ColorEdit = { readonly raw: string; readonly error: string }

/** The theme editor's state. Nothing here is written until Apply, Save as or Delete. */
export type ThemeUi = {
  /** The draft: what the preview draws and Apply writes. */
  readonly theme: PanelTheme
  /** The preset or saved theme the draft started from; null: the applied theme had no name. */
  readonly base: string | null
  /** A name to offer in Save as (from an import). */
  readonly suggest: string | null
  readonly mode: ThemeMode
  /** Color boxes holding text that is not a color yet, by `<mode>.<key>`. */
  readonly edits: Readonly<Record<string, ColorEdit>>
  /** Paint the whole panel with the draft (nothing written). */
  readonly whole: boolean
  /** The Save as box, open with its text. */
  readonly saveAs: string | null
  /** The import box, open with its text. */
  readonly importing: string | null
  /** A saved theme waiting on Delete's confirm. */
  readonly confirmDelete: string | null
  /** Back was pressed with unapplied changes: ask before dropping them. */
  readonly leaving: boolean
}

/** The editor as it opens: the applied theme, named when it matches one. */
export const startUi = (config: Config): ThemeUi => ({
  theme: asPanelTheme(config.panel.theme),
  base: activeName(config),
  suggest: null,
  mode: 'dark',
  edits: {},
  whole: false,
  saveAs: null,
  importing: null,
  confirmDelete: null,
  leaving: false
})

/** The editor's state now: the open draft, or a fresh one from the config. */
export const uiOf = (ui: ThemeUi | null, config: Config): ThemeUi => ui ?? startUi(config)

/** Whether the draft differs from what is applied. */
export const isDirty = (ui: ThemeUi | null, config: Config): boolean => ui !== null && !sameTheme(ui.theme, config.panel.theme)

export const pick = (ui: ThemeUi, theme: SavedTheme): ThemeUi => ({ ...ui, theme: asPanelTheme(theme), base: theme.name, suggest: null, edits: {}, confirmDelete: null, importing: null })

export const setUsage = (ui: ThemeUi, accentUsage: AccentUsage): ThemeUi => ({ ...ui, theme: { ...ui.theme, accentUsage } })

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

const editKey = (mode: ThemeMode, key: ThemeKey): string => `${mode}.${key}`

export const colorEdit = (ui: ThemeUi, mode: ThemeMode, key: ThemeKey): ColorEdit | undefined => ui.edits[editKey(mode, key)]

/** What was typed in a color box: a color (or empty, for built-in) goes into the draft at once; anything else waits with its reason. */
export const setColor = (ui: ThemeUi, mode: ThemeMode, key: ThemeKey, raw: string): ThemeUi => {
  const typed = raw.trim()
  const id = editKey(mode, key)
  const edits = Object.fromEntries(Object.entries(ui.edits).filter(([k]) => k !== id))
  if (typed !== '' && !HEX.test(typed)) return { ...ui, edits: { ...edits, [id]: { raw, error: 'Use #rgb or #rrggbb, like #a1a1a1, or leave it empty for built-in.' } } }
  return { ...ui, edits, theme: { ...ui.theme, [mode]: { ...ui.theme[mode], [key]: typed === '' ? null : typed.toLowerCase() } } }
}

/** Puts one color back to the base theme's value. */
export const resetColor = (ui: ThemeUi, mode: ThemeMode, key: ThemeKey, config: Config): ThemeUi =>
  setColor(ui, mode, key, (findTheme(config, ui.base) ?? config.panel.theme)[mode][key] ?? '')

/** The value a color row resets to: the base theme's, else the applied one's. */
export const baseColor = (ui: ThemeUi, mode: ThemeMode, key: ThemeKey, config: Config): string | null =>
  (findTheme(config, ui.base) ?? config.panel.theme)[mode][key]

/** Loads an imported theme into the draft (not applied, not saved). */
export const loadImport = (ui: ThemeUi, theme: SavedTheme): ThemeUi => ({
  ...ui,
  theme: asPanelTheme(theme),
  base: null,
  suggest: theme.name === '' ? null : theme.name,
  edits: {},
  importing: null
})

// --- Painting ---

/** The theme the panel paints: the draft while "Preview on the whole panel" is on in the gear, else the applied one. */
export const shownTheme = (state: { readonly view: string; readonly config: Config; readonly themeUi: ThemeUi | null }): PanelTheme =>
  state.view === 'settings' && state.themeUi?.whole ? state.themeUi.theme : state.config.panel.theme

/** CSS variables for the preview block: the draft's colors, built-in ones where it has none. Values are checked hex or fixed text. */
export const previewVars = (theme: PanelTheme, mode: ThemeMode): string =>
  THEME_KEYS.map((k) => `${PREVIEW_VARS[k]}:${theme[mode][k] ?? BUILTIN[mode][k]}`).join(';')

/** A preset card's three stripes: accent, rows, background (dark mode). */
export const stripes = (theme: PanelTheme): readonly [string, string, string] => [
  theme.dark.accent ?? BUILTIN.dark.accent,
  theme.dark.surface ?? BUILTIN.dark.surface,
  theme.dark.bg ?? BUILTIN.dark.bg
]
