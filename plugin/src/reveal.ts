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
// names the hosts it leaves out (`hostScope.omittedHostIds`), so the worker reads paired hosts from
// there and asks each one for its agents with a RuntimeClient bound to that environment, as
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

export type RevealResult = { ok: true } | { ok: false; reason: string }
export type RevealTab = (terminalId: string) => Promise<RevealResult>

export type RemoteHosts = {
  /** Paired hosts this Orca knows about, as execution host ids (`runtime:...`). */
  listHosts: () => Promise<readonly string[]>
  listAgents: (hostId: string) => Promise<readonly RuntimeAgent[]>
  reveal: (pane: RemotePane) => Promise<RevealResult>
  /** The newest lines of a paired pane's terminal, at most `maxLines`; null when that host lists no terminal for the pane. */
  readTail: (pane: RemotePane, maxLines: number) => Promise<readonly string[] | null>
}

const OUT = '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out'
const ORCA_CLIENT = `${OUT}/cli/runtime/client.js`
const STORE_EXECUTION = `${OUT}/shared/remote-runtime/host-store/runtime-environment-store-execution.js`
const RUNTIME_PREFIX = 'runtime:'

type RuntimeCall = (method: string, params: Record<string, unknown>) => Promise<{ result: unknown }>
type ShowResult = { terminal: { worktreeId?: string | null; tabId?: string | null; leafId?: string | null } }
type RevealReply = { reveal: { navigated?: boolean } }
type AgentListReply = { agents: RuntimeAgent[]; hostScope?: { omittedHostIds?: string[] } }
type TerminalListReply = { terminals: { handle: string; tabId?: string | null; leafId?: string | null }[] }
type TerminalReadReply = { terminal: { tail: string[] } }

export const toRuntimeHostId = (environmentId: string): string => `${RUNTIME_PREFIX}${encodeURIComponent(environmentId)}`

/** The environment id inside a `runtime:` host id, or null for any other kind of host (local, ssh). */
export const environmentOf = (hostId: string): string | null =>
  hostId.startsWith(RUNTIME_PREFIX) && hostId.length > RUNTIME_PREFIX.length
    ? decodeURIComponent(hostId.slice(RUNTIME_PREFIX.length))
    : null

/** Paired runtime hosts among the ones the local runtime says it left out. SSH hosts are reached through the local runtime already. */
export const pairedHosts = (omittedHostIds: readonly string[]): readonly string[] =>
  [...new Set(omittedHostIds.filter((id) => environmentOf(id) !== null))]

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

const loadClient = (environment: string | null = null): Promise<RuntimeCall> => {
  const cached = clients.get(environment)
  if (cached) return cached
  const loading = Promise.resolve().then((): RuntimeCall => {
    const load = createRequire(ORCA_CLIENT)
    if (environment !== null) {
      // The CLI runs Orca's environment store in-process (`useInlineEnvironmentStoreForCli` at its
      // start); without it the store spawns a worker file that only exists in the app bundle. It
      // throws once the placement is sealed, which means an earlier call already chose.
      try {
        ;(load(STORE_EXECUTION) as { useInlineEnvironmentStoreForCli: () => void }).useInlineEnvironmentStoreForCli()
      } catch {
        // already set
      }
    }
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

export const revealTab: RevealTab = async (terminalId) => {
  try {
    const call = await loadClient()
    const { terminal } = (await call('terminal.show', { terminal: terminalId })).result as ShowResult
    if (!terminal.worktreeId || !terminal.tabId) return { ok: false, reason: 'terminal.show gave no workspace or tab' }
    return revealed(await call('terminal.reveal', { worktreeId: terminal.worktreeId, tabId: terminal.tabId, leafId: terminal.leafId ?? null }))
  } catch (error) {
    return { ok: false, reason: errorMessage(error) }
  }
}

export const remoteHosts: RemoteHosts = {
  listHosts: async () => {
    const reply = (await (await loadClient())('agent.list', {})).result as AgentListReply
    return pairedHosts(reply.hostScope?.omittedHostIds ?? [])
  },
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
    const environment = environmentOf(pane.hostId)
    if (environment === null) throw new Error(`${pane.hostId} is not a paired runtime host`)
    const call = await loadClient(environment)
    const { terminals } = (await call('terminal.list', { worktree: `id:${pane.worktreeId}` })).result as TerminalListReply
    const terminal = findPaneTerminal(terminals, pane)
    if (!terminal) return null
    return ((await call('terminal.read', { terminal: terminal.handle, limit: maxLines })).result as TerminalReadReply).terminal.tail
  }
}
