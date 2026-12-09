// Next Agent: one shortcut jumps to the agent pane that has waited longest for you.
// Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'

import {
  applyEvent,
  dropWorkspace,
  effectiveState,
  entryKey,
  keepCounted,
  keepLive,
  ordered,
  pickNext,
  seed,
  summary,
  type Queue,
  type Waiting
} from './queue'
import { preloadReveal, revealTab, type RevealTab } from './reveal'

const STATUS_ID = 'needs-you'

const readIncludeDone = async (orca: OrcaWorkerApi): Promise<boolean> =>
  // Off unless turned on: an idle Claude pane reports done after every turn, so done filled the queue with idle panes.
  (await orca.settings.get()).includeDone === true

const errorText = (error: unknown): string =>
  error instanceof Error ? `${(error as { code?: string }).code ?? 'error'}: ${error.message}` : String(error)

export type Deps = { revealTab: RevealTab; preloadReveal: () => Promise<string | null> }

export const makeActivate = (deps: Deps) => (orca: OrcaWorkerApi): void => {
  let queue: Queue = new Map()
  let lastKey: string | null = null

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

  void refreshStatusBar().then(seedFromHost)
  void deps.preloadReveal().then((error) => orca.log(error ? `tab reveal unavailable (${error}); presses fall back to host focus` : 'tab reveal ready'))
}

export default makeActivate({ revealTab, preloadReveal })
