// The panel's Decisions tab reads the auto-form decision log (src/formlog.ts) back: the last lines
// of the file, newest first, with lines it cannot read skipped. Pure: the worker hands in a reader
// for the file's tail (`nodeFormLog().read`), so tests use text.
import type { FormDecision, FormLogQuestion, FormLogRecord, FormPath } from './formlog'

/** How many decisions the panel asks for when it gives no limit. */
export const DECISIONS_LIMIT = 100
/** The most a panel may ask for. */
export const DECISIONS_MAX = 500

/** What `decisions.get` answers and `decisions.changed` posts. */
export type DecisionsPayload = {
  /** `autoForm.log.enabled`: off means nothing new is written (old lines still show). */
  readonly enabled: boolean
  /** `autoForm.log.path` as written in config.json. */
  readonly path: string
  /** Newest first. */
  readonly entries: readonly FormLogRecord[]
}

const DECISIONS: readonly FormDecision[] = ['answered', 'left-for-mike', 'cancelled-pending']
const PATHS: readonly (FormPath | null)[] = ['instant-deny', 'cancel-message', null]

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

const isQuestion = (value: unknown): value is FormLogQuestion =>
  isObject(value) &&
  typeof value.header === 'string' &&
  typeof value.text === 'string' &&
  Array.isArray(value.options) &&
  value.options.every((o) => typeof o === 'string') &&
  isStringOrNull(value.pick)

/** Whether one parsed line has the shape the log writes (extra keys are fine). */
export const isFormLogRecord = (value: unknown): value is FormLogRecord =>
  isObject(value) &&
  typeof value.ts === 'number' &&
  Number.isFinite(value.ts) &&
  isStringOrNull(value.workspace) &&
  typeof value.agent === 'string' &&
  isStringOrNull(value.terminal) &&
  isStringOrNull(value.tool_use_id) &&
  Array.isArray(value.questions) &&
  value.questions.every(isQuestion) &&
  (DECISIONS as readonly unknown[]).includes(value.decision) &&
  typeof value.why === 'string' &&
  typeof value.waitedMs === 'number' &&
  (PATHS as readonly unknown[]).includes(value.path) &&
  (value.dryRun === undefined || value.dryRun === true) &&
  (value.switchOn === undefined || value.switchOn === false)

/** Whether the line could not have led to an answer: a dry run's picks, or any line written with the switch off. */
export const isDryLine = (record: Pick<FormLogRecord, 'dryRun' | 'switchOn'>): boolean => record.dryRun === true || record.switchOn === false

/** The records in a run of JSON lines, oldest first; blank, broken or foreign lines are skipped. */
export const parseDecisionLines = (text: string): FormLogRecord[] =>
  text.split('\n').flatMap((line) => {
    if (line.trim() === '') return []
    try {
      const value: unknown = JSON.parse(line)
      return isFormLogRecord(value) ? [value] : []
    } catch {
      return []
    }
  })

/** A limit from the panel, kept to 1..DECISIONS_MAX; anything else is DECISIONS_LIMIT. */
export const decisionsLimit = (limit: unknown): number =>
  typeof limit === 'number' && Number.isFinite(limit) ? Math.min(DECISIONS_MAX, Math.max(1, Math.round(limit))) : DECISIONS_LIMIT

/**
 * The newest `limit` decisions, newest first. `read` answers a file's tail text, or null when it is
 * missing; the rotated `<path>.1` is read only when the current file holds fewer than `limit`.
 */
export const readDecisions = (read: (path: string) => string | null, path: string, limit: number): FormLogRecord[] => {
  const current = parseDecisionLines(read(path) ?? '')
  const older = current.length < limit ? parseDecisionLines(read(`${path}.1`) ?? '') : []
  return [...older, ...current].slice(-limit).reverse()
}

/**
 * The whole lines at the end of a file's last bytes: when the read started inside the file, the cut
 * first line is dropped.
 */
export const wholeLines = (text: string, fromStart: boolean): string => {
  if (fromStart) return text
  const cut = text.indexOf('\n')
  return cut === -1 ? '' : text.slice(cut + 1)
}
