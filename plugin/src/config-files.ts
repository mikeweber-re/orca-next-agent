// Finds `.orca-next-agent/` and reads, writes and watches its `config.json`. The worker takes this
// through `Deps.configFiles`, so tests use `memoryConfigFiles` instead of the disk.
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CONFIG_DIR_NAME = '.orca-next-agent'
const FILE = 'config.json'
/** Editors write a file in bursts (truncate, write, rename); one reload after the last event. */
const WATCH_DEBOUNCE_MS = 200

export type ConfigFiles = {
  /** Where the config lives, and how it was found, for the log. */
  readonly describe: string
  /** The file's text, or null when it does not exist. */
  read: () => string | null
  write: (text: string) => void
  /** Calls `onChange` (debounced) when the file changes; the returned function stops watching. */
  watch: (onChange: () => void) => () => void
}

/** What the transpiled worker module tells about its own location. */
export type ModuleLocation = { readonly metaUrl?: string; readonly dirname?: string; readonly filename?: string }

/**
 * The plugin folder: the first candidate folder (the module's folder, then its parent) holding
 * `orca-plugin.json`. Null when the module does not say where it is.
 */
export const findPluginDir = (where: ModuleLocation, isPluginDir: (dir: string) => boolean): string | null => {
  const fromMeta = where.metaUrl?.startsWith('file:') ? dirname(fileURLToPath(where.metaUrl)) : undefined
  const moduleDirs = [where.dirname, where.filename && dirname(where.filename), fromMeta].filter((d): d is string => Boolean(d))
  return moduleDirs.flatMap((d) => [d, dirname(d)]).find(isPluginDir) ?? null
}

/** The real files: inside the plugin folder when it can be found, else `~/.orca-next-agent/`. */
export const nodeConfigFiles = (where: ModuleLocation): ConfigFiles => {
  const pluginDir = findPluginDir(where, (d) => existsSync(join(d, 'orca-plugin.json')))
  const dir = pluginDir ? join(pluginDir, CONFIG_DIR_NAME) : join(homedir(), CONFIG_DIR_NAME)
  const path = join(dir, FILE)
  const seen = `import.meta.url=${where.metaUrl ?? '-'} __dirname=${where.dirname ?? '-'} __filename=${where.filename ?? '-'}`
  return {
    describe: `${path} (${pluginDir ? 'plugin folder' : 'plugin folder not found, home fallback'}; ${seen})`,
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    write: (text) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(path, text)
    },
    watch: (onChange) => {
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
