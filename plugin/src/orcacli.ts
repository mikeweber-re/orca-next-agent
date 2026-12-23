// Orca's own CLI, for typing into a pane outside the focused workspace: the host call
// `terminal.sendText` refuses those ("terminal is outside the active worktree"), while
// `orca terminal send` takes any pane. Used by delayed auto-form, Enter and the button grid, which
// also reads the pane layouts here to learn which pane has focus (src/focus.ts). The stats program
// (`agentStats.command`) runs from here too.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { layoutsOf } from './focus'
import { expandHome } from './formlog'

export type CliResult = { readonly ok: true } | { readonly ok: false; readonly error: string }

/** Sends text to one terminal, on this machine or on the paired environment named; never throws. */
export type OrcaCli = (terminalId: string, text: string, enter: boolean, environment?: string) => Promise<CliResult>

/** The arguments for `orca terminal send`, as an array (never a shell string). Without --enter the text goes to the pty as is, so "\u001b" is Esc. */
export const sendArgs = (terminalId: string, text: string, enter: boolean, environment?: string): string[] => [
  'terminal',
  'send',
  ...(environment === undefined ? [] : ['--environment', environment]),
  '--terminal',
  terminalId,
  // One argument: a text that starts with `--` would be read as a flag of its own.
  `--text=${text}`,
  ...(enter ? ['--enter'] : []),
  '--json'
]

/** The CLI's JSON says Orca did not take the input. */
export const refused = (stdout: string): boolean => /"accepted"\s*:\s*false/.test(stdout)

/** Where the CLI lives: the app's own copy first (a worker's PATH may lack it), else `orca` on PATH. */
export const CLI_PATHS: readonly string[] = ['/Applications/Orca.app/Contents/Resources/bin/orca']

/** The CLI to run: the first of `paths` that exists, else `orca` on PATH. */
export const orcaBin = (paths: readonly string[] = CLI_PATHS, exists: (path: string) => boolean = existsSync): string => paths.find(exists) ?? 'orca'

export const nodeOrcaCli = (paths: readonly string[] = CLI_PATHS, exists: (path: string) => boolean = existsSync): OrcaCli => {
  const bin = paths.find(exists) ?? 'orca'
  return (terminalId, text, enter, environment) =>
    new Promise((resolve) => {
      execFile(bin, sendArgs(terminalId, text, enter, environment), { timeout: 15_000 }, (error, stdout, stderr) => {
        if (error) {
          const code = (error as { code?: unknown }).code
          resolve({ ok: false, error: code === 'ENOENT' ? `orca CLI not found (${bin})` : `${String(stderr || error.message).trim().slice(0, 200)}` })
        } else if (refused(String(stdout))) resolve({ ok: false, error: 'orca CLI: Orca did not take the input' })
        else resolve({ ok: true })
      })
    })
}

/** A CLI stand-in for tests: records each send and answers with `result`. */
export const memoryOrcaCli = (result: CliResult = { ok: true }) => {
  const sends: { terminalId: string; text: string; enter: boolean; environment?: string }[] = []
  const cli: OrcaCli = async (terminalId, text, enter, environment) => (sends.push({ terminalId, text, enter, ...(environment === undefined ? {} : { environment }) }), result)
  return { cli, sends }
}

/** Reads Orca's tab and pane layouts (`orca terminal list --include-visual-layouts`), for the button grid's focused pane; never throws. */
export type OrcaLayouts = () => Promise<{ readonly ok: true; readonly layouts: unknown } | { readonly ok: false; readonly why: string }>

/** The arguments for that read, as an array (never a shell string). */
export const LAYOUT_ARGS: readonly string[] = ['terminal', 'list', '--include-visual-layouts', '--json']

export const nodeOrcaLayouts = (paths: readonly string[] = CLI_PATHS, exists: (path: string) => boolean = existsSync): OrcaLayouts => {
  const bin = paths.find(exists) ?? 'orca'
  return () =>
    new Promise((resolve) => {
      execFile(bin, [...LAYOUT_ARGS], { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          const code = (error as { code?: unknown }).code
          resolve({ ok: false, why: code === 'ENOENT' ? `orca CLI not found (${bin})` : `${String(stderr || error.message).trim().slice(0, 200)}` })
        } else resolve(layoutsOf(String(stdout)))
      })
    })
}

/** What a run of the program behind the agent rows' context and cache figures (`agentStats.command`) gave. */
export type RunResult = { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly why: string }

/** Runs a program with exactly these arguments (no shell); never throws. */
export type RunStats = (argv: readonly string[], timeoutMs: number) => Promise<RunResult>

export const nodeRunStats: RunStats = (argv, timeoutMs) =>
  new Promise((resolve) => {
    const [file, ...args] = argv
    if (!file) return resolve({ ok: false, why: 'no program' })
    execFile(expandHome(file), args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', shell: false }, (error: (Error & { code?: unknown; killed?: boolean }) | null, stdout: string, stderr: string) => {
      if (!error) return resolve({ ok: true, stdout })
      const why = error.killed ? `stopped after ${Math.round(timeoutMs / 1000)} s` : typeof error.code === 'number' ? `exit ${error.code}: ${stderr.trim()}` : error.message
      resolve({ ok: false, why: why.slice(0, 200) })
    })
  })
