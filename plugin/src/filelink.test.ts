import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

import { excludeFile, LINK_DIR, nodeFileLinker } from './filelink'

/** A home folder with config.json, a repo checkout, and a linked worktree of it. */
const scene = () => {
  const base = mkdtempSync(join(tmpdir(), 'na-link-'))
  const home = join(base, 'home')
  mkdirSync(home)
  const source = join(home, 'config.json')
  writeFileSync(source, '{}\n')
  const repo = join(base, 'repo')
  mkdirSync(join(repo, '.git', 'info'), { recursive: true })
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '# git ls-files --others --exclude-from=.git/info/exclude')
  const wt = join(base, 'wt')
  mkdirSync(join(repo, '.git', 'worktrees', 'wt'), { recursive: true })
  writeFileSync(join(repo, '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
  mkdirSync(wt)
  writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'wt')}\n`)
  return { base, home, source, repo, wt, done: () => rmSync(base, { recursive: true, force: true }) }
}

test('file link: hard-links into the workspace, excludes the folder once in info/exclude, and edits reach the real file', () => {
  const s = scene()
  const first = nodeFileLinker(s.repo, s.source)
  assert.deepEqual(first, { ok: true, relative: join(LINK_DIR, 'config.json') })
  const linked = join(s.repo, LINK_DIR, 'config.json')
  assert.equal(statSync(linked).ino, statSync(s.source).ino)
  writeFileSync(linked, '{"edited":true}\n', { flag: 'r+' })
  assert.equal(readFileSync(s.source, 'utf8'), '{"edited":true}\n')
  assert.deepEqual(nodeFileLinker(s.repo, s.source), first)
  const exclude = readFileSync(join(s.repo, '.git', 'info', 'exclude'), 'utf8')
  assert.equal(exclude.split('\n').filter((l) => l === `/${LINK_DIR}/`).length, 1)
  assert.ok(exclude.startsWith('# git ls-files'), 'the old lines stay')
  s.done()
})

test('file link: a linked worktree writes the shared exclude file; a plain folder gets none', () => {
  const s = scene()
  assert.equal(excludeFile(s.wt), join(s.repo, '.git', 'info', 'exclude'))
  assert.equal(nodeFileLinker(s.wt, s.source).ok, true)
  assert.ok(readFileSync(join(s.repo, '.git', 'info', 'exclude'), 'utf8').includes(`/${LINK_DIR}/`))
  assert.equal(excludeFile(s.home), null)
  s.done()
})

test('file link: a replaced file gets a new link; a missing file or folder fails with the reason', () => {
  const s = scene()
  nodeFileLinker(s.repo, s.source)
  // A rewrite by rename (or a log rotation) gives the real file a new inode.
  unlinkSync(s.source)
  writeFileSync(s.source, '{"new":true}\n')
  assert.equal(nodeFileLinker(s.repo, s.source).ok, true)
  assert.equal(statSync(join(s.repo, LINK_DIR, 'config.json')).ino, statSync(s.source).ino)

  const missing = nodeFileLinker(s.repo, join(s.home, 'jumps.jsonl'))
  assert.equal(missing.ok, false)
  assert.ok(!missing.ok && missing.why.endsWith('does not exist yet'))
  const away = nodeFileLinker(join(s.base, 'nowhere'), s.source)
  assert.ok(!away.ok && away.why.includes('is not on this machine'))
  s.done()
})
