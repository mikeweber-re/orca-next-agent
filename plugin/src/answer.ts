// Which pane a panel answer may type into. Pure: no Orca calls (src/worker.ts sends the text).
import type { Queue } from './queue'

export type AnswerTarget =
  | { readonly ok: true; readonly terminalId: string; readonly label: string }
  | { readonly ok: false; readonly message: string }

/**
 * The local terminal for the pane with this key, while it is still in the queue (snoozed counts).
 * Paired-host panes are refused: host `terminal.sendText` reaches this machine only.
 */
export const answerTarget = (queue: Queue, key: string): AnswerTarget => {
  const pane = queue.get(key)
  if (!pane) return { ok: false, message: 'That agent no longer needs you' }
  const label = pane.title ?? pane.paneKey
  if (pane.remote) return { ok: false, message: `${label} is on a paired host; jump to it to answer` }
  if (!pane.terminalId) return { ok: false, message: `Orca named no terminal for ${label}; jump to it to answer` }
  return { ok: true, terminalId: pane.terminalId, label }
}
