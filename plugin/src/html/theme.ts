// `panel.theme` from config.json as CSS: variables laid over src/html/style.ts, and whether the accent
// spreads wide. Pure; src/html/panel.ts puts the text in a <style> after the panel sheet.
import type { PanelTheme, ThemeColors } from '../config'

/** Each theme key and the style.ts variable it sets. */
export const THEME_VARS: Readonly<Record<keyof ThemeColors, string>> = {
  accent: '--na-accent',
  bg: '--na-bg',
  surface: '--na-surface',
  raise: '--na-raise',
  line: '--na-line',
  lineStrong: '--na-line-strong',
  text: '--na-text',
  muted: '--na-muted'
}

const block = (selector: string, colors: ThemeColors): string => {
  const lines = (Object.keys(THEME_VARS) as (keyof ThemeColors)[]).flatMap((key) => {
    const value = colors[key]
    return value ? [`  ${THEME_VARS[key]}: ${value};`] : []
  })
  return lines.length > 0 ? `${selector} {\n${lines.join('\n')}\n}\n` : ''
}

/**
 * The CSS for a theme. Dark values apply while `<html>` lacks `light`, light values while it has it;
 * both selectors outrank style.ts's `:root`, and the light one comes later than style.ts's own.
 * Values were checked as hex colors by config.ts, so nothing else can reach the sheet.
 */
export const themeCss = (theme: PanelTheme): string => block('html:not(.light)', theme.dark) + block('html.light', theme.light)

/** The class on `<html>` for accentUsage "full". */
export const FULL_CLASS = 'na-accent-full'
