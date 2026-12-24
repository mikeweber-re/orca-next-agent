// The auto-form decision log: one JSON line per form auto-form sees, in
// `~/.orca-next-agent/auto-form.jsonl` by default (`autoForm.log` in config.json), so the decisions
// can be read and queried later. On by default; the first time auto-form is turned on the worker
// says so once (src/worker.ts).
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { Question } from './autoform'
import { CONFIG_DIR_NAME } from './config-files'
import { wholeLines } from './decisions'

export const DEFAULT_FORM_LOG_PATH = `~/${CONFIG_DIR_NAME}/auto-form.jsonl`

/** The file rolls over to `<path>.1` at this size; one old file is kept. */
export const FORM_LOG_ROTATE_BYTES = 5_000_000

/**
 * `answered`: auto-form answered it; `left-for-mike`: a check (or a step of the delayed cancel)
 * left it for Mike; `cancelled-pending`: a delayed form whose wait ended without auto-form acting
 * (answered, the pane moved on, the terminal closed, auto-form turned off).
 */
export type FormDecision = 'answered' | 'left-for-mike' | 'cancelled-pending'

/** `instant-deny`: refused at the hook with the picks (delayMinutes 0); `cancel-message`: Esc, then the [auto-form] message. */
export type FormPath = 'instant-deny' | 'cancel-message'

export type FormLogQuestion = {
  readonly header: string
  readonly text: string
  readonly options: readonly string[]
  /** The recommended option auto-form picked, or null when it picked none. */
  readonly pick: string | null
}

export type FormLogRecord = {
  readonly ts: number
  readonly workspace: string | null
  readonly agent: string
  readonly terminal: string | null
  readonly tool_use_id: string | null
  readonly questions: readonly FormLogQuestion[]
  readonly decision: FormDecision
  readonly why: string
  /** How long the form waited before this decision, in ms (0 at the hook). */
  readonly waitedMs: number
  /** How auto-form answered, or would have (null when nothing was decided yet, e.g. a check failed first). */
  readonly path: FormPath | null
  /** Set when autoForm.dryRun was on: the picks are what auto-form would have sent; nothing was answered. */
  readonly dryRun?: true
  /** Set when the Auto-form switch was off: only a dry run logs then, and nothing was answered. Absent: it was on. */
  readonly switchOn?: false
  /** The pane's title (its tab name), the repo and the session type's label, when the worker knew the pane. Absent on lines from 0.9.32 and older. */
  readonly title?: string
  readonly project?: string
  readonly type?: string
}

/** The questions as the log keeps them, with each one's pick when there is one. */
export const logQuestions = (questions: readonly Question[], picks: readonly (string | null)[] = []): FormLogQuestion[] =>
  questions.map((q, i) => ({ header: q.header, text: q.question, options: q.options.map((o) => o.label), pick: picks[i] ?? null }))

/** The questions of a raw AskUserQuestion input, as far as they can be read (a form auto-form can't parse still gets a line). */
export const rawQuestions = (input: unknown): FormLogQuestion[] => {
  const questions = typeof input === 'object' && input !== null && Array.isArray((input as { questions?: unknown }).questions) ? (input as { questions: unknown[] }).questions : []
  const text = (value: unknown): string => (typeof value === 'string' ? value : '')
  return questions.map((raw) => {
    const q = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const options = Array.isArray(q.options) ? q.options.map((o) => text(typeof o === 'object' && o !== null ? (o as Record<string, unknown>).label : o)) : []
    return { header: text(q.header), text: text(q.question), options, pick: null }
  })
}

/** `~` at the start means the home folder. */
export const expandHome = (path: string, home: string = homedir()): string =>
  path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path

/**
 * Writes one record to the file at `path` (answers the error text, or null; never throws), and reads
 * the whole lines in the file's last `FORM_LOG_TAIL_BYTES` for the Decisions tab (null: no file).
 */
export type FormLogWriter = {
  readonly describe: string
  append: (path: string, record: FormLogRecord) => string | null
  read: (path: string) => string | null
}

/** How much of the log's end the Decisions tab reads; enough for a few hundred decisions. */
export const FORM_LOG_TAIL_BYTES = 1_000_000

/** The whole lines in the last `maxBytes` of a file, or null when it cannot be read. Never throws. */
export const readTail = (file: string, maxBytes: number = FORM_LOG_TAIL_BYTES): string | null => {
  let fd: number | null = null
  try {
    fd = openSync(file, 'r')
    const size = fstatSync(fd).size
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    const got = readSync(fd, buffer, 0, buffer.length, start)
    return wholeLines(buffer.subarray(0, got).toString('utf8'), start === 0)
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

const sizeOf = (path: string): number => {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

export const nodeFormLog = (home: string = homedir()): FormLogWriter => ({
  describe: 'file',
  append: (path, record) => {
    try {
      const file = expandHome(path, home)
      mkdirSync(dirname(file), { recursive: true })
      if (sizeOf(file) >= FORM_LOG_ROTATE_BYTES) renameSync(file, `${file}.1`)
      appendFileSync(file, `${JSON.stringify(record)}\n`)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  },
  read: (path) => readTail(expandHome(path, home))
})

/** An in-memory log for tests. */
export const memoryFormLog = () => {
  const lines: { path: string; record: FormLogRecord }[] = []
  const log: FormLogWriter = {
    describe: 'memory',
    append: (path, record) => (lines.push({ path, record }), null),
    read: (path) => {
      const mine = lines.filter((l) => l.path === path)
      return mine.length === 0 ? null : mine.map((l) => `${JSON.stringify(l.record)}\n`).join('')
    }
  }
  return { log, lines, records: () => lines.map((l) => l.record) }
}

/** The once-only note shown the first time auto-form is turned on. */
export const firstEnableText = (path: string): { title: string; body: string } => ({
  title: 'Auto-form decision logs are on',
  body: `Every form auto-form sees is logged to ${path}. To turn logs off, set autoForm.log.enabled to false in ~/${CONFIG_DIR_NAME}/config.json; to log somewhere else, set autoForm.log.path there.`
})

/** Plugin storage key: set once the first-enable note was shown. */
export const FIRST_ENABLE_KEY = 'auto-form-first-enable-shown'
