// Next Agent: one shortcut jumps to the agent pane that has waited longest for you.
// Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'

import { applyEvent, dropWorkspace, effectiveState, keepLive, ordered, pickNext, summary, type Queue, type Waiting } from './queue'

const STATUS_ID = 'needs-you'
const DEFAULT_CLI = '/Applications/Orca.app/Contents/Resources/bin/orca'

type Settings = { includeDone: boolean; focusPane: boolean; orcaCli: string }

const readSettings = async (orca: OrcaWorkerApi): Promise<Settings> => {
  const all = await orca.settings.get()
  return {
    // Off unless turned on: an idle Claude pane reports done after every turn, so done filled the queue with idle panes.
    includeDone: all.includeDone === true,
    focusPane: all.focusPane !== false,
    orcaCli: typeof all.orcaCli === 'string' && all.orcaCli !== '' ? all.orcaCli : DEFAULT_CLI
  }
}

/** The plugin API can show a workspace but not a pane, so the CLI does the pane switch. Resolves with its output for the log. */
const switchPane = (cli: string, terminalId: string): Promise<{ ok: boolean; out: string }> =>
  new Promise((resolve) => {
    execFile(cli, ['terminal', 'switch', '--terminal', terminalId, '--json'], { timeout: 3000 }, (error, stdout, stderr) =>
      resolve({ ok: error === null, out: `${stdout ?? ''}${stderr ?? ''}`.trim().slice(0, 300) })
    )
  })

/** The terminal handles Orca lists now, or null when the CLI can't answer (then nothing is pruned). */
const listTerminals = (cli: string): Promise<ReadonlySet<string> | null> =>
  new Promise((resolve) => {
    execFile(cli, ['terminal', 'list', '--json'], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve(null)
      try {
        const handles = new Set<string>()
        const walk = (o: unknown): void => {
          if (Array.isArray(o)) o.forEach(walk)
          else if (o && typeof o === 'object') {
            const h = (o as { handle?: unknown }).handle
            if (typeof h === 'string' && h.startsWith('term_')) handles.add(h)
            Object.values(o).forEach(walk)
          }
        }
        walk(JSON.parse(stdout))
        resolve(handles)
      } catch {
        resolve(null)
      }
    })
  })

/** Swappable in tests, so they never run the real Orca CLI. */
export const deps = { switchPane, listTerminals }

export default function activate(orca: OrcaWorkerApi): void {
  let queue: Queue = new Map()
  let lastPaneKey: string | null = null

  const refreshStatusBar = async (): Promise<void> => {
    const { count, blocked } = summary(queue)
    await orca.host.call('statusBar.update', {
      id: STATUS_ID,
      text: count === 1 ? '1 agent needs you' : `${count} agents need you`,
      tone: blocked > 0 ? 'warning' : 'accent',
      tooltip: blocked > 0 ? `${blocked} blocked on a prompt. Click to jump.` : 'Click to jump to the next one.',
      visible: count > 0
    })
  }

  const jump = async (target: Waiting, settings: Settings): Promise<string> => {
    const label = target.title ?? target.paneKey
    if (settings.focusPane && target.terminalId) {
      const res = await deps.switchPane(settings.orcaCli, target.terminalId)
      orca.log(`switch ${target.terminalId} ok=${res.ok} out=${res.out || '-'}`)
      if (res.ok) return `Jumped to ${label} (${target.state})`
    }
    if (target.workspaceId) {
      await orca.host.call('workspace.open', { workspaceId: target.workspaceId })
      return `Opened the workspace for ${label} (${target.state}); pane focus was not available`
    }
    return `${label} needs you, but Orca did not tie it to a workspace or terminal`
  }

  orca.events.on('agent.status.changed', async (event) => {
    const { includeDone } = await readSettings(orca)
    queue = applyEvent(queue, event, includeDone)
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
    const settings = await readSettings(orca)
    const live = await deps.listTerminals(settings.orcaCli)
    if (live) {
      const before = queue.size
      queue = keepLive(queue, live)
      if (queue.size !== before) {
        orca.log(`pruned ${before - queue.size} pane(s) whose terminal is gone`)
        await refreshStatusBar()
      }
    }
    const now = Date.now()
    orca.log(`queue: ${ordered(queue).map((w) => `${w.title ?? w.paneKey}=${w.state}/${Math.round((now - w.since) / 1000)}s`).join(', ') || 'empty'}`)
    const target = pickNext(queue, lastPaneKey)
    if (!target) return 'No agent needs you right now'
    lastPaneKey = target.paneKey
    const message = await jump(target, settings)
    orca.log(message)
    return message
  })

  void refreshStatusBar()
}
