// Brings a terminal's workspace, tab and pane to the front of Orca's window.
//
// Host API 1.10 has no call for this. `terminal.focus` (and `orca terminal switch`, the same runtime
// call) reveals the pane without the renderer's "focused" presentation, so Orca focuses the pane
// inside its tab but leaves another workspace or tab on screen. Orca's runtime has `terminal.reveal`
// (activate worktree, then tab and leaf, then focus), the call its own CLI uses to show a paired
// terminal on this desktop, but only local runtime clients can make it. So the worker loads Orca's
// CLI RuntimeClient once (about 2 s, done at start) and then makes two calls per press (about 10 ms):
// `terminal.show` for the tab and leaf, then `terminal.reveal`.
//
// NOTE: this leans on Orca internals (the CLI's RuntimeClient path and the `terminal.reveal` RPC) as
// of 1.4.301. If an Orca update moves them it fails, the worker logs `activate tab ... failed` and
// falls back to host calls. Drop it once the host API can activate a tab.
import { createRequire } from 'node:module'

export type RevealResult = { ok: true } | { ok: false; reason: string }
export type RevealTab = (terminalId: string) => Promise<RevealResult>

const ORCA_CLIENT = '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out/cli/runtime/client.js'

type RuntimeCall = (method: string, params: Record<string, unknown>) => Promise<{ result: unknown }>
type ShowResult = { terminal: { worktreeId?: string | null; tabId?: string | null; leafId?: string | null } }
type RevealReply = { reveal: { navigated?: boolean } }

let client: Promise<RuntimeCall> | null = null

/** Loads Orca's local runtime client once. Null pairing and environment keep it on this machine. */
const loadClient = (): Promise<RuntimeCall> =>
  (client ??= Promise.resolve().then(() => {
    const { RuntimeClient } = createRequire(ORCA_CLIENT)(ORCA_CLIENT) as {
      RuntimeClient: new (userDataPath: undefined, timeoutMs: number, pairing: null, environment: null) => { call: RuntimeCall }
    }
    const runtime = new RuntimeClient(undefined, 5000, null, null)
    return (method, params) => runtime.call(method, params)
  })).catch((error: unknown) => {
    client = null
    throw error
  })

/** Starts loading the client so the first press does not wait for it. */
export const preloadReveal = (): Promise<string | null> =>
  loadClient().then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

export const revealTab: RevealTab = async (terminalId) => {
  try {
    const call = await loadClient()
    const { terminal } = (await call('terminal.show', { terminal: terminalId })).result as ShowResult
    if (!terminal.worktreeId || !terminal.tabId) return { ok: false, reason: 'terminal.show gave no workspace or tab' }
    const { reveal } = (
      await call('terminal.reveal', { worktreeId: terminal.worktreeId, tabId: terminal.tabId, leafId: terminal.leafId ?? null })
    ).result as RevealReply
    return reveal.navigated === true ? { ok: true } : { ok: false, reason: 'Orca did not move to the tab' }
  } catch (error) {
    return { ok: false, reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) }
  }
}
