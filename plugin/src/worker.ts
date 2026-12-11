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
  ordered,
  pickNext,
  replaceHost,
  seed,
  summary,
  type Queue,
  type Waiting
} from './queue'
import { preloadReveal, remoteHosts, revealTab, type RemoteHosts, type RevealTab } from './reveal'

const STATUS_ID = 'needs-you'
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

/** Wait before the next poll of a host after `failures` failed polls in a row. */
export const backoffMs = (pollMs: number, failures: number): number =>
  failures === 0 ? pollMs : Math.min(pollMs * 2 ** failures, MAX_BACKOFF_MS)

type HostPoll = { readonly failures: number; readonly nextAt: number }

/** Which panes are in line and in what state: the status bar only needs a refresh when this changes. */
const lineup = (queue: Queue): string => ordered(queue).map((w) => `${entryKey(w)}=${w.state}`).join(',')

const readIncludeDone = async (orca: OrcaWorkerApi): Promise<boolean> =>
  // Off unless turned on: an idle Claude pane reports done after every turn, so done filled the queue with idle panes.
  (await orca.settings.get()).includeDone === true

const errorText = (error: unknown): string =>
  error instanceof Error ? `${(error as { code?: string }).code ?? 'error'}: ${error.message}` : String(error)

export type Deps = {
  revealTab: RevealTab
  preloadReveal: () => Promise<string | null>
  remote: RemoteHosts
  /** Poll interval for paired hosts (ms). 0 turns the timer off; presses still poll. */
  pollMs: number
  now: () => number
}

export type Worker = { activate: (orca: OrcaWorkerApi) => void; deactivate: () => void }

export const makeWorker = (deps: Deps): Worker => {
  let stop: () => void = () => undefined
  const activate = (orca: OrcaWorkerApi): void => {
    let queue: Queue = new Map()
    let lastKey: string | null = null
    let hosts: ReadonlyMap<string, HostPoll> = new Map()
    let discoveredAt = Number.NEGATIVE_INFINITY
    let lastHostError: string | null = null
    let polling: Promise<void> | null = null

    const refreshStatusBar = async (): Promise<void> => {
      const { count, asking } = summary(queue)
      await orca.host.call('statusBar.update', {
        id: STATUS_ID,
        text: count === 1 ? '1 agent needs you' : `${count} agents need you`,
        tone: asking > 0 ? 'warning' : 'accent',
        tooltip: 'Click or press Cmd+Shift+U to jump to the one that has waited longest.',
        visible: count > 0
      })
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
            queue = seed(queue, w.id, agents, includeDone)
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

    /** Drops panes whose terminal Orca no longer lists. A workspace Orca can't answer for keeps its panes. */
    const pruneClosed = async (): Promise<void> => {
      const before = queue.size
      const workspaceIds = [...new Set([...queue.values()].flatMap((w) => (w.workspaceId && w.terminalId ? [w.workspaceId] : [])))]
      for (const workspaceId of workspaceIds) {
        try {
          const { terminals, truncated } = await orca.host.call('terminal.list', { workspaceId })
          if (!truncated) queue = keepLive(queue, workspaceId, new Set(terminals.map((t) => t.id)))
        } catch (error) {
          orca.log(`prune: terminal.list ${workspaceId} failed (${errorText(error)})`)
        }
      }
      if (queue.size !== before) orca.log(`pruned ${before - queue.size} pane(s) whose terminal is gone`)
    }

    /** Reads the paired hosts again; their panes leave the line when Orca stops listing them. */
    const discoverHosts = async (now: number): Promise<void> => {
      discoveredAt = now
      try {
        const listed = new Set(await deps.remote.listHosts())
        const before = hosts
        hosts = new Map([...listed].map((id) => [id, before.get(id) ?? { failures: 0, nextAt: 0 }]))
        queue = keepHosts(queue, listed)
        const changed = before.size !== hosts.size || [...listed].some((id) => !before.has(id))
        if (changed || lastHostError !== null) orca.log(`paired hosts: ${[...listed].join(', ') || 'none'}`)
        lastHostError = null
      } catch (error) {
        const text = errorText(error)
        if (text !== lastHostError) orca.log(`paired hosts: list failed (${text}); keeping ${hosts.size} known host(s)`)
        lastHostError = text
      }
    }

    const pollHost = async (hostId: string, includeDone: boolean, now: number): Promise<void> => {
      const failures = hosts.get(hostId)?.failures ?? 0
      const next = (poll: HostPoll): void => {
        if (hosts.has(hostId)) hosts = new Map([...hosts, [hostId, poll]])
      }
      try {
        const agents = await deps.remote.listAgents(hostId)
        if (!hosts.has(hostId)) return
        queue = replaceHost(queue, hostId, agents, includeDone)
        if (failures > 0) orca.log(`host ${hostId} answers again after ${failures} failed poll(s)`)
        next({ failures: 0, nextAt: now + deps.pollMs })
      } catch (error) {
        const failed = failures + 1
        if (failed === 1) orca.log(`host ${hostId} poll failed (${errorText(error)}); backing off`)
        if (failed >= DROP_AFTER_FAILURES) queue = replaceHost(queue, hostId, [], includeDone)
        next({ failures: failed, nextAt: now + backoffMs(deps.pollMs, failed) })
      }
    }

    /**
     * Polls the paired hosts that are due: answered more than `pollMs` ago, or failing and past their
     * backoff. A paired host takes about half a second to answer, so a press does not poll a host the
     * timer just read; the line it picks from is at most `pollMs` old. One refresh runs at a time; a
     * second caller waits for it.
     */
    const refreshRemote = (): Promise<void> =>
      (polling ??= (async () => {
        const now = deps.now()
        if (now - discoveredAt >= DISCOVER_EVERY_MS) await discoverHosts(now)
        const includeDone = await readIncludeDone(orca)
        const before = lineup(queue)
        const due = [...hosts].filter(([, h]) => h.nextAt <= now)
        await Promise.all(due.map(([id]) => pollHost(id, includeDone, now)))
        if (lineup(queue) !== before) await refreshStatusBar()
      })().finally(() => {
        polling = null
      }))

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
     * 1. Activate the pane's tab (workspace, tab, pane) through Orca's runtime.
     * 2. Else open its workspace, then focus the pane: right workspace, but Orca keeps that
     *    workspace's last tab on screen.
     * 3. Else focus the pane alone, or say what is missing.
     */
    const jump = async (target: Waiting): Promise<string> => {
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
        if (revealed.ok) return `Jumped to ${label} (${target.state})`
      }
      const opened = target.workspaceId ? await openWorkspace(target.workspaceId) : false
      const focused = target.terminalId ? await focusPane(target.terminalId) : false
      if (opened && focused) return `Opened the workspace for ${label} (${target.state}) and focused its pane; its tab may not be in front`
      if (opened) return `Opened the workspace for ${label} (${target.state}); pane focus was not available`
      if (focused) return `Focused ${label} (${target.state}), but Orca may still show another workspace`
      return `${label} needs you, but Orca did not tie it to a workspace or terminal`
    }

    orca.events.on('agent.status.changed', async (event) => {
      queue = applyEvent(queue, event, await readIncludeDone(orca))
      orca.log(
        `status ${event.state} main=${event.mainAgent?.state ?? '-'} -> ${effectiveState(event).state} pane=${event.paneKey} terminal=${event.terminalId ?? '-'} queue=${queue.size}`
      )
      await refreshStatusBar()
    })

    orca.events.on('workspace.removed', async ({ workspaceId }) => {
      queue = dropWorkspace(queue, workspaceId)
      await refreshStatusBar()
    })

    orca.commands.register('next', async () => {
      queue = keepCounted(queue, await readIncludeDone(orca))
      await pruneClosed()
      await Promise.race([refreshRemote(), new Promise((resolve) => setTimeout(resolve, PRESS_WAIT_MS))])
      await refreshStatusBar()
      const now = Date.now()
      orca.log(
        `queue: ${ordered(queue).map((w) => `${w.title ?? w.paneKey}=${w.state}/${Math.round((now - w.since) / 1000)}s`).join(', ') || 'empty'}`
      )
      const target = pickNext(queue, lastKey)
      if (!target) return 'No agent needs you right now'
      lastKey = entryKey(target)
      const message = await jump(target)
      orca.log(message)
      return message
    })

    void refreshStatusBar()
      .then(seedFromHost)
      .then(() => refreshRemote())
      .catch((error: unknown) => orca.log(`start failed (${errorText(error)})`))
    void deps.preloadReveal().then((error) => orca.log(error ? `tab reveal unavailable (${error}); presses fall back to host focus` : 'tab reveal ready'))
    if (deps.pollMs > 0) {
      const timer = setInterval(() => void refreshRemote().catch((error: unknown) => orca.log(`poll failed (${errorText(error)})`)), deps.pollMs)
      // Node timers keep the process alive; the worker should not.
      ;(timer as unknown as { unref?: () => void }).unref?.()
      stop = () => clearInterval(timer)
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

const worker = makeWorker({ revealTab, preloadReveal, remote: remoteHosts, pollMs: POLL_MS, now: Date.now })

export default worker.activate
export const deactivate = worker.deactivate
