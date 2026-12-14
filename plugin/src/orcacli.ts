// Orca's own CLI, for typing into a pane outside the focused workspace: the host call
// `terminal.sendText` refuses those ("terminal is outside the active worktree"), while
// `orca terminal send` takes any pane. Used only by delayed auto-form (src/worker.ts).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

export type CliResult = { readonly ok: true } | { readonly ok: false; readonly error: string }

/** Sends text to one terminal; never throws. */
export type OrcaCli = (terminalId: string, text: string, enter: boolean) => Promise<CliResult>

/** The arguments for `orca terminal send`, as an array (never a shell string). Without --enter the text goes to the pty as is, so "\u001b" is Esc. */
export const sendArgs = (terminalId: string, text: string, enter: boolean): string[] => [
  'terminal',
  'send',
  '--terminal',
  terminalId,
  '--text',
  text,
  ...(enter ? ['--enter'] : []),
  '--json'
]

/** The CLI's JSON says Orca did not take the input. */
export const refused = (stdout: string): boolean => /"accepted"\s*:\s*false/.test(stdout)

/** Where the CLI lives: the app's own copy first (a worker's PATH may lack it), else `orca` on PATH. */
export const CLI_PATHS: readonly string[] = ['/Applications/Orca.app/Contents/Resources/bin/orca']

export const nodeOrcaCli = (paths: readonly string[] = CLI_PATHS, exists: (path: string) => boolean = existsSync): OrcaCli => {
  const bin = paths.find(exists) ?? 'orca'
  return (terminalId, text, enter) =>
    new Promise((resolve) => {
      execFile(bin, sendArgs(terminalId, text, enter), { timeout: 15_000 }, (error, stdout, stderr) => {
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
  const sends: { terminalId: string; text: string; enter: boolean }[] = []
  const cli: OrcaCli = async (terminalId, text, enter) => (sends.push({ terminalId, text, enter }), result)
  return { cli, sends }
}
