// The Buttons section's draft (src/html/buttons-view.ts draws it). Pure: the rows as the editor holds
// them (a row may be half typed), each row's problems by config.json's own check, and the one
// `config.set` patch Apply sends.
import { checkButton, DEFAULT_ENTER, type ButtonType, type PanelButton } from '../buttons'
import type { Config } from '../config'

/** One row as the editor holds it: like a button, but it may not pass the check yet. */
export type ButtonRow = {
  readonly label: string
  readonly type: ButtonType
  readonly value: string
  readonly enter: boolean
  readonly color: string | null
}

export type ButtonsDraft = readonly ButtonRow[]

export type ButtonEdit =
  | { readonly kind: 'add' }
  | { readonly kind: 'delete'; readonly index: number }
  | { readonly kind: 'move'; readonly index: number; readonly by: -1 | 1 }
  | { readonly kind: 'label'; readonly index: number; readonly label: string }
  | { readonly kind: 'type'; readonly index: number; readonly type: ButtonType }
  | { readonly kind: 'value'; readonly index: number; readonly value: string }
  | { readonly kind: 'enter'; readonly index: number; readonly enter: boolean }
  | { readonly kind: 'color'; readonly index: number; readonly color: string | null }

const toRow = (b: PanelButton): ButtonRow => ({ label: b.label, type: b.type, value: b.value, enter: b.enter, color: b.color ?? null })

/** The draft as config.json has it now. */
export const buttonsFrom = (config: Pick<Config, 'panel'>): ButtonsDraft => config.panel.buttons.map(toRow)

/** A row as config.json would hold it (`enter` left out on key buttons, `color` when unset). */
export const toEntry = (row: ButtonRow): Record<string, unknown> => ({
  label: row.label,
  type: row.type,
  value: row.value,
  ...(row.type === 'key' ? {} : { enter: row.enter }),
  ...(row.color !== null ? { color: row.color } : {})
})

/** Problems per row index, from config.json's own check (src/buttons.ts), with the path cut off. */
export const buttonProblems = (draft: ButtonsDraft): Readonly<Record<number, readonly string[]>> =>
  Object.fromEntries(
    draft.flatMap((row, i) => {
      const { problems } = checkButton(toEntry(row), 'b')
      return problems.length > 0 ? [[i, problems.map((p) => p.replace(/^b(\.\w+)?: /, (_m, key: string | undefined) => (key ? `${key.slice(1)}: ` : '')))]] : []
    })
  )

/** The patch Apply sends: every row checked and spelled as config.json keeps it ("ctrl+c" -> "Ctrl+C"). */
export const buttonsPatch = (draft: ButtonsDraft): { panel: { buttons: PanelButton[] } } => ({
  panel: { buttons: draft.flatMap((row) => checkButton(toEntry(row), 'b').button ?? []) }
})

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** How many rows differ from the saved list, position by position, plus rows added or removed. */
export const buttonChanges = (draft: ButtonsDraft, saved: ButtonsDraft): number =>
  Array.from({ length: Math.max(draft.length, saved.length) }, (_, i) => (same(draft[i], saved[i]) ? 0 : 1)).reduce<number>((n, d) => n + d, 0)

const mapRow = (draft: ButtonsDraft, index: number, change: (row: ButtonRow) => ButtonRow): ButtonsDraft => draft.map((r, i) => (i === index ? change(r) : r))

/** A new row: a prompt, so its one box is the text to send. */
export const NEW_ROW: ButtonRow = { label: 'New button', type: 'prompt', value: '', enter: DEFAULT_ENTER.prompt, color: null }

/** One edit applied; an index out of range changes nothing. Changing the type resets Enter to that type's default and clears a value the new type cannot use. */
export const applyButtonEdit = (draft: ButtonsDraft, edit: ButtonEdit): ButtonsDraft => {
  switch (edit.kind) {
    case 'add':
      return [...draft, NEW_ROW]
    case 'delete':
      return draft.filter((_, i) => i !== edit.index)
    case 'move': {
      const to = edit.index + edit.by
      if (edit.index < 0 || edit.index >= draft.length || to < 0 || to >= draft.length) return draft
      const rows = [...draft]
      const [row] = rows.splice(edit.index, 1)
      rows.splice(to, 0, row as ButtonRow)
      return rows
    }
    case 'label':
      return mapRow(draft, edit.index, (r) => ({ ...r, label: edit.label }))
    case 'type':
      return mapRow(draft, edit.index, (r) =>
        r.type === edit.type ? r : { ...r, type: edit.type, enter: DEFAULT_ENTER[edit.type], value: r.type === 'key' || edit.type === 'key' ? '' : r.value }
      )
    case 'value':
      return mapRow(draft, edit.index, (r) => ({ ...r, value: edit.value }))
    case 'enter':
      return mapRow(draft, edit.index, (r) => ({ ...r, enter: edit.enter }))
    case 'color':
      return mapRow(draft, edit.index, (r) => ({ ...r, color: edit.color }))
  }
}

/** What a row sends, in a few words: "Ctrl+C", "/ship ⏎" style, for the row list. */
export const rowSummary = (row: ButtonRow): string => {
  if (row.type === 'key') return row.value === '' ? 'no key yet' : row.value
  const text = row.value.replace(/\s+/g, ' ')
  const cut = text.length > 28 ? `${text.slice(0, 27)}…` : text
  return `${cut === '' ? 'no text yet' : cut}${row.enter ? ' ⏎' : ''}`
}
