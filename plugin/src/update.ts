// Update check for this dev-folder plugin: is origin/main newer than the folder Orca runs, and can
// the panel's Update button take it without a new approval?
//
// Orca reloads a dev folder as soon as its files change and lets code edits run on the old approval,
// but a new manifest `version`, new access, a higher execution level or changed commands, shortcuts,
// panels or status bar items need a new one. After `git merge` the worker is restarted at once, so if
// the new files need approval the plugin goes to pending and its panel is gone. So releases count up
// BUILD in src/build.ts and leave the manifest version alone until access changes; the check compares
// builds, then the two manifests, before anything is merged. Only an update that keeps the approval
// is offered as a button; the others say so, and the person updates from a terminal and approves.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export type UpdateState =
  | { readonly kind: 'unknown'; readonly why: string }
  | { readonly kind: 'current'; readonly version: string }
  /** The Update button can take it: the approval stays. */
  | { readonly kind: 'available'; readonly current: string; readonly latest: string }
  /** Newer, but it changes what needs approval (`changes`): update by hand and approve. */
  | { readonly kind: 'manual'; readonly current: string; readonly latest: string; readonly changes: readonly string[] }
  | { readonly kind: 'updating'; readonly current: string; readonly latest: string }
  | { readonly kind: 'failed'; readonly current: string; readonly latest: string; readonly why: string }

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: string }

/**
 * The manifest and src/build.ts in the folder Orca runs and on origin/main, as text, and origin/main's
 * commit. A build file is null where it does not exist yet (before 0.9.21): its manifest version stands in.
 */
export type Snapshot = {
  readonly local: string
  readonly remote: string
  readonly localBuild: string | null
  readonly remoteBuild: string | null
  readonly commit: string
}

export type Updater = {
  /** Fetches origin/main and reads both manifests; never throws. */
  readonly fetch: () => Promise<Result<Snapshot>>
  /** Fast-forwards the folder to `commit` (on main, no local edits) and asks Orca to reload it; never throws. */
  readonly apply: (commit: string) => Promise<Result<null>>
  /** Has Orca read the folder again, then restarts the worker shortly after answering; never throws. */
  readonly reload: () => Promise<Result<null>>
}

/** Storage key: the version an Update press moved to, so the restarted worker can say it landed. */
export const PENDING_KEY = 'update.pending'
/** How often the worker looks at origin/main (ms). */
export const UPDATE_CHECK_MS = 30 * 60_000
/** First look after the worker starts (ms), so it does not race the start-up reads. */
export const UPDATE_FIRST_MS = 15_000

/** -1, 0 or 1 for dotted numeric versions ("0.9.20" > "0.9.3"); a part that is not a number counts as 0. */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split('.').map((p) => Number.parseInt(p, 10) || 0)
  const pb = b.split('.').map((p) => Number.parseInt(p, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

type Manifest = { readonly version: string; readonly execution?: unknown; readonly capabilities?: unknown; readonly contributes?: Record<string, unknown> }

const parseManifest = (text: string): Manifest | null => {
  try {
    const m = JSON.parse(text) as Partial<Manifest> | null
    return m && typeof m.version === 'string' ? (m as Manifest) : null
  } catch {
    return null
  }
}

/** The manifest sections whose change needs a new approval. Settings and descriptions do not. */
const APPROVAL_SECTIONS = ['commands', 'keybindings', 'panels', 'statusBarItems', 'hooks', 'events'] as const

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * What changed between the two manifests that needs a new approval: added capabilities, the
 * execution level, or any approval section. Conservative: a changed tooltip on a status bar item
 * counts, which only sends that update the manual way.
 */
export const approvalChanges = (local: Manifest, remote: Manifest): string[] => {
  const caps = (m: Manifest): string[] => (Array.isArray(m.capabilities) ? m.capabilities.map((c) => JSON.stringify(c)) : [])
  const had = new Set(caps(local))
  return [
    ...(caps(remote).some((c) => !had.has(c)) ? ['capabilities'] : []),
    ...(same(local.execution, remote.execution) ? [] : ['execution']),
    ...APPROVAL_SECTIONS.filter((s) => !same(local.contributes?.[s], remote.contributes?.[s]))
  ]
}

/** BUILD's value in a src/build.ts text, or null. */
export const parseBuild = (text: string | null): string | null => (text ? (/BUILD\s*=\s*['"]([^'"]+)['"]/.exec(text)?.[1] ?? null) : null)

/** The state a fetch leads to, and the commit to merge when the button may take it. */
export const judge = (fetched: Result<Snapshot>): { readonly state: UpdateState; readonly commit: string | null } => {
  if (!fetched.ok) return { state: { kind: 'unknown', why: fetched.why }, commit: null }
  const local = parseManifest(fetched.value.local)
  const remote = parseManifest(fetched.value.remote)
  if (!local) return { state: { kind: 'unknown', why: 'could not read this folder’s orca-plugin.json' }, commit: null }
  if (!remote) return { state: { kind: 'unknown', why: 'could not read orca-plugin.json on origin/main' }, commit: null }
  const current = parseBuild(fetched.value.localBuild) ?? local.version
  const latest = parseBuild(fetched.value.remoteBuild) ?? remote.version
  if (compareVersions(latest, current) <= 0) return { state: { kind: 'current', version: current }, commit: null }
  const changes = [...(local.version === remote.version ? [] : ['manifest version']), ...approvalChanges(local, remote)]
  return changes.length > 0
    ? { state: { kind: 'manual', current, latest, changes }, commit: null }
    : { state: { kind: 'available', current, latest }, commit: fetched.value.commit }
}

/** The notification for a new version, or null for states that get none. */
export const updateNotice = (state: UpdateState): { readonly title: string; readonly body: string } | null =>
  state.kind === 'available'
    ? { title: `Next Agent ${state.latest} is available`, body: `You run ${state.current}. Press Update in the Next Agent panel.` }
    : state.kind === 'manual'
      ? { title: `Next Agent ${state.latest} is available`, body: `It changes ${state.changes.join(', ')}, so update it from a terminal and approve the new grants.` }
      : null

/** The plugin's key in Orca: the manifest's publisher and name. */
const PLUGIN_KEY = 'local.next-agent'
/** Time for the panel to get its answer before the worker it asked stops (ms). */
const RESTART_AFTER_MS = 500

/** The release number's file, relative to the plugin folder. */
const BUILD_FILE = 'src/build.ts'

/** The plugin folder (the one holding orca-plugin.json): this file sits in its src/. */
export const PLUGIN_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

type Run = (bin: string, args: readonly string[], timeoutMs: number) => Promise<Result<string>>

const run: Run = (bin, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(bin, [...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve(error ? { ok: false, why: `${bin} ${args.filter((a) => !a.startsWith('/')).slice(0, 3).join(' ')}: ${String(stderr || error.message).trim().slice(0, 200)}` } : { ok: true, value: String(stdout) })
    )
  })

/** git and the orca CLI in `pluginDir`'s repository. `orcaBin`: the CLI path, as src/orcacli.ts finds it. */
export const nodeUpdater = (orcaBin: string, pluginDir: string = PLUGIN_DIR, exec: Run = run, restartAfterMs: number = RESTART_AFTER_MS): Updater => {
  const git = (args: readonly string[], timeoutMs = 15_000) => exec('git', ['-C', pluginDir, ...args], timeoutMs)
  return {
    fetch: async () => {
      const top = await git(['rev-parse', '--show-toplevel'])
      if (!top.ok) return { ok: false, why: `not a git checkout (${top.why})` }
      const fetched = await git(['fetch', '--quiet', 'origin', 'main'], 60_000)
      if (!fetched.ok) return fetched
      const commit = await git(['rev-parse', 'origin/main'])
      if (!commit.ok) return commit
      const at = (file: string) => `${commit.value.trim()}:${[relative(top.value.trim(), pluginDir).split(sep).join('/'), file].filter(Boolean).join('/')}`
      const remote = await git(['show', at('orca-plugin.json')])
      if (!remote.ok) return remote
      const remoteBuild = await git(['show', at(BUILD_FILE)])
      try {
        const local = await readFile(join(pluginDir, 'orca-plugin.json'), 'utf8')
        const localBuild = await readFile(join(pluginDir, BUILD_FILE), 'utf8').catch(() => null)
        return { ok: true, value: { local, remote: remote.value, localBuild, remoteBuild: remoteBuild.ok ? remoteBuild.value : null, commit: commit.value.trim() } }
      } catch (error) {
        return { ok: false, why: `could not read orca-plugin.json (${error instanceof Error ? error.message : String(error)})` }
      }
    },
    apply: async (commit) => {
      const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'])
      if (!branch.ok) return branch
      if (branch.value.trim() !== 'main') return { ok: false, why: `the folder is on ${branch.value.trim()}, not main` }
      const dirty = await git(['status', '--porcelain', '--untracked-files=no'])
      if (!dirty.ok) return dirty
      if (dirty.value.trim() !== '') return { ok: false, why: 'the folder has uncommitted changes' }
      const merged = await git(['merge', '--ff-only', '--quiet', commit], 60_000)
      if (!merged.ok) return { ok: false, why: `cannot fast-forward to origin/main (${merged.why})` }
      // Orca reloads on the file change by itself, which may stop this worker before the CLI answers;
      // the reload is for a watcher that missed it. Its answer does not change the outcome.
      void exec(orcaBin, ['plugin', 'dev', 'reload', pluginDir, '--json'], 30_000)
      return { ok: true, value: null }
    },
    reload: async () => {
      // `dev reload` picks up a file change Orca's watcher missed, and leaves the worker alone when
      // nothing changed; `restart` always starts it fresh.
      const read = await exec(orcaBin, ['plugin', 'dev', 'reload', pluginDir, '--json'], 30_000)
      if (!read.ok) return read
      setTimeout(() => void exec(orcaBin, ['plugin', 'restart', PLUGIN_KEY, '--json'], 30_000), restartAfterMs)
      return { ok: true, value: null }
    }
  }
}
