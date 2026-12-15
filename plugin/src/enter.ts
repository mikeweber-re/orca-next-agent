// The panel's Enter button: where it presses Enter (the pane the last jump opened) and whether it
// can. Pure: src/worker.ts tracks the target and sends the key.

/** The pane the most recent jump opened, from any source (Jump to next, a card's Jump, the key, auto, idle). */
export type JumpTarget = {
  /** Its local terminal; null for a paired host's pane, or when Orca named no terminal. */
  readonly terminalId: string | null
  readonly title: string
  /** On a paired host: host `terminal.sendText` reaches this machine only. */
  readonly remote: boolean
}

/** What the panel's Enter button shows: enabled with the target's title, or disabled and why. */
export type EnterState =
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly why: string }

export const NO_TARGET: EnterState = { ok: false, why: 'Jump to an agent first; Enter goes to the last one you jumped to' }

/** Whether Enter can go to `target`; `live` answers whether its terminal is still open. */
export const enterState = (target: JumpTarget | null, live: (terminalId: string) => boolean): EnterState => {
  if (!target) return NO_TARGET
  if (target.remote) return { ok: false, why: `${target.title} is on a paired host; Enter reaches this machine only` }
  if (!target.terminalId) return { ok: false, why: `Orca named no terminal for ${target.title}` }
  if (!live(target.terminalId)) return { ok: false, why: `${target.title} is gone (its terminal closed)` }
  return { ok: true, title: target.title }
}

/** The button's title. */
export const enterTitle = (state: EnterState): string => (state.ok ? `Press Enter in ${state.title}` : state.why)

/**
 * Enter alone, as raw bytes sent with `enter: false` (like Esc in src/formdelay.ts): `terminal.sendText`
 * refuses empty text (its schema wants 1+ characters) and so does the CLI's `--text`.
 */
export const ENTER = '\r'
