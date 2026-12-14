// The status bar: counts first (needs you, working, idle), then the toggles (Auto, Form). Each item is
// an icon with a short text; the hover carries the detail (who, how many per provider). Pure: the
// worker sends what `statusItems` and `formItem` answer to `statusBar.update`.
import type { AgentState } from './queue'
import { withKey, type KeyHints } from './keys'

export const AUTO_ID = 'auto-next'
export const NEEDS_ID = 'needs-you'
export const WORKING_ID = 'working'
export const IDLE_ID = 'idle'
export const FORM_ID = 'auto-form'

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
/** From Orca's fixed set. `next` draws a chevron-right, `pause` two bars, `check` a tick. */
type Icon = 'next' | 'pause' | 'bell' | 'activity' | 'check' | 'file-text'

export type StatusItem = {
  readonly id: string
  readonly text: string
  readonly icon: Icon
  readonly tone: Tone
  readonly tooltip: string
  readonly visible: boolean
}

/** One pane as the hovers name it: its title and the provider Orca reported (claude, codex, ...), if any. */
export type Named = { readonly title: string; readonly agent: string | null }

export type Counts = {
  /** In line (not snoozed): blocked, waiting, and done when finished turns count. */
  readonly needs: number
  readonly blocked: number
  /** Titles in line, in jump order (the next one first). */
  readonly needsNames: readonly string[]
  /** The one a press jumps to (pinned first, else the longest wait), for its wait in the tooltip. */
  readonly next: { readonly title: string; readonly since: number } | null
  readonly working: readonly Named[]
  /** Finished turns that are not in line. */
  readonly idle: readonly Named[]
}

export type StatusInput = {
  readonly counts: Counts
  readonly autoOn: boolean
  /** The key names in use while the shortcuts work (see src/keys.ts); null when they are off, and tooltips name none. */
  readonly keys: KeyHints | null
  /** Which items config.json shows. */
  readonly show: { readonly needsYou: boolean; readonly autoJump: boolean; readonly working: boolean; readonly idle: boolean }
  readonly now: number
}

/** "40s", "4m", "2h". */
export const age = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`
}

/** Orca caps tooltips at 256 characters, one line. */
export const TOOLTIP_MAX = 256
const NAME_MAX = 32

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * `head`, then as many names as fit in `max` with `tail` after them; the rest become "+N more".
 * Each name is clipped to 32 chars first.
 */
export const nameList = (head: string, names: readonly string[], tail: string, max = TOOLTIP_MAX): string => {
  const clipped = names.map((n) => clip(oneLine(n), NAME_MAX))
  const build = (shown: number): string => {
    const more = clipped.length - shown
    const list = [...clipped.slice(0, shown), ...(more > 0 ? [`+${more} more`] : [])].join(', ')
    return `${head}${list}${tail}`
  }
  const fits = [...Array(clipped.length + 1).keys()].reverse().find((n) => build(n).length <= max) ?? 0
  return clip(build(fits), max)
}

/** "claude 3, codex 2"; panes with no provider count as "other". Most first, then by name. */
export const byProvider = (panes: readonly Named[]): string => {
  const counts = panes.reduce<ReadonlyMap<string, number>>((acc, p) => {
    const key = p.agent ?? 'other'
    return new Map([...acc, [key, (acc.get(key) ?? 0) + 1]])
  }, new Map())
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([name, n]) => `${name} ${n}`)
    .join(', ')
}

const toggleTip = (what: string, on: boolean, key: string | null): string =>
  withKey(`${what} ${on ? 'on. Click to stop' : 'off. Click to start'}`, key)

/** The three count items, then Auto, in status bar order. A count of 0 hides its item. */
export const statusItems = ({ counts, autoOn, keys, show, now }: StatusInput): readonly StatusItem[] => {
  const needsHead = `Needs you ${counts.needs}${counts.blocked > 0 ? ` (${counts.blocked} blocked)` : ''}: `
  const nextAge = counts.next ? ` ${age(now - counts.next.since)}` : ''
  // The next one leads, with its wait; the others follow in jump order.
  const needsNames = counts.needsNames.map((n, i) => (i === 0 ? `${clip(oneLine(n), NAME_MAX - nextAge.length)}${nextAge}` : n))
  const jumpHint = withKey('. Click to jump', keys?.next)
  const workingHead = `Working ${counts.working.length} (${byProvider(counts.working)}): `
  return [
    {
      id: NEEDS_ID,
      text: String(counts.needs),
      icon: 'bell',
      tone: counts.blocked > 0 ? 'danger' : 'warning',
      tooltip: nameList(needsHead, needsNames, jumpHint),
      visible: show.needsYou && counts.needs > 0
    },
    {
      id: WORKING_ID,
      text: String(counts.working.length),
      icon: 'activity',
      tone: 'accent',
      tooltip: nameList(workingHead, counts.working.map((p) => p.title), ''),
      visible: show.working && counts.working.length > 0
    },
    {
      id: IDLE_ID,
      text: String(counts.idle.length),
      icon: 'check',
      tone: 'neutral',
      tooltip: nameList(`Idle ${counts.idle.length}: `, counts.idle.map((p) => p.title), ''),
      visible: show.idle && counts.idle.length > 0
    },
    {
      id: AUTO_ID,
      text: 'Auto',
      icon: autoOn ? 'next' : 'pause',
      tone: autoOn ? 'success' : 'neutral',
      tooltip: toggleTip('Auto jump', autoOn, keys?.toggleAuto ?? null),
      visible: show.autoJump
    }
  ]
}

/** The Form item (auto-form), sent by the worker on its own. */
/** `key`: the auto-form key's name while the shortcuts work (see src/keys.ts), else null. */
export const formItem = (on: boolean, key: string | null = null): StatusItem => ({
  id: FORM_ID,
  text: 'Form',
  icon: 'file-text',
  tone: on ? 'success' : 'neutral',
  tooltip: toggleTip('Auto-form', on, key),
  visible: true
})

/** A pane's last known state and what the hovers show for it. */
export type PaneState = { readonly state: AgentState; readonly title: string; readonly agent: string | null }

/** Working and idle panes, from every pane's last known state. Panes in line (`inLine`) are not idle. */
export const countRest = (
  states: Iterable<readonly [string, PaneState]>,
  inLine: ReadonlySet<string>
): { working: readonly Named[]; idle: readonly Named[] } => {
  const all = [...states]
  const named = ([, s]: readonly [string, PaneState]): Named => ({ title: s.title, agent: s.agent })
  return {
    working: all.filter(([, s]) => s.state === 'working').map(named),
    idle: all.filter(([key, s]) => s.state === 'done' && !inLine.has(key)).map(named)
  }
}
