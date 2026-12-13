// The terminal preview under each waiting agent in the panel: text cleanup and when to read again.
// Pure: the worker does the reads (host `terminal.read`, or the runtime for paired hosts).
import type { AgentState } from './queue'

/** CSI (`ESC [ ... final`), OSC (`ESC ] ... BEL|ST`), and the short ones (`ESC 7`, `ESC ( B`). */
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[ -/]*[0-~]/g
/** Control characters other than tab; a stray `\r` or BEL would draw as junk. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g

/** One line without escapes, control characters or trailing spaces. */
export const cleanLine = (line: string): string => line.replace(ANSI, '').replace(CONTROL, '').trimEnd()

/** The last `maxLines` lines of a terminal, cleaned, with trailing blank lines dropped. Empty when nothing is left. */
export const cleanPreview = (lines: readonly string[], maxLines: number): string => {
  const cleaned = lines.flatMap((line) => line.split('\n')).map(cleanLine)
  const end = cleaned.reduce((last, line, i) => (line === '' ? last : i + 1), 0)
  return cleaned.slice(Math.max(0, end - maxLines), end).join('\n')
}

/** How many lines to ask for: extra, since an agent's screen often ends in blank rows. Host reads stop at 2000. */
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
