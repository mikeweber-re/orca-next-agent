// The checks before a panel answer is typed into a pane on a paired host. Such a pane sends no events
// and is polled every few seconds, so what the panel shows can be old: everything is asked again at
// the press, and any doubt refuses. Pure: src/worker.ts does the reads and the send.
import { promptLines } from './preview'
import type { AgentState, RuntimeAgent } from './queue'

/** What the person was shown: the pane's state and stamp when its screen was read, and that screen's last lines (null: unreadable). */
export type SeenAsk = {
  readonly state: AgentState
  readonly updatedAt: number
  readonly prompt: readonly string[] | null
}

/** A paired pane's rendered screen, with the terminal handle that host gave for it just now. */
export type RemoteScreen = {
  readonly handle: string
  readonly lines: readonly string[]
  /** Text sitting unsent in its input box, when the host says. */
  readonly draft?: string
}

export type RemoteGate = { readonly ok: true; readonly handle: string } | { readonly ok: false; readonly why: string }

/** One wait of one pane: it takes at most one answer from the panel. */
export const askId = (key: string, ask: Pick<SeenAsk, 'state' | 'updatedAt'>): string => `${key}|${ask.state}|${ask.updatedAt}`

/** The pane is still in the wait the person was shown, by the host's own agent list; null when it is, else why not. */
export const askChanged = (seen: SeenAsk, paneKey: string, agents: readonly RuntimeAgent[]): string | null => {
  const rows = agents.filter((a) => a.paneKey === paneKey)
  const [row] = rows
  if (!row) return 'its host no longer lists it'
  if (rows.length > 1) return 'its host lists it twice'
  if (row.state !== seen.state) return `it is ${row.state} now`
  return row.updatedAt === seen.updatedAt ? null : 'it changed since the panel read it'
}

/** The prompt the person was shown is still what the screen shows, and nothing sits unsent in the input box. */
export const screenGate = (seen: SeenAsk, screen: RemoteScreen | null): RemoteGate => {
  if (!screen) return { ok: false, why: 'its screen could not be read' }
  if (seen.prompt === null || seen.prompt.length === 0) return { ok: false, why: 'the panel has not read its prompt' }
  if (screen.draft?.trim()) return { ok: false, why: 'its input box holds unsent text' }
  const now = promptLines(screen.lines)
  const same = now.length === seen.prompt.length && now.every((line, i) => line === seen.prompt?.[i])
  return same ? { ok: true, handle: screen.handle } : { ok: false, why: 'its screen shows something else now' }
}
