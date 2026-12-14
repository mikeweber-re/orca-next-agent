// Reads and watches Orca's own keybindings file, `~/.orca/keybindings.json`, where Orca's keyboard
// shortcut settings keep the keys a person changed, plugin commands included. Read only: the
// plugin never writes it. The worker takes this through `Deps.keybindingsFile`, so tests use
// `memoryKeybindingsFile` instead of the disk.
import { existsSync, readFileSync, watch } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const FILE = 'keybindings.json'
/** Orca writes the file in one go, but an editor may save in bursts; one read after the last event. */
const WATCH_DEBOUNCE_MS = 200

export type KeybindingsFile = {
  /** Where the file lives, for the log. */
  readonly describe: string
  /** The file's text, or null when it does not exist. */
  read: () => string | null
  /** Calls `onChange` (debounced) when the file changes; the returned function stops watching. */
  watch: (onChange: () => void) => () => void
}

export const nodeKeybindingsFile = (dir: string = join(homedir(), '.orca')): KeybindingsFile => {
  const path = join(dir, FILE)
  return {
    describe: path,
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    watch: (onChange) => {
      // No folder yet means no Orca changes yet; nothing to watch, and the defaults hold.
      if (!existsSync(dir)) return () => undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      // The folder, not the file: a save by rename replaces the file a file watch holds.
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

/** An in-memory keybindings file for tests; `change` edits it and fires the watchers, like Orca saving. */
export const memoryKeybindingsFile = (initial: string | null = null) => {
  let text = initial
  const listeners = new Set<() => void>()
  const file: KeybindingsFile = {
    describe: 'memory',
    read: () => text,
    watch: (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    }
  }
  return {
    file,
    watching: () => listeners.size,
    change: (next: string | null) => {
      text = next
      listeners.forEach((fn) => fn())
    }
  }
}
