// Reads, writes and watches `~/.orca-next-agent/config.json`. The worker takes this
// through `Deps.configFiles`, so tests use `memoryConfigFiles` instead of the disk.
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const CONFIG_DIR_NAME = '.orca-next-agent'
const FILE = 'config.json'
/** Editors write a file in bursts (truncate, write, rename); one reload after the last event. */
const WATCH_DEBOUNCE_MS = 200

export type ConfigFiles = {
  /** Where the config lives, for the log. */
  readonly describe: string
  /** The file's text, or null when it does not exist. */
  read: () => string | null
  write: (text: string) => void
  /** Calls `onChange` (debounced) when the file changes; the returned function stops watching. */
  watch: (onChange: () => void) => () => void
}

/**
 * The real file, `~/.orca-next-agent/config.json`. Not in the plugin folder: Orca hashes every file
 * there and an installed plugin whose hash changed fails to start ("content hash mismatch") until
 * it is approved again, so a generated or edited config.json there would stop the plugin.
 */
export const nodeConfigFiles = (dir: string = join(homedir(), CONFIG_DIR_NAME)): ConfigFiles => {
  const path = join(dir, FILE)
  return {
    describe: path,
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    write: (text) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(path, text)
    },
    watch: (onChange) => {
      mkdirSync(dir, { recursive: true })
      let timer: ReturnType<typeof setTimeout> | undefined
      // The folder, not the file: an editor that saves by rename replaces the file a file watch holds.
      const watcher = watch(dir, (_event: string, name: unknown) => {
        if (name != null && String(name) !== FILE) return
        clearTimeout(timer)
        timer = setTimeout(onChange, WATCH_DEBOUNCE_MS)
      })
      return () => {
        clearTimeout(timer)
        watcher.close()
      }
    }
  }
}

/** An in-memory config file for tests; `change` edits it and fires the watchers, like a save. */
export const memoryConfigFiles = (initial: string | null = null) => {
  let text = initial
  const listeners = new Set<() => void>()
  const files: ConfigFiles = {
    describe: 'memory',
    read: () => text,
    write: (next) => {
      text = next
    },
    watch: (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    }
  }
  return {
    files,
    text: () => text,
    watching: () => listeners.size,
    change: (next: string) => {
      text = next
      listeners.forEach((fn) => fn())
    }
  }
}
