// Next Agent: one shortcut jumps to the agent pane that has waited longest for you.
// Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'

import {
  applyEvent,
  dropWorkspace,
  effectiveState,
  entryKey,
  keepCounted,
  keepHosts,
  keepLive,
  learnAgents,
  ordered,
  pickNext,
  remoteKey,
  replaceHost,
  seed,
  summary,
  type AgentState,
  type PlaceOf,
  type PriorityOf,
  type Queue,
  type RemoteLabels,
  type Waiting
} from './queue'
import { environmentOf, mergeHosts, preloadReveal, remoteHosts, revealTab, sameTitleTerminal, type RemoteHosts, type RevealTab } from './reveal'
import type { AutoApprovedRow, HoldAction, HostRow, PanelLine, PanelRow, PanelSection, StalledRow } from './protocol'
import { dropSession, expire, orderedStalled, stallPruned, type StalledMap } from './stalled'
import { asleep, awake, nextExpiry, NO_HOLDS, pin, prune, snooze, unpin, unsnooze, type Holds } from './holds'
import { arm, decideFire, isArmedLocal, isAsking, isStale, onFocus, settled, step, timingOf, type Armed } from './auto'
import { classify, effectiveCategories, landings, type KnownPane, type PaneFacts, type Resolved } from './categories'
import { hoursText, inHours, msUntilEnd } from './hours'
import { permissionsView } from './settings-schema'
import { DEFAULT_CONFIG, defaultConfigText, parseConfig, parseConfigText, patchConfigText, unsetConfigText, type Config } from './config'
import { hasMiss, namesFor, needsProjectList, remotePlace, toNames, workspaceIdOf, type Names } from './grouping'
import { noticeText, planNotify } from './notify'
import { nextLateMs, placeIn } from './order'
import { finishCall, forgetTerminal, formatToolCall, rememberCall, type PendingCalls } from './pending'
import { memoryConfigFiles, nodeConfigFiles, type ConfigFiles } from './config-files'
import { answerTarget } from './answer'
import { ENTER, type EnterState, type JumpTarget } from './enter'
import { approvalButton, approveDue, decide, denyReason, ruleSummary, type Candidate } from './rules'
import { keepKeys, keysToRead, previewReadLines, promptLines, toPreviewText, type Preview } from './preview'
import { addResolved, EMPTY_FEED, resolutionOf, stepFeed, toItems, type Feed, type PanelAnswerKind } from './feed'
import { addWaits, byDay, expiredKeys, finishedWaits, parseDay, type Wait } from './stats'
import { countRest, formItem, statusItems } from './statusbar'
import { panelShown, reportVisible, type Seen } from './sidebar'
import { keyHints, keyPlatform, orcaPlatform, parseKeyOverrides, type KeyHints } from './keys'
import { memoryKeybindingsFile, nodeKeybindingsFile, type KeybindingsFile } from './keybindings-file'
import { keepListedAgents, mergePaneState, remotePaneStates, toPaneLists, type PaneLists, type PaneState, type RemotePaneState } from './panes'
import { answerAction, isDuplicatePress, memoryJumpLog, pressRacedAuto, nodeJumpLog, waitEnding, type JumpLog, type JumpSource, type LastPress, type LeftBecause, type PanelActionName, type ToggleRecord, type ToggleSource } from './jumplog'

import { appendAudit, deniedSession, denyText, formHash, NO_RATE, outOfScope, notAllowed, parseForm, rateCheck, recommendedAnswers, type Chosen, type Question, type RateState } from './autoform'
import { cancelMessage, CLOSE_CHECK_MS, CLOSE_CHECKS, ESC, inputBox, isAsking as formAsking, ofTerminal, pendingKey, without, type InputBox, type PendingForm, type PendingForms } from './formdelay'
import { coldNotice, planCold, type CachedPane } from './coldalert'
import { askChanged, askId, screenGate, type SeenAsk } from './remoteanswer'
import { closeCall, NO_ANSWERS, noteAnswer, openCall, pressRefused, rowOffer, takenMessage, undoAnswer, type OpenCalls, type RowAnswers, type RowOffer } from './rowanswer'
import { nodeOrcaCli, nodeOrcaLayouts, orcaBin, type OrcaCli, type OrcaLayouts, nodeRunStats, type RunStats } from './orcacli'
import { judge, nodeUpdater, PENDING_KEY, UPDATE_CHECK_MS, UPDATE_FIRST_MS, updateNotice, type Updater, type UpdateState } from './update'
import { isArrowKey, pressPayload } from './buttons'
import { keyBytes } from './keybytes'
import { backState, leave, stepBack, type BackEntry, type BackState } from './back'
import { activePane, allTerminals, enterFromGate, gateState, shownMismatch, type ButtonTarget, type FocusTarget } from './focus'
import { nodeFileLinker, noFileLinker, type FileLinker } from './filelink'
import { NO_AGENT_STATS, parseStatsText, toByKey, type AgentStatsPayload } from './agentstats'
import { DECISIONS_LIMIT, decisionsLimit, readDecisions, type DecisionsPayload } from './decisions'
import { fromFormLog, fromJumpLog, fromPaneJump, fromResolved, fromRuleApproval, newResolved, pushEvent, type EventDraft, type PanelEvent } from './events'
import type { ResolvedItem } from './feed'
import { expandHome, FIRST_ENABLE_KEY, firstEnableText, logQuestions, memoryFormLog, nodeFormLog, rawQuestions, type FormDecision, type FormLogRecord, type FormLogWriter, type FormPath } from './formlog'

/** Plugin storage key of the auto-form audit log (src/autoform.ts `appendAudit`). */
export const AUTO_FORM_LOG_KEY = 'auto-form-log'
/** How often the button grid reads which pane has focus while a panel shows it: Orca sends no event for a pane focus move. */
const FOCUS_POLL_MS = 1_500
/** A second focus read this long after a jump, for when Orca draws the pane late. */
const FOCUS_SETTLE_MS = 400
/** How long a jump waits to learn which pane you are in, so Back can return to it; past it, the last read counts. */
const ORIGIN_WAIT_MS = 400
/**
 * A local jump reveals its pane once more this long after the first reveal (susan#T934): waking a card can
 * make Orca restore a tab the office closed, about 100 to 250 ms after the jump, and that tab lands in front.
 */
export const RE_REVEAL_MS = 700

/** How often the worker looks whether a stats read is due (`agentStats.pollSeconds` sets how often it is). */
const STATS_TICK_MS = 2_000

/** How often paired hosts are polled for their agents; they send no events. */
const POLL_MS = 5_000
/** How often the list of paired hosts is read again. */
const DISCOVER_EVERY_MS = 30_000
/** Longest wait between polls of a host that keeps failing. */
const MAX_BACKOFF_MS = 120_000
/** A host whose polls fail this many times in a row drops out of the line until it answers again. */
const DROP_AFTER_FAILURES = 2
/** A press waits this long at most for a paired-host poll, so a slow or sleeping host never holds up a jump. */
const PRESS_WAIT_MS = 250
/** Panes whose workspace has nothing in line are checked for closed terminals at most this often (status bar counts). */
const PRUNE_STATES_EVERY_MS = 30_000
/** How long the panel shows an automatic approval. */
const AUTO_APPROVED_SHOW_MS = 60_000
/** A pane whose workspace the name cache lacks reads `workspace.list` again, at most this often. */
const NAME_MISS_EVERY_MS = 10_000

/** Wait before the next poll of a host after `failures` failed polls in a row. */
export const backoffMs = (pollMs: number, failures: number): number =>
  failures === 0 ? pollMs : Math.min(pollMs * 2 ** failures, MAX_BACKOFF_MS)

/** `answeredAt`: when the host last answered (ms), null before its first answer. */
type HostPoll = { readonly failures: number; readonly nextAt: number; readonly answeredAt: number | null }

/** Which panes are in line and in what state: the status bar only needs a refresh when this changes. */
const lineup = (queue: Queue): string => ordered(queue).map((w) => `${entryKey(w)}=${w.state}`).join(',')

/** A local terminal's agent kind (claude, codex, ...), when known. */
type KindOf = (terminalId: string) => string | undefined

const toRow = (w: Waiting, pinned: ReadonlySet<string>, pending: PendingCalls, names: Names, hostName: (id: string) => string, previews?: ReadonlyMap<string, Preview>, kindOf: KindOf = () => undefined) => {
  const key = entryKey(w)
  const call = w.terminalId && !w.remote ? pending.get(w.terminalId) : undefined
  const preview = previews?.get(key)
  const agent = w.agent ?? (w.terminalId && !w.remote ? kindOf(w.terminalId) : undefined)
  return {
    key,
    title: w.title ?? w.paneKey,
    state: w.state,
    since: w.since,
    ...(agent ? { agent } : {}),
    ...(w.remote ? { host: hostName(w.remote.hostId) } : {}),
    ...(call ? { pending: call.summary } : {}),
    ...(call?.full ? { pendingFull: call.full } : {}),
    ...(pinned.has(key) ? { pinned: true as const } : {}),
    ...(preview ? { preview: preview.text } : {}),
    ...(preview?.prompt ? { prompt: preview.prompt } : {}),
    ...namesFor(w, names)
  }
}

/**
 * The line as the panel draws it, in jump order, with the tool call each local pane is waiting to
 * run, its workspace and project names where known, and each pane's terminal preview (when
 * `previews` is given), and the snoozed agents, soonest back first (no preview: their section is
 * collapsed).
 */
export const toLine = (
  queue: Queue,
  holds: Holds,
  now: number,
  pending: PendingCalls = new Map(),
  previews?: ReadonlyMap<string, Preview>,
  names: Names = new Map(),
  priority?: PriorityOf,
  hostName: (id: string) => string = (id) => id,
  kindOf?: KindOf,
  place?: PlaceOf
): PanelLine => ({
  rows: ordered(awake(queue, holds, now), holds.pinned, priority, place).map((w) => toRow(w, holds.pinned, pending, names, hostName, previews, kindOf)),
  snoozed: asleep(queue, holds, now).map((w) => ({ ...toRow(w, holds.pinned, pending, names, hostName, undefined, kindOf), until: w.until }))
})

export const toStalledRows = (stalled: StalledMap): StalledRow[] =>
  orderedStalled(stalled).map((s) => ({ key: s.key, title: s.title, lostAt: s.lostAt, resumable: s.agent !== null }))

const readIncludeDone = async (orca: OrcaWorkerApi): Promise<boolean> =>
  // Off unless turned on: an idle Claude pane reports done after every turn, so done filled the queue with idle panes.
  (await orca.settings.get()).includeDone === true

const readAutoNext = async (orca: OrcaWorkerApi): Promise<boolean> => (await orca.settings.get()).autoNext === true

/** Off unless turned on (src/autoform.ts). */
const readAutoForm = async (orca: OrcaWorkerApi): Promise<boolean> => (await orca.settings.get()).autoForm === true

/** On unless turned off: the shortcuts work out of the box. */
export const shortcutsOn = (settings: Readonly<Record<string, unknown>>): boolean => settings.shortcuts !== false

const readShortcuts = async (orca: OrcaWorkerApi): Promise<boolean> => shortcutsOn(await orca.settings.get())

/** How `orca plugin logs` names each switch. */
const TOGGLE_LOG_NAME: Readonly<Record<ToggleRecord['feature'], string>> = {
  'auto-jump': 'auto',
  'auto-form': 'auto-form'
}

const TOGGLE_SOURCE_TEXT: Readonly<Record<ToggleSource, string>> = {
  key: 'key',
  palette: 'palette or status bar',
  settings: 'Orca Settings',
  'auto-off': 'auto jump turned off'
}

/** Runs `fn` once after `ms`; the returned function cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void

const realSchedule: Schedule = (fn, ms) => {
  const timer = setTimeout(fn, ms)
  ;(timer as unknown as { unref?: () => void }).unref?.()
  return () => clearTimeout(timer)
}

const errorText = (error: unknown): string =>
  error instanceof Error ? `${(error as { code?: string }).code ?? 'error'}: ${error.message}` : String(error)

export type Deps = {
  revealTab: RevealTab
  preloadReveal: () => Promise<string | null>
  remote: RemoteHosts
  /** Poll interval for paired hosts (ms). 0 turns the timer off; presses still poll. */
  pollMs: number
  now: () => number
  /** Timer for the auto jump and long-wait notifications; tests pass one they fire by hand. Defaults to `setTimeout`. */
  schedule?: Schedule
  /** After a local jump reveals its pane, reveal it again this many ms later unless a newer jump came first (on `schedule`). 0 or unset: off; the plugin passes RE_REVEAL_MS. */
  reRevealMs?: number
  /** `~/.orca-next-agent/config.json`. Defaults to an in-memory file holding the defaults. */
  configFiles?: ConfigFiles
  /** `~/.orca-next-agent/jumps.jsonl`. Defaults to an in-memory log. */
  jumpLog?: JumpLog
  /** The auto-form decision log writer (`autoForm.log`). Defaults to an in-memory log. */
  formLog?: FormLogWriter
  /** `orca terminal send`, for typing into a pane outside the focused workspace. Defaults to none (every such send fails). */
  orcaCli?: OrcaCli
  /** Orca's pane layouts (`orca terminal list --include-visual-layouts`), for the button grid's focused pane. Defaults to none (the grid stays off). */
  orcaLayouts?: OrcaLayouts
  /** How often the focused pane is read while a panel shows the grid (ms). Defaults to FOCUS_POLL_MS; 0 reads only on focus events and presses. */
  focusPollMs?: number
  /** A second "jump to next" press inside this many ms is ignored. Defaults to config.json `jump.duplicatePressMs` (400); tests that press back to back pass 0. */
  duplicatePressMs?: number
  /** `process.platform`, read once for the key names the hints show. Tests pass 'darwin' or 'linux'. */
  platform?: string
  /** Orca's `~/.orca/keybindings.json`, read for the keys the hints name. Defaults to an empty in-memory file. */
  keybindingsFile?: KeybindingsFile
  /** Hard-links a file into the focused workspace for the settings view's file buttons. Defaults to none (every open shows the path with Copy). */
  fileLinker?: FileLinker
  /** Runs `agentStats.command`. Defaults to none (every read fails). */
  runStats?: RunStats
  /** How often a due stats read is looked for (ms). Defaults to 0: only when a panel comes into view or config.json changes; the plugin passes STATS_TICK_MS. */
  statsTickMs?: number
  /** git in the plugin's own folder, for the Update button (src/update.ts). Defaults to none (the state stays unknown). */
  updater?: Updater
  /** How often origin/main is checked (ms). Defaults to 0: never; the plugin passes UPDATE_CHECK_MS. */
  updateCheckMs?: number
}

/** A form that passed every check: its picks and where it was asked. */
type Judged = {
  readonly answers: readonly Chosen[]
  readonly questions: readonly Question[]
  readonly hash: string
  readonly workspaceName: string | null
  readonly workspaceIds: readonly string[]
  readonly title: string
  readonly now: number
}

export type Worker = { activate: (orca: OrcaWorkerApi) => void; deactivate: () => void }

export const makeWorker = (deps: Deps): Worker => {
  let stop: () => void = () => undefined
  const schedule = deps.schedule ?? realSchedule
  const configFiles = deps.configFiles ?? memoryConfigFiles().files
  const jumpLog = deps.jumpLog ?? memoryJumpLog().log
  const formLog = deps.formLog ?? memoryFormLog().log
  const orcaCli: OrcaCli = deps.orcaCli ?? (async () => ({ ok: false, error: 'no orca CLI in this worker' }))
  const orcaLayouts: OrcaLayouts = deps.orcaLayouts ?? (async () => ({ ok: false, why: 'no orca CLI in this worker' }))
  const focusPollMs = deps.focusPollMs ?? FOCUS_POLL_MS
  const platform = deps.platform ?? process.platform
  const keybindingsFile = deps.keybindingsFile ?? memoryKeybindingsFile().file
  const fileLinker = deps.fileLinker ?? noFileLinker
  const runStats: RunStats = deps.runStats ?? (async () => ({ ok: false, why: 'no stats runner in this worker' }))
  const statsTickMs = deps.statsTickMs ?? 0
  const updater = deps.updater ?? null
  const updateCheckMs = deps.updateCheckMs ?? 0
  /** The keys in use, from Orca's keybindings file over the manifest defaults; read at start and on every change. */
  let hints: KeyHints = keyHints(keyPlatform(platform))
  /** This machine's key names while the shortcuts work, else null: hints name keys only then. */
  const shownKeys = async (orca: OrcaWorkerApi): Promise<KeyHints | null> => ((await readShortcuts(orca)) ? hints : null)
  /** Reads the keybindings file into `hints`, logging what changed or what is wrong; a bad read keeps the defaults. */
  const loadKeys = (orca: OrcaWorkerApi): void => {
    let text: string | null = null
    try {
      text = keybindingsFile.read()
    } catch (error) {
      orca.log(`keys: could not read ${keybindingsFile.describe} (${errorText(error)}); defaults shown`)
    }
    const { overrides, problem } = parseKeyOverrides(text, orcaPlatform(platform))
    if (problem) orca.log(`keys: ${keybindingsFile.describe}: ${problem}`)
    const next = keyHints(keyPlatform(platform), overrides)
    if (JSON.stringify(next) !== JSON.stringify(hints)) orca.log(`keys: ${JSON.stringify(next)}`)
    hints = next
  }
  const activate = (orca: OrcaWorkerApi): void => {
    let queue: Queue = new Map()
    let lastKey: string | null = null
    /** The pane the most recent jump opened, from any source: the panel's Enter button presses Enter there. */
    let lastTarget: JumpTarget | null = null
    /** The panes jumps took you away from, oldest first: what Back returns to (src/back.ts). */
    let trail: readonly BackEntry[] = []
    /** The pane the plugin itself last moved to, for when Orca can't say which pane has focus (a paired host's). */
    let placed: BackEntry | null = null
    let lastBack: LastPress | null = null
    /** The Back row's state as last posted to the panels. */
    let postedBack = 'null'
    /** The Enter button's state as last posted to the panels. */
    let postedEnter = ''
    let hosts: ReadonlyMap<string, HostPoll> = new Map()
    let discoveredAt = Number.NEGATIVE_INFINITY
    let lastHostError: string | null = null
    /** The names of the saved hosts, by host id, for what the person reads. */
    let hostNames: ReadonlyMap<string, string> = new Map()
    const hostName = (id: string): string => hostNames.get(id) ?? id
    /** The read of the paired host list in flight, and each host's poll in flight. */
    let discovering: Promise<void> | null = null
    let polling: ReadonlyMap<string, Promise<void>> = new Map()
    /** The paired hosts as last posted to the panels. */
    let postedHosts = '[]'
    /** Auto jump: the pane the plugin last put in front of you, its pending timer, and when the last jump was. */
    let armed: Armed | null = null
    let cancelTimer: (() => void) | null = null
    /** That timer only waits for the next pane to settle (FRESH_MS), not for the armed one to keep working. */
    let settling = false
    let lastJumpAt = Number.NEGATIVE_INFINITY
    /** Counts jumps from every source; a pending re-reveal runs only while no newer jump has started. */
    let jumpSeq = 0
    let cancelReReveal: (() => void) | null = null
    /** Auto jump and auto-form as the plugin last saw them, so a change made in Orca Settings (or the panel) can be told from its own toggles. */
    let seenToggles: Record<ToggleRecord['feature'], boolean | null> = { 'auto-jump': null, 'auto-form': null }
    /** The live event feed (src/events.ts), newest first, and the number the next event gets. */
    let events: readonly PanelEvent[] = []
    let eventSeq = 0
    /** The feed history as last turned into events, so each resolved request is one event. */
    let seenHistory: readonly ResolvedItem[] = []
    /** The last "jump to next" press, to drop a second one that follows within 400 ms. */
    let lastPress: LastPress | null = null
    /** The last auto jump and the pane it showed, so a Next press racing it is dropped (T236). */
    let lastAuto: (LastPress & { readonly key: string; readonly label: string }) | null = null
    /** Every local pane's last state (working and idle included), for the status bar counts. */
    let states: ReadonlyMap<string, PaneState> = new Map()
    /** What open panels last heard of the working and idle panes. */
    let postedPanes = ''
    /** Panels that said the person can see them (see src/sidebar.ts). */
    let seenPanels: Seen = new Map()
    /** Each paired host's panes and states from its last poll. */
    let remoteStates: ReadonlyMap<string, ReadonlyMap<string, RemotePaneState>> = new Map()
    /**
     * The provider (claude, codex, ...) of each local terminal, for the Working hover and the rows' marks. Status events
     * do not say; it comes from `agents.list` (seed, and once per new terminal) and the tool hooks.
     */
    let kinds: ReadonlyMap<string, string> = new Map()
    /** Terminals `agents.list` was already asked about, so each costs one call at most. */
    let kindAsked: ReadonlySet<string> = new Set()
    let statesPrunedAt = Number.NEGATIVE_INFINITY
    /** What each status bar item last got, so an unchanged item is not sent again. */
    let sentItems: ReadonlyMap<string, string> = new Map()
    /** What open panels last heard, so an unchanged line is not posted again. */
    let posted = ''
    /** Agents whose terminal closed while they waited (`resume`), and what open panels last heard of them. */
    let stalled: StalledMap = new Map()
    let postedStalled = ''
    let config: Config = DEFAULT_CONFIG
    /** The tool call each terminal's agent announced and has not finished (`pendingTool`). */
    let pending: PendingCalls = new Map()
    /** Every call announced and not finished, per terminal, and what the panel answered: the closed rows' buttons (src/rowanswer.ts). */
    let openCalls: OpenCalls = new Map()
    let rowAnswers: RowAnswers = NO_ANSWERS
    /** Calls an approve rule matched, by terminal id, until their pane asks (`rules`). */
    let candidates: ReadonlyMap<string, Candidate> = new Map()
    /** Automatic approvals, newest first, for the panel. */
    let approved: readonly AutoApprovedRow[] = []
    /** Stats writes run one after another, so two finished waits never overwrite each other's day. */
    let saving: Promise<void> = Promise.resolve()
    /** Auto-form (src/autoform.ts): the setting as last read (the hook must not wait on a host call), its rate limit, audit writes in order. */
    let autoFormOn = false
    /** Whether forms are checked and logged: the switch is on, or a dry run, which logs with the switch off too and never answers. */
    const judgingForms = (): boolean => autoFormOn || config.autoForm.dryRun
    let formRate: RateState = NO_RATE
    let hourlyNoticeAt = Number.NEGATIVE_INFINITY
    let auditing: Promise<void> = Promise.resolve()
    /** Delayed auto-form (autoForm.delayMinutes > 0): forms waiting out their delay, what the checks found, and each one's timer. */
    let pendingForms: PendingForms = new Map()
    let judgedForms: ReadonlyMap<string, Judged> = new Map()
    let formTimers: ReadonlyMap<string, () => void> = new Map()
    /** The first-enable note was shown (or is being shown) in this session. */
    let firstEnableNoted = false
    /** The `workspace.list` id of each terminal and status-event workspace id, from status events: the hook names neither. */
    let listIds: ReadonlyMap<string, string> = new Map()
    /** Terminals `agents.list` reported with a dispatched task (the built-in `bot` session type). */
    let dispatched: ReadonlySet<string> = new Set()

    /** The one gate in front of every terminal send: null when typing is allowed, else why not. */
    const sendBlocked = (): string | null =>
      config.allowTerminalSend ? null : 'Typing into terminals is turned off (allowTerminalSend in config.json)'

    const noteListed = (agents: readonly { terminalId: string | null; task?: { title: string } | null }[]): void => {
      const tasked = agents.flatMap((a) => (a.terminalId && a.task ? [a.terminalId] : []))
      if (tasked.some((id) => !dispatched.has(id))) dispatched = new Set([...dispatched, ...tasked])
    }

    const typeFor = (facts: PaneFacts): Resolved => classify(facts, config.categories, config.categoryDefaults)

    /** A paired pane's facts, the same whether it is in line, working or idle. */
    const remoteFacts = (hostId: string, worktreeId: string | null, p: Pick<PaneState, 'title' | 'agent'> & { readonly labels?: RemoteLabels }): PaneFacts => ({
      title: p.title ?? null,
      ...remotePlace(worktreeId, p.labels ?? {}, names),
      workspaceIds: worktreeId ? [worktreeId] : [],
      agent: p.agent ?? null,
      hostId,
      dispatched: false
    })
    const remoteStateFacts = (s: RemotePaneState): PaneFacts => remoteFacts(s.hostId, s.workspaceId, s)

    /** Every paired pane from the last polls, by queue key. */
    const remotePanes = (): ReadonlyMap<string, RemotePaneState> => new Map([...remoteStates.values()].flatMap((panes) => [...panes]))

    /** A waiting pane's facts for its session type. */
    const factsOf = (w: Waiting): PaneFacts => {
      if (w.remote) return remoteFacts(w.remote.hostId, w.remote.worktreeId, w)
      const id = workspaceIdOf(w)
      const named = id === null ? undefined : names.get(id)
      return {
        title: w.title ?? null,
        workspace: named?.name ?? null,
        workspaceIds: [id, w.workspaceId].filter((x): x is string => Boolean(x)),
        path: named?.path ?? null,
        project: named?.project ?? null,
        agent: w.agent ?? (w.terminalId ? kinds.get(w.terminalId) : undefined) ?? null,
        hostId: null,
        dispatched: w.terminalId !== undefined && dispatched.has(w.terminalId)
      }
    }
    const typeOf = (w: Waiting): Resolved => typeFor(factsOf(w))

    /** A working or idle local pane's facts (key is its terminal id, else its pane key). */
    const stateFacts = (key: string, s: PaneState): PaneFacts => {
      const listId = s.workspaceId ? (listIds.get(s.workspaceId) ?? s.workspaceId) : null
      const named = listId ? names.get(listId) : undefined
      return {
        title: s.title ?? null,
        workspace: named?.name ?? null,
        workspaceIds: [listId, s.workspaceId].filter((x): x is string => Boolean(x)),
        path: named?.path ?? null,
        project: named?.project ?? null,
        agent: s.agent ?? kinds.get(key) ?? null,
        hostId: null,
        dispatched: dispatched.has(key)
      }
    }

    const priorityOf: PriorityOf = (w) => typeOf(w).controls.priority
    /** `jump.order` as of now: the panel, the shortcut and auto jump all sort with it. */
    const orderNow = () => ({ order: config.jump.order, afterMinutes: config.notify.afterMinutes, now: deps.now() })
    const placeNow = (): PlaceOf => placeIn({ ...orderNow(), pending })
    const timing = () => timingOf(config.autoJump)

    const saveWaits = async (waits: readonly Wait[]): Promise<void> => {
      for (const [key, day] of byDay(waits)) {
        await orca.storage.set(key, addWaits(parseDay(await orca.storage.get(key)), day))
      }
      const old = expiredKeys(await orca.storage.keys(), deps.now(), config.stats.days)
      for (const key of old) await orca.storage.delete(key)
    }

    /** Every change to the line goes through here: waits that ended are logged, and stored (`stats`). `because`: why panes left, when no agent event moved them. */
    const setQueue = (next: Queue, because?: LeftBecause): void => {
      const now = deps.now()
      const finished = finishedWaits(queue, next, now, (w) => typeOf(w).id)
      queue = next
      for (const { wait, pane, next: after } of finished) {
        const key = entryKey(pane)
        const workspace = pane.remote ? null : (pane.workspaceListId ?? pane.workspaceId)
        const formCancelled = pane.terminalId !== undefined && ofTerminal(pendingForms, pane.terminalId).some(([, form]) => form.phase !== 'waiting' && form.by !== 'you')
        const how = waitEnding({ pane, next: after, because, formCancelled, answered: answered.get(key), focused: workspace !== null && workspace === focusedWorkspace }, now)
        writeJump({ ts: now, event: 'wait', key, state: pane.state, sessionType: wait.type, waitedMs: wait.duration, how })
      }
      const waits = config.stats.enabled ? finished.map((f) => f.wait) : []
      if (waits.length === 0) return
      saving = saving.then(() => saveWaits(waits)).catch((error: unknown) => orca.log(`stats: save failed (${errorText(error)})`))
    }
    /** Notifications: panes already notified for their current wait, the line's size at the last check, the next check. */
    let notified: ReadonlySet<string> = new Set()
    let lastCount = 0
    let cancelNotify: (() => void) | null = null

    /** Where a pane is, for a notification: its workspace's name, or its paired host. */
    const placeOf = async (pane: Waiting): Promise<string> => {
      if (pane.remote) return `paired host ${hostName(pane.remote.hostId)}`
      const id = pane.workspaceListId ?? pane.workspaceId
      try {
        const { workspaces } = await orca.host.call('workspace.list', {})
        const name = workspaces.find((w) => w.id === id)?.name
        if (name) return name
      } catch (error) {
        orca.log(`notify: workspace.list failed (${errorText(error)})`)
      }
      return id ?? 'an unknown workspace'
    }

    /** Sends the notifications that are due and sets the timer for the next one. Never throws. */
    const checkNotify = async (): Promise<void> => {
      const now = deps.now()
      // Snoozed agents are not in line, so they are not notified about.
      const waiting: Queue = new Map([...line()].filter(([, w]) => typeOf(w).controls.notify))
      const quiet = config.notify.quietHours
      const plan = planNotify({
        settings: config.notify,
        queue: waiting,
        previousCount: lastCount,
        notified,
        now,
        quietForMs: quiet && inHours(quiet, now) ? msUntilEnd(quiet, now) : null,
        afterMsOf: (w) => {
          const minutes = typeOf(w).controls.notifyAfterMinutes
          return minutes === null ? null : minutes * 60_000
        }
      })
      lastCount = waiting.size
      notified = plan.notified
      cancelNotify?.()
      cancelNotify =
        plan.nextInMs === null
          ? null
          : schedule(() => {
              cancelNotify = null
              void checkNotify()
            }, plan.nextInMs)
      for (const { pane, first } of plan.due) {
        try {
          const notice = noticeText(pane, first, await placeOf(pane), now)
          const { delivered } = await orca.host.call('notifications.show', notice)
          orca.log(`notify: ${notice.title} (${notice.body}) delivered=${delivered}`)
        } catch (error) {
          orca.log(`notify: failed for ${entryKey(pane)} (${errorText(error)})`)
        }
      }
    }

    /** Snoozes and pins. Memory only: a worker restart clears them. */
    let holds: Holds = NO_HOLDS
    let cancelExpiry: (() => void) | null = null

    /** The queue without panes whose session type keeps them out of the line (`queue` control). Snoozed ones stay. */
    const typed = (): Queue => new Map([...queue].filter(([, w]) => typeOf(w).controls.queue))

    /** The line without snoozed agents and hidden session types: what the badge, the shortcut and auto jump use. */
    const line = (): Queue => awake(typed(), holds, deps.now())

    /** Drops holds that ended, and sets a timer for the next snooze to run out. */
    const pruneHolds = (): void => {
      holds = prune(holds, queue, deps.now())
      cancelExpiry?.()
      const at = nextExpiry(holds)
      cancelExpiry =
        at === null
          ? null
          : schedule(() => {
              cancelExpiry = null
              void refreshStatusBar().catch((error: unknown) => orca.log(`snooze expiry refresh failed (${errorText(error)})`))
            }, Math.max(0, at - deps.now()) + 1)
    }

    /** Workspace and project names for the panel's groups, from `workspace.list`. */
    let names: Names = new Map()
    let namesLoading: Promise<void> | null = null
    let lastMissAt = Number.NEGATIVE_INFINITY
    /** Paired worktree ids in line that the last `workspace.list` did not name, so they do not ask for it again. */
    let unlisted: ReadonlySet<string> = new Set()

    /** Reads `workspace.list` (and `project.list` when a row lacks its project name), then reposts the rows. */
    const refreshNames = (): Promise<void> =>
      (namesLoading ??= (async () => {
        if (!config.panel.enabled && !judgingForms() && config.categories.length === 0) return
        const remoteIds = [...queue.values()].flatMap((w) => (w.remote ? [w.remote.worktreeId] : []))
        try {
          const { workspaces } = await orca.host.call('workspace.list', {})
          const projects = needsProjectList(workspaces)
            ? await orca.host.call('project.list', {}).then(
                (r) => r.projects,
                (error: unknown) => (orca.log(`names: project.list failed (${errorText(error)})`), [])
              )
            : []
          names = toNames(workspaces, projects)
          unlisted = new Set(remoteIds.filter((id) => !names.has(id)))
          postRows()
        } catch (error) {
          orca.log(`names: workspace.list failed (${errorText(error)}); keeping ${names.size} known`)
        }
      })().finally(() => {
        namesLoading = null
      }))

    /** A pane in a workspace the cache does not know: read the names again (not more than every 10 s). */
    const refreshOnMiss = (): void => {
      if ((!config.panel.enabled && config.categories.length === 0) || !hasMiss(queue.values(), names, unlisted) || deps.now() - lastMissAt < NAME_MISS_EVERY_MS) return
      lastMissAt = deps.now()
      void refreshNames()
    }

    /** Terminal previews by queue key, each with the state it was read in; `reading` holds reads in flight. */
    let previews: ReadonlyMap<string, Preview> = new Map()
    const reading = new Set<string>()

    /** What the panel showed of each paired pane's prompt, by queue key; and the waits already answered from the panel. */
    let seenAsks: ReadonlyMap<string, SeenAsk> = new Map()
    let remoteAnswered: ReadonlySet<string> = new Set()
    /** Paired panes with an answer being checked or sent. */
    const answering = new Set<string>()

    /** Whether the panel may offer answers for this paired pane: its prompt was read in this very wait, and got none yet. */
    const answerable = (key: string): boolean => {
      const pane = queue.get(key)
      const seen = seenAsks.get(key)
      return Boolean(
        config.preview.enabled && pane?.remote && seen && seen.prompt !== null && seen.prompt.length > 0 && seen.state === pane.state && seen.updatedAt === pane.updatedAt && !remoteAnswered.has(askId(key, seen))
      )
    }
    const markAnswerable = <T extends PanelRow>(row: T): T => (row.host && answerable(row.key) ? { ...row, answerable: true as const } : row)

    /** What this pane's closed row may answer right now; null: only Jump. Asked again at every press. */
    const offerFor = (key: string): RowOffer | null => {
      const pane = queue.get(key)
      if (!config.allowTerminalSend || !pane?.terminalId || pane.remote || !formAsking(pane.state)) return null
      const offer = rowOffer(openCalls.get(pane.terminalId), config.autoForm.denyWords)
      // The row must show the very call its button answers.
      if (!offer || pending.get(pane.terminalId)?.callId !== offer.callId) return null
      return (offer.kind === 'approve' ? config.feed.enabled : config.answers.enabled) ? offer : null
    }
    const markOffer = <T extends PanelRow>(row: T): T => {
      const offer = offerFor(row.key)
      return offer ? { ...row, offer } : row
    }

    /** Paired panes that started a new wait in the same state since their screen was read. */
    const staleAsks = (): string[] =>
      [...queue].flatMap(([key, w]) => {
        const seen = seenAsks.get(key)
        return w.remote && seen && seen.updatedAt !== w.updatedAt && !reading.has(key) ? [key] : []
      })

    const panelLine = (): PanelLine => {
      const now = deps.now()
      const recent = approved.filter((a) => now - a.at < AUTO_APPROVED_SHOW_MS)
      const all = toLine(typed(), holds, now, pending, config.preview.enabled ? previews : undefined, names, priorityOf, hostName, (id) => kinds.get(id), placeNow())
      const base: PanelLine = { ...all, rows: all.rows.map(markAnswerable).map(markOffer) }
      return recent.length > 0 ? { ...base, autoApproved: [...recent] } : base
    }

    /** The feed (`feed`): kept in memory, history included. */
    let feed: Feed = EMPTY_FEED
    let postedFeed = ''
    /** The last feed button pressed per queue key, so the Resolved list can say so. */
    let answered: ReadonlyMap<string, { kind: PanelAnswerKind | 'rule-approved'; at: number }> = new Map()
    /** Keys that left because their terminal closed or their workspace went away. */
    let closed: ReadonlySet<string> = new Set()
    /** The focused workspace's id, from `workspace.changed`. */
    let focusedWorkspace: string | null = null
    /** The focused workspace's context as `workspace.changed` last said: the button grid looks for its focused pane there. */
    let focusContext: { readonly workspaceId?: string; readonly displayName: string; readonly terminals: readonly { id: string; title?: string }[] } | null = null
    /** The queue as the feed last saw it, so a request that left still has its workspace. */
    let known: Queue = new Map()

    /** Moves requests that left the line into the history, then posts the feed when it changed. */
    const stepAndPostFeed = (line: PanelLine): void => {
      const all = [...line.rows, ...line.snoozed]
      const local = new Set(all.filter((row) => answerTarget(queue, row.key).ok).map((row) => row.key))
      const now = deps.now()
      const before = feed.items
      feed = stepFeed(
        feed,
        toItems(all, local),
        (item) => {
          const pane = known.get(item.key)
          const workspace = pane && !pane.remote ? (pane.workspaceListId ?? pane.workspaceId) : null
          return resolutionOf({ answered: answered.get(item.key), closed: closed.has(item.key), focused: workspace !== null && workspace === focusedWorkspace }, now)
        },
        now,
        config.feed.historySize
      )
      const still = new Set(feed.items.map((item) => item.key))
      const left = before.filter((item) => !still.has(item.key)).map((item) => item.key)
      if (left.length > 0) {
        answered = new Map([...answered].filter(([key]) => !left.includes(key)))
        closed = new Set([...closed].filter((key) => !left.includes(key)))
      }
      known = new Map(queue)
      newResolved(seenHistory, feed.history).forEach((item) => addEvent(fromResolved(item)))
      seenHistory = feed.history
      const sent = JSON.stringify(feed)
      if (sent === postedFeed) return
      postedFeed = sent
      orca.panels.post('feed.changed', feed)
    }

    /** Quick answers first: the next time a wait gets long enough to move up, the open panels need the new order. */
    let cancelLate: (() => void) | null = null
    const watchLate = (): void => {
      cancelLate?.()
      const ms = nextLateMs(line(), orderNow())
      cancelLate = ms === null ? null : schedule(() => ((cancelLate = null), postRows()), ms)
    }

    const postRows = (): void => {
      if (!config.panel.enabled) return
      watchLate()
      refreshOnMiss()
      if (config.preview.enabled) readPreviews([...new Set([...keysToRead(panelLine().rows, previews, reading), ...staleAsks()])])
      const payload = panelLine()
      if (config.feed.enabled) stepAndPostFeed(payload)
      const sent = JSON.stringify(payload)
      if (sent === posted) return
      posted = sent
      orca.panels.post('queue.changed', payload)
    }

    // NOTE: expiry runs on each refresh and poll, not on its own timer; an entry can outlive keepMinutes by one quiet spell.
    const postStalled = (): void => {
      stalled = expire(stalled, deps.now(), config.resume.keepMinutes)
      if (!config.panel.enabled) return
      const rows = toStalledRows(stalled)
      const sent = JSON.stringify(rows)
      if (sent === postedStalled) return
      postedStalled = sent
      orca.panels.post('stalled.changed', { stalled: rows })
    }

    /**
     * The terminal a same-title fallback moved Enter to. It has no agent status yet, so Orca's reports do
     * not name it; forgotten when its workspace goes. Closed any other way, the focus gate turns Enter off.
     */
    let fallbackTerminal: { readonly terminalId: string; readonly workspaceId: string } | null = null

    /** Whether a local terminal is still open: Orca still reports its pane (in line, working or idle), or it is the fallback terminal. */
    const terminalLive = (terminalId: string): boolean =>
      states.has(terminalId) || [...queue.values()].some((w) => w.terminalId === terminalId) || fallbackTerminal?.terminalId === terminalId

    // Enter and the button grid type into the last jump's pane, and only while it is the focused terminal (src/focus.ts gateState).
    /** The focused terminal as last read; kept while focus sits outside a terminal (the panel, an editor tab). */
    let focusTarget: FocusTarget | null = null
    /** Why there is no target, when a read said (null: none tried yet). */
    let focusWhy: string | null = null
    /** Every terminal the last layout read listed, so a closed target turns the grid off. */
    let layoutTerminals: ReadonlySet<string> = new Set()
    /** The grid's state as last posted to the panels. */
    let postedButtons = ''
    /** The last read failure logged, so a poll does not log the same one every 1.5 s. */
    let loggedFocusFail: string | null = null
    let focusReading: Promise<void> | null = null

    /** The focused terminal, when it is still open. */
    const focusNow = (): { readonly focus: FocusTarget | null; readonly why: string | null } => {
      if (!focusTarget) return { focus: null, why: focusWhy }
      const id = focusTarget.terminalId
      // The last read failed: the pane it kept may no longer have focus.
      if (loggedFocusFail !== null) return { focus: null, why: focusWhy }
      const open = layoutTerminals.has(id) || (focusContext?.terminals.some((t) => t.id === id) ?? false)
      return open ? { focus: focusTarget, why: null } : { focus: null, why: `${focusTarget.title} is gone (its terminal closed); click into another pane` }
    }

    /** The gate for Enter and the grid: on while the last jump's pane is the focused terminal. */
    const gateNow = (): ButtonTarget => {
      const { focus, why } = focusNow()
      return gateState(lastTarget, terminalLive, focus, why, focusSettling)
    }

    /** The focused pane, while the last read worked and it is in the focused workspace; else null. */
    const currentPane = (): FocusTarget | null =>
      loggedFocusFail === null && focusTarget && focusContext?.terminals.some((t) => t.id === focusTarget?.terminalId) ? focusTarget : null

    const backNow = (): BackState => backState(trail, currentPane()?.terminalId ?? null)

    /** Posts the Back row to open panels when it changed. */
    const postBack = (): void => {
      if (!config.panel.enabled) return
      const state = backNow()
      const sent = JSON.stringify(state)
      if (sent === postedBack) return
      postedBack = sent
      orca.panels.post('back.changed', state)
    }

    /** Reads focus, waiting `ORIGIN_WAIT_MS` at most. */
    const readFocusBriefly = async (): Promise<void> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([readFocus(), new Promise<void>((resolve) => (timer = setTimeout(resolve, ORIGIN_WAIT_MS)))])
      clearTimeout(timer)
    }

    /**
     * Notes the pane you are in before a jump to `to` moves Orca, whatever runs in it. When Orca can't
     * say (a paired host's pane, or its CLI failed), the pane the last jump opened stands in.
     */
    const noteOrigin = async (to: BackEntry): Promise<void> => {
      await readFocusBriefly()
      const here = currentPane()
      const from: BackEntry | null = here
        ? { key: here.terminalId, title: here.title, workspace: here.workspace, workspaceId: focusContext?.workspaceId ?? null, remote: null }
        : placed && (placed.remote || loggedFocusFail !== null)
          ? placed
          : null
      trail = leave(trail, from, to.key)
      placed = to
      postBack()
    }

    /** Whether the focused pane is worth reading: a jump opened a local terminal the gate can compare. */
    const needsFocus = (): boolean => config.panel.enabled && lastTarget !== null && !lastTarget.remote && lastTarget.terminalId !== null

    const enterNow = (): EnterState => enterFromGate(gateNow())

    /** A jump moved focus: read it now and once more shortly after, when Orca has drawn the pane. */
    // A plain timer, not deps.schedule: the auto jump tests count that one's timers.
    let settleTimer: ReturnType<typeof setTimeout> | null = null
    /** A jump is moving Orca: until the read `FOCUS_SETTLE_MS` later, focus on another pane reads as "checking", not "focus moved". */
    let focusSettling = false
    const settle = (): void => {
      if (settleTimer) clearTimeout(settleTimer)
      focusSettling = true
      const timer = (settleTimer = setTimeout(() => {
        void (needsFocus() ? readFocus() : Promise.resolve()).finally(() => {
          // A newer jump started its own wait.
          if (settleTimer !== timer) return
          settleTimer = null
          focusSettling = false
          postButtons()
          postEnter()
        })
      }, FOCUS_SETTLE_MS))
      ;(timer as unknown as { unref?: () => void }).unref?.()
    }
    /** Every jump names its pane here: the target, then the gate's wait for focus to follow. */
    const setTarget = (target: JumpTarget): void => {
      lastTarget = target
      settle()
      postButtons()
      postEnter()
    }
    const afterJump = (): void => {
      if (!needsFocus()) return
      void readFocus()
      settle()
    }

    /** Posts the Enter button's state to open panels when it changed (a new jump, or its terminal closed). */
    const postEnter = (): void => {
      if (!config.panel.enabled) return
      const state = enterNow()
      const sent = JSON.stringify(state)
      if (sent === postedEnter) return
      postedEnter = sent
      orca.panels.post('enter.changed', state)
    }

    /** The newest lines of a pane's terminal, or null when it has none Orca can read. */
    const readTerminal = async (target: Waiting, maxLines: number): Promise<readonly string[] | null> => {
      if (target.remote) return deps.remote.readTail(target.remote, maxLines)
      if (!target.terminalId) return null
      return (await orca.host.call('terminal.read', { terminalId: target.terminalId, maxLines })).lines
    }

    /** Notes what a paired pane's screen shows, for the check before an answer is typed there. Never throws. */
    const readAsk = async (key: string, target: Waiting): Promise<void> => {
      if (!target.remote || target.updatedAt === undefined || !deps.remote.readScreen) return
      const screen = await deps.remote.readScreen(target.remote).catch((error: unknown) => (orca.log(`preview: screen of ${key} failed (${errorText(error)})`), null))
      if (queue.has(key)) seenAsks = new Map([...seenAsks, [key, { state: target.state, updatedAt: target.updatedAt, prompt: screen ? promptLines(screen.lines) : null }]])
    }

    /** Reads each pane's terminal once per state it enters (or on refresh), then posts the rows again. */
    const readPreviews = (keys: readonly string[]): void => {
      previews = keepKeys(previews, new Set(queue.keys()))
      seenAsks = new Map([...seenAsks].filter(([key]) => queue.has(key)))
      remoteAnswered = new Set([...remoteAnswered].filter((id) => [...queue.keys()].some((key) => id.startsWith(`${key}|`))))
      keys.forEach((key) => {
        const target = queue.get(key)
        if (!target) return
        reading.add(key)
        const { lines, cleanup } = config.preview
        void readTerminal(target, previewReadLines(lines, cleanup))
          .then(
            (tail) => (tail === null ? null : toPreviewText(tail, lines, { cleanup, done: target.state === 'done' })),
            (error: unknown) => (orca.log(`preview: read ${key} failed (${errorText(error)})`), null)
          )
          .then(async (read) => {
            await readAsk(key, target)
            reading.delete(key)
            // Left the line while the read ran: nothing to show.
            if (!queue.has(key)) return
            previews = new Map([...previews, [key, read === null ? { state: target.state, text: null } : { state: target.state, ...read }]])
            postRows()
          })
      })
    }

    /**
     * Presses an approve rule's button in the pane that just asked about the call it matched. This
     * machine's panes only (`answerTarget`); logs every answer and shows it in the panel for a minute.
     */
    const autoApprove = async (terminalId: string, candidate: Candidate): Promise<void> => {
      const target = answerTarget(queue, terminalId)
      if (!target.ok) return orca.log(`rules: no auto approval for ${candidate.summary} (${target.message})`)
      const pane = queue.get(terminalId)
      const type = pane ? typeOf(pane) : null
      if (type && !type.controls.approveRules) return orca.log(`rules: no auto approval for ${candidate.summary} (session type ${type.id} has approveRules off)`)
      const blocked = sendBlocked()
      if (blocked) return orca.log(`rules: no auto approval for ${candidate.summary} (${blocked})`)
      const button = approvalButton(config.answers.buttons, candidate.rule)
      if (!button) return orca.log(`rules: no answers.buttons entry named "${candidate.rule.answer ?? 'Yes'}"; ${candidate.summary} left for you`)
      // The rule answers this call: a panel press on it now must not type a second answer.
      const { callId } = candidate
      // It is no click, so it starts no double-click guard.
      if (callId) rowAnswers = { ...noteAnswer(rowAnswers, callId, deps.now()), at: rowAnswers.at }
      try {
        const { accepted } = await orca.host.call('terminal.sendText', { terminalId, text: button.text, enter: button.enter })
        if (!accepted && callId) rowAnswers = undoAnswer(rowAnswers, callId)
        orca.log(`rules: auto-approved ${candidate.summary} in ${target.label} with "${button.label}" accepted=${accepted}`)
        if (!accepted) return
        answered = new Map([...answered, [terminalId, { kind: 'rule-approved', at: deps.now() }]])
        approved = [{ title: target.label, summary: candidate.summary, answer: button.label, at: deps.now() }, ...approved].slice(0, 20)
        addEvent(fromRuleApproval(deps.now(), target.label, candidate.summary, button.label, terminalId))
        schedule(() => postRows(), AUTO_APPROVED_SHOW_MS + 1)
      } catch (error) {
        if (callId) rowAnswers = undoAnswer(rowAnswers, callId)
        orca.log(`rules: auto approval of ${candidate.summary} failed (${errorText(error)})`)
      }
    }

    const refreshStatusBar = async (): Promise<void> => {
      pruneHolds()
      postRows()
      postStalled()
      postEnter()
      await checkNotify()
      await refreshItems(await readAutoNext(orca))
    }

    /** Sends the four status bar items (Auto, needs you, working, idle); only the ones that changed. */
    const refreshItems = async (autoOn: boolean): Promise<void> => {
      const inLine = line()
      const waiting: Queue = new Map([...inLine].filter(([, w]) => typeOf(w).controls.count))
      const { count } = summary(waiting)
      const local = [...states].map(([key, s]) => [key, { state: s.state, title: s.title ?? key, agent: s.agent ?? kinds.get(key) ?? null }, typeFor(stateFacts(key, s))] as const)
      const remote = [...remotePanes()].map(([key, s]) => [key, { state: s.state, title: s.title ?? s.paneKey, agent: s.agent ?? null }, typeFor(remoteStateFacts(s))] as const)
      const all = [...local, ...remote]
      const rest = countRest(
        all.filter(([, , t]) => t.controls.count).map(([key, s]) => [key, s] as const),
        new Set(inLine.keys())
      )
      const botTypes = effectiveCategories(config.categories).some((c) => c.enabled !== false && (c.controls?.statusItem ?? config.categoryDefaults.statusItem)) || config.categoryDefaults.statusItem
      const bots = botTypes ? all.filter(([, , t]) => t.controls.statusItem).map(([, s]) => ({ title: s.title, agent: s.agent })) : null
      const hidden = [...awake(queue, holds, deps.now()).values()].filter((w) => !typeOf(w).controls.queue && isAsking(w.state)).length
      const items = statusItems({
        counts: {
          needs: count,
          blocked: [...waiting.values()].filter((w) => w.state === 'blocked').length,
          ...rest
        },
        autoOn,
        keys: await shownKeys(orca),
        show: config.statusBar,
        bots,
        hidden
      })
      postPanes()
      for (const item of items) {
        const sent = JSON.stringify(item)
        if (sentItems.get(item.id) === sent) continue
        sentItems = new Map([...sentItems, [item.id, sent]])
        await orca.host.call('statusBar.update', item)
      }
    }

    const refreshAutoItem = (on: boolean): Promise<void> => refreshItems(on)

    /** Records a local pane's state for the working and idle counts. */
    const noteState = (key: string, state: AgentState, workspaceId: string | null, extra: Omit<PaneState, 'state' | 'workspaceId'> = {}): void => {
      states = new Map([...states, [key, mergePaneState(states.get(key), { state, workspaceId, ...extra })]])
    }

    /** Remembers a terminal's provider from a hook or `agents.list`. */
    const noteKind = (terminalId: string | undefined | null, agent: string | undefined | null): void => {
      if (!terminalId || !agent || kinds.get(terminalId) === agent) return
      kinds = new Map([...kinds, [terminalId, agent]])
    }

    /** A terminal whose provider is unknown: ask `agents.list` for its workspace, once per terminal. */
    const learnKinds = async (terminalId: string | undefined, workspaceListId: string | undefined): Promise<void> => {
      if (!terminalId || !workspaceListId || kinds.has(terminalId) || kindAsked.has(terminalId)) return
      kindAsked = new Set([...kindAsked, terminalId])
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: workspaceListId })
        noteListed(agents)
        agents.forEach((a) => noteKind(a.terminalId, a.agent))
      } catch (error) {
        orca.log(`kinds: agents.list ${workspaceListId} failed (${errorText(error)})`)
      }
    }

    const paneLists = (): PaneLists =>
      toPaneLists(new Map([...states, ...remotePanes()]), new Set(line().keys()), (id) => names.get(listIds.get(id) ?? id)?.name, hostName, (key) => kinds.get(key))

    /** Posts the working and idle panes to open panels when they changed (the HTML panel shows them). */
    const postPanes = (): void => {
      if (!config.panel.enabled) return
      const lists = paneLists()
      const sent = JSON.stringify(lists)
      if (sent === postedPanes) return
      postedPanes = sent
      orca.panels.post('panes.changed', lists)
    }

    /** Context and cache figures (src/agentstats.ts), the read in flight, when the last one started, and for which command. */
    let agentStats: AgentStatsPayload = NO_AGENT_STATS
    /** Session names by terminal id, from the last stats read; empty before the first one and after a failed one. */
    let sessionNames: ReadonlyMap<string, string> = new Map()

    /** Why this terminal's forms are always left (`autoForm.denySessions`), or null: only the stats program's session name can clear it. */
    const sessionDenied = (terminalId: string | undefined): string | null =>
      deniedSession(
        (terminalId ? sessionNames.get(terminalId) : undefined) ?? null,
        terminalId ? [queue.get(terminalId)?.title, states.get(terminalId)?.title] : [],
        config.autoForm.denySessions
      )
    let readingStats: Promise<void> | null = null
    let statsReadAt = Number.NEGATIVE_INFINITY
    let statsCommand = '[]'
    /** The source's problems as last logged, so each read does not log them again. */
    let loggedStats = ''

    /** Idle panes already alerted about in their current cache window (src/coldalert.ts). Memory only: a worker restart forgets it. */
    let coldAlerted: ReadonlySet<string> = new Set()

    /** Whether some session type wants an alert before its idle panes' caches go cold. */
    const coldAlertOn = (): boolean =>
      config.categoryDefaults.coldAlert || effectiveCategories(config.categories).some((c) => c.enabled !== false && c.controls?.coldAlert === true)

    /** After a good stats read: one notice per idle, watched pane whose cache is about to go cold. */
    const checkCold = async (): Promise<void> => {
      const now = deps.now()
      const quiet = config.notify.quietHours
      if (!coldAlertOn() || (quiet && inHours(quiet, now))) return
      const panes = Object.entries(agentStats.byKey).flatMap(([key, s]): CachedPane[] => {
        const pane = states.get(key)
        if (!pane || s.cacheExpiresAt === undefined) return []
        const facts = stateFacts(key, pane)
        return [
          {
            key,
            title: pane.title ?? key,
            ...(facts.workspace ? { place: facts.workspace } : {}),
            expiresAt: s.cacheExpiresAt,
            ...(s.cacheTtlMs !== undefined ? { ttlMs: s.cacheTtlMs } : {}),
            watched: pane.state === 'done' && typeFor(facts).controls.coldAlert
          }
        ]
      })
      const plan = planCold(panes, coldAlerted, now, config.agentStats.coldAlertMinutes * 60_000)
      coldAlerted = plan.alerted
      for (const pane of plan.due) {
        const notice = coldNotice(pane, now)
        try {
          const { delivered } = await orca.host.call('notifications.show', notice)
          orca.log(`cold: ${notice.title} delivered=${delivered}`)
        } catch (error) {
          orca.log(`cold: notice for ${pane.key} failed (${errorText(error)})`)
        }
      }
    }

    const setAgentStats = (next: AgentStatsPayload): void => {
      const changed = JSON.stringify([next.byKey, next.error]) !== JSON.stringify([agentStats.byKey, agentStats.error])
      agentStats = next
      if (changed && config.panel.enabled) orca.panels.post('agentStats.changed', agentStats)
    }

    /** Runs the stats program once. A failure keeps the last figures; nothing else in the worker waits on it. */
    const readStats = async (command: readonly string[], sent: string): Promise<void> => {
      const ran = await runStats(command, config.agentStats.timeoutSeconds * 1000)
      // The command changed while it ran: its answer is for the old one.
      if (sent !== statsCommand) return
      const parsed = ran.ok ? parseStatsText(ran.stdout) : { stats: [], problems: [ran.why] }
      const log = parsed.problems.join('; ').slice(0, 500)
      if (log !== loggedStats && log !== '') orca.log(`agentStats: ${log}`)
      loggedStats = log
      const unusable = !ran.ok || (parsed.stats.length === 0 && parsed.problems.length > 0)
      setAgentStats(unusable ? { ...agentStats, error: parsed.problems[0] ?? 'failed' } : { byKey: toByKey(parsed.stats), readAt: deps.now(), error: null })
      // Old names may belong to a session that has since left the terminal, so a failed read forgets them.
      sessionNames = unusable ? new Map() : new Map(parsed.stats.flatMap((s): [string, string][] => (s.session ? [[s.handle, s.session]] : [])))
      // Old figures may miss a turn that warmed the cache, so a failed read alerts about nothing.
      if (!unusable) await checkCold()
    }

    /** Reads the stats when a panel is in view (or a session type wants cold alerts, or auto-form needs session names) and the last read is `pollSeconds` old; one read at a time. */
    const pollStats = (): void => {
      const { command, pollSeconds } = config.agentStats
      const sent = JSON.stringify(command)
      if (sent !== statsCommand) {
        statsCommand = sent
        statsReadAt = Number.NEGATIVE_INFINITY
        loggedStats = ''
        setAgentStats(NO_AGENT_STATS)
        sessionNames = new Map()
      }
      const now = deps.now()
      const wanted = (config.panel.enabled && panelShown(seenPanels, now)) || coldAlertOn() || (judgingForms() && config.autoForm.denySessions.length > 0)
      if (command.length === 0 || readingStats || !wanted || now - statsReadAt < pollSeconds * 1000) return
      statsReadAt = now
      readingStats = readStats(command, sent)
        .catch((error: unknown) => orca.log(`agentStats: read failed (${errorText(error)})`))
        .finally(() => {
          readingStats = null
        })
    }

    const hostRows = (): HostRow[] => [...hosts].map(([id, h]) => ({ id, name: hostName(id), answeredAt: h.answeredAt, failing: h.failures > 0 }))

    /** Posts the paired hosts to open panels when one came, went, answered or failed. */
    const postHosts = (): void => {
      if (!config.panel.enabled) return
      const rows = hostRows()
      const sent = JSON.stringify(rows)
      if (sent === postedHosts) return
      postedHosts = sent
      orca.panels.post('hosts.changed', { hosts: rows })
    }

    /** Drops local panes whose terminal Orca no longer lists in `workspaceId`. */
    const keepStates = (workspaceId: string, live: ReadonlySet<string>): void => {
      states = new Map([...states].filter(([key, s]) => s.workspaceId !== workspaceId || live.has(key)))
    }

    /** Drops local panes of `workspaceId` whose agent Orca no longer lists (it ended; its terminal may still be open). */
    const dropEnded = async (workspaceId: string): Promise<void> => {
      if (![...states.values()].some((s) => s.workspaceId === workspaceId)) return
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: listIds.get(workspaceId) ?? workspaceId })
        const kept = keepListedAgents(states, workspaceId, agents, deps.now() - PRUNE_STATES_EVERY_MS)
        if (kept.size !== states.size) orca.log(`prune: ${states.size - kept.size} pane(s) in ${workspaceId} whose agent Orca no longer lists`)
        states = kept
      } catch (error) {
        orca.log(`prune: agents.list ${workspaceId} failed (${errorText(error)})`)
      }
    }

    const stopTimer = (): void => {
      cancelTimer?.()
      cancelTimer = null
      settling = false
    }

    const disarm = (reason: string): void => {
      if (armed === null) return
      orca.log(`auto: let go of ${armed.key} (${reason})`)
      stopTimer()
      armed = null
    }

    /** Agents already waiting when the worker starts: events only report changes after it loads. */
    const seedFromHost = async (): Promise<void> => {
      try {
        const includeDone = await readIncludeDone(orca)
        const { workspaces } = await orca.host.call('workspace.list', { includeStatus: true })
        const withTerminals = workspaces.filter((w) => (w.status?.terminalCount ?? 1) > 0)
        for (const w of withTerminals) {
          try {
            const { agents } = await orca.host.call('agents.list', { workspaceId: w.id })
            noteListed(agents)
            setQueue(learnAgents(seed(queue, w.id, agents, includeDone), agents))
            agents.forEach((a) => {
              noteKind(a.terminalId, a.agent)
              if (a.terminalId !== null && !states.has(a.terminalId))
                noteState(a.terminalId, a.state, w.id, { title: a.title ?? undefined, agent: a.agent ?? undefined, since: a.stateStartedAt })
            })
          } catch (error) {
            orca.log(`seed: agents.list ${w.name} failed (${errorText(error)})`)
          }
        }
        orca.log(`seed: ${withTerminals.length} workspace(s) read, queue=${queue.size}`)
        await refreshStatusBar()
      } catch (error) {
        orca.log(`seed failed (${errorText(error)}); counting from new events only`)
      }
    }

    /**
     * Drops panes whose terminal Orca no longer lists; with `resume` on, keeps the resumable ones as
     * stalled. A workspace Orca can't answer for keeps its panes. Answers whether anything was dropped.
     * `also` names workspaces to check now even when the 30 s states timer is not due.
     */
    const pruneClosed = async (also: readonly string[] = []): Promise<boolean> => {
      const was = queue
      const before = queue.size
      const statesBefore = states.size
      const inLine = new Set([...queue.values()].flatMap((w) => (w.workspaceId && w.terminalId ? [w.workspaceId] : [])))
      // Workspaces with only working or idle panes: every 30 s, for the status bar counts.
      const statesDue = deps.now() - statesPrunedAt >= PRUNE_STATES_EVERY_MS
      if (statesDue) statesPrunedAt = deps.now()
      const others = statesDue ? [...states.values()].flatMap((s) => (s.workspaceId && !inLine.has(s.workspaceId) ? [s.workspaceId] : [])) : []
      const workspaceIds = [...new Set([...inLine, ...others, ...also])]
      for (const workspaceId of workspaceIds) {
        try {
          const { terminals, truncated } = await orca.host.call('terminal.list', { workspaceId })
          if (truncated) continue
          const live = new Set(terminals.map((t) => t.id))
          keepStates(workspaceId, live)
          setQueue(keepLive(queue, workspaceId, live), 'closed')
          if (statesDue || also.includes(workspaceId)) await dropEnded(workspaceId)
        } catch (error) {
          orca.log(`prune: terminal.list ${workspaceId} failed (${errorText(error)})`)
        }
      }
      // Only working or idle panes closed: the counts changed, the line did not.
      if (queue.size === before) return states.size !== statesBefore
      const dropped = [...was].filter(([key]) => !queue.has(key)).map(([, w]) => w)
      closed = new Set([...closed, ...dropped.map(entryKey)])
      for (const pane of dropped) if (pane.terminalId) for (const [key] of ofTerminal(pendingForms, pane.terminalId)) dropForm(key, 'cancelled-pending', 'its terminal closed')
      if (config.resume.enabled) stalled = stallPruned(stalled, dropped, deps.now())
      orca.log(`pruned ${dropped.length} pane(s) whose terminal is gone; stalled=${stalled.size}`)
      return true
    }

    /** Status events carry no agent kind: ask `agents.list` once for a pane that joins the line without one. */
    const learnKind = async (terminalId: string | undefined, workspaceListId: string | undefined): Promise<void> => {
      if (!config.resume.enabled || !terminalId || !workspaceListId) return
      const pane = queue.get(terminalId)
      if (!pane || pane.agent) return
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: workspaceListId })
        noteListed(agents)
        setQueue(learnAgents(queue, agents))
      } catch (error) {
        orca.log(`resume: agents.list ${workspaceListId} failed (${errorText(error)})`)
      }
    }

    /**
     * Reads the paired hosts again, from the local runtime and from Orca's saved environments; their
     * panes leave the line when neither names them. While one source fails, hosts known before stay.
     */
    const discoverHosts = async (now: number): Promise<void> => {
      discoveredAt = now
      const saved = deps.remote.listSavedHosts()
      const sources = await Promise.allSettled([deps.remote.listHosts(), saved.then((all) => all.map((h) => h.id))])
      const namesBefore = hostNames
      // A failed read keeps the names known before.
      hostNames = await saved.then((all) => new Map(all.flatMap((h): [string, string][] => (h.name ? [[h.id, h.name]] : []))), () => namesBefore)
      const renamed = [...new Set([...namesBefore.keys(), ...hostNames.keys()])].some((id) => namesBefore.get(id) !== hostNames.get(id))
      const before = hosts
      const listed = new Set(mergeHosts(before.keys(), sources))
      const problem = sources
        .flatMap((s, i) => (s.status === 'rejected' ? [`${i === 0 ? 'list' : 'saved list'} failed (${errorText(s.reason)})`] : []))
        .join('; ')
      hosts = new Map([...listed].map((id) => [id, before.get(id) ?? { failures: 0, nextAt: 0, answeredAt: null }]))
      const changed = before.size !== hosts.size || [...listed].some((id) => !before.has(id))
      if (problem && problem !== lastHostError) orca.log(`paired hosts: ${problem}; keeping ${before.size} known host(s)`)
      if (changed || (lastHostError !== null && !problem)) orca.log(`paired hosts: ${[...listed].join(', ') || 'none'}`)
      lastHostError = problem || null
      const lost = [...remoteStates.keys()].some((id) => !listed.has(id))
      remoteStates = new Map([...remoteStates].filter(([id]) => listed.has(id)))
      setQueue(keepHosts(queue, listed), 'dropped')
      postHosts()
      if (lost || renamed) await refreshStatusBar()
    }

    /** Reads one host's agents into the line and its panes' states. */
    const pollHost = async (hostId: string, includeDone: boolean, now: number): Promise<void> => {
      const next = (poll: Omit<HostPoll, 'answeredAt'>, answeredAt: number | null = hosts.get(hostId)?.answeredAt ?? null): void => {
        if (hosts.has(hostId)) hosts = new Map([...hosts, [hostId, { ...poll, answeredAt }]])
      }
      try {
        const agents = await deps.remote.listAgents(hostId)
        if (!hosts.has(hostId)) return
        const failures = hosts.get(hostId)?.failures ?? 0
        const before = remoteStates.get(hostId)
        setQueue(replaceHost(queue, hostId, agents, includeDone))
        remoteStates = new Map([...remoteStates, [hostId, remotePaneStates(hostId, agents, before)]])
        if (armed?.hostId === hostId) {
          const pane = agents.find((a) => a.paneKey === armed?.paneKey)
          if (pane) onArmedState(pane.state)
          else disarm('its paired host no longer lists it')
        }
        if (failures > 0) orca.log(`host ${hostId} answers again after ${failures} failed poll(s)`)
        next({ failures: 0, nextAt: now + deps.pollMs }, deps.now())
      } catch (error) {
        const failed = (hosts.get(hostId)?.failures ?? 0) + 1
        if (failed === 1) orca.log(`host ${hostId} poll failed (${errorText(error)}); backing off`)
        if (failed >= DROP_AFTER_FAILURES) {
          setQueue(replaceHost(queue, hostId, [], includeDone), 'dropped')
          remoteStates = new Map([...remoteStates].filter(([id]) => id !== hostId))
        }
        next({ failures: failed, nextAt: now + backoffMs(deps.pollMs, failed) })
      }
    }

    /** What a poll of this host can change on screen: the line, and its panes. */
    const hostPicture = (hostId: string): string => JSON.stringify([lineup(queue), [...(remoteStates.get(hostId) ?? [])]])

    /** Polls one host and shows what changed; one poll per host at a time, a second caller shares it. Never rejects. */
    const refreshHost = (hostId: string, now: number): Promise<void> => {
      const running = polling.get(hostId)
      if (running) return running
      const poll = (async () => {
        const includeDone = await readIncludeDone(orca)
        const before = hostPicture(hostId)
        await pollHost(hostId, includeDone, now)
        postHosts()
        if (hostPicture(hostId) !== before) await refreshStatusBar()
      })()
        .catch((error: unknown) => orca.log(`host ${hostId} refresh failed (${errorText(error)})`))
        .finally(() => {
          polling = new Map([...polling].filter(([id]) => id !== hostId))
        })
      polling = new Map([...polling, [hostId, poll]])
      return poll
    }

    /**
     * Polls the paired hosts that are due: answered more than `pollMs` ago, or failing and past their
     * backoff. A paired host takes about half a second to answer, so a press does not poll a host the
     * timer just read; the line it picks from is at most `pollMs` old. `answering` waits only for hosts
     * whose panes are known, so a press never waits for one that is unreachable; it is still polled.
     */
    const refreshRemote = async (waitFor: 'all' | 'answering' = 'all'): Promise<void> => {
      const now = deps.now()
      if (now - discoveredAt >= DISCOVER_EVERY_MS)
        discovering ??= discoverHosts(now).finally(() => {
          discovering = null
        })
      if (discovering) await discovering
      const polls = [...hosts]
        .filter(([id, h]) => h.nextAt <= now || polling.has(id))
        .map(([id]) => ({ wait: waitFor === 'all' || remoteStates.has(id), done: refreshHost(id, now) }))
      await Promise.all(polls.filter((p) => p.wait).map((p) => p.done))
    }

    /** Host `terminal.focus`: focuses the pane inside its tab, but does not bring its workspace or tab forward. */
    const focusPane = async (terminalId: string): Promise<boolean> => {
      try {
        const { focused } = await orca.host.call('terminal.focus', { terminalId })
        orca.log(`focus ${terminalId} focused=${focused}`)
        return focused
      } catch (error) {
        orca.log(`focus ${terminalId} failed (${errorText(error)})`)
        return false
      }
    }

    const openWorkspace = async (workspaceId: string): Promise<boolean> => {
      try {
        await orca.host.call('workspace.open', { workspaceId })
        orca.log(`open workspace ${workspaceId} ok`)
        return true
      } catch (error) {
        orca.log(`open workspace ${workspaceId} failed (${errorText(error)})`)
        return false
      }
    }

    /**
     * Reveals `terminalId` again after `reRevealMs`, so a tab Orca restores on a card wake does not keep the
     * front (susan#T934). `seq` is the jump's number, taken when that jump started: skipped when a newer jump
     * started meanwhile, before or after the first reveal answered. Logs "re-reveal <id> ok|<reason>".
     */
    const scheduleReReveal = (terminalId: string, seq: number): void => {
      const ms = deps.reRevealMs ?? 0
      if (ms <= 0) return
      if (seq !== jumpSeq) {
        // A newer jump started while this reveal was in flight; leave its pending re-reveal alone.
        orca.log(`re-reveal ${terminalId} newer jump`)
        return
      }
      cancelReReveal?.()
      cancelReReveal = schedule(() => {
        cancelReReveal = null
        if (seq !== jumpSeq) {
          orca.log(`re-reveal ${terminalId} newer jump`)
          return
        }
        void deps
          .revealTab(terminalId)
          .then((revealed) => orca.log(`re-reveal ${terminalId} ${revealed.ok ? 'ok' : revealed.reason}`))
          .catch((error: unknown) => orca.log(`re-reveal ${terminalId} ${errorText(error)}`))
      }, ms)
    }

    /**
     * After `failedId` would not reveal: reveals the one other live terminal in `workspaceId` with the
     * pane's title, if exactly one exists. Answers the terminal it moved to, or null. Enter then targets
     * that terminal.
     */
    const revealSameTitle = async (workspaceId: string | null | undefined, title: string | null | undefined, failedId: string): Promise<string | null> => {
      if (!workspaceId || !title?.trim()) return null
      try {
        const { terminals } = await orca.host.call('terminal.list', { workspaceId })
        const twin = sameTitleTerminal(terminals, title, failedId)
        if (twin === null) return null
        const revealed = await deps.revealTab(twin)
        orca.log(`activate tab ${twin} (same title as ${failedId}) ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
        if (!revealed.ok) return null
        if (lastTarget?.terminalId === failedId) {
          lastTarget = { ...lastTarget, terminalId: twin }
          fallbackTerminal = { terminalId: twin, workspaceId }
          postEnter()
        }
        return twin
      } catch (error) {
        orca.log(`same title: terminal.list ${workspaceId} failed (${errorText(error)})`)
        return null
      }
    }

    /**
     * 1. Activate the pane's tab (workspace, tab, pane) through Orca's runtime.
     * 1b. Else, when its terminal will not reveal, the one live terminal with its title in its workspace.
     * 2. Else open its workspace, then focus the pane: right workspace, but Orca keeps that
     *    workspace's last tab on screen.
     * 3. Else focus the pane alone, or say what is missing.
     */
    const jump = async (target: Waiting, seq: number): Promise<string> => {
      const label = target.title ?? target.paneKey
      if (target.remote) {
        // A paired host's pane: only the desktop's runtime reveal can show it; host calls see this machine only.
        const revealed = await deps.remote.reveal(target.remote)
        orca.log(`activate tab ${entryKey(target)} ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
        return revealed.ok
          ? `Jumped to ${label} (${target.state})`
          : `${label} (${target.state}) is on a paired host and Orca did not move to it (${revealed.reason})`
      }
      if (target.terminalId) {
        const revealed = await deps.revealTab(target.terminalId)
        orca.log(`activate tab ${target.terminalId} ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
        if (revealed.ok) {
          scheduleReReveal(target.terminalId, seq)
          return `Jumped to ${label} (${target.state})`
        }
        const twin = await revealSameTitle(target.workspaceId, target.title, target.terminalId)
        if (twin !== null) {
          scheduleReReveal(twin, seq)
          return `Jumped to ${label} (${target.state}) in its live terminal`
        }
      }
      const opened = target.workspaceId ? await openWorkspace(target.workspaceId) : false
      const focused = target.terminalId ? await focusPane(target.terminalId) : false
      if (opened && focused) return `Opened the workspace for ${label} (${target.state}) and focused its pane; its tab may not be in front`
      if (opened) return `Opened the workspace for ${label} (${target.state}); pane focus was not available`
      if (focused) return `Focused ${label} (${target.state}), but Orca may still show another workspace`
      return `${label} needs you, but Orca did not tie it to a workspace or terminal`
    }

    /** Shared by the command and the auto jump: drop stale entries, read paired hosts (briefly), refresh the badge. */
    const prepareQueue = async (): Promise<void> => {
      setQueue(keepCounted(queue, await readIncludeDone(orca)), 'dropped')
      await pruneClosed()
      await Promise.race([refreshRemote('answering'), new Promise((resolve) => setTimeout(resolve, PRESS_WAIT_MS))])
      await refreshStatusBar()
    }

    /** One jump log line, and its event in the live feed. */
    const writeJump = (record: Parameters<JumpLog['append']>[0]): void => {
      const error = jumpLog.append(record)
      if (error) orca.log(`jump log: write failed (${error})`)
      addEvent(fromJumpLog(record))
    }
    /** One jump log line for a panel action that has no jump or toggle line; its name only. */
    const noteAction = (name: PanelActionName): void => writeJump({ ts: deps.now(), event: 'action', name })
    /** How long a pane in line has waited, and its session type, for a jump log line. */
    const waitedFacts = (w: Waiting | undefined): { waitedMs?: number; sessionType?: string } =>
      w ? { waitedMs: Math.max(0, deps.now() - w.since), sessionType: typeOf(w).id } : {}

    /** Jumps, then arms the new pane when auto jump is on. Every jump names its source in the log and the jump log. */
    const jumpTo = async (target: Waiting, source: JumpSource): Promise<string> => {
      const key = entryKey(target)
      const from = lastKey
      const seq = ++jumpSeq
      orca.log(`jump: ${source} ${from ?? '-'} -> ${key}`)
      writeJump({ ts: deps.now(), source, event: 'jump', from, to: key, title: target.title ?? target.paneKey, state: target.state, ...waitedFacts(target), queue: line().size })
      lastKey = key
      setTarget({ terminalId: target.remote ? null : (target.terminalId ?? null), title: target.title ?? target.paneKey, remote: Boolean(target.remote), ...(source === 'auto' ? { auto: true } : {}) })
      lastJumpAt = deps.now()
      if (source === 'auto') lastAuto = { at: lastJumpAt, source, key, label: target.title ?? target.paneKey }
      stopTimer()
      // Let go of the old pane before the await: an auto jump already reading the line checks `armed` and must see it moved (T236).
      armed = null
      armed = (await readAutoNext(orca)) ? arm(target, key, lastJumpAt) : null
      await noteOrigin({
        key: target.remote ? key : (target.terminalId ?? key),
        title: target.title ?? target.paneKey,
        workspace: '',
        workspaceId: target.workspaceId ?? null,
        remote: target.remote ?? null
      })
      const message = await jump(target, seq)
      orca.log(`${message} via ${source}`)
      afterJump()
      return message
    }

    const startTimer = (owner: Armed, ms: number): void => {
      stopTimer()
      cancelTimer = schedule(() => {
        cancelTimer = null
        settling = false
        // A newer jump or a let-go since the timer started: this one no longer counts.
        if (armed !== owner) return
        void fire(owner).catch((error: unknown) => orca.log(`auto: jump failed (${errorText(error)})`))
      }, ms)
    }

    /** The armed pane's new state, from an event (this machine) or a poll (paired host). */
    const onArmedState = (state: AgentState): void => {
      if (armed === null) return
      const { staleMs, debounceMs } = timing()
      if (isStale(armed, deps.now(), staleMs)) return disarm(`no answer for ${Math.round(staleMs / 60_000)} min`)
      const next = step(armed, state)
      // It already worked long enough and only the next pane is too fresh: a finished turn does not call the jump off.
      if (next.kind === 'cancel' && settling && state === 'done') return
      if (next.kind === 'cancel') {
        if (cancelTimer) orca.log(`auto: ${armed.key} went ${state} before ${debounceMs} ms; no jump`)
        stopTimer()
        armed = { ...armed, priorState: next.priorState }
      } else if (next.kind === 'start' && cancelTimer === null) {
        orca.log(`auto: ${armed.key} started working; jumping in ${debounceMs} ms if it keeps working`)
        startTimer(armed, debounceMs)
      }
    }

    const fire = async (owner: Armed): Promise<void> => {
      const on = await readAutoNext(orca)
      if (armed !== owner) return
      const decision = decideFire({ on, armed: owner, now: deps.now(), lastJumpAt, timing: timing() })
      if (decision.kind === 'skip') return disarm(decision.reason)
      if (decision.kind === 'wait') {
        orca.log(`auto: cooldown, jumping in ${decision.ms} ms`)
        return startTimer(owner, decision.ms)
      }
      await prepareQueue()
      if (armed !== owner) return
      const others: Queue = new Map([...line()].filter(([k, w]) => k !== owner.key && typeOf(w).controls.autoJump))
      const ready = settled(others, deps.now())
      if (ready.kind === 'wait') {
        orca.log(`auto: everyone else just started waiting; checking again in ${ready.ms} ms`)
        startTimer(owner, ready.ms)
        settling = true
        return
      }
      const target = pickNext(ready.from, null, holds.pinned, priorityOf, placeNow())
      if (!target) {
        disarm('no one else is waiting')
        return
      }
      orca.log(`auto: jump from ${owner.key} to ${entryKey(target)}`)
      await jumpTo(target, 'auto')
      await refreshAutoItem(true)
    }

    const setAutoNext = async (on: boolean): Promise<void> => {
      if (!on) disarm('auto jump turned off')
      await refreshAutoItem(on)
    }

    orca.events.on('agent.status.changed', async (event) => {
      if (event.workspaceListId) {
        const listId = event.workspaceListId
        const learned = [event.terminalId, event.workspaceId].filter((k): k is string => Boolean(k) && listIds.get(k as string) !== listId)
        if (learned.length > 0) listIds = new Map([...listIds, ...learned.map((k): [string, string] => [k, listId])])
      }
      // A pane that leaves the line for working got its answer: its pending call is no longer waiting.
      // Only that switch counts; a working event while it was not in line may come right after `agent.tool.before`.
      const wasInLine = event.terminalId !== undefined && queue.has(event.terminalId)
      setQueue(applyEvent(queue, event, await readIncludeDone(orca)))
      noteState(event.terminalId ?? event.paneKey, effectiveState(event).state, event.workspaceId ?? null, { title: event.title, since: effectiveState(event).since })
      // The provider feeds the Working hover and the rows' marks: learn it on the side, then refresh both.
      if (event.terminalId && !kinds.has(event.terminalId) && !kindAsked.has(event.terminalId)) {
        void learnKinds(event.terminalId, event.workspaceListId)
          .then(async () => {
            if (!kinds.has(event.terminalId ?? '')) return
            postRows()
            await refreshItems(await readAutoNext(orca))
          })
          .catch((error: unknown) => orca.log(`kinds: refresh failed (${errorText(error)})`))
      }
      if (wasInLine && event.terminalId && effectiveState(event).state === 'working') pending = forgetTerminal(pending, event.terminalId)
      if (event.terminalId && (effectiveState(event).state === 'done' || (wasInLine && effectiveState(event).state === 'working'))) openCalls = forgetTerminal(openCalls, event.terminalId)
      if (event.terminalId) formStateChanged(event.terminalId, effectiveState(event).state)
      // Status events come from this machine's agents only; paired hosts are polled.
      const candidate = event.terminalId ? candidates.get(event.terminalId) : undefined
      if (config.rules.enabled && event.terminalId && approveDue(candidate, effectiveState(event).state, deps.now())) {
        // Once per call: forgotten before typing, so a second blocked event does not answer again.
        candidates = forgetTerminal(candidates, event.terminalId)
        await autoApprove(event.terminalId, candidate)
      }
      // The session runs again somewhere: it is no longer stalled.
      if (event.sessionId) stalled = dropSession(stalled, event.sessionId)
      await learnKind(event.terminalId, event.workspaceListId)
      orca.log(
        `status ${event.state} main=${event.mainAgent?.state ?? '-'} -> ${effectiveState(event).state} pane=${event.paneKey} terminal=${event.terminalId ?? '-'} queue=${queue.size}`
      )
      if (armed && isArmedLocal(armed, event)) onArmedState(effectiveState(event).state)
      await refreshStatusBar()
    })

    orca.events.on('workspace.removed', async ({ workspaceId, workspaceListId }) => {
      closed = new Set([...closed, ...[...queue].filter(([, w]) => w.workspaceId === workspaceId).map(([key]) => key)])
      for (const w of [...queue.values()].filter((w) => w.workspaceId === workspaceId && w.terminalId)) for (const [formKey] of ofTerminal(pendingForms, w.terminalId as string)) dropForm(formKey, 'cancelled-pending', 'its workspace was removed')
      setQueue(dropWorkspace(queue, workspaceId), 'closed')
      states = new Map([...states].filter(([, s]) => s.workspaceId !== workspaceId))
      if (fallbackTerminal?.workspaceId === workspaceId) fallbackTerminal = null
      trail = trail.filter((entry) => entry.workspaceId === null || (entry.workspaceId !== workspaceId && entry.workspaceId !== workspaceListId))
      postBack()
      if (armed?.workspaceId === (workspaceListId ?? workspaceId)) disarm('its workspace was removed')
      await refreshNames()
      await refreshStatusBar()
    })

    orca.events.on('workspace.created', () => refreshNames())

    orca.events.on('workspace.changed', ({ context }) => {
      focusedWorkspace = context?.workspaceId ?? null
      focusContext = context
      // Orca may hand a new subscriber the context at once: read after activation has set everything up.
      if (needsFocus()) queueMicrotask(() => void readFocus())
      // A rename or a new branch shows up here.
      void refreshNames()
      if (armed === null) return
      const focus = onFocus(armed, {
        workspaceId: context?.workspaceId ?? null,
        terminalIds: context?.terminals.map((t) => t.id) ?? []
      })
      if (focus.kind === 'learn') armed = { ...armed, workspaceId: focus.workspaceId }
      else if (focus.kind === 'disarm') disarm(focus.reason)
    })

    const runNext = async (source: JumpSource): Promise<string> => {
      const pressedAt = deps.now()
      if (lastPress && isDuplicatePress(lastPress, pressedAt, deps.duplicatePressMs ?? config.jump.duplicatePressMs)) {
        const afterMs = pressedAt - lastPress.at
        orca.log(`next: duplicate press ignored (${source}, ${afterMs} ms after ${lastPress.source})`)
        writeJump({ ts: pressedAt, source, event: 'duplicate', from: lastKey, to: null, queue: line().size, afterMs, previous: lastPress.source })
        return `Second press within ${afterMs} ms ignored`
      }
      lastPress = { at: pressedAt, source }
      /** An auto jump that landed just before this press, or while it read the line, already showed who is next. */
      const racedAuto = (): string | null => {
        if (!lastAuto || !pressRacedAuto(lastAuto, pressedAt)) return null
        const afterMs = pressedAt - lastAuto.at
        orca.log(`next: press ignored (${source}, ${afterMs} ms after the ${lastAuto.source} jump to ${lastAuto.key})`)
        writeJump({ ts: pressedAt, source, event: 'duplicate', from: lastKey, to: null, queue: line().size, afterMs, previous: lastAuto.source })
        return `Auto jump just moved to ${lastAuto.label}; press ignored`
      }
      const before = racedAuto()
      if (before) return before
      await prepareQueue()
      const during = racedAuto()
      if (during) return during
      const now = Date.now()
      orca.log(
        `queue: ${ordered(line(), holds.pinned, priorityOf, placeNow()).map((w) => `${w.title ?? w.paneKey}=${w.state}/${Math.round((now - w.since) / 1000)}s`).join(', ') || 'empty'}`
      )
      const target = pickNext(line(), lastKey, holds.pinned, priorityOf, placeNow())
      if (!target) return 'No agent needs you right now'
      return jumpTo(target, source)
    }

    /** Moves Orca to a pane Back remembers: 'front', 'near' (its tab may not be in front), or null when it is gone or out of reach. */
    const returnTo = async (entry: BackEntry): Promise<'front' | 'near' | null> => {
      const revealed = entry.remote ? await deps.remote.reveal(entry.remote) : await deps.revealTab(entry.key)
      orca.log(`back: activate tab ${entry.key} ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
      if (revealed.ok) return 'front'
      if (entry.remote || !entry.workspaceId) return null
      const workspaceId = listIds.get(entry.workspaceId) ?? entry.workspaceId
      try {
        // Checked first, so a closed pane does not open its workspace.
        const { terminals } = await orca.host.call('terminal.list', { workspaceId })
        if (!terminals.some((t) => t.id === entry.key)) return null
      } catch (error) {
        orca.log(`back: terminal.list ${workspaceId} failed (${errorText(error)})`)
        return null
      }
      const opened = await openWorkspace(workspaceId)
      return (await focusPane(entry.key)) || opened ? 'near' : null
    }

    /**
     * Returns to the pane the last jump left; again steps back through earlier ones, past any that
     * closed. Only moves focus: nothing is typed. Lets go of auto jump, so nothing pulls you away again.
     */
    const runBack = async (source: JumpSource): Promise<string> => {
      const pressedAt = deps.now()
      if (isDuplicatePress(lastBack, pressedAt, deps.duplicatePressMs ?? config.jump.duplicatePressMs)) {
        orca.log(`back: duplicate press ignored (${source})`)
        return 'Back to the pane you just asked for'
      }
      lastBack = { at: pressedAt, source }
      const seq = ++jumpSeq
      cancelReReveal?.()
      cancelReReveal = null
      disarm('you went back')
      lastJumpAt = pressedAt
      await readFocusBriefly()
      const current = currentPane()?.terminalId ?? null
      for (let step = stepBack(trail, current); step; step = stepBack(trail, current)) {
        const { entry, rest } = step
        trail = rest
        const moved = await returnTo(entry)
        if (seq !== jumpSeq) return `A newer jump came before ${entry.title}`
        if (moved === null) {
          orca.log(`back: skipped ${entry.title}; its pane is gone or out of reach`)
          continue
        }
        writeJump({ ts: pressedAt, source, event: 'back', from: lastKey, to: entry.key, title: entry.title, ...waitedFacts(queue.get(entry.key)), queue: line().size })
        lastKey = entry.key
        placed = entry
        // Orca reports no agent status for a plain terminal, so Enter needs it named here.
        if (!entry.remote && !terminalLive(entry.key) && entry.workspaceId) fallbackTerminal = { terminalId: entry.key, workspaceId: entry.workspaceId }
        setTarget({ terminalId: entry.remote ? null : entry.key, title: entry.title, remote: entry.remote !== null })
        postBack()
        afterJump()
        const message = moved === 'front' ? `Back to ${entry.title}` : `Moved toward ${entry.title}; its tab may not be in front`
        orca.log(`${message} via ${source}`)
        return message
      }
      postBack()
      return 'Nothing to go back to'
    }

    const hold = (key: string, action: HoldAction): { ok: boolean; message: string } => {
      const w = queue.get(key)
      if (!w) return { ok: false, message: 'That agent no longer needs you' }
      const label = w.title ?? w.paneKey
      const snoozing = action === 'snooze' || action === 'unsnooze'
      if (snoozing && !config.snooze.enabled) return { ok: false, message: 'Snooze is turned off (snooze.enabled in config.json)' }
      if (!snoozing && !config.pin.enabled) return { ok: false, message: 'Pin is turned off (pin.enabled in config.json)' }
      const minutes = config.snooze.minutes
      const [next, message] = {
        snooze: () => [snooze(holds, queue, key, deps.now(), minutes), `Snoozed ${label} for ${minutes} min`] as const,
        unsnooze: () => [unsnooze(holds, key), `${label} is back in line`] as const,
        pin: () => [pin(holds, queue, key), `Pinned ${label} to the front of the line`] as const,
        unpin: () => [unpin(holds, key), `Unpinned ${label}`] as const
      }[action]()
      holds = next
      return { ok: true, message }
    }

    /** Logs a toggle and writes it to the jump log. Called before the setting is written, so the change it causes reads as the plugin's own. */
    const noteToggle = (feature: ToggleRecord['feature'], on: boolean, source: ToggleSource): void => {
      seenToggles = { ...seenToggles, [feature]: on }
      orca.log(`${TOGGLE_LOG_NAME[feature]}: turned ${on ? 'on' : 'off'} (${TOGGLE_SOURCE_TEXT[source]})`)
      writeJump({ ts: deps.now(), event: 'toggle', feature, on, source })
    }

    /** A setting read at start or after a change: a value the plugin did not set itself came from Orca Settings. */
    const seeToggle = (feature: ToggleRecord['feature'], on: boolean): void => {
      const seen = seenToggles[feature]
      if (seen === null) seenToggles = { ...seenToggles, [feature]: on }
      else if (seen !== on) noteToggle(feature, on, 'settings')
    }

    /** Auto jump as last read from the setting; null before the first read. Only an on-to-off change runs the kill switch. */
    let autoWasOn: boolean | null = null

    /**
     * The kill switch: auto jump turning off, from anywhere (key, palette, status bar, panel, Orca
     * Settings), also turns auto-form off. Turning auto jump back on leaves it off.
     */
    const seeAutoNext = async (on: boolean): Promise<void> => {
      const was = autoWasOn
      autoWasOn = on
      if (was !== true || on) return
      if (await readAutoForm(orca)) {
        noteToggle('auto-form', false, 'auto-off')
        await orca.settings.set('autoForm', false)
        await setAutoForm(false)
      }
    }

    const runToggleAuto = async (source: ToggleSource): Promise<string> => {
      const on = !(await readAutoNext(orca))
      noteToggle('auto-jump', on, source)
      await orca.settings.set('autoNext', on)
      await setAutoNext(on)
      await seeAutoNext(on)
      return on ? 'Auto jump on: after you answer the agent in front of you, Orca moves to the next one' : 'Auto jump off'
    }

    /**
     * The keys run their own commands so the `shortcuts` setting can switch them off while the
     * palette and status bar keep working. A command handler can't tell a key press from a palette
     * pick, and a plugin can't change its keybindings at runtime, so Orca still takes the key.
     */
    const keyOnly =
      (id: string, run: () => Promise<string>) =>
      async (): Promise<string | undefined> => {
        if (await readShortcuts(orca)) return run()
        orca.log(`${id}: shortcuts are off; key ignored`)
        return undefined
      }

    /**
     * Reads `config.json` (writing the defaults when it is missing), logs what is wrong with it,
     * then redraws what the config controls. A file that can't be read keeps the last good config.
     */
    const loadConfig = (): void => {
      try {
        const text = configFiles.read()
        if (text === null) {
          configFiles.write(defaultConfigText())
          orca.log('config: wrote the defaults')
        }
        const { config: next, problems } = parseConfigText(text ?? defaultConfigText())
        if (problems.length > 0) orca.log(`config: ${problems.length} problem(s), defaults kept for those: ${problems.join('; ')}`)
        if (next.panel.enabled && !config.panel.enabled) {
          posted = ''
          postedStalled = ''
        }
        if (!next.resume.enabled) stalled = new Map()
        if (!next.pendingTool.enabled) pending = new Map()
        if (!next.pendingTool.enabled) openCalls = new Map()
        if (!next.rules.enabled) candidates = new Map()
        if (!next.feed.enabled) feed = EMPTY_FEED
        else feed = { ...feed, history: feed.history.slice(0, next.feed.historySize) }
        if (next.panel.enabled && !config.panel.enabled) postedFeed = ''
        // Another line count or cleanup, or previews back on: read every pane again.
        const { lines, cleanup, enabled } = next.preview
        if (lines !== config.preview.lines || cleanup !== config.preview.cleanup || (enabled && !config.preview.enabled)) previews = new Map()
        config = next
        holds = {
          snoozed: config.snooze.enabled ? holds.snoozed : new Map(),
          pinned: config.pin.enabled ? holds.pinned : new Set()
        }
      } catch (error) {
        orca.log(`config: read failed (${errorText(error)}); keeping the last config`)
      }
    }

    /** Numbers an event, keeps it in the ring and tells open panels (`events.added`). */
    function addEvent(draft: EventDraft | null): void {
      if (draft === null) return
      eventSeq += 1
      const event: PanelEvent = { ...draft, id: eventSeq }
      events = pushEvent(events, event)
      if (config.panel.enabled) orca.panels.post('events.added', { event })
    }

    /** The Decisions tab's lines: the log's tail, newest first (src/decisions.ts). */
    const decisionsPayload = (limit: number = DECISIONS_LIMIT): DecisionsPayload => ({
      enabled: config.autoForm.log.enabled,
      path: config.autoForm.log.path,
      entries: readDecisions(formLog.read, config.autoForm.log.path, limit)
    })

    const postDecisions = (): void => {
      if (config.panel.enabled) orca.panels.post('decisions.changed', decisionsPayload())
    }

    const applyConfig = async (): Promise<void> => {
      pollStats()
      orca.panels.post('config.changed', config)
      // The log may have moved or turned off.
      postDecisions()
      // A dry run just turned on judges the next form by its workspace's name.
      if (config.autoForm.dryRun && names.size === 0) void refreshNames()
      // Buttons added (or changed): the panels need the grid's state too.
      postedButtons = ''
      if (needsFocus()) void readFocus()
      else postButtons()
      await refreshAutoItem(await readAutoNext(orca))
      await refreshStatusBar()
    }

    orca.panels.handle('config.get', () => config)
    orca.panels.handle('permissions.get', async () => permissionsView(config, await orca.settings.get()))
    orca.panels.handle('keys.get', async () => ({ keys: await shownKeys(orca) }))
    orca.panels.handle('feed.get', () => {
      if (config.panel.enabled && config.feed.enabled) stepAndPostFeed(panelLine())
      return feed
    })
    orca.panels.handle('queue.get', () => {
      pruneHolds()
      return panelLine()
    })
    orca.panels.handle('preview.refresh', ({ key }) => {
      noteAction('refresh-preview')
      if (!config.preview.enabled || !queue.has(key) || reading.has(key)) return { ok: false }
      readPreviews([key])
      return { ok: true }
    })
    orca.panels.handle('queue.hold', async ({ key, action }) => {
      noteAction(action)
      const answer = hold(key, action)
      if (answer.ok) orca.log(`hold: ${answer.message}`)
      await refreshStatusBar()
      return answer
    })
    orca.panels.handle('config.set', async ({ patch }) => {
      noteAction('settings')
      const result = patchConfigText(configFiles.read(), patch)
      if (!result.ok) {
        orca.log(result.message)
        return result
      }
      configFiles.write(result.text)
      orca.log(`config: set ${JSON.stringify(patch)}`)
      // The watcher reloads it too; applying now answers with the config in use.
      loadConfig()
      await applyConfig()
      return { ok: true as const, config }
    })
    orca.panels.handle('config.unset', async ({ path }) => {
      noteAction('settings')
      const result = unsetConfigText(configFiles.read(), path)
      if (!result.ok) {
        orca.log(result.message)
        return result
      }
      configFiles.write(result.text)
      orca.log(`config: unset ${path.join('.')}`)
      loadConfig()
      await applyConfig()
      return { ok: true as const, config }
    })
    /**
     * Types a panel answer into a paired host's pane. The host is asked again at the press: same state and
     * stamp as the panel showed, the pane's terminal looked up now, and the same prompt on its screen. One send
     * per wait, never retried, since a send that failed may still have landed.
     */
    const answerRemote = async (key: string, target: Waiting, text: string, enter: boolean, as: PanelAnswerKind | undefined): Promise<{ ok: boolean; message: string }> => {
      const label = target.title ?? target.paneKey
      const pane = target.remote
      const seen = seenAsks.get(key)
      const refuse = (why: string): { ok: false; message: string } => {
        orca.log(`answer: ${key} refused (${why})`)
        if (config.preview.enabled && queue.has(key) && !reading.has(key)) readPreviews([key])
        return { ok: false, message: `Not sent to ${label}: ${why}. Jump to it, or try again once the panel shows its prompt.` }
      }
      const environment = pane ? environmentOf(pane.hostId) : null
      if (!pane || environment === null || !deps.remote.readScreen) return { ok: false, message: `${label} is on a paired host; jump to it to answer` }
      if (!seen || !answerable(key)) return refuse(seen && remoteAnswered.has(askId(key, seen)) ? 'it already got an answer for this wait' : 'the panel has not read its prompt')
      if (answering.has(key)) return { ok: false, message: `An answer to ${label} is already on its way` }
      answering.add(key)
      try {
        const changed = askChanged(seen, target.paneKey, await deps.remote.listAgents(pane.hostId))
        if (changed) return refuse(changed)
        const gate = screenGate(seen, await deps.remote.readScreen(pane))
        if (!gate.ok) return refuse(gate.why)
        // The reads took a moment: the switches, the line and the shown prompt must still stand.
        const blocked = sendBlocked()
        if (blocked) return { ok: false, message: blocked }
        if (seenAsks.get(key) !== seen || !answerable(key)) return refuse('it changed since the panel read it')
        remoteAnswered = new Set([...remoteAnswered, askId(key, seen)])
        const sent = await orcaCli(gate.handle, text, enter, environment)
        orca.log(`answer: ${key} ${gate.handle} ${text.length} char(s)${enter ? ' + Enter' : ''} ${sent.ok ? 'sent' : `failed (${sent.error})`}`)
        postRows()
        if (!sent.ok) return { ok: false, message: `The answer to ${label} may not have arrived (${sent.error}). Jump to it to check.` }
        if (as) answered = new Map([...answered, [key, { kind: as, at: deps.now() }]])
        return { ok: true, message: `Answered ${label} on ${hostName(pane.hostId)}` }
      } catch (error) {
        return refuse(`its host did not answer (${errorText(error)})`)
      } finally {
        answering.delete(key)
      }
    }

    const refusePress = (terminalId: string, label: string, why: string): { ok: false; message: string } => {
      orca.log(`answer: ${terminalId} refused (${why})`)
      return { ok: false, message: `Not answered, ${label}: ${why}` }
    }

    // The pane stays in line: it leaves by itself when its agent goes working, as after a typed answer.
    orca.panels.handle('queue.answer', async ({ key, text, enter, as, callId }) => {
      noteAction(answerAction(as))
      if (as && !config.feed.enabled) return { ok: false, message: 'The feed is turned off (feed.enabled in config.json)' }
      if (!as && !config.answers.enabled) return { ok: false, message: 'Answers are turned off (answers.enabled in config.json)' }
      const far = queue.get(key)
      const blocked = sendBlocked()
      if (far?.remote) return blocked ? { ok: false, message: blocked } : answerRemote(key, far, text, enter, as)
      const target = answerTarget(queue, key)
      if (!target.ok) return target
      if (blocked) return { ok: false, message: blocked }
      if (callId !== undefined) {
        const why = pressRefused(offerFor(key), { kind: 'approve', callId }, rowAnswers, deps.now())
        if (why) return refusePress(target.terminalId, target.label, why)
        rowAnswers = noteAnswer(rowAnswers, callId, deps.now())
      }
      // Works in any workspace: the host call types into the focused one only, the orca CLI into the rest.
      // Noted before the send: the agent may go working before a CLI send returns.
      const before = answered.get(key)
      if (as) answered = new Map([...answered, [key, { kind: as, at: deps.now() }]])
      const failed = await typeInto(target.terminalId, text, enter, 'answer', () => callId === undefined || offerFor(key)?.callId === callId)
      orca.log(`answer: ${target.terminalId} ${text.length} char(s)${enter ? ' + Enter' : ''} ${failed ? `failed (${failed})` : 'sent'}`)
      if (failed) {
        if (callId !== undefined) rowAnswers = undoAnswer(rowAnswers, callId)
        if (as) answered = before ? new Map([...answered, [key, before]]) : new Map([...answered].filter(([k]) => k !== key))
        return { ok: false, message: `Could not type into ${target.label} (${failed})` }
      }
      return { ok: true, message: `Answered ${target.label}` }
    })
    // Take recommended on a form's closed row: a person's click, so auto-form's switch, scope and budget do not apply.
    orca.panels.handle('queue.take', async ({ key, callId }) => {
      noteAction('take')
      if (!config.answers.enabled) return { ok: false, message: 'Answers are turned off (answers.enabled in config.json)' }
      const target = answerTarget(queue, key)
      if (!target.ok) return target
      const blocked = sendBlocked()
      if (blocked) return { ok: false, message: blocked }
      const { terminalId, label } = target
      const offer = offerFor(key)
      const why = pressRefused(offer, { kind: 'take', callId }, rowAnswers, deps.now())
      const form = parseForm(openCalls.get(terminalId)?.[0]?.input)
      if (why || offer?.kind !== 'take' || !form.ok) return refusePress(terminalId, label, why ?? 'the form could not be read')
      rowAnswers = noteAnswer(rowAnswers, callId, deps.now())
      const formKey = pendingKey(terminalId, callId)
      // Auto-form may be waiting out its delay on the same form: the click takes over.
      dropForm(formKey, 'cancelled-pending', 'Take recommended was clicked in the panel')
      pendingForms = new Map([
        ...pendingForms,
        [formKey, { terminalId, callId, agent: 'claude', workspace: null, title: label, questions: form.questions, answers: offer.picks, at: deps.now(), phase: 'waiting', by: 'you' }]
      ])
      answered = new Map([...answered, [key, { kind: 'replied', at: deps.now() }]])
      const failed = await cancelForm(formKey)
      postRows()
      if (failed === null) return { ok: true, message: `Took the recommended options in ${label}` }
      rowAnswers = undoAnswer(rowAnswers, callId)
      answered = new Map([...answered].filter(([k]) => k !== key))
      return refusePress(terminalId, label, failed)
    })
    orca.panels.handle('queue.next', async () => ({ message: await runNext('panel-next') }))
    orca.panels.handle('back.get', () => {
      const state = backNow()
      postedBack = JSON.stringify(state)
      return state
    })
    orca.panels.handle('back.go', async () => ({ message: await runBack('panel-back') }))
    orca.panels.handle('queue.jump', async ({ key }) => {
      await prepareQueue()
      const target = queue.get(key)
      return { message: target ? await jumpTo(target, 'panel-jump') : 'That agent no longer needs you' }
    })
    orca.panels.handle('decisions.get', (input) => decisionsPayload(decisionsLimit(input?.limit)))
    orca.panels.handle('events.get', () => ({ events }))
    orca.panels.handle('update.get', () => update)
    orca.panels.handle('update.check', () => checkUpdate())
    orca.panels.handle('update.apply', () => {
      noteAction('update')
      return applyUpdate()
    })
    orca.panels.handle('update.reload', () => {
      noteAction('update')
      return updateAndReload()
    })
    orca.panels.handle('panel.visible', ({ visible }, { panel }) => {
      seenPanels = reportVisible(seenPanels, panel.id, visible, deps.now())
      pollStats()
      return { ok: true as const }
    })
    orca.panels.handle('panes.get', () => paneLists())
    orca.panels.handle('agentStats.get', () => agentStats)
    orca.panels.handle('hosts.get', () => ({ hosts: hostRows() }))
    orca.panels.handle('categories.preview', ({ categories, categoryDefaults }) => {
      // Checked as config.json would be, so the list shows what a Save would really do.
      const draft = parseConfig({ categories, categoryDefaults }).config
      const inLine = [...queue].map(([key, w]): KnownPane => ({ key, title: w.title ?? key, facts: factsOf(w) }))
      const seen = new Set(queue.keys())
      const local = [...states].filter(([key]) => !seen.has(key)).map(([key, s]): KnownPane => ({ key, title: s.title ?? key, facts: stateFacts(key, s) }))
      const remote = [...remotePanes()].filter(([key]) => !seen.has(key)).map(([key, s]): KnownPane => ({ key, title: s.title ?? s.paneKey, facts: remoteStateFacts(s) }))
      const panes = landings([...inLine, ...local, ...remote], { rows: draft.categories, defaults: draft.categoryDefaults }, { rows: config.categories, defaults: config.categoryDefaults })
      return { panes }
    })
    const gone = { message: 'That agent is no longer working or idle' }

    /**
     * A working or idle pane on a paired host: asks that host again, then reveals the pane if it is
     * still listed. Host calls see this machine only, so a failure is said and nothing else is tried.
     */
    const jumpRemotePane = async (key: string, listed: RemotePaneState): Promise<{ message: string }> => {
      // Counted at the press: of two presses, the later one wins even when its host answers first.
      const seq = ++jumpSeq
      await refreshHost(listed.hostId, deps.now())
      const label = listed.title ?? listed.paneKey
      if (seq !== jumpSeq) return { message: `A newer jump came before ${label}` }
      const poll = hosts.get(listed.hostId)
      if (!poll) return gone
      if (poll.failures > 0) return { message: `Could not check ${label}: its paired host did not answer` }
      const pane = remotePanes().get(key)
      if (!pane || (pane.state !== 'working' && pane.state !== 'done')) return gone
      const title = pane.title ?? pane.paneKey
      if (!pane.remote) return { message: `${title} is on a paired host that named no workspace for it` }
      disarm('you jumped to another pane')
      lastJumpAt = deps.now()
      orca.log(`jump: panel-pane ${lastKey ?? '-'} -> ${key}`)
      addEvent(fromPaneJump(deps.now(), title, key))
      setTarget({ terminalId: null, title, remote: true })
      await noteOrigin({ key, title, workspace: '', workspaceId: null, remote: pane.remote })
      const revealed = await deps.remote.reveal(pane.remote)
      orca.log(`activate tab ${key} ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
      afterJump()
      if (!revealed.ok) return { message: `${title} is on a paired host and Orca did not move to it (${revealed.reason})` }
      orca.log(`Jumped to ${title} via panel-pane`)
      return { message: `Jumped to ${title}` }
    }

    orca.panels.handle('panes.jump', async ({ key }) => {
      noteAction('pane-jump')
      const far = remotePanes().get(key)
      if (far) return jumpRemotePane(key, far)
      const listed = states.get(key)
      if (!listed || (listed.state !== 'working' && listed.state !== 'done')) return gone
      // As queue.jump does: drop closed terminals first (this pane's workspace even when the states
      // timer is not due), so a closed pane is never revealed.
      if (await pruneClosed(listed.workspaceId ? [listed.workspaceId] : [])) await refreshStatusBar()
      const pane = states.get(key)
      if (!pane || (pane.state !== 'working' && pane.state !== 'done')) return gone
      const label = pane.title ?? key
      jumpSeq += 1
      disarm('you jumped to another pane')
      lastJumpAt = deps.now()
      orca.log(`jump: panel-pane ${lastKey ?? '-'} -> ${key}`)
      addEvent(fromPaneJump(deps.now(), label, key))
      setTarget({ terminalId: key, title: label, remote: false })
      await noteOrigin({ key, title: label, workspace: '', workspaceId: pane.workspaceId, remote: null })
      const revealed = await deps.revealTab(key)
      orca.log(`activate tab ${key} ${revealed.ok ? 'ok' : `failed (${revealed.reason})`}`)
      afterJump()
      if (revealed.ok) {
        orca.log(`Jumped to ${label} via panel-pane`)
        return { message: `Jumped to ${label}` }
      }
      if (await revealSameTitle(pane.workspaceId, pane.title, key)) {
        afterJump()
        orca.log(`Jumped to ${label} in its live terminal via panel-pane`)
        return { message: `Jumped to ${label} in its live terminal` }
      }
      const listId = pane.workspaceId ? (listIds.get(pane.workspaceId) ?? pane.workspaceId) : null
      const opened = listId ? await openWorkspace(listId) : false
      const focused = await focusPane(key)
      return { message: opened || focused ? `Moved toward ${label}; its tab may not be in front` : `Orca did not move to ${label}` }
    })
    // The settings view's file buttons. These files live outside every workspace, and `editor.open`
    // takes only a path relative to the workspace and inside it, so the file is hard-linked into the
    // focused workspace (src/filelink.ts) and opened there. When that fails, the path comes back so
    // the panel can show it with Copy.
    orca.panels.handle('files.open', async ({ file }) => {
      noteAction('open-file')
      const path = file === 'config' ? configFiles.describe : file === 'jumps' ? jumpLog.describe : expandHome(config.autoForm.log.path)
      try {
        const context = await orca.host.call('workspace.readContext', {})
        const workspaceId = context?.workspaceId
        if (!workspaceId) return { ok: false, path, message: 'Open a workspace first, or copy the path' }
        const { workspaces } = await orca.host.call('workspace.list', {})
        const row = workspaces.find((w) => w.id === workspaceId)
        if (!row?.path) return { ok: false, path, message: 'Orca did not say where this workspace is; copy the path' }
        if (row.hostId && row.hostId !== 'local') return { ok: false, path, message: 'This workspace is on a paired host; copy the path' }
        const linked = fileLinker(row.path, path)
        if (!linked.ok) {
          orca.log(`files.open ${file}: no link in ${row.path} (${linked.why})`)
          return { ok: false, path, message: `Could not put it in this workspace (${linked.why}); copy the path` }
        }
        await orca.host.call('editor.open', { workspaceId, path: linked.relative })
        orca.log(`files.open ${file}: opened ${linked.relative} in ${row.path}`)
        return { ok: true, path, message: `Opened ${path} (as ${linked.relative} in this workspace)` }
      } catch (error) {
        orca.log(`files.open ${file}: ${errorText(error)}`)
        return { ok: false, path, message: `Orca did not open it (${errorText(error)})` }
      }
    })
    orca.panels.handle('stalled.get', () => {
      postStalled()
      return { stalled: toStalledRows(stalled) }
    })
    orca.panels.handle('stalled.dismiss', ({ key }) => {
      noteAction('dismiss-stalled')
      stalled = new Map([...stalled].filter(([k]) => k !== key))
      postStalled()
      return { stalled: toStalledRows(stalled) }
    })
    orca.panels.handle('stalled.resume', async ({ key }) => {
      noteAction('resume')
      const lost = stalled.get(key)
      if (!lost) return { message: 'That agent is no longer stalled' }
      if (lost.agent === null) return { message: `Orca did not say which agent ${lost.title} is, so it cannot be resumed` }
      try {
        const { started, terminalId } = await orca.host.call('agent.resume', { workspaceId: lost.workspaceId, agent: lost.agent, sessionId: lost.sessionId })
        orca.log(`resume: ${lost.title} ${lost.agent} ${lost.sessionId} started=${started} terminal=${terminalId}`)
        stalled = dropSession(stalled, lost.sessionId)
        postStalled()
        return { message: started ? `Resumed ${lost.title} in a new terminal` : `${lost.title} already runs in another pane` }
      } catch (error) {
        orca.log(`resume: ${lost.title} failed (${errorText(error)})`)
        return { message: `Could not resume ${lost.title} (${errorText(error)})` }
      }
    })

    type ToolCall = { agent: string; workspaceId: string | null; terminalId?: string; tool: string; input: unknown; callId?: string }

    /** What names a pane in the decision log: its title, repo and session type, as far as the worker holds them. */
    const sessionOf = (terminalId: string | null): Pick<FormLogRecord, 'title' | 'project' | 'type'> => {
      const pane = terminalId === null ? undefined : queue.get(terminalId)
      const state = terminalId === null ? undefined : states.get(terminalId)
      const facts = pane ? factsOf(pane) : state && terminalId !== null ? stateFacts(terminalId, state) : null
      if (facts === null) return {}
      return { ...(facts.title ? { title: facts.title } : {}), ...(facts.project ? { project: facts.project } : {}), type: typeFor(facts).label }
    }

    /** One line in the decision log (`autoForm.log`), when it is on; open panels hear the new tail. Never throws. */
    const writeFormLog = (bare: FormLogRecord): void => {
      const record = { ...bare, ...sessionOf(bare.terminal) }
      addEvent(fromFormLog(record))
      if (!config.autoForm.log.enabled) return
      const error = formLog.append(config.autoForm.log.path, record)
      if (error) orca.log(`auto-form: decision log write failed (${error})`)
      else postDecisions()
    }

    /**
     * Every auto-form check on an AskUserQuestion call: scope, deny words, one recommended option per
     * question, no multi-select, the rate limit. Null (logged, and a left-for-mike line) when the form
     * goes to Mike. Uses only what the worker already holds: the hook must answer fast (Orca waits 6 s).
     */
    const judgeForm = (event: ToolCall, path: FormPath, dryRun = false): Judged | null => {
      const now = deps.now()
      const listId = (event.terminalId ? listIds.get(event.terminalId) : undefined) ?? (event.workspaceId ? listIds.get(event.workspaceId) : undefined)
      const workspaceName = (listId ? names.get(listId)?.name : undefined) ?? (event.workspaceId ? names.get(event.workspaceId)?.name : undefined) ?? null
      const workspaceIds = [listId, event.workspaceId].filter((id): id is string => Boolean(id))
      const skip = (why: string): null => {
        orca.log(`auto-form: left for you (${why})`)
        writeFormLog({
          ts: now,
          workspace: workspaceName ?? workspaceIds[0] ?? null,
          agent: event.agent,
          terminal: event.terminalId ?? null,
          tool_use_id: event.callId ?? null,
          questions: rawQuestions(event.input),
          decision: 'left-for-mike',
          why,
          waitedMs: 0,
          path: null,
          ...(autoFormOn ? {} : { switchOn: false as const })
        })
        return null
      }
      const denied = sessionDenied(event.terminalId)
      if (denied) return skip(denied)
      const hours = config.autoForm.activeHours
      if (hours && !inHours(hours, now)) return skip(`outside autoForm.activeHours ${hoursText(hours)}`)
      const pane = event.terminalId ? queue.get(event.terminalId) : undefined
      const stateOf = event.terminalId ? states.get(event.terminalId) : undefined
      const facts: PaneFacts = pane
        ? factsOf(pane)
        : stateOf && event.terminalId
          ? stateFacts(event.terminalId, stateOf)
          : { title: null, workspace: workspaceName, workspaceIds, path: null, project: null, agent: event.agent, hostId: null, dispatched: false }
      const type = typeFor({ ...facts, workspace: facts.workspace ?? workspaceName, workspaceIds: facts.workspaceIds.length > 0 ? facts.workspaceIds : workspaceIds, agent: facts.agent ?? event.agent })
      const scope = outOfScope({ agent: event.agent, workspaceName, workspaceIds }, config.autoForm, { id: type.id, autoForm: type.controls.autoForm })
      if (scope) {
        // A workspace the name cache lacks: read it now, so the next form there is judged by name.
        if (workspaceName === null) void refreshNames()
        return skip(scope)
      }
      const verdict = recommendedAnswers(event.input, config.autoForm.denyWords)
      if (!verdict.ok) return skip(verdict.why)
      const form = parseForm(event.input)
      const questions = form.ok ? form.questions : []
      const outside = notAllowed(questions, config.autoForm.allow, type.id)
      if (outside) return skip(outside)
      // The delayed path types into the pane later: it must know which pane and which call.
      if (path === 'cancel-message' && (!event.terminalId || !event.callId)) return skip('no terminal or call id to wait on')
      const hash = formHash(questions)
      const rate = rateCheck(formRate, `${event.terminalId ?? event.workspaceId ?? event.agent}|${hash}`, now, config.autoForm.perHour, {
        workspace: workspaceName ?? workspaceIds[0] ?? null,
        perWorkspace: config.autoForm.perWorkspaceHour
      })
      // A dry run spends no budget: the same form is checked again next time.
      if (!dryRun) formRate = rate.next
      if (!rate.ok) {
        if (rate.why === 'hourly' && !dryRun && now - hourlyNoticeAt >= 3_600_000) {
          hourlyNoticeAt = now
          void orca.host
            .call('notifications.show', {
              title: 'Auto-form paused',
              body: `${config.autoForm.perHour} forms answered in the last hour; the next ones wait for you.`
            })
            .catch((error: unknown) => orca.log(`auto-form: notice failed (${errorText(error)})`))
        }
        return skip(
          rate.why === 'repeat'
            ? 'same form asked again in this pane'
            : rate.why === 'workspace-hourly'
              ? `hourly limit of ${config.autoForm.perWorkspaceHour ?? config.autoForm.perHour} in this workspace reached`
              : `hourly limit of ${config.autoForm.perHour} reached`
        )
      }
      const title = pane?.title ?? workspaceName ?? event.agent
      return { answers: verdict.answers, questions, hash, workspaceName, workspaceIds, title, now }
    }

    /** An answered form: the log line, the panel row and feed item, and the audit entry in plugin storage. */
    const recordAnswered = (event: { agent: string; terminalId: string | null; callId: string | null }, judged: Judged, path: FormPath, why: string): void => {
      const now = deps.now()
      const { answers, workspaceName, workspaceIds, title } = judged
      const picks = answers.map((a) => `${a.header || a.question}: ${a.label}`).join('; ')
      orca.log(`auto-form: answered ${title} in ${workspaceName ?? workspaceIds[0]} call=${event.callId ?? '-'} (${picks})${path === 'cancel-message' ? ' by cancel and message' : ''}`)
      writeFormLog({
        ts: now,
        workspace: workspaceName ?? workspaceIds[0] ?? null,
        agent: event.agent,
        terminal: event.terminalId,
        tool_use_id: event.callId,
        questions: logQuestions(judged.questions, answers.map((a) => a.label)),
        decision: 'answered',
        why,
        waitedMs: now - judged.now,
        path
      })
      approved = [{ title, summary: `Form ${answers.map((a) => a.header || a.question).join(', ')}`, answer: answers.map((a) => a.label).join(', '), at: now }, ...approved].slice(0, 20)
      schedule(() => postRows(), AUTO_APPROVED_SHOW_MS + 1)
      if (config.feed.enabled) {
        feed = addResolved(
          feed,
          {
            key: event.terminalId ?? event.callId ?? `${event.agent}:${now}`,
            title,
            ...(workspaceName ? { place: workspaceName } : {}),
            since: judged.now,
            kind: 'question',
            wants: picks,
            local: false,
            how: 'auto-form',
            at: now
          },
          config.feed.historySize
        )
      }
      postRows()
      const entry = {
        at: now,
        terminalId: event.terminalId,
        callId: event.callId,
        title,
        workspace: workspaceName,
        hash: judged.hash,
        answers: answers.map((a) => ({ header: a.header, label: a.label }))
      }
      auditing = auditing
        .then(async () => orca.storage.set(AUTO_FORM_LOG_KEY, appendAudit(await orca.storage.get(AUTO_FORM_LOG_KEY), entry)))
        .catch((error: unknown) => orca.log(`auto-form: audit write failed (${errorText(error)})`))
    }

    /**
     * Auto-form at the hook. delayMinutes 0: the deny reason that answers the form at once (or null to
     * leave it for Mike). Above 0: a form that qualifies is remembered and its timer started, and the
     * call goes on (null), so the form shows. A dry run checks and logs even with the switch off, and
     * always answers null.
     */
    const autoForm = (event: ToolCall): string | null => {
      if (!judgingForms() || event.tool !== 'AskUserQuestion') return null
      const delayMs = Math.round(config.autoForm.delayMinutes * 60_000)
      const path: FormPath = delayMs > 0 ? 'cancel-message' : 'instant-deny'
      const dryRun = config.autoForm.dryRun
      const judged = judgeForm(event, path, dryRun)
      if (!judged) return null
      if (dryRun) {
        const picks = judged.answers.map((a) => `${a.header || a.question}: ${a.label}`).join('; ')
        orca.log(`auto-form: dry run, would answer ${judged.title} call=${event.callId ?? '-'} (${picks}); left for you`)
        writeFormLog({
          ts: judged.now,
          workspace: judged.workspaceName ?? judged.workspaceIds[0] ?? null,
          agent: event.agent,
          terminal: event.terminalId ?? null,
          tool_use_id: event.callId ?? null,
          questions: logQuestions(judged.questions, judged.answers.map((a) => a.label)),
          decision: 'left-for-mike',
          why: 'dry run: would answer',
          waitedMs: 0,
          path,
          dryRun: true,
          ...(autoFormOn ? {} : { switchOn: false as const })
        })
        return null
      }
      // Past here a form gets answered: never with the switch off.
      if (!autoFormOn) return null
      if (path === 'instant-deny') {
        recordAnswered({ agent: event.agent, terminalId: event.terminalId ?? null, callId: event.callId ?? null }, judged, path, 'one recommended option per question')
        return denyText(judged.answers)
      }
      const terminalId = event.terminalId as string
      const callId = event.callId as string
      const key = pendingKey(terminalId, callId)
      pendingForms = new Map([
        ...pendingForms,
        [key, { terminalId, callId, agent: event.agent, workspace: judged.workspaceName ?? judged.workspaceIds[0] ?? null, title: judged.title, questions: judged.questions, answers: judged.answers, at: judged.now, phase: 'waiting' }]
      ])
      judgedForms = new Map([...judgedForms, [key, judged]])
      formTimers = new Map([...formTimers, [key, schedule(() => void fireForm(key).catch((error: unknown) => orca.log(`auto-form: delayed answer failed (${errorText(error)})`)), delayMs)]])
      orca.log(`auto-form: ${judged.title} call=${callId} qualifies; waiting ${config.autoForm.delayMinutes} min before answering`)
      return null
    }

    /** Ends a pending form: its timer stops and, with a decision, a log line says why. */
    const dropForm = (key: string, decision: FormDecision | null, why: string): void => {
      const form = pendingForms.get(key)
      if (!form) return
      formTimers.get(key)?.()
      formTimers = new Map([...formTimers].filter(([k]) => k !== key))
      pendingForms = without(pendingForms, key)
      judgedForms = new Map([...judgedForms].filter(([k]) => k !== key))
      orca.log(`${form.by === 'you' ? 'take' : 'auto-form'}: ${form.title} call=${form.callId} ${decision === 'left-for-mike' ? 'left for you' : 'no longer waits'} (${why})`)
      // A click's form is not auto-form's: it gets no line in auto-form's decision log.
      if (decision === null || form.by === 'you') return
      writeFormLog({
        ts: deps.now(),
        workspace: form.workspace,
        agent: form.agent,
        terminal: form.terminalId,
        tool_use_id: form.callId,
        questions: logQuestions(form.questions, decision === 'left-for-mike' ? form.answers.map((a) => a.label) : []),
        decision,
        why,
        waitedMs: deps.now() - form.at,
        path: 'cancel-message'
      })
    }

    const dropAllForms = (why: string): void => {
      for (const [key, form] of [...pendingForms]) {
        // A click's form, or a message already on its way, finishes.
        if (form.by === 'you' || form.phase === 'typing') continue
        if (form.phase === 'waiting') dropForm(key, 'cancelled-pending', why)
        else {
          dropForm(key, 'left-for-mike', why)
          noticeHalfway(form, why)
        }
      }
    }

    /** The form got its Esc but not its message: say so, since nothing on screen does. */
    const noticeHalfway = (form: PendingForm, why: string): void => {
      void orca.host
        .call('notifications.show', { title: form.by === 'you' ? 'Take recommended stopped halfway' : 'Auto-form stopped halfway', body: `${form.title}: the form was cancelled but the picks were not typed (${why}). The agent waits for you.` })
        .catch((error: unknown) => orca.log(`auto-form: notice failed (${errorText(error)})`))
    }

    const MOVED_ON = 'it no longer waits on that request'
    /** Orca refused the call before it typed anything. */
    const wasRefused = (error: unknown): boolean => ['action_failed', 'not_permitted'].includes(String((error as { code?: unknown } | null)?.code))

    /** Whether the terminal is in the focused workspace: the host call `terminal.sendText` takes only those. */
    const inFocusedWorkspace = async (terminalId: string): Promise<boolean> => {
      try {
        const context = await orca.host.call('workspace.readContext', {})
        return context?.terminals.some((t) => t.id === terminalId) === true
      } catch (error) {
        orca.log(`auto-form: workspace.readContext failed (${errorText(error)})`)
        return false
      }
    }

    /**
     * Types into a pane without moving focus: the host call for a pane in the focused workspace, Orca's
     * CLI (`orca terminal send`) for any other pane or when the host call throws. Answers null, or why
     * it could not.
     */
    const typeInto = async (terminalId: string, text: string, enter: boolean, tag: string = 'auto-form', still: () => boolean = () => true): Promise<string | null> => {
      const blocked = sendBlocked()
      if (blocked) return blocked
      const focused = await inFocusedWorkspace(terminalId)
      if (!still()) return MOVED_ON
      if (focused) {
        try {
          const { accepted } = await orca.host.call('terminal.sendText', { terminalId, text, enter })
          return accepted ? null : 'Orca did not take the input'
        } catch (error) {
          // Any other error (a timeout, say) may come after the text arrived: a second send could answer the next question.
          if (!wasRefused(error)) return errorText(error)
          orca.log(`${tag}: terminal.sendText ${terminalId} failed (${errorText(error)}); trying the orca CLI`)
          if (!still()) return MOVED_ON
        }
      }
      const sent = await orcaCli(terminalId, text, enter)
      return sent.ok ? null : sent.error
    }

    /**
     * Presses Enter alone in a pane, the way `typeInto` types: a raw "\r" with `enter` false, as Esc is
     * sent, since both the host call's schema and the CLI refuse empty text. The host call for a pane in
     * the focused workspace, else Orca's CLI. Answers null, or why it could not.
     */
    const pressEnter = async (terminalId: string): Promise<string | null> => {
      if (await inFocusedWorkspace(terminalId)) {
        try {
          const { accepted } = await orca.host.call('terminal.sendText', { terminalId, text: ENTER, enter: false })
          return accepted ? null : 'Orca did not take the Enter'
        } catch (error) {
          orca.log(`enter: terminal.sendText ${terminalId} failed (${errorText(error)}); trying the orca CLI`)
        }
      }
      const sent = await orcaCli(terminalId, ENTER, false)
      return sent.ok ? null : sent.error
    }

    // The panel's Enter button: Enter in the pane the last jump opened, while it is the focused terminal.
    orca.panels.handle('enter.get', async () => {
      if (needsFocus()) await readFocus()
      const state = enterNow()
      postedEnter = JSON.stringify(state)
      return state
    })
    orca.panels.handle('enter.send', async (input) => {
      noteAction('enter')
      // Read focus again: Enter is on only while the last jump's pane is the focused terminal (re-checked here, not only in the view).
      if (needsFocus()) await readFocus()
      const gate = gateNow()
      const state = enterFromGate(gate)
      const terminalId = lastTarget?.terminalId
      // The panel showed another pane when it was pressed (a jump came between): Enter must not go to one the user did not see named.
      const changed = shownMismatch(gate, input?.shown)
      if (!state.ok || !terminalId || changed) {
        const why = changed ?? (state.ok ? 'Orca named no terminal for that pane' : state.why)
        orca.log(`enter: refused (${why})`)
        postEnter()
        return { ok: false, message: why }
      }
      const blocked = sendBlocked()
      if (blocked) {
        orca.log(`enter: refused (${blocked})`)
        return { ok: false, message: blocked }
      }
      const failed = await pressEnter(terminalId)
      if (failed) {
        orca.log(`enter: ${state.title} failed (${failed})`)
        return { ok: false, message: `Could not press Enter in ${state.title} (${failed})` }
      }
      orca.log(`enter: sent to ${state.title}`)
      return { ok: true, message: `Pressed Enter in ${state.title}` }
    })

    const postButtons = (): void => {
      if (!config.panel.enabled) return
      const state = gateNow()
      const sent = JSON.stringify(state)
      if (sent === postedButtons) return
      postedButtons = sent
      orca.panels.post('buttons.changed', state)
    }

    /** Why the focused workspace has no pane in Orca's local layouts: a paired host, or Orca did not say. */
    const noPaneWhy = async (name: string, workspaceId: string | undefined): Promise<string> => {
      try {
        const { workspaces } = await orca.host.call('workspace.list', {})
        const row = workspaces.find((w) => w.id === workspaceId)
        if (row?.hostId && row.hostId !== 'local') return `${name} is on a paired host; the buttons reach this machine's panes only`
      } catch (error) {
        orca.log(`buttons: workspace.list failed (${errorText(error)})`)
      }
      return `Orca did not say which pane has focus in ${name}`
    }

    /**
     * Reads which pane has focus in the focused workspace and keeps it as the target. A workspace whose
     * active tab is not a terminal (or no focused workspace) keeps the last target; one with no pane
     * in the local layouts (a paired host) clears it. One read at a time.
     */
    const readFocus = (): Promise<void> =>
      (focusReading ??= (async () => {
        const context = focusContext
        const ids = context?.terminals.map((t) => t.id) ?? []
        if (!context || ids.length === 0) {
          if (!focusTarget && context) focusWhy = `${context.displayName} has no terminal open`
          return
        }
        const read = await orcaLayouts()
        if (!read.ok) {
          if (loggedFocusFail !== read.why) orca.log(`buttons: could not read the focused pane (${read.why})`)
          loggedFocusFail = read.why
          focusWhy = `Can't tell which pane has focus (${read.why})`
          return
        }
        loggedFocusFail = null
        layoutTerminals = new Set(allTerminals(read.layouts))
        const pane = activePane(read.layouts, ids)
        if (pane) {
          const title = pane.title ?? context.terminals.find((t) => t.id === pane.terminalId)?.title ?? pane.terminalId
          focusTarget = { terminalId: pane.terminalId, title, workspace: context.displayName }
          focusWhy = null
        } else if (!ids.some((id) => layoutTerminals.has(id))) {
          focusTarget = null
          focusWhy = await noPaneWhy(context.displayName, context.workspaceId)
        }
      })().finally(() => {
        focusReading = null
        // Focus reached the jump's pane: the wait is over, and a later move away is a real "focus moved".
        if (focusSettling && loggedFocusFail === null && focusTarget !== null && focusTarget.terminalId === lastTarget?.terminalId) focusSettling = false
        postButtons()
        postEnter()
        postBack()
      }))

    orca.panels.handle('buttons.get', async () => {
      if (needsFocus()) await readFocus()
      const state = gateNow()
      postedButtons = JSON.stringify(state)
      return state
    })
    /**
     * One press from the arrow row or the grid: re-reads focus so the gate is checked against focus now
     * (not where the last poll saw it), then types into the gated pane. Logs `<tag>: <label> -> <title>`
     * or the refusal.
     */
    const pressGated = async (tag: string, label: string, payload: { ok: true; text: string; enter: boolean } | { ok: false; why: string }, shown?: string | null): Promise<{ ok: boolean; message: string }> => {
      if (needsFocus()) await readFocus()
      const state = gateNow()
      const why = !state.ok ? state.why : shownMismatch(state, shown) ?? sendBlocked() ?? (payload.ok ? null : payload.why)
      if (why !== null || !state.ok || !payload.ok) {
        orca.log(`${tag}: ${label} refused (${why})`)
        return { ok: false, message: why ?? 'refused' }
      }
      const { title, terminalId } = state.target
      const failed = await typeInto(terminalId, payload.text, payload.enter, tag)
      if (failed) {
        orca.log(`${tag}: ${label} -> ${title} failed (${failed})`)
        return { ok: false, message: `${label}: could not type into ${title} (${failed})` }
      }
      orca.log(`${tag}: ${label} -> ${title}`)
      return { ok: true, message: `${label} -> ${title}` }
    }

    orca.panels.handle('buttons.press', async ({ index, label, shown }) => {
      noteAction('button')
      const button = config.panel.buttons[index]
      if (!button || button.label !== label) {
        orca.log(`button: ${label} refused (the buttons changed; press again)`)
        return { ok: false, message: 'The buttons changed; press again' }
      }
      return pressGated('button', button.label, pressPayload(button), shown)
    })
    orca.panels.handle('arrows.press', async ({ key, shown }) => {
      noteAction('arrow')
      if (!isArrowKey(key)) {
        orca.log(`arrow: ${String(key)} refused (not an arrow key)`)
        return { ok: false, message: 'Not an arrow key' }
      }
      const bytes = keyBytes(key)
      return pressGated('arrow', key, bytes.ok ? { ok: true, text: bytes.bytes, enter: false } : bytes, shown)
    })

    const readScreen = async (terminalId: string): Promise<InputBox | null> => {
      try {
        return inputBox((await orca.host.call('terminal.read', { terminalId, maxLines: 40 })).lines)
      } catch (error) {
        orca.log(`auto-form: terminal.read ${terminalId} failed (${errorText(error)})`)
        return null
      }
    }

    /** The delay ran out: if the pane still waits on that form, cancel it with Esc. */
    const fireForm = async (key: string): Promise<void> => {
      formTimers = new Map([...formTimers].filter(([k]) => k !== key))
      const form = pendingForms.get(key)
      if (!form || form.phase !== 'waiting') return
      if (!autoFormOn) return dropForm(key, 'cancelled-pending', 'auto-form turned off')
      if (config.autoForm.dryRun) return dropForm(key, 'left-for-mike', 'dry run was turned on while the form waited')
      // Again: the list may have changed, or the pane's name be different or gone.
      const denied = sessionDenied(form.terminalId)
      if (denied) return dropForm(key, 'left-for-mike', denied)
      const hours = config.autoForm.activeHours
      if (hours && !inHours(hours, deps.now())) return dropForm(key, 'left-for-mike', `outside autoForm.activeHours ${hoursText(hours)}`)
      await cancelForm(key)
    }

    /** Cancels a waiting form with Esc, for auto-form or a Take recommended click; `checkClosed` then types the message. Null once the Esc is sent, else why nothing was. */
    const cancelForm = async (key: string): Promise<string | null> => {
      const form = pendingForms.get(key)
      const drop = (decision: FormDecision, why: string): string => (dropForm(key, decision, why), why)
      const moved = 'the pane no longer waits on the form'
      if (!form || form.phase !== 'waiting') return moved
      const blocked = sendBlocked()
      if (blocked) return drop('left-for-mike', blocked)
      if (!formAsking(queue.get(form.terminalId)?.state)) return drop('cancelled-pending', moved)
      // The form replaces the input box; a box on screen means something else is up, and text in it may be Mike's.
      const screen = await readScreen(form.terminalId)
      if (screen !== 'none') return drop('left-for-mike', screen === null ? 'screen could not be read' : screen === 'typed' ? 'the input box holds text' : 'no form on screen')
      // Checked again after the reads: Mike may have answered meanwhile, or clicked Take recommended (that entry is not this one).
      if (pendingForms.get(key) !== form) return moved
      if (!formAsking(queue.get(form.terminalId)?.state)) return drop('cancelled-pending', moved)
      if (form.by === 'you' && offerFor(form.terminalId)?.callId !== form.callId) return drop('cancelled-pending', moved)
      if (form.by !== 'you' && config.autoForm.dryRun) return drop('left-for-mike', 'dry run was turned on while the form waited')
      openCalls = forgetTerminal(openCalls, form.terminalId)
      pendingForms = new Map([...pendingForms, [key, { ...form, phase: 'cancelling' }]])
      const escFailed = await typeInto(form.terminalId, ESC, false)
      if (escFailed) return drop('left-for-mike', `Esc not sent: ${escFailed}`)
      orca.log(`${form.by === 'you' ? 'take' : 'auto-form'}: sent Esc to ${form.title} call=${form.callId}; waiting for the form to close`)
      formTimers = new Map([...formTimers, [key, schedule(() => void checkClosed(key, 1).catch((error: unknown) => orca.log(`auto-form: close check failed (${errorText(error)})`)), CLOSE_CHECK_MS)]])
      return null
    }

    /** The form is gone (a state change, `agent.tool.after`, or the screen says so): type the one message. */
    const checkClosed = async (key: string, attempt: number): Promise<void> => {
      formTimers = new Map([...formTimers].filter(([k]) => k !== key))
      const form = pendingForms.get(key)
      if (!form || form.phase !== 'cancelling') return
      const failed = (why: string): void => {
        dropForm(key, 'left-for-mike', why)
        noticeHalfway(form, why)
      }
      const screen = await readScreen(form.terminalId)
      // Another check, or a drop, may have come during the read.
      if (pendingForms.get(key)?.phase !== 'cancelling') return
      if (screen === 'typed') return failed('the input box holds text')
      // Gone: an event said so and the empty input box is back, or no event came but the box is back after every check.
      const gone = screen === 'empty' && (form.closedBy !== undefined || attempt >= CLOSE_CHECKS)
      if (!gone) {
        if (attempt >= CLOSE_CHECKS) return failed(screen === null ? 'screen could not be read' : 'the form did not close')
        formTimers = new Map([...formTimers, [key, schedule(() => void checkClosed(key, attempt + 1).catch((error: unknown) => orca.log(`auto-form: close check failed (${errorText(error)})`)), CLOSE_CHECK_MS)]])
        return
      }
      const judged = judgedForms.get(key)
      // One message only: from here a late state event or check must not type it again.
      pendingForms = new Map([...pendingForms, [key, { ...form, phase: 'typing' }]])
      const messageFailed = await typeInto(form.terminalId, form.by === 'you' ? takenMessage(form.answers) : cancelMessage(form.answers), true)
      if (messageFailed) return failed(`message not sent: ${messageFailed}`)
      formTimers = new Map([...formTimers].filter(([k]) => k !== key))
      pendingForms = without(pendingForms, key)
      judgedForms = new Map([...judgedForms].filter(([k]) => k !== key))
      if (form.by === 'you') orca.log(`take: typed the recommended picks into ${form.title} call=${form.callId}`)
      if (judged) recordAnswered({ agent: form.agent, terminalId: form.terminalId, callId: form.callId }, judged, 'cancel-message', `waited ${config.autoForm.delayMinutes} min; form closed (${form.closedBy ?? 'screen'})`)
    }

    /** A status change for a terminal with a pending form: a waiting one that moved on is dropped; a cancelling one learns the form closed. */
    const formStateChanged = (terminalId: string, state: AgentState): void => {
      for (const [key, form] of ofTerminal(pendingForms, terminalId)) {
        if (formAsking(state)) continue
        if (form.phase === 'waiting') dropForm(key, 'cancelled-pending', `the pane went ${state}`)
        else if (form.phase === 'cancelling' && !form.closedBy) {
          pendingForms = new Map([...pendingForms, [key, { ...form, closedBy: 'state' }]])
          formTimers.get(key)?.()
          formTimers = new Map([...formTimers, [key, schedule(() => void checkClosed(key, 1).catch((error: unknown) => orca.log(`auto-form: close check failed (${errorText(error)})`)), 300)]])
        }
      }
    }

    // Passes the call on unchanged, at once, unless a deny rule refuses it or auto-form answers it. Only Claude Code waits on this hook.
    orca.hooks.on('agent.tool.before', (event, next) => {
      noteKind(event.terminalId, event.agent)
      const rule = config.rules.enabled ? decide(config.rules.list, { agent: event.agent, tool: event.tool, summary: ruleSummary(event.tool, event.input) }) : null
      if (rule?.action === 'deny') {
        orca.log(`rules: denied ${event.agent} ${formatToolCall(event.tool, event.input)} (${denyReason(rule)})`)
        if (config.feed.enabled) {
          const pane = event.terminalId ? queue.get(event.terminalId) : undefined
          const now = deps.now()
          feed = addResolved(
            feed,
            {
              key: event.terminalId ?? event.callId ?? `${event.agent}:${now}`,
              title: pane?.title ?? event.agent,
              since: now,
              kind: 'permission',
              wants: formatToolCall(event.tool, event.input),
              local: false,
              how: 'rule-denied',
              at: now
            },
            config.feed.historySize
          )
          postRows()
        }
        return { deny: denyReason(rule) }
      }
      const answered = autoForm(event)
      if (answered !== null) return { deny: answered }
      if (rule?.action === 'approve' && event.terminalId) {
        candidates = new Map([
          ...candidates,
          [event.terminalId, { summary: formatToolCall(event.tool, event.input), at: deps.now(), rule, ...(event.callId ? { callId: event.callId } : {}) }]
        ])
      } else if (event.terminalId) {
        // A newer call on that terminal no rule approves: the older approval must not answer its question.
        candidates = forgetTerminal(candidates, event.terminalId)
      }
      if (config.pendingTool.enabled) {
        pending = rememberCall(pending, event)
        openCalls = openCall(openCalls, event)
        postRows()
      }
      return next(event)
    })
    orca.hooks.on('agent.tool.after', (event, next) => {
      noteKind(event.terminalId, event.agent)
      if (event.terminalId && event.callId) {
        const key = pendingKey(event.terminalId, event.callId)
        const form = pendingForms.get(key)
        if (form?.phase === 'waiting') dropForm(key, 'cancelled-pending', 'the form was answered')
        else if (form?.phase === 'cancelling' && !form.closedBy) pendingForms = new Map([...pendingForms, [key, { ...form, closedBy: 'tool-after' }]])
      }
      pending = finishCall(pending, event)
      openCalls = closeCall(openCalls, event)
      candidates = finishCall(candidates, event)
      postRows()
      return next(event)
    })

    const refreshAutoFormItem = async (): Promise<void> => {
      await orca.host.call('statusBar.update', formItem(autoFormOn, (await shownKeys(orca))?.toggleAutoForm ?? null))
    }

    /**
     * The first time auto-form is on, says once that decision logs are on, where the file is and how
     * to turn them off or move them: a desktop notification (plugins get no dialog), and the toggle
     * command's answer when the toggle turned it on. Remembered in plugin storage. Answers the text,
     * or null when it was shown before.
     */
    const noteFirstEnable = async (viaCommand: boolean): Promise<string | null> => {
      // The toggle's own settings change comes back through onDidChange: one note, not two.
      if (firstEnableNoted) return null
      firstEnableNoted = true
      if ((await orca.storage.get(FIRST_ENABLE_KEY)) === true) return null
      const note = firstEnableText(config.autoForm.log.path)
      let delivered = false
      try {
        delivered = (await orca.host.call('notifications.show', note)).delivered
      } catch (error) {
        orca.log(`auto-form: first-enable notice failed (${errorText(error)})`)
      }
      // A notification Orca did not deliver is tried again next time, unless the command's answer showed the note.
      if (delivered || viaCommand) await orca.storage.set(FIRST_ENABLE_KEY, true)
      else firstEnableNoted = false
      orca.log(`auto-form: first-enable notice delivered=${delivered}${viaCommand ? ' (also in the toggle answer)' : ''}`)
      return `${note.title}. ${note.body}`
    }

    const setAutoForm = async (on: boolean, viaCommand = false): Promise<string | null> => {
      autoFormOn = on
      if (judgingForms()) void refreshNames()
      if (!on) dropAllForms('auto-form turned off')
      await refreshAutoFormItem()
      return on ? noteFirstEnable(viaCommand).catch((error: unknown) => (orca.log(`auto-form: first-enable check failed (${errorText(error)})`), null)) : null
    }

    const runToggleAutoForm = async (source: ToggleSource): Promise<string> => {
      const on = !(await readAutoForm(orca))
      noteToggle('auto-form', on, source)
      await orca.settings.set('autoForm', on)
      const note = await setAutoForm(on, true)
      if (!on) return 'Auto-form off'
      const types = [
        ...effectiveCategories(config.categories).filter((c) => c.enabled !== false && (c.controls?.autoForm ?? config.categoryDefaults.autoForm)).map((c) => c.label ?? c.id),
        ...(config.categoryDefaults.autoForm ? ['other'] : [])
      ]
      const state =
        types.length === 0
          ? 'Auto-form on, but no session type has autoForm on (categories in config.json), so it answers nothing yet'
          : `Auto-form on for ${types.join(', ')}${config.autoForm.dryRun ? ' (dry run: it answers nothing)' : ''}`
      return note ? `${state}. ${note}` : state
    }

    orca.commands.register('next', () => runNext('palette'))
    /**
     * Working and idle clicks: show the right sidebar and ask open panels to open that section.
     * `sidebar.right.toggle` hides an open sidebar, so it runs only when no panel of ours says it is
     * visible. Orca cannot pick our tab: if the sidebar shows another tab, the person picks ours.
     */
    const showSection = async (section: PanelSection): Promise<string> => {
      const shown = panelShown(seenPanels, deps.now())
      if (!shown) {
        try {
          await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
        } catch (error) {
          orca.log(`show ${section}: sidebar toggle failed (${errorText(error)})`)
          return 'Could not open the sidebar'
        }
      }
      orca.log(`show ${section}: ${shown ? 'panel already visible' : 'toggled the sidebar'}`)
      orca.panels.post('panel.focusSection', { section })
      return shown ? `Showing ${section}` : `Opened the sidebar at ${section}; pick the Next Agent tab if another shows`
    }
    orca.commands.register('show-working', () => showSection('working'))
    orca.commands.register('show-idle', () => showSection('idle'))
    // Orca runs the same command for a palette pick and a status bar click, so both log as `palette`.
    orca.commands.register('toggle-auto-form', () => runToggleAutoForm('palette'))
    orca.commands.register('toggle-auto', () => runToggleAuto('palette'))
    orca.commands.register('next-key', keyOnly('next-key', () => runNext('key')))
    orca.commands.register('back', () => runBack('palette'))
    orca.commands.register('back-key', keyOnly('back-key', () => runBack('key')))
    orca.commands.register('toggle-auto-key', keyOnly('toggle-auto-key', () => runToggleAuto('key')))
    orca.commands.register('toggle-auto-form-key', keyOnly('toggle-auto-form-key', () => runToggleAutoForm('key')))

    /** Hints changed (the setting, or a key changed in Orca): tell the panels and redraw the tooltips. */
    const repostKeys = (): void => {
      void shownKeys(orca)
        .then((keys) => (config.panel.enabled ? orca.panels.post('keys.changed', { keys }) : undefined))
        .catch((error: unknown) => orca.log(`key hint post failed (${errorText(error)})`))
      void readAutoNext(orca)
        .then((on) => refreshAutoItem(on))
        .then(refreshAutoFormItem)
        .then(refreshStatusBar)
        .catch((error: unknown) => orca.log(`tooltip refresh failed (${errorText(error)})`))
    }

    // Also hears the switch in Orca Settings.
    orca.settings.onDidChange(({ key }) => {
      if (key === 'autoNext')
        void readAutoNext(orca)
          .then(async (on) => (seeToggle('auto-jump', on), await setAutoNext(on), await seeAutoNext(on)))
          .catch((error: unknown) => orca.log(`auto: kill switch failed (${errorText(error)})`))
      if (key === 'autoForm') void readAutoForm(orca).then((on) => (seeToggle('auto-form', on), setAutoForm(on)))
      // Tooltips name the keys only while they work.
      if (key === 'shortcuts') repostKeys()
    })

    orca.log(`config: ${configFiles.describe}`)
    orca.log(`jump log: ${jumpLog.describe}`)
    orca.log(`keys: ${keybindingsFile.describe}`)
    loadKeys(orca)
    const stopKeysWatch = keybindingsFile.watch(() => {
      loadKeys(orca)
      repostKeys()
    })
    loadConfig()
    const stopWatch = configFiles.watch(() => {
      loadConfig()
      void applyConfig().catch((error: unknown) => orca.log(`config: apply failed (${errorText(error)})`))
    })

    void readAutoNext(orca)
      .then((on) => ((autoWasOn ??= on), seeToggle('auto-jump', on), refreshAutoItem(on)))
      .catch((error: unknown) => orca.log(`auto item failed (${errorText(error)})`))
    void readAutoForm(orca)
      .then((on) => (seeToggle('auto-form', on), setAutoForm(on)))
      .catch((error: unknown) => orca.log(`auto-form item failed (${errorText(error)})`))
    void refreshStatusBar()
      .then(seedFromHost)
      .then(() => refreshRemote())
      .catch((error: unknown) => orca.log(`start failed (${errorText(error)})`))
    void deps.preloadReveal().then((error) => orca.log(error ? `tab reveal unavailable (${error}); presses fall back to host focus` : 'tab reveal ready'))
    if (deps.pollMs > 0) {
      const tick = async (): Promise<void> => {
        // Closed terminals leave the line (and become stalled) without waiting for a press.
        if (await pruneClosed()) await refreshStatusBar()
        else postStalled()
        await refreshRemote()
      }
      const timer = setInterval(() => void tick().catch((error: unknown) => orca.log(`poll failed (${errorText(error)})`)), deps.pollMs)
      // Node timers keep the process alive; the worker should not.
      ;(timer as unknown as { unref?: () => void }).unref?.()
      stop = () => clearInterval(timer)
    }
    // The grid's target line follows focus: Orca sends no event when focus moves between panes of one
    // workspace, so read it while a panel shows the grid (and on each workspace.changed and press).
    const focusTimer =
      focusPollMs > 0
        ? setInterval(() => {
            if (needsFocus() && panelShown(seenPanels, deps.now())) void readFocus()
          }, focusPollMs)
        : null
    ;(focusTimer as unknown as { unref?: () => void } | null)?.unref?.()
    const statsTimer = statsTickMs > 0 ? setInterval(pollStats, statsTickMs) : null
    ;(statsTimer as unknown as { unref?: () => void } | null)?.unref?.()
    // Update check (src/update.ts): the state the panel shows, the commit the button may merge, and
    // the version already announced, so each new one gets one notification.
    let update: UpdateState = { kind: 'unknown', why: updater ? 'not checked yet' : 'no update check in this worker' }
    let updateCommit: string | null = null
    let announced: string | null = null
    let checking: Promise<UpdateState> | null = null
    const setUpdate = (next: UpdateState): void => {
      if (JSON.stringify(next) === JSON.stringify(update)) return
      update = next
      orca.panels.post('update.changed', update)
    }
    const checkUpdate = (): Promise<UpdateState> => {
      if (!updater) return Promise.resolve(update)
      if (update.kind === 'updating') return Promise.resolve(update)
      checking ??= (async () => {
        const { state, commit } = judge(await updater.fetch())
        updateCommit = commit
        setUpdate(state)
        if (state.kind === 'unknown') orca.log(`update: check failed (${state.why})`)
        const notice = updateNotice(state)
        if (notice && (state.kind === 'available' || state.kind === 'manual') && announced !== state.latest) {
          announced = state.latest
          orca.log(`update: ${state.latest} on origin/main (${state.kind})`)
          await orca.host.call('notifications.show', notice).catch((error: unknown) => orca.log(`update: notice failed (${errorText(error)})`))
        }
        return state
      })().finally(() => (checking = null))
      return checking
    }
    const applyUpdate = async (): Promise<{ ok: boolean; message: string }> => {
      if (!updater) return { ok: false, message: 'No update check in this worker' }
      // Look again first, so the button never merges something the person did not see offered.
      const state = await checkUpdate()
      if (state.kind === 'manual') return { ok: false, message: `${state.latest} changes ${state.changes.join(', ')}: update it from a terminal and approve the new grants` }
      if (state.kind !== 'available' || !updateCommit) return { ok: false, message: state.kind === 'current' ? `Already on ${state.version}` : 'No update to take' }
      const { current, latest } = state
      setUpdate({ kind: 'updating', current, latest })
      await orca.storage.set(PENDING_KEY, latest)
      orca.log(`update: ${current} -> ${latest} (${updateCommit})`)
      const applied = await updater.apply(updateCommit)
      if (applied.ok) return { ok: true, message: `Updating to ${latest}; the plugin restarts` }
      await orca.storage.delete(PENDING_KEY)
      orca.log(`update: failed (${applied.why})`)
      setUpdate({ kind: 'failed', current, latest, why: applied.why })
      return { ok: false, message: `Update failed: ${applied.why}` }
    }
    /** The header's reload button: takes a newer version when there is one, else restarts on the files here. */
    const updateAndReload = async (): Promise<{ ok: boolean; message: string }> => {
      if (!updater) return { ok: false, message: 'No update check in this worker' }
      if (update.kind === 'updating') return { ok: false, message: `Already updating to ${update.latest}` }
      const state = await checkUpdate()
      if (state.kind === 'available' || state.kind === 'manual') return applyUpdate()
      const reloaded = await updater.reload()
      orca.log(`update: reload ${reloaded.ok ? 'asked for' : `failed (${reloaded.why})`}`)
      if (!reloaded.ok) return { ok: false, message: `Reload failed: ${reloaded.why}` }
      return state.kind === 'current'
        ? { ok: true, message: `Already on the latest (${state.version}); reloading` }
        : { ok: true, message: `Could not check GitHub${state.kind === 'unknown' ? ` (${state.why})` : ''}; reloading this version` }
    }
    // After an Update press the worker restarts on the new files: say whether it landed.
    const confirmUpdate = async (): Promise<void> => {
      const pending = await orca.storage.get(PENDING_KEY)
      if (typeof pending !== 'string') return
      await orca.storage.delete(PENDING_KEY)
      const state = await checkUpdate()
      const now = state.kind === 'current' ? state.version : state.kind === 'available' || state.kind === 'manual' ? state.current : null
      const landed = now !== null && now === pending
      orca.log(`update: restart after update to ${pending}: ${landed ? 'landed' : `running ${now ?? 'unknown'}`}`)
      await orca.host
        .call('notifications.show', landed ? { title: `Next Agent updated to ${pending}`, body: 'The new version is running.' } : { title: 'Next Agent update did not finish', body: `Asked for ${pending}, running ${now ?? 'an unknown version'}.` })
        .catch((error: unknown) => orca.log(`update: notice failed (${errorText(error)})`))
    }
    const cancelFirstCheck =
      updater && updateCheckMs > 0
        ? schedule(() => void confirmUpdate().then(() => checkUpdate()).catch((error: unknown) => orca.log(`update: ${errorText(error)}`)), UPDATE_FIRST_MS)
        : null
    const updateTimer = updater && updateCheckMs > 0 ? setInterval(() => void checkUpdate().catch((error: unknown) => orca.log(`update: ${errorText(error)}`)), updateCheckMs) : null
    ;(updateTimer as unknown as { unref?: () => void } | null)?.unref?.()
    const stopPolls = stop
    stop = () => {
      if (focusTimer) clearInterval(focusTimer)
      if (statsTimer) clearInterval(statsTimer)
      if (settleTimer) clearTimeout(settleTimer)
      stopPolls()
      stopTimer()
      cancelReReveal?.()
      cancelReReveal = null
      stopWatch()
      stopKeysWatch()
      cancelNotify?.()
      cancelNotify = null
      cancelExpiry?.()
      cancelLate?.()
      cancelLate = null
      for (const cancel of formTimers.values()) cancel()
      formTimers = new Map()
      cancelFirstCheck?.()
      if (updateTimer) clearInterval(updateTimer)
    }
  }
  return {
    activate,
    deactivate: () => {
      stop()
      stop = () => undefined
    }
  }
}

const worker = makeWorker({
  revealTab,
  preloadReveal,
  remote: remoteHosts,
  pollMs: POLL_MS,
  now: Date.now,
  reRevealMs: RE_REVEAL_MS,
  configFiles: nodeConfigFiles(),
  keybindingsFile: nodeKeybindingsFile(),
  jumpLog: nodeJumpLog(),
  formLog: nodeFormLog(),
  orcaCli: nodeOrcaCli(),
  orcaLayouts: nodeOrcaLayouts(),
  fileLinker: nodeFileLinker,
  runStats: nodeRunStats,
  statsTickMs: STATS_TICK_MS,
  updater: nodeUpdater(orcaBin()),
  updateCheckMs: UPDATE_CHECK_MS
})

export default worker.activate
export const deactivate = worker.deactivate
