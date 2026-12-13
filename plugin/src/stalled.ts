// Agents whose terminal disappeared while they waited on you: kept so the panel can offer to resume
// them. Pure: no Orca calls (the worker calls host `agent.resume`).
import type { HostParams } from 'orca/host'

import { entryKey, type Waiting } from './queue'

/** The agents host `agent.resume` takes (host API 1.8). */
export const RESUMABLE = [
  'claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'gemini', 'antigravity', 'opencode', 'opencode2', 'pi',
  'mimo-code', 'droid', 'grok', 'devin', 'omp', 'prime-agent', 'copilot', 'cursor', 'kimi', 'muse', 'zcode', 'dsh', 'jcode',
  'kiro', 'hermes'
] as const satisfies readonly HostParams<'agent.resume'>['agent'][]

export type ResumeAgent = (typeof RESUMABLE)[number]

export const isResumable = (agent: string | null | undefined): agent is ResumeAgent =>
  (RESUMABLE as readonly (string | null | undefined)[]).includes(agent)

export type Stalled = {
  /** The queue entry key it had (its terminal id). */
  readonly key: string
  readonly title: string
  /** The `workspace.list` id `agent.resume` takes. */
  readonly workspaceId: string
  readonly sessionId: string
  /** null when Orca never said which agent it is: Dismiss only. */
  readonly agent: ResumeAgent | null
  /** When the plugin noticed the terminal was gone (ms). */
  readonly lostAt: number
}

/** Keyed by `Stalled.key`. */
export type StalledMap = ReadonlyMap<string, Stalled>

/** A pruned pane as a stalled entry, or null when it can't be resumed at all (no session or workspace). */
export const toStalled = (w: Waiting, now: number): Stalled | null => {
  const workspaceId = w.workspaceListId ?? w.workspaceId
  if (w.remote || !w.sessionId || !workspaceId) return null
  return {
    key: entryKey(w),
    title: w.title ?? w.paneKey,
    workspaceId,
    sessionId: w.sessionId,
    agent: isResumable(w.agent) ? w.agent : null,
    lostAt: now
  }
}

/** Adds the panes pruned for a closed terminal. One entry per session: the newest loss wins. */
export const stallPruned = (stalled: StalledMap, pruned: readonly Waiting[], now: number): StalledMap =>
  pruned
    .map((w) => toStalled(w, now))
    .filter((s): s is Stalled => s !== null)
    .reduce<StalledMap>((map, s) => new Map([...dropSession(map, s.sessionId), [s.key, s]]), stalled)

/** Drops entries lost more than `keepMinutes` ago. */
export const expire = (stalled: StalledMap, now: number, keepMinutes: number): StalledMap =>
  new Map([...stalled].filter(([, s]) => now - s.lostAt < keepMinutes * 60_000))

/** Drops the entry for a session that runs again (a status event names it, or it was resumed). */
export const dropSession = (stalled: StalledMap, sessionId: string): StalledMap =>
  new Map([...stalled].filter(([, s]) => s.sessionId !== sessionId))

/** Newest loss first. */
export const orderedStalled = (stalled: StalledMap): readonly Stalled[] => [...stalled.values()].sort((a, b) => b.lostAt - a.lostAt)
