// Opening a file outside every workspace in Orca's editor. `editor.open` takes only a path relative
// to the workspace and inside it (symlinks out are refused), so the file is hard-linked into an
// ignored folder in the workspace, and opened there. A hard link is the same file: an edit in Orca
// lands in the real file, and the plugin's in-place writes show in the editor.

import { existsSync, linkSync, mkdirSync, readFileSync, appendFileSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** The folder inside the workspace that holds the links. Listed in the repo's `info/exclude`, never in .gitignore. */
export const LINK_DIR = '.orca-next-agent'

export type LinkResult = { readonly ok: true; readonly relative: string } | { readonly ok: false; readonly why: string }

/** Links `source` into the workspace at `root` and answers the path to hand `editor.open`. Never throws. */
export type FileLinker = (root: string, source: string) => LinkResult

const errorText = (error: unknown): string =>
  error instanceof Error ? `${(error as { code?: string }).code ?? 'error'}: ${error.message}` : String(error)

/** The file git reads for this checkout's local ignores: `<common git dir>/info/exclude`, or null for a folder that is not a repo. */
export const excludeFile = (root: string): string | null => {
  const dotGit = join(root, '.git')
  if (!existsSync(dotGit)) return null
  if (statSync(dotGit).isDirectory()) return join(dotGit, 'info', 'exclude')
  // A linked worktree: `.git` is a file naming its git dir, whose `commondir` names the shared one.
  const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))
  if (!pointer) return null
  const gitDir = resolve(root, pointer[1].trim())
  const commonFile = join(gitDir, 'commondir')
  const common = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir
  return join(common, 'info', 'exclude')
}

/** Adds `/<LINK_DIR>/` to the exclude file once. */
const ensureExcluded = (root: string): void => {
  const file = excludeFile(root)
  if (!file) return
  const line = `/${LINK_DIR}/`
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (text.split('\n').some((l) => l.trim() === line)) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`)
}

const sameFile = (a: string, b: string): boolean => {
  const [x, y] = [statSync(a), statSync(b)]
  return x.ino === y.ino && x.dev === y.dev
}

export const nodeFileLinker: FileLinker = (root, source) => {
  try {
    if (!isAbsolute(root) || !existsSync(root) || !statSync(root).isDirectory()) return { ok: false, why: `workspace folder ${root} is not on this machine` }
    if (!existsSync(source)) return { ok: false, why: `${source} does not exist yet` }
    const relative = join(LINK_DIR, basename(source))
    const target = join(root, relative)
    mkdirSync(join(root, LINK_DIR), { recursive: true })
    ensureExcluded(root)
    // A link left from before stays while it is the same file; a rotated or rewritten file gets a new one.
    if (existsSync(target) && !sameFile(target, source)) unlinkSync(target)
    if (!existsSync(target)) linkSync(source, target)
    return { ok: true, relative }
  } catch (error) {
    return { ok: false, why: errorText(error) }
  }
}

/** The worker's default in tests: no file system, so every open falls back to the path and Copy. */
export const noFileLinker: FileLinker = () => ({ ok: false, why: 'no file links in this worker' })
