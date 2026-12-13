// The terminal preview under each waiting agent in the panel: text cleanup and when to read again.
// Pure: the worker does the reads (host `terminal.read`, or the runtime for paired hosts).
import type { AgentState } from './queue'

/** CSI (`ESC [ ... final`), OSC (`ESC ] ... BEL|ST`), and the short ones (`ESC 7`, `ESC ( B`). */
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[ -/]*[0-~]/g
/** Control characters other than tab; a stray `\r` or BEL would draw as junk. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g

/** One line without escapes, control characters or trailing spaces. */
export const cleanLine = (line: string): string => line.replace(ANSI, '').replace(CONTROL, '').trimEnd()

/** A rule of box-drawing dashes, maybe with a label (`──── ad-main ─`) or rounded corners (older Claude Code). */
const RULE = /^\s*[╭╰]?─{8,}.*$/
/** Claude Code's prompt line, first line inside its input box (`❯`, or `>` inside `│` in older versions). */
const PROMPT = /^\s*(?:❯|│\s*>)/
/** Spinner and turn-status lines: `✶ Fiddle-faddling… (9m 11s`, `✻ Worked for 6m 1s · done 1:24 PM`. */
const STATUS = /^\s*[·✢✳✶✻✽✺*]\s+(?:\S+…|\S+ for \d)/
/** Key hints and footer lines, wherever they sit. */
const HINT = /^\s*(?:⏵⏵ |\((?:ctrl|esc|shift)\+?\w* to [^)]*\)$|\? for shortcuts|esc to interrupt)/i
/** Lines made only of box-drawing characters: borders and empty box rows. Blank lines are kept. */
const BOX_ONLY = /^\s*[│─╭╮╰╯┌┐└┘]+[\s│─╭╮╰╯┌┐└┘]*$/
/** A status line this close to the end comes with tip lines under it (`⎿  Tip: ...`) that go too. */
const STATUS_TAIL = 4
/** Claude Code starts each message (and each tool call) with this mark. */
const MESSAGE = /^⏺ /

/** Index of the last line that passes, or -1 (`findLastIndex` is ES2023; Orca's typings stop at ES2022). */
const lastIndex = (lines: readonly string[], pass: (line: string, i: number) => boolean): number =>
  lines.reduce((found, line, i) => (pass(line, i) ? i : found), -1)

/** Index of the top rule of the last input box (a rule, then the prompt line), or -1. */
const inputBoxTop = (lines: readonly string[]): number =>
  lastIndex(lines, (line, i) => RULE.test(line) && PROMPT.test(lines[i + 1] ?? ''))

/**
 * Drops agent TUI chrome from cleaned screen lines: Claude Code's input box and everything under it
 * (status line, mode footer), the spinner or "Worked for" line and tip right above it, key hints,
 * and border-only lines. A permission question has no input box under it, so it stays.
 */
export const dropChrome = (lines: readonly string[]): string[] => {
  const top = inputBoxTop(lines)
  const body = top < 0 ? lines : lines.slice(0, top)
  const status = lastIndex(body, (line) => STATUS.test(line))
  const kept = status >= 0 && body.length - status <= STATUS_TAIL ? body.slice(0, status) : body
  return kept.filter((line) => !HINT.test(line) && !BOX_ONLY.test(line))
}

/** From the agent's last message mark on, or all lines when none shows (a long message, or another agent). */
export const lastMessage = (lines: readonly string[]): string[] => {
  const start = lastIndex(lines, (line) => MESSAGE.test(line))
  return start < 0 ? [...lines] : lines.slice(start)
}

export type PreviewOptions = {
  /** Drop agent TUI chrome (`preview.cleanup`). */
  readonly cleanup: boolean
  /** A finished turn: show the agent's last message only (needs `cleanup`). */
  readonly done: boolean
}

/** The last `maxLines` lines of a terminal, cleaned, with trailing blank lines dropped. Empty when nothing is left. */
export const cleanPreview = (lines: readonly string[], maxLines: number, { cleanup, done }: PreviewOptions = { cleanup: false, done: false }): string => {
  const raw = lines.flatMap((line) => line.split('\n')).map(cleanLine)
  const cleaned = !cleanup ? raw : done ? lastMessage(dropChrome(raw)) : dropChrome(raw)
  const end = cleaned.reduce((last, line, i) => (line === '' ? last : i + 1), 0)
  return cleaned.slice(Math.max(0, end - maxLines), end).join('\n')
}

/** How many lines to ask for: extra, since an agent's screen often ends in blank rows and chrome. Host reads stop at 2000. */
export const readLines = (maxLines: number): number => Math.min(maxLines + 20, 2000)

/** One pane's preview as last read. `text` null: the read failed or the pane has no terminal to read. */
export type Preview = { readonly state: AgentState; readonly text: string | null }

/** Keys to read now: in line and never read, or read while in another state. */
export const keysToRead = (
  line: readonly { readonly key: string; readonly state: AgentState }[],
  cache: ReadonlyMap<string, Preview>,
  reading: ReadonlySet<string>
): string[] => line.filter(({ key, state }) => !reading.has(key) && cache.get(key)?.state !== state).map(({ key }) => key)

/** The cache without panes that left the line. */
export const keepKeys = (cache: ReadonlyMap<string, Preview>, keys: ReadonlySet<string>): ReadonlyMap<string, Preview> =>
  new Map([...cache].filter(([key]) => keys.has(key)))
