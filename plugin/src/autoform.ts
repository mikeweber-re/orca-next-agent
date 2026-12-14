// Auto-form: answers an agent's AskUserQuestion form for Mike when every question has exactly one
// "(Recommended)" option and nothing in the form looks risky. Pure: no Orca calls (src/worker.ts
// keeps the state and calls these from `agent.tool.before`).
//
// How it answers: the hook refuses the AskUserQuestion call with a reason that names the chosen
// option per question (Orca turns `{ deny }` into Claude Code's PreToolUse `permissionDecision:
// "deny"` and the agent reads the reason). Nothing is typed and no form answer is recorded, so the
// approval ledger never sees it as Mike's answer. Anything this module does not understand is left
// for Mike (fail closed).

/** The `autoForm` block of `config.json`. The on/off switch is the Orca setting `autoForm`. */
export type AutoFormConfig = {
  /** Workspace names or ids where forms may be answered, as globs (`*` is any run of characters, any case). Empty: none. */
  readonly workspaces: readonly string[]
  /** Workspace names or ids never answered in, even when allowed above (globs too). Default: the office cards. */
  readonly blockWorkspaces: readonly string[]
  /** Agents whose forms may be answered. */
  readonly agents: readonly string[]
  /** A form where any of these words (or a common form of it) shows anywhere is left for Mike. */
  readonly denyWords: readonly string[]
  /** At most this many answers per hour across all panes. */
  readonly perHour: number
  /** 0: refuse the form at once with the picks. Above 0: let the form show; if the pane still waits on it after this many minutes, cancel it with Esc and type the picks as one [auto-form] message. */
  readonly delayMinutes: number
  /** The decision log (src/formlog.ts): one JSON line per form auto-form sees. */
  readonly log: { readonly enabled: boolean; readonly path: string }
}

export const DEFAULT_DENY_WORDS: readonly string[] = [
  'merge', 'push', 'post', 'publish', 'approve', 'approval', 'deploy', 'release', 'ship', 'delete',
  'remove', 'drop', 'send', 'reply', 'comment', 'slack', 'linear', 'email', 'pay', 'prod', 'secret',
  'token', 'bypass', 'chain', 'plugin', 'install', 'enable', 'grant', 'permission', 'fable', 'opencode',
  'high effort'
]

export const DEFAULT_AUTO_FORM: AutoFormConfig = {
  workspaces: ['REN-*'],
  // The office role tabs: OfficeHQ and office-* cards, the office cards renamed in Orca, and alien's home.
  blockWorkspaces: ['office*', 'Execs', 'Leads', 'Product', 'Secretaries', 'Talent', 'alien/*'],
  agents: ['claude'],
  denyWords: DEFAULT_DENY_WORDS,
  perHour: 10,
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

/** Null when forms may be answered there, else why not. An unknown workspace is out. */
export const outOfScope = (place: Place, config: AutoFormConfig): string | null => {
  if (!config.agents.some((a) => same(a, place.agent))) return `agent ${place.agent} not in autoForm.agents`
  const keys = [...(place.workspaceName ? [place.workspaceName] : []), ...place.workspaceIds]
  if (keys.length === 0) return 'workspace unknown'
  if (config.blockWorkspaces.some((b) => keys.some((k) => globMatch(b, k)))) return `workspace ${place.workspaceName ?? keys[0]} is blocked`
  if (!config.workspaces.some((w) => keys.some((k) => globMatch(w, k)))) return `workspace ${place.workspaceName ?? keys[0]} not in autoForm.workspaces`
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

/** What the rate limit remembers: forms answered per terminal, and when each answer was. */
export type RateState = { readonly seen: ReadonlySet<string>; readonly times: readonly number[] }
export const NO_RATE: RateState = { seen: new Set(), times: [] }

export type RateVerdict =
  | { readonly ok: true; readonly next: RateState }
  | { readonly ok: false; readonly why: 'repeat' | 'hourly'; readonly next: RateState }

/** One answer per (terminal, form); at most `perHour` an hour overall. `next` is the state to keep. */
export const rateCheck = (state: RateState, key: string, now: number, perHour: number): RateVerdict => {
  const times = state.times.filter((t) => now - t < HOUR_MS)
  if (state.seen.has(key)) return { ok: false, why: 'repeat', next: { ...state, times } }
  if (times.length >= perHour) return { ok: false, why: 'hourly', next: { ...state, times } }
  return { ok: true, next: { seen: new Set([...state.seen, key]), times: [...times, now] } }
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
