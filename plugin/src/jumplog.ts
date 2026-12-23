// The jump log: one JSON line per jump (and per auto jump or auto-form toggle) in
// `~/.orca-next-agent/jumps.jsonl`, so a jump or a toggle can be traced to what asked for it long
// after `orca plugin logs` (about 200 lines) has dropped it.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { CONFIG_DIR_NAME } from './config-files'

/**
 * What asked for a jump. `palette` is the `next` command, which the palette and the needs-you
 * status bar item share (Orca runs the same command for both, so they can't be told apart). Lines
 * from 0.9.31 and older may also hold `idle` (idle pickup, now removed): a reader must accept it.
 */
export type JumpSource = 'key' | 'palette' | 'panel-next' | 'panel-jump' | 'panel-back' | 'auto'

/** Presses of "jump to next" closer together than this are one press seen twice. */
export const DUPLICATE_PRESS_MS = 400

export type JumpRecord = {
  readonly ts: number
  readonly source: JumpSource
  /** `jump`: a jump ran; `duplicate`: a press inside `DUPLICATE_PRESS_MS`, or inside `AUTO_PRESS_GUARD_MS` of an auto jump, was ignored. */
  /** `back`: Back returned to the pane a jump left. */
  readonly event: 'jump' | 'back' | 'duplicate'
  /** The pane the plugin last put in front of you, if any. */
  readonly from: string | null
  readonly to: string | null
  readonly title?: string
  readonly state?: string
  /** How many agents were in line. */
  readonly queue: number
  /** For `duplicate`: ms since the press (or auto jump) it repeats, and that one's source. Negative when the jump landed while the press was in flight. */
  readonly afterMs?: number
  readonly previous?: JumpSource
}

/**
 * What turned auto jump or auto-form on or off. `palette` covers the status bar item too: Orca runs
 * the same command for both and tells the handler nothing about where the click came from.
 * `settings`: the switch in Orca Settings (any change the plugin did not make itself).
 */
/** `auto-off`: turned off because auto jump was turned off (the kill switch). */
export type ToggleSource = 'key' | 'palette' | 'settings' | 'auto-off'

/** Lines from 0.9.31 and older may also hold the features `pause-all` and `idle-pickup`, now removed: a reader must accept them. */
export type ToggleRecord = {
  readonly ts: number
  readonly event: 'toggle'
  readonly feature: 'auto-jump' | 'auto-form'
  readonly on: boolean
  readonly source: ToggleSource
}

export type LogRecord = JumpRecord | ToggleRecord

export type LastPress = { readonly at: number; readonly source: JumpSource }

/**
 * Whether a "jump to next" press repeats the one before. Any source counts: a key that fires in two
 * windows, or a key plus a status bar click, both moved past the right agent. A press for one
 * named agent (`panel-jump`) and auto jumps never count.
 */
export const isDuplicatePress = (last: LastPress | null, now: number, windowMs: number = DUPLICATE_PRESS_MS): boolean =>
  last !== null && now - last.at >= 0 && now - last.at < windowMs

/**
 * A "jump to next" press this soon after an auto jump raced it: you meant "show me who is
 * next", and the auto jump just did. Running it would move past the pane auto just showed (T236).
 */
export const AUTO_PRESS_GUARD_MS = 1_000

/**
 * Whether a press made at `pressedAt` raced the last auto jump: that jump landed less than
 * `windowMs` before the press, or after it (while the press was still reading the line).
 */
export const pressRacedAuto = (auto: LastPress | null, pressedAt: number, windowMs: number = AUTO_PRESS_GUARD_MS): boolean =>
  auto !== null && auto.at > pressedAt - windowMs

export type JumpLog = {
  readonly describe: string
  /** Appends one line; answers the error text, or null. Never throws: a log that can't be written must not stop a jump. */
  append: (record: LogRecord) => string | null
}

const FILE = 'jumps.jsonl'
/** The file rolls over to `jumps.jsonl.1` at this size; one old file is kept. */
export const ROTATE_BYTES = 1_000_000

const sizeOf = (path: string): number => {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

/** `~/.orca-next-agent/jumps.jsonl`, next to config.json and outside the plugin folder (Orca hashes that). */
export const nodeJumpLog = (dir: string = join(homedir(), CONFIG_DIR_NAME)): JumpLog => {
  const path = join(dir, FILE)
  return {
    describe: path,
    append: (record) => {
      try {
        mkdirSync(dir, { recursive: true })
        if (sizeOf(path) >= ROTATE_BYTES) renameSync(path, `${path}.1`)
        appendFileSync(path, `${JSON.stringify(record)}\n`)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }
  }
}

/** An in-memory log for tests. */
export const memoryJumpLog = () => {
  const records: LogRecord[] = []
  const log: JumpLog = { describe: 'memory', append: (record) => (records.push(record), null) }
  return { log, records }
}
