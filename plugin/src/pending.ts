// The tool call each agent is waiting to run, from the `agent.tool.before` / `agent.tool.after`
// hooks. Pure: no Orca calls (src/worker.ts holds the map and the hooks).

/** Longest summary the panel shows; longer ones end in `…`. */
export const MAX_SUMMARY = 80

/** A tool call an agent announced and has not finished. */
export type PendingCall = {
  /** What the panel shows, e.g. "Bash `git push --force`". */
  readonly summary: string
  readonly callId?: string
}

/** Keyed by terminal id. */
export type PendingCalls = ReadonlyMap<string, PendingCall>

/** The part of a hook event this module reads. */
export type ToolEvent = { readonly terminalId?: string; readonly tool: string; readonly input: unknown; readonly callId?: string }

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const cap = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

const field = (input: unknown, ...keys: readonly string[]): string | null => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const record = input as Readonly<Record<string, unknown>>
  const found = keys.map((key) => record[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '')
  return found ?? null
}

/** The hook's input is JSON already, so stringify can't throw. */
const excerpt = (input: unknown): string => (input === undefined || input === null ? '' : (JSON.stringify(input) ?? ''))

/**
 * One line for a tool call: Bash shows its command, Edit and Write the file path, any other tool its
 * name and the start of its input as JSON. Never longer than `max`.
 */
export const formatToolCall = (tool: string, input: unknown, max: number = MAX_SUMMARY): string => {
  const command = tool === 'Bash' ? field(input, 'command') : null
  if (command) return cap(`${tool} \`${cap(oneLine(command), max - tool.length - 3)}\``, max)
  const path = tool === 'Edit' || tool === 'Write' ? field(input, 'file_path', 'path') : null
  if (path) return cap(`${tool} ${oneLine(path)}`, max)
  const json = oneLine(excerpt(input))
  return cap(json && json !== '{}' ? `${tool} ${json}` : tool, max)
}

/** Remembers the call an agent is about to run; a call without a terminal can't be tied to a pane. */
export const rememberCall = (calls: PendingCalls, event: ToolEvent): PendingCalls =>
  event.terminalId
    ? new Map([
        ...calls,
        [event.terminalId, { summary: formatToolCall(event.tool, event.input), ...(event.callId ? { callId: event.callId } : {}) }]
      ])
    : calls

/** Forgets the terminal's call when it finished; with a call id on both sides, only that call. */
export const finishCall = <T extends PendingCall>(calls: ReadonlyMap<string, T>, event: ToolEvent): ReadonlyMap<string, T> => {
  const current = event.terminalId ? calls.get(event.terminalId) : undefined
  if (!event.terminalId || !current) return calls
  if (current.callId && event.callId && current.callId !== event.callId) return calls
  return forgetTerminal(calls, event.terminalId)
}

export const forgetTerminal = <T>(calls: ReadonlyMap<string, T>, terminalId: string): ReadonlyMap<string, T> =>
  calls.has(terminalId) ? new Map([...calls].filter(([id]) => id !== terminalId)) : calls
