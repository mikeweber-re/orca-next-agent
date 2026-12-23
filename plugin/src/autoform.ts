// Auto-form: answers an agent's AskUserQuestion form for Mike when every question has exactly one
// "(Recommended)" option and nothing in the form looks risky. Pure: no Orca calls (src/worker.ts
// keeps the state and calls these from `agent.tool.before`).
//
// How it answers: the hook refuses the AskUserQuestion call with a reason that names the chosen
// option per question (Orca turns `{ deny }` into Claude Code's PreToolUse `permissionDecision:
// "deny"` and the agent reads the reason). Nothing is typed and no form answer is recorded, so the
// approval ledger never sees it as Mike's answer. Anything this module does not understand is left
// for Mike (fail closed).

import type { Hours } from './hours'

/**
 * The `autoForm` block of `config.json`. The on/off switch is the Orca setting `autoForm`; where it
 * may answer is the `autoForm` control of each session type (`categories`, src/categories.ts), off
 * for every type until you turn it on for one.
 */
export type AutoFormConfig = {
  /** Agents whose forms may be answered. */
  readonly agents: readonly string[]
  /** A form where any of these words (or a common form of it) shows anywhere is left for Mike. */
  readonly denyWords: readonly string[]
  /**
   * Which forms may be answered at all: every question must match a rule. Empty: any form the other
   * checks pass. It only narrows; deny words, approval tags and the Recommended rule still apply.
   */
  readonly allow: readonly AllowRule[]
  /**
   * Sessions whose forms are always left for Mike, by name (globs), whatever their session type,
   * workspace or `allow` says, and in a dry run too. With any entry, a pane `agentStats.command` gives
   * no session name for is left as well.
   */
  readonly denySessions: readonly string[]
  /** At most this many answers per hour across all panes. */
  readonly perHour: number
  /** At most this many answers per hour in one workspace; null: same as `perHour`. */
  readonly perWorkspaceHour: number | null
  /** Check forms and log the picks (`dryRun: true`), with the Auto-form switch on or off, but answer nothing and type nothing. */
  readonly dryRun: boolean
  /** Answer only inside this local window ("09:00" to "18:00"); null: any time. Outside, forms are left (and logged). */
  readonly activeHours: Hours | null
  /** 0: refuse the form at once with the picks. Above 0: let the form show; if the pane still waits on it after this many minutes, cancel it with Esc and type the picks as one [auto-form] message. */
  readonly delayMinutes: number
  /** The decision log (src/formlog.ts): one JSON line per form auto-form sees. */
  readonly log: { readonly enabled: boolean; readonly path: string }
}

/** A question this rule covers: its header matches the glob, in this session type when `type` is set. */
export type AllowRule = { readonly header: string; readonly type?: string }

/**
 * Built-in deny words: generic actions with outside effects. Words for one team's own tools or rules
 * belong in that team's config.json (`autoForm.denyWords`), on top of these.
 */
export const DEFAULT_DENY_WORDS: readonly string[] = [
  'merge', 'push', 'post', 'publish', 'approve', 'approval', 'deploy', 'release', 'ship', 'delete',
  'remove', 'drop', 'send', 'reply', 'comment', 'email', 'pay', 'prod', 'secret', 'token', 'bypass',
  'plugin', 'install', 'enable', 'grant', 'permission'
]

export const DEFAULT_AUTO_FORM: AutoFormConfig = {
  agents: ['claude'],
  denyWords: DEFAULT_DENY_WORDS,
  allow: [],
  denySessions: [],
  perHour: 10,
  perWorkspaceHour: null,
  dryRun: false,
  activeHours: null,
  delayMinutes: 5,
  log: { enabled: true, path: '~/.orca-next-agent/auto-form.jsonl' }
}

export type Option = { readonly label: string; readonly description: string; readonly preview: string }
export type Question = { readonly question: string; readonly header: string; readonly options: readonly Option[] }
export type Chosen = { readonly header: string; readonly question: string; readonly label: string }

export type Verdict = { readonly ok: true; readonly answers: readonly Chosen[] } | { readonly ok: false; readonly why: string }

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const optionalText = (value: unknown): string | null => (value === undefined ? '' : typeof value === 'string' ? value : null)

/** "(Recommended)", "Recommended", "(Rec.)", "Rec.", "[recommended]" in a label; "Recommendation" and "not recommended" do not count. */
const RECOMMENDED = /(^|[\s(\[])(recommended\b|rec\.)/i
const NOT_RECOMMENDED = /\bnot\s+(recommended\b|rec\.)/i

export const isRecommended = (label: string): boolean => RECOMMENDED.test(label) && !NOT_RECOMMENDED.test(label)

type Parsed = { readonly ok: true; readonly questions: readonly Question[] } | { readonly ok: false; readonly why: string }

const parseOption = (raw: unknown): Option | null => {
  if (!isObject(raw) || typeof raw.label !== 'string' || raw.label.trim() === '') return null
  const description = optionalText(raw.description)
  const preview = optionalText(raw.preview)
  return description === null || preview === null ? null : { label: raw.label, description, preview }
}

/** The form as this module understands it, or why it does not. Any unknown shape fails. */
export const parseForm = (input: unknown): Parsed => {
  if (!isObject(input) || !Array.isArray(input.questions) || input.questions.length === 0) return { ok: false, why: 'no questions' }
  if ('answers' in input) return { ok: false, why: 'the form already carries answers' }
  const questions: Question[] = []
  for (const [index, raw] of input.questions.entries()) {
    const n = index + 1
    if (!isObject(raw) || typeof raw.question !== 'string') return { ok: false, why: `Q${n}: not a question` }
    if (raw.multiSelect !== undefined && raw.multiSelect !== false) return { ok: false, why: `Q${n}: multi-select` }
    if (raw.kind !== undefined && raw.kind !== 'choice') return { ok: false, why: `Q${n}: kind ${String(raw.kind)}` }
    const header = optionalText(raw.header)
    if (header === null) return { ok: false, why: `Q${n}: odd header` }
    if (!Array.isArray(raw.options) || raw.options.length === 0) return { ok: false, why: `Q${n}: no options` }
    const options = raw.options.map(parseOption)
    if (options.some((o) => o === null)) return { ok: false, why: `Q${n}: odd option` }
    questions.push({ question: raw.question, header, options: options as Option[] })
  }
  return { ok: true, questions }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A deny word as a whole word or a common form of it ("push" also matches "pushes", "pushed"). */
const wordPattern = (word: string): RegExp =>
  new RegExp(`(^|[^a-z0-9])${word.trim().split(/\s+/).map(escape).join('\\s+')}(s|es|ed|d|ing|er|ers)?($|[^a-z0-9])`, 'i')

/** Every piece of text in a question a person would read. */
const textsOf = (q: Question): string[] => [q.question, q.header, ...q.options.flatMap((o) => [o.label, o.description, o.preview])]

/** The recorder's bypass tag on the question's last line, or a `[chain]` question. */
const isTagged = (q: Question): boolean => {
  const lines = q.question.trim().split('\n')
  return /^\s*bypass\b.*sha256:/i.test(lines[lines.length - 1] ?? '') || /^\s*\[chain\]/i.test(q.question)
}

/** Why the form must go to Mike because of what it says, or null. */
export const blockedBy = (questions: readonly Question[], denyWords: readonly string[]): string | null => {
  for (const [index, q] of questions.entries()) {
    if (isTagged(q)) return `Q${index + 1}: approval tag`
    const texts = textsOf(q)
    const word = denyWords.find((w) => w.trim() !== '' && texts.some((t) => wordPattern(w).test(t)))
    if (word) return `Q${index + 1}: deny word "${word}"`
  }
  return null
}

/** Each question's one recommended option, or why the form goes to Mike. All or nothing. */
export const recommendedAnswers = (input: unknown, denyWords: readonly string[]): Verdict => {
  const form = parseForm(input)
  if (!form.ok) return form
  const blocked = blockedBy(form.questions, denyWords)
  if (blocked) return { ok: false, why: blocked }
  const answers: Chosen[] = []
  for (const [index, q] of form.questions.entries()) {
    const picks = q.options.filter((o) => isRecommended(o.label))
    if (picks.length !== 1) return { ok: false, why: `Q${index + 1}: ${picks.length} recommended options` }
    answers.push({ header: q.header, question: q.question, label: picks[0].label })
  }
  return { ok: true, answers }
}

/** Where the pane is, as far as the worker knows it. */
export type Place = { readonly agent: string; readonly workspaceName: string | null; readonly workspaceIds: readonly string[] }

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** A simple glob: `*` matches any run of characters, everything else is literal; whole string, any case. */
export const globMatch = (glob: string, text: string): boolean =>
  new RegExp(`^${glob.trim().split('*').map(escape).join('.*')}$`, 'i').test(text.trim())

/** Why an `autoForm.allow` entry is not usable, or null. */
export const allowProblem = (value: unknown): string | null => {
  if (!isObject(value)) return 'expected { header: glob, type?: session type id }'
  const unknown = Object.keys(value).filter((k) => k !== 'header' && k !== 'type')
  if (unknown.length > 0) return `unknown key ${unknown.join(', ')} (use header, type)`
  if (typeof value.header !== 'string' || value.header.trim() === '') return 'header: expected a non-empty glob'
  if (value.type !== undefined && (typeof value.type !== 'string' || value.type.trim() === '')) return 'type: expected a session type id'
  return null
}

/** Null when every question's header matches a rule for this session type (or there are no rules), else why not. */
export const notAllowed = (questions: readonly Question[], allow: readonly AllowRule[], typeId: string): string | null => {
  if (allow.length === 0) return null
  const rules = allow.filter((r) => r.type === undefined || same(r.type, typeId))
  const at = questions.findIndex((q) => !rules.some((r) => globMatch(r.header, q.header)))
  return at < 0 ? null : `Q${at + 1}: header "${shown(questions[at]?.header ?? '')}" not in autoForm.allow`
}

/**
 * Null when the pane's session is known and not on `denySessions`, else why its forms are left.
 * `session` is the name the stats program gave for the terminal: only it can clear a pane, because an
 * agent can change its own title. `titles` can only deny; "Nick · session" also counts as each part.
 */
export const deniedSession = (session: string | null, titles: readonly (string | null | undefined)[], denySessions: readonly string[]): string | null => {
  if (denySessions.length === 0) return null
  const names = [session, ...titles].flatMap((n) => (n ? [n, ...n.split('·')] : []))
  if (denySessions.some((g) => names.some((n) => globMatch(g, n)))) return 'session in autoForm.denySessions'
  return session === null || session.trim() === '' ? 'session name unknown (autoForm.denySessions is set)' : null
}

/** The pane's session type, as src/categories.ts resolved it. */
export type PlaceType = { readonly id: string; readonly autoForm: boolean }

/**
 * Null when forms may be answered there, else why not: the agent must be in `autoForm.agents`, the
 * workspace known, and the pane's session type must have `autoForm` on. A pane that only the
 * fallback type holds waits until its workspace name is known (it could still match a type by name).
 */
export const outOfScope = (place: Place, config: AutoFormConfig, type: PlaceType): string | null => {
  if (!config.agents.some((a) => same(a, place.agent))) return `agent ${place.agent} not in autoForm.agents`
  const keys = [...(place.workspaceName ? [place.workspaceName] : []), ...place.workspaceIds]
  if (keys.length === 0) return 'workspace unknown'
  if (!type.autoForm) return `session type ${type.id} has autoForm off`
  if (type.id === 'other' && place.workspaceName === null) return 'workspace name unknown'
  return null
}

/** A short stable hash of the questions, so the same form asked twice is known. */
export const formHash = (questions: readonly Question[]): string => {
  const text = JSON.stringify(questions)
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

export const HOUR_MS = 3_600_000

/** What the rate limit remembers: forms answered per terminal, when each answer was, and when per workspace. */
export type RateState = {
  readonly seen: ReadonlySet<string>
  readonly times: readonly number[]
  readonly byWorkspace?: ReadonlyMap<string, readonly number[]>
}
export const NO_RATE: RateState = { seen: new Set(), times: [] }

export type RateVerdict =
  | { readonly ok: true; readonly next: RateState }
  | { readonly ok: false; readonly why: 'repeat' | 'hourly' | 'workspace-hourly'; readonly next: RateState }

/** Per-workspace limit: `workspace` names where the form was asked, `perWorkspace` caps it (null: same as `perHour`). */
export type WorkspaceLimit = { readonly workspace: string | null; readonly perWorkspace: number | null }

/**
 * One answer per (terminal, form); at most `perHour` an hour overall, and at most `perWorkspace` an
 * hour in one workspace. `next` is the state to keep.
 */
export const rateCheck = (state: RateState, key: string, now: number, perHour: number, limit: WorkspaceLimit = { workspace: null, perWorkspace: null }): RateVerdict => {
  const recent = (list: readonly number[]): number[] => list.filter((t) => now - t < HOUR_MS)
  const times = recent(state.times)
  const byWorkspace = new Map([...(state.byWorkspace ?? new Map<string, readonly number[]>())].map(([k, v]) => [k, recent(v)] as const).filter(([, v]) => v.length > 0))
  const kept: RateState = { ...state, times, byWorkspace }
  if (state.seen.has(key)) return { ok: false, why: 'repeat', next: kept }
  if (times.length >= perHour) return { ok: false, why: 'hourly', next: kept }
  const cap = limit.perWorkspace ?? perHour
  const here = limit.workspace === null ? [] : (byWorkspace.get(limit.workspace) ?? [])
  if (limit.workspace !== null && here.length >= cap) return { ok: false, why: 'workspace-hourly', next: kept }
  return {
    ok: true,
    next: {
      seen: new Set([...state.seen, key]),
      times: [...times, now],
      byWorkspace: limit.workspace === null ? byWorkspace : new Map([...byWorkspace, [limit.workspace, [...here, now]]])
    }
  }
}

const shown = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The deny reason the agent reads: the chosen option per question, and that Mike did not choose them. */
export const denyText = (answers: readonly Chosen[]): string =>
  [
    'Auto-form answered this form for Mike (an automatic pick, not Mike): each question took its recommended option.',
    ...answers.map((a, i) => `Q${i + 1}${a.header ? ` ${shown(a.header)}` : ''}: "${shown(a.question)}" -> ${shown(a.label)}`),
    'Carry on with these answers; do not ask this form again. They are not Mike\'s own yes, so they approve nothing that needs him.'
  ].join('\n')

/** One audit line. */
export type AuditEntry = {
  readonly at: number
  readonly terminalId: string | null
  readonly callId: string | null
  readonly title: string
  readonly workspace: string | null
  readonly hash: string
  readonly answers: { readonly header: string; readonly label: string }[]
}

/** The audit log in plugin storage: newest last, at most `keep` entries. Anything odd in storage starts it fresh. */
export const appendAudit = (stored: unknown, entry: AuditEntry, keep = 200): AuditEntry[] =>
  [...(Array.isArray(stored) ? (stored as AuditEntry[]) : []), entry].slice(-keep)
