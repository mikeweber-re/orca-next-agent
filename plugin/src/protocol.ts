// The panel <-> worker contract, declared once: src/html/ (the panel) and src/worker.ts both read it.
import type { AgentStatsPayload } from './agentstats'
import type { Controls } from './categories'
import type { Config, ConfigPatch } from './config'
import type { BackState } from './back'
import type { EnterState } from './enter'
import type { ButtonTarget } from './focus'
import type { ArrowKey } from './buttons'
import type { DecisionsPayload } from './decisions'
import type { PanelEvent } from './events'
import type { Feed, PanelAnswerKind } from './feed'
import type { KeyHints } from './keys'
import type { PaneLists } from './panes'
import type { RowOffer } from './rowanswer'
import type { PermissionRow } from './settings-schema'
import type { UpdateState } from './update'

/** One agent in line, as the panel draws it. */
export type PanelRow = {
  /** The queue's entry key; `queue.jump` takes it. */
  readonly key: string
  readonly title: string
  readonly state: 'blocked' | 'waiting' | 'done'
  /** The agent kind (claude, codex, ...), once Orca named it. */
  readonly agent?: string
  /** When the agent entered this state (ms). */
  readonly since: number
  /** The paired host's name, or its id when it has none; absent for this machine. */
  readonly host?: string
  /** A paired host's pane whose prompt the panel has read and may still answer, once per wait (src/remoteanswer.ts). */
  readonly answerable?: true
  /** The tool call the agent is waiting to run, e.g. "Bash `git push --force`" (see src/pending.ts). */
  readonly pending?: string
  /** The whole tool call, only when `pending` leaves some of it out (cut, or a multi-line command). */
  readonly pendingFull?: string
  /** What the closed row may answer, and the call it answers (src/rowanswer.ts); absent: only Jump. This machine's panes only. */
  readonly offer?: RowOffer
  /** Pinned to the front of the line. */
  readonly pinned?: true
  /**
   * The last lines of its terminal (`preview.lines`, cleaned), when `preview.enabled`. Absent: not read
   * yet, or previews are off. null: Orca could not read it. '' : the terminal shows nothing.
   */
  readonly preview?: string | null
  /**
   * What the agent asks, in full: its last message, cleaned and capped (see `cleanPrompt` in
   * src/preview.ts). Only with `preview.cleanup`, and only when it differs from `preview`.
   */
  readonly prompt?: string
  /** The pane's workspace name, when `workspace.list` knows it. */
  readonly workspace?: string
  /** The workspace's project (repository or folder) name, when known. */
  readonly project?: string
}

/** A snoozed agent, as the panel's "Snoozed" section draws it. */
export type SnoozedRow = PanelRow & {
  /** When the snooze runs out (ms). */
  readonly until: number
}

/** A call an approve rule answered by itself (see src/rules.ts), shown for a while. */
export type AutoApprovedRow = {
  readonly title: string
  /** The call, e.g. "Bash `npm test`". */
  readonly summary: string
  /** The button pressed. */
  readonly answer: string
  readonly at: number
}

/**
 * The line and the snoozed agents, as `queue.get` answers and `queue.changed` posts, and the calls
 * approve rules answered in the last minute, newest first (absent when none).
 */
export type PanelLine = { rows: PanelRow[]; snoozed: SnoozedRow[]; autoApproved?: AutoApprovedRow[] }

/** The key names panels show in their hints (Orca's keybindings over the defaults); null while the shortcuts are off. */
export type KeyHintsPayload = { readonly keys: KeyHints | null }

/** The files the settings view can open. */
export type PanelFile = 'config' | 'jumps' | 'autoFormLog'

export type HoldAction = 'snooze' | 'unsnooze' | 'pin' | 'unpin'

/** An agent whose terminal closed while it waited (see src/stalled.ts). */
export type StalledRow = {
  readonly key: string
  readonly title: string
  /** When the plugin noticed its terminal was gone (ms). */
  readonly lostAt: number
  /** False when Orca never said which agent it is: Dismiss only. */
  readonly resumable: boolean
}

/** One paired host, as the panel's host lines draw it. */
export type HostRow = {
  /** Orca's execution host id. */
  readonly id: string
  /** Its saved name, or its id when it has none, as on the rows of its panes. */
  readonly name: string
  /** When it last answered a poll (ms); null before its first answer. */
  readonly answeredAt: number | null
  /** Its last poll failed; it is asked again with backoff. */
  readonly failing: boolean
}

/** A section a status bar click asks the panels to open: the line (needs), working or idle panes. */
export type PanelSection = 'needs' | 'working' | 'idle'

/** One pane in the session types grid's "Who lands where" list (`categories.preview`). */
export type TypePreviewRow = {
  readonly key: string
  readonly title: string
  /** The type it lands in under the draft: its id and label (`other` for Everything else). */
  readonly id: string
  readonly label: string
  /** The type it is in now, when the draft moves it; absent when it stays. */
  readonly was?: { readonly id: string; readonly label: string }
}

declare module 'orca' {
  interface PluginRequests {
    /** Everyone in line, in jump order, and who is snoozed. */
    'queue.get': { output: PanelLine }
    /** Jumps to the pane with this key; answers what happened. */
    'queue.jump': { input: { key: string }; output: { message: string } }
    /** Same as the `next` command. */
    'queue.next': { output: { message: string } }
    /** The pane Back returns to (src/back.ts); null: none. */
    'back.get': { output: BackState }
    /** Returns to it; answers what happened. */
    'back.go': { output: { message: string } }
    /** Where the Enter button presses Enter: the pane the last jump opened (src/enter.ts). */
    'enter.get': { output: EnterState }
    /**
     * Presses Enter in the pane the last jump opened; answers what happened. `shown` (here and in the two
     * presses below): the terminal the panel showed as the target; a press is refused when the target is another one now.
     */
    'enter.send': { input: { shown?: string | null }; output: { ok: boolean; message: string } }
    /** Where the button grid types: the terminal pane that has focus in Orca (src/focus.ts), or why the grid is off. */
    'buttons.get': { output: ButtonTarget }
    /**
     * Presses `panel.buttons[index]` in the focused pane; `label` must still match, so a press that
     * raced an edit is refused. Answers what happened.
     */
    'buttons.press': { input: { index: number; label: string; shown?: string | null }; output: { ok: boolean; message: string } }
    /** Sends one arrow key to the gated pane (the last jump's, while it has focus). */
    'arrows.press': { input: { key: ArrowKey; shown?: string | null }; output: { ok: boolean; message: string } }
    /** Snoozes, unsnoozes, pins or unpins the agent with this key; answers what happened. */
    'queue.hold': { input: { key: string; action: HoldAction }; output: { ok: boolean; message: string } }
    /**
     * Types `text` into this pane's terminal (then Enter when `enter`). A paired host's pane is checked
     * again first (src/remoteanswer.ts) and takes one answer per wait.
     * Answers what happened. The pane leaves the line by itself when its agent starts working.
     */
    'queue.answer': {
      /** `as`: sent by Approve, Deny or a reply (needs `feed.enabled` instead of `answers.enabled`); the Resolved list says so. */
      /** `callId`: the call Approve was shown for (`PanelRow.offer`); nothing is typed when the pane no longer waits on it. */
      input: { key: string; text: string; enter: boolean; as?: PanelAnswerKind; callId?: string }
      output: { ok: boolean; message: string }
    }
    /**
     * Take recommended: closes the form `callId` in this pane with Esc and types its recommended picks as
     * one message. Types nothing when the pane no longer waits on that form. Answers once the Esc is
     * sent; a failure after that shows as a notification.
     */
    'queue.take': { input: { key: string; callId: string }; output: { ok: boolean; message: string } }
    /** The feed: requests blocking on you, oldest first, and the resolved ones, newest first. */
    'feed.get': { output: Feed }
    /** Reads this pane's terminal again for its preview; the new text arrives with `queue.changed`. */
    'preview.refresh': { input: { key: string }; output: { ok: boolean } }
    /** The client config in use (`~/.orca-next-agent/config.json` over the defaults). */
    'config.get': { output: Config }
    /**
     * The read-only permissions view (src/settings-schema.ts): each capability the manifest asks for,
     * what it is used for, and the switches that gate it, with their state now.
     */
    'permissions.get': { output: { rows: PermissionRow[] } }
    /** The shortcut names in use (src/keys.ts); `keys` null while the `shortcuts` setting is off. */
    'keys.get': { output: KeyHintsPayload }
    /** Agents whose terminal closed while they waited, newest loss first. */
    'stalled.get': { output: { stalled: StalledRow[] } }
    /** Resumes one with host `agent.resume`; answers what happened. */
    'stalled.resume': { input: { key: string }; output: { message: string } }
    /** Forgets one. */
    'stalled.dismiss': { input: { key: string }; output: { stalled: StalledRow[] } }
    /**
     * Writes `patch` into `config.json`, keeping the rest of the file, and answers the config now in
     * use, or why the file was left alone.
     */
    'config.set': { input: { patch: ConfigPatch }; output: { ok: true; config: Config } | { ok: false; message: string } }
    /**
     * Removes one key from `config.json` (a dotted path as a list, e.g. ["autoJump", "debounceMs"]), so
     * its default applies; the settings view's reset. Answers the config now in use, or why not.
     */
    'config.unset': { input: { path: string[] }; output: { ok: true; config: Config } | { ok: false; message: string } }
    /**
     * Sorts the panes the worker knows (in line, working, idle, paired hosts) into session types under
     * a draft `categories` list and `categoryDefaults`, without writing anything: the settings view's
     * "Who lands where". Rows config.json would refuse are checked the same way (bad globs dropped).
     */
    'categories.preview': {
      input: { categories: unknown[]; categoryDefaults: Controls }
      output: { panes: TypePreviewRow[] }
    }
    /** Working and idle panes (not in line), paired hosts included, for the HTML panel. */
    'panes.get': { output: PaneLists }
    /** Context and cache figures by row key (src/agentstats.ts), as last read; empty with no `agentStats.command`. */
    'agentStats.get': { output: AgentStatsPayload }
    /** The paired hosts and when each last answered; empty without any. */
    'hosts.get': { output: { hosts: HostRow[] } }
    /**
     * Opens config.json, the jump log or the auto-form log in Orca's editor (focused workspace).
     * `ok` false: Orca refused (no workspace, or a path outside it); `path` is for the panel to show.
     */
    'files.open': { input: { file: PanelFile }; output: { ok: boolean; path: string; message: string } }
    /** Brings a working or idle pane forward by its key; answers what happened. */
    'panes.jump': { input: { key: string }; output: { message: string } }
    /**
     * Says whether the person can see this panel (`frameVisible` in src/sidebar.ts): send it on open, on each
     * change, every `HEARTBEAT_MS` (src/sidebar.ts) while visible, and `false` on close. The Working and
     * Idle clicks show the sidebar only while no panel reports visible, since Orca's toggle hides it.
     */
    'panel.visible': { input: { visible: boolean }; output: { ok: true } }
    /**
     * The Decisions tab: the newest `limit` lines of the auto-form decision log (default 100, at most
     * 500), newest first, read from the file's tail; bad lines are skipped, and the rotated `.1` file
     * is read only when the current one holds fewer (src/decisions.ts).
     */
    'decisions.get': { input: { limit?: number }; output: DecisionsPayload }
    /** The live event feed (src/events.ts): the worker's ring of recent events, newest first, at most EVENTS_CAP. */
    'events.get': { output: { events: readonly PanelEvent[] } }
    /** Whether origin/main has a newer version, as the last check found (src/update.ts). */
    'update.get': { output: UpdateState }
    /** Checks origin/main now; answers the new state. */
    'update.check': { output: UpdateState }
    /** The Update button: fast-forwards the folder when the check allows it; Orca then restarts the worker. */
    'update.apply': { output: { ok: boolean; message: string } }
    /** Checks origin/main, takes a newer version when there is one, and reloads the plugin either way. */
    'update.reload': { output: { ok: boolean; message: string } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when who is in line, or their state, changes. */
    'queue.changed': PanelLine
    /** Posted to every open panel when `config.json` changes. */
    'config.changed': Config
    /** Posted to every open panel when the stalled agents change. */
    'stalled.changed': { stalled: StalledRow[] }
    /** Posted to every open panel when the feed or its history changes. */
    'feed.changed': Feed
    /** Posted to every open panel when the working or idle panes change. */
    'panes.changed': PaneLists
    /** Posted to every open panel after a read of the stats source that changed something. Its own event, so figures never repost the line. */
    'agentStats.changed': AgentStatsPayload
    /** Posted to every open panel when a paired host comes, goes, answers or fails. */
    'hosts.changed': { hosts: HostRow[] }
    /** Posted to every open panel when the `shortcuts` setting or a key in Orca's keybindings changes. */
    'keys.changed': KeyHintsPayload
    /** Posted to every open panel when the Enter button's target, or whether it can take Enter, changes. */
    'back.changed': BackState
    'enter.changed': EnterState
    /** Posted to every open panel when the gate for the arrows and the grid (target, or why it is off) changes. */
    'buttons.changed': ButtonTarget
    /** Posted to every open panel when the Working or Idle status bar item is clicked: open or scroll to that section. */
    'panel.focusSection': { section: PanelSection }
    /** Posted to every open panel after the worker writes a decision log line, and when config.json changes (the log may have moved or turned off). */
    'decisions.changed': DecisionsPayload
    /** Posted to every open panel for each new event in the live feed (a jump, a toggle, an auto-form decision, a rule, a resolved request). */
    'events.added': { event: PanelEvent }
    /** Posted to every open panel when the update state changes. */
    'update.changed': UpdateState
  }
}
