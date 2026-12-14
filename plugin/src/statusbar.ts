// The status bar: four items side by side, each with its own icon, colour and count. Pure: the
// worker sends what `statusItems` answers to `statusBar.update`.
import type { AgentState } from './queue'

export const AUTO_ID = 'auto-next'
export const NEEDS_ID = 'needs-you'
export const WORKING_ID = 'working'
export const IDLE_ID = 'idle'

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
type Icon = 'play' | 'stop' | 'bell' | 'activity' | 'check'

export type StatusItem = {
  readonly id: string
  readonly text: string
  readonly icon: Icon
  readonly tone: Tone
  readonly tooltip: string
  readonly visible: boolean
}

export type Counts = {
  /** In line (not snoozed): blocked, waiting, and done when finished turns count. */
  readonly needs: number
  readonly blocked: number
  /** The one a press jumps to (pinned first, else the longest wait), for the tooltip. */
  readonly next: { readonly title: string; readonly since: number } | null
  readonly working: number
  /** Finished turns that are not in line. */
  readonly idle: number
}

export type StatusInput = {
  readonly counts: Counts
  readonly autoOn: boolean
  /** The keyboard shortcuts work: tooltips name them only then. */
  readonly keys: boolean
  /** Which items config.json shows. */
  readonly show: { readonly needsYou: boolean; readonly autoJump: boolean; readonly working: boolean; readonly idle: boolean }
  /** Paired hosts are counted too (tooltips say so). */
  readonly paired: boolean
  readonly now: number
}

/** "40s", "4m", "2h". */
export const age = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`
}

const agents = (n: number): string => (n === 1 ? '1 agent' : `${n} agents`)

/** Orca caps tooltips at 256 characters; a long title is cut, never the key hint. */
const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

const where = (paired: boolean): string => (paired ? 'this machine and paired hosts' : 'this machine')

/** The four items in status bar order: Auto, needs you, working, idle. A count of 0 hides its item. */
export const statusItems = ({ counts, autoOn, keys, show, paired, now }: StatusInput): readonly StatusItem[] => {
  const next = counts.next ? ` Next: ${clip(counts.next.title, 60)}, waiting ${age(now - counts.next.since)}.` : ''
  const blocked = counts.blocked > 0 ? ` (${counts.blocked} blocked)` : ''
  return [
    {
      id: AUTO_ID,
      text: 'Auto',
      icon: autoOn ? 'play' : 'stop',
      tone: autoOn ? 'success' : 'neutral',
      tooltip: `Auto jump is ${autoOn ? 'on' : 'off'}: after you answer the agent in front of you, move to the next one that needs you. Click${keys ? ' or press Ctrl+Shift+Alt+U (or Cmd+Shift+Alt+U on macOS)' : ''} to turn it ${autoOn ? 'off' : 'on'}.`,
      visible: show.autoJump
    },
    {
      id: NEEDS_ID,
      text: String(counts.needs),
      icon: 'bell',
      tone: counts.blocked > 0 ? 'danger' : 'warning',
      tooltip: `${agents(counts.needs)} need${counts.needs === 1 ? 's' : ''} you${blocked}.${next} Click${keys ? ' or press Ctrl+Shift+U (or Cmd+Shift+U on macOS)' : ''} to jump to it.`,
      visible: show.needsYou && counts.needs > 0
    },
    {
      id: WORKING_ID,
      text: String(counts.working),
      icon: 'activity',
      tone: 'accent',
      tooltip: `${agents(counts.working)} working (${where(paired)}).`,
      visible: show.working && counts.working > 0
    },
    {
      id: IDLE_ID,
      text: String(counts.idle),
      icon: 'check',
      tone: 'neutral',
      tooltip: `${agents(counts.idle)} finished and idle (${where(paired)}). The Next Agent panel in the sidebar lists who needs you.`,
      visible: show.idle && counts.idle > 0
    }
  ]
}

/** Working and idle panes, from every pane's last known state. Panes in line (`inLine`) are not idle. */
export const countRest = (
  states: Iterable<readonly [string, AgentState]>,
  inLine: ReadonlySet<string>
): { working: number; idle: number } =>
  [...states].reduce(
    (acc, [key, state]) =>
      state === 'working'
        ? { ...acc, working: acc.working + 1 }
        : state === 'done' && !inLine.has(key)
          ? { ...acc, idle: acc.idle + 1 }
          : acc,
    { working: 0, idle: 0 }
  )
