// Talks to Orca's runtimes through Orca's own CLI RuntimeClient: brings a pane's tab forward, finds
// the paired hosts this Orca knows about, and lists the agents on each of them.
//
// Host API 1.10 has no call that activates a tab. `terminal.focus` (and `orca terminal switch`, the
// same runtime call) reveals the pane without the renderer's "focused" presentation, so Orca focuses
// the pane inside its tab but leaves another workspace or tab on screen. Orca's runtime has
// `terminal.reveal` (activate worktree, then tab and leaf, then focus), the call its own CLI uses to
// show a paired terminal on this desktop, but only local runtime clients can make it. So the worker
// loads the CLI RuntimeClient once (about 2 s, done at start) and makes two calls per press (about
// 10 ms): `terminal.show` for the tab and leaf, then `terminal.reveal`.
//
// The host API also only sees this machine's runtime: agents on a paired Orca server send no
// `agent.status.changed` events and are missing from `agents.list`. The local runtime's `agent.list`
// names the hosts it leaves out (`hostScope.omittedHostIds`), and Orca's environment store holds every
// saved pairing, so the worker reads paired hosts from both and asks each one for its agents with a RuntimeClient bound to that environment, as
// `orca agent list --environment <env>` does. A pane on a paired host is revealed by the local
// desktop with `executionHostId: "runtime:<envId>"`, as Orca's CLI does in
// `cli/terminals/paired-terminal-desktop-reveal.js`.
//
// NOTE: this leans on Orca internals (the CLI's RuntimeClient path, its environment store switch,
// `agent.list` and `terminal.reveal`) as of 1.4.305. If an Orca update moves them, calls fail, the
// worker logs it, local presses fall back to host calls, and paired hosts drop out of the count.
// Drop it once the host API covers tab activation and paired hosts.
import { createRequire } from 'node:module'

import type { RemotePane, RuntimeAgent } from './queue'
import type { RemoteScreen } from './remoteanswer'

export type RevealResult = { ok: true } | { ok: false; reason: string }
export type RevealTab = (terminalId: string) => Promise<RevealResult>

/** A saved pairing: its execution host id, and the name the person gave it. */
export type SavedHost = { readonly id: string; readonly name?: string }

export type RemoteHosts = {
  /** Paired hosts this Orca knows about, as execution host ids (`runtime:...`). */
  listHosts: () => Promise<readonly string[]>
  /** The hosts saved in Orca's environment store. Their records hold pairing secrets: only the id and the name leave this call. */
  listSavedHosts: () => Promise<readonly SavedHost[]>
  listAgents: (hostId: string) => Promise<readonly RuntimeAgent[]>
  reveal: (pane: RemotePane) => Promise<RevealResult>
  /** The newest lines of a paired pane's terminal, at most `maxLines`; null when that host lists no terminal for the pane. */
  readTail: (pane: RemotePane, maxLines: number) => Promise<readonly string[] | null>
  /**
   * What a paired pane's terminal shows right now, and its handle, looked up again on each call; null when the host lists
   * no terminal for the pane or gives no rendered screen. Absent: paired panes cannot be answered from the panel.
   */
  readScreen?: (pane: RemotePane) => Promise<RemoteScreen | null>
}

const OUT = '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out'
const ORCA_CLIENT = `${OUT}/cli/runtime/client.js`
const STORE_EXECUTION = `${OUT}/shared/remote-runtime/host-store/runtime-environment-store-execution.js`
const STORE = `${OUT}/shared/remote-runtime/host-store/runtime-environment-store.js`
const PROFILE = `${OUT}/cli/runtime/profile/metadata.js`
const RUNTIME_PREFIX = 'runtime:'
/** Longest wait for the environment store, a local file read. */
const STORE_WAIT_MS = 3_000

type RuntimeCall = (method: string, params: Record<string, unknown>) => Promise<{ result: unknown }>
/**
 * The fields of the runtime's `terminal.show` this file reads. A handle whose pane is gone still
 * answers ok, with `orphaned: true` and a `pty:<id>` tab and leaf that no tab has (Orca 1.4.310).
 */
export type ShownTerminal = { worktreeId?: string | null; tabId?: string | null; leafId?: string | null; orphaned?: boolean }
type ShowResult = { terminal: ShownTerminal }
type RevealReply = { reveal: { navigated?: boolean } }
type AgentListReply = { agents: RuntimeAgent[]; hostScope?: { omittedHostIds?: string[] } }
type TerminalListReply = { terminals: { handle: string; tabId?: string | null; leafId?: string | null }[] }
type TerminalReadReply = { terminal: { tail: string[]; source?: string; draft?: string | null } }

export const toRuntimeHostId = (environmentId: string): string => `${RUNTIME_PREFIX}${encodeURIComponent(environmentId)}`

/** The environment id inside a `runtime:` host id, or null for any other kind of host (local, ssh). */
export const environmentOf = (hostId: string): string | null =>
  hostId.startsWith(RUNTIME_PREFIX) && hostId.length > RUNTIME_PREFIX.length
    ? decodeURIComponent(hostId.slice(RUNTIME_PREFIX.length))
    : null

/** Paired runtime hosts among the ones the local runtime says it left out. SSH hosts are reached through the local runtime already. */
export const pairedHosts = (omittedHostIds: readonly string[]): readonly string[] =>
  [...new Set(omittedHostIds.filter((id) => environmentOf(id) !== null))]

/** The hosts of saved environment records, once each. Reads `id` and `name` alone, so nothing else in a record is kept. */
export const savedHosts = (records: unknown): readonly SavedHost[] => {
  if (!Array.isArray(records)) return []
  const hosts = records.flatMap((record: unknown): SavedHost[] => {
    if (typeof record !== 'object' || record === null) return []
    const { id, name } = record as { id?: unknown; name?: unknown }
    if (typeof id !== 'string' || id === '') return []
    return [{ id: toRuntimeHostId(id), ...(typeof name === 'string' && name.trim() ? { name: name.trim() } : {}) }]
  })
  return [...new Map(hosts.map((h) => [h.id, h])).values()]
}

/** Every host a source names, once each. A source that failed says nothing about its hosts, so the ones known before stay. */
export const mergeHosts = (known: Iterable<string>, sources: readonly PromiseSettledResult<readonly string[]>[]): readonly string[] => [
  ...new Set([
    ...sources.flatMap((s) => (s.status === 'fulfilled' ? s.value : [])),
    ...(sources.some((s) => s.status === 'rejected') ? known : [])
  ])
]

/** The `terminal.reveal` params that show a paired host's pane on this desktop. */
export const remoteRevealParams = (pane: RemotePane): Record<string, unknown> => ({
  worktreeId: pane.worktreeId,
  tabId: pane.tabId,
  leafId: pane.leafId,
  executionHostId: pane.hostId
})

/** The terminal in a paired host's `terminal.list` that shows this pane (same tab, and same leaf when the pane names one). */
export const findPaneTerminal = <T extends { tabId?: string | null; leafId?: string | null }>(terminals: readonly T[], pane: RemotePane): T | undefined =>
  terminals.find((t) => t.tabId === pane.tabId && (pane.leafId === null || t.leafId === pane.leafId))

/** One client per runtime: null is this machine's desktop, else a paired environment id. */
const clients = new Map<string | null, Promise<RuntimeCall>>()

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 300)

/**
 * The CLI runs Orca's environment store in-process (`useInlineEnvironmentStoreForCli` at its start);
 * without it the store spawns a worker file that only exists in the app bundle. It throws once the
 * placement is sealed, which means an earlier call already chose.
 */
const runStoreInline = (load: (id: string) => unknown): void => {
  try {
    ;(load(STORE_EXECUTION) as { useInlineEnvironmentStoreForCli: () => void }).useInlineEnvironmentStoreForCli()
  } catch {
    // already set
  }
}

const loadClient = (environment: string | null = null): Promise<RuntimeCall> => {
  const cached = clients.get(environment)
  if (cached) return cached
  const loading = Promise.resolve().then((): RuntimeCall => {
    const load = createRequire(ORCA_CLIENT)
    if (environment !== null) runStoreInline(load)
    const { RuntimeClient } = load(ORCA_CLIENT) as {
      RuntimeClient: new (userDataPath: undefined, timeoutMs: number, pairing: null, environment: string | null) => { call: RuntimeCall }
    }
    const runtime = new RuntimeClient(undefined, 5000, null, environment)
    return (method, params) => runtime.call(method, params)
  })
  clients.set(environment, loading)
  loading.catch(() => clients.delete(environment))
  return loading
}

/** Starts loading the local client so the first press does not wait for it. */
export const preloadReveal = (): Promise<string | null> =>
  loadClient().then(
    () => null,
    (error: unknown) => errorMessage(error)
  )

const revealed = (reply: { result: unknown }): RevealResult =>
  (reply.result as RevealReply).reveal.navigated === true ? { ok: true } : { ok: false, reason: 'Orca did not move to the tab' }

export type RevealTarget = { worktreeId: string; tabId: string; leafId: string | null }

/**
 * The `terminal.reveal` params for a `terminal.show` answer, or why there is nothing to reveal.
 * `connected: false` is not a reason: Orca also reports it for a live pane that is parked or not
 * mounted yet, and revealing that tab is what brings it back.
 */
export const revealTarget = (terminal: ShownTerminal): { ok: true; target: RevealTarget } | { ok: false; reason: string } => {
  if (terminal.orphaned === true) return { ok: false, reason: 'the terminal is orphaned (its pane was closed)' }
  if (!terminal.worktreeId || !terminal.tabId) return { ok: false, reason: 'terminal.show gave no workspace or tab' }
  return { ok: true, target: { worktreeId: terminal.worktreeId, tabId: terminal.tabId, leafId: terminal.leafId ?? null } }
}

/**
 * The one other live terminal titled `title`, among a workspace's `terminal.list`, for a pane whose
 * own terminal would not reveal (closed and reopened under a new handle). Null when none or several
 * match, or the pane has no title: a guess between two panes is worse than the plain fallback.
 */
export const sameTitleTerminal = (terminals: readonly { id: string; title?: string }[], title: string | null | undefined, failedId: string): string | null => {
  const wanted = title?.trim()
  if (!wanted) return null
  const matches = terminals.filter((t) => t.id !== failedId && t.title?.trim() === wanted)
  return matches.length === 1 ? (matches[0]?.id ?? null) : null
}

export const revealTab: RevealTab = async (terminalId) => {
  try {
    const call = await loadClient()
    const { terminal } = (await call('terminal.show', { terminal: terminalId })).result as ShowResult
    const shown = revealTarget(terminal)
    if (!shown.ok) return shown
    return revealed(await call('terminal.reveal', shown.target))
  } catch (error) {
    return { ok: false, reason: errorMessage(error) }
  }
}

/** Rejects when `work` takes longer than `ms`. */
const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

const readSavedHosts = async (): Promise<readonly SavedHost[]> => {
  const load = createRequire(ORCA_CLIENT)
  runStoreInline(load)
  const { getDefaultUserDataPath } = load(PROFILE) as { getDefaultUserDataPath: () => string }
  const { listEnvironments } = load(STORE) as { listEnvironments: (userDataPath: string) => Promise<unknown> }
  return savedHosts(await listEnvironments(getDefaultUserDataPath()))
}

/** More rows than any screen shows. */
const SCREEN_LINES = 400

/** A paired pane's terminal handle, asked of its host now, with the client that reaches it. */
const paneTerminal = async (pane: RemotePane): Promise<{ readonly call: RuntimeCall; readonly handle: string } | null> => {
  const environment = environmentOf(pane.hostId)
  if (environment === null) throw new Error(`${pane.hostId} is not a paired runtime host`)
  const call = await loadClient(environment)
  const { terminals } = (await call('terminal.list', { worktree: `id:${pane.worktreeId}` })).result as TerminalListReply
  const terminal = findPaneTerminal(terminals, pane)
  return terminal ? { call, handle: terminal.handle } : null
}

export const remoteHosts: RemoteHosts = {
  listHosts: async () => {
    const reply = (await (await loadClient())('agent.list', {})).result as AgentListReply
    return pairedHosts(reply.hostScope?.omittedHostIds ?? [])
  },
  // The store's own error text may quote a record, so it is not passed on.
  listSavedHosts: () =>
    within(readSavedHosts(), STORE_WAIT_MS).catch(() => {
      throw new Error("Orca's environment store could not be read")
    }),
  listAgents: async (hostId) => {
    const environment = environmentOf(hostId)
    if (environment === null) throw new Error(`${hostId} is not a paired runtime host`)
    return ((await (await loadClient(environment))('agent.list', {})).result as AgentListReply).agents
  },
  reveal: async (pane) => {
    try {
      return revealed(await (await loadClient())('terminal.reveal', remoteRevealParams(pane)))
    } catch (error) {
      return { ok: false, reason: errorMessage(error) }
    }
  },
  // A paired host's `agent.list` names no terminal, so find the pane's terminal by its tab and leaf
  // in that host's `terminal.list` for the worktree, as `orca terminal list --worktree id:...` does.
  readTail: async (pane, maxLines) => {
    const found = await paneTerminal(pane)
    if (!found) return null
    return ((await found.call('terminal.read', { terminal: found.handle, limit: maxLines })).result as TerminalReadReply).terminal.tail
  },
  readScreen: async (pane) => {
    const found = await paneTerminal(pane)
    if (!found) return null
    const { terminal } = (await found.call('terminal.read', { terminal: found.handle, screen: true, limit: SCREEN_LINES })).result as TerminalReadReply
    // Accumulated output keeps a prompt after it was answered, so only a rendered screen counts.
    if (terminal.source !== 'screen') return null
    return { handle: found.handle, lines: terminal.tail, ...(terminal.draft ? { draft: terminal.draft } : {}) }
  }
}
