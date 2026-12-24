// What a press in the HTML panel asks the worker, and what the panel shows after. Pure apart from
// the bridge it is handed: `orca.plugin` and `orca.settings` in the frame, fakes in the tests.
import type { ArrowKey } from '../buttons'
import type { PluginBridgeApi } from 'orca'
import type { Controls } from '../categories'
import type { Config, ConfigPatch, TypedAnswer } from '../config'
import type { PanelAnswerKind } from '../feed'
import type { HoldAction, PanelFile } from '../protocol'
import { isGroupBy } from './model'
import type { Msg } from './state'

export type Action =
  | { readonly kind: 'next' }
  /** Back to the pane the last jump left. */
  | { readonly kind: 'back' }
  /** Enter in the pane the last jump opened. `shown` (here, `button` and `arrow`): the target terminal the panel showed when pressed. */
  | { readonly kind: 'enter'; readonly shown: string | null }
  /** A grid button: `panel.buttons[index]`, typed into the focused pane; `label` guards a press that raced an edit. */
  | { readonly kind: 'button'; readonly index: number; readonly label: string; readonly shown: string | null }
  /** An arrow row key, sent to the gated pane. */
  | { readonly kind: 'arrow'; readonly key: ArrowKey; readonly shown: string | null }
  | { readonly kind: 'jump-line'; readonly key: string }
  | { readonly kind: 'jump-pane'; readonly key: string }
  | { readonly kind: 'answer'; readonly key: string; readonly answer: TypedAnswer; readonly as?: PanelAnswerKind; readonly callId?: string }
  /** Take recommended on a form's closed row; `callId`: the form it was shown for. */
  | { readonly kind: 'take'; readonly key: string; readonly callId: string }
  | { readonly kind: 'reply'; readonly key: string; readonly text: string; readonly as?: 'replied' }
  | { readonly kind: 'hold'; readonly key: string; readonly action: HoldAction }
  | { readonly kind: 'refresh'; readonly key: string }
  | { readonly kind: 'resume'; readonly key: string }
  | { readonly kind: 'dismiss-stalled'; readonly key: string }
  | { readonly kind: 'group-by'; readonly value: string }
  | { readonly kind: 'auto'; readonly on: boolean }
  /** One of the plugin's Orca settings (all on/off). `field`: the settings row, which shows the result. */
  | { readonly kind: 'setting'; readonly key: string; readonly value: boolean; readonly field?: string }
  /** Part of config.json, written by the worker. `field`: the settings row, which shows the result. */
  | { readonly kind: 'config'; readonly patch: ConfigPatch; readonly field?: string }
  /** Removes one key from config.json so its default applies (a row's reset). */
  | { readonly kind: 'unset'; readonly path: readonly string[]; readonly field: string }
  | { readonly kind: 'open-file'; readonly file: PanelFile }
  /** Who lands where under a session types draft (worker `categories.preview`); writes nothing. */
  | { readonly kind: 'types-preview'; readonly categories: readonly unknown[]; readonly categoryDefaults: Controls }
  /** The Update button: the worker fast-forwards the plugin folder, or says why not. */
  | { readonly kind: 'update' }
  | { readonly kind: 'update-reload' }

export type Bridge = {
  readonly request: PluginBridgeApi['request']
  /** Writes one of the plugin's own Orca settings. */
  readonly setSetting: (key: string, value: boolean) => Promise<void>
}

/** What the panel changes before the worker answers: a sent reply empties its box. */
export const before = (action: Action): readonly Msg[] =>
  action.kind === 'reply' && action.text.trim() !== ''
    ? [{ type: 'draft', key: action.key, text: '' }]
    : action.kind === 'update-reload'
      ? [{ type: 'note', note: 'Checking GitHub for a newer version…' }]
      : []

/** Jumps and resumes that worked say so; anything else is a problem worth showing. */
const WORKED = /^(Jumped to|Back to|Resumed) /

const noteOf = (message: string): Msg => ({ type: 'note', note: WORKED.test(message) ? null : message })

const okNote = ({ ok, message }: { ok: boolean; message: string }): Msg => ({ type: 'note', note: ok ? null : message })

type ConfigAnswer = { ok: true; config: Config } | { ok: false; message: string }

/** A config write's result: on a settings row ("Saved", or the message under it), else as the top note. */
const fieldAnswer = (answer: ConfigAnswer, field: string | undefined): readonly Msg[] => {
  if (answer.ok) return [{ type: 'config', config: answer.config }, field ? { type: 'field-saved', id: field } : { type: 'note', note: null }]
  return [field ? { type: 'field-error', id: field, message: answer.message } : { type: 'note', note: answer.message }]
}

const ask = async (action: Action, { request, setSetting }: Bridge): Promise<readonly Msg[]> => {
  switch (action.kind) {
    case 'next':
      return [noteOf((await request('queue.next')).message)]
    case 'back':
      return [noteOf((await request('back.go')).message)]
    case 'enter':
      return [okNote(await request('enter.send', { shown: action.shown }))]
    case 'button':
      return [okNote(await request('buttons.press', { index: action.index, label: action.label, shown: action.shown }))]
    case 'arrow':
      return [okNote(await request('arrows.press', { key: action.key, shown: action.shown }))]
    case 'jump-line':
      return [noteOf((await request('queue.jump', { key: action.key })).message)]
    case 'jump-pane':
      return [noteOf((await request('panes.jump', { key: action.key })).message)]
    case 'answer': {
      const { key, answer, as, callId } = action
      return [okNote(await request('queue.answer', { key, text: answer.text, enter: answer.enter, ...(as ? { as } : {}), ...(callId ? { callId } : {}) }))]
    }
    case 'take':
      return [okNote(await request('queue.take', { key: action.key, callId: action.callId }))]
    case 'reply': {
      const { key, text, as } = action
      if (text.trim() === '') return []
      return [okNote(await request('queue.answer', { key, text, enter: true, ...(as ? { as } : {}) }))]
    }
    case 'hold':
      return [okNote(await request('queue.hold', { key: action.key, action: action.action }))]
    case 'refresh':
      await request('preview.refresh', { key: action.key })
      return []
    case 'resume':
      return [noteOf((await request('stalled.resume', { key: action.key })).message)]
    case 'dismiss-stalled':
      return [{ type: 'stalled', stalled: (await request('stalled.dismiss', { key: action.key })).stalled }]
    case 'group-by': {
      if (!isGroupBy(action.value)) return []
      const answer = await request('config.set', { patch: { panel: { groupBy: action.value } } })
      return answer.ok ? [{ type: 'config', config: answer.config }, { type: 'note', note: null }] : [{ type: 'note', note: answer.message }]
    }
    case 'auto':
      await setSetting('autoNext', action.on)
      return [{ type: 'auto', on: action.on }]
    case 'setting': {
      await setSetting(action.key, action.value)
      const set: Msg = { type: 'setting', key: action.key, value: action.value }
      return action.field ? [set, { type: 'field-saved', id: action.field }] : [set]
    }
    case 'config': {
      const answer = await request('config.set', { patch: action.patch })
      return fieldAnswer(answer, action.field)
    }
    case 'unset':
      return fieldAnswer(await request('config.unset', { path: [...action.path] }), action.field)
    case 'types-preview': {
      const { panes } = await request('categories.preview', { categories: [...action.categories], categoryDefaults: action.categoryDefaults })
      return [{ type: 'cat-preview', panes }]
    }
    case 'update-reload':
      return [{ type: 'note', note: (await request('update.reload')).message }]
    case 'update': {
      return [{ type: 'note', note: (await request('update.apply')).message }]
    }
    case 'open-file': {
      const answer = await request('files.open', { file: action.file })
      return answer.ok ? [{ type: 'file', file: null }, { type: 'note', note: null }] : [{ type: 'file', file: { path: answer.path, message: answer.message } }]
    }
  }
}

/** Runs an action through the bridge and answers what to change after; a failed call shows as a note. */
export const runAction = async (action: Action, bridge: Bridge): Promise<readonly Msg[]> => {
  try {
    return await ask(action, bridge)
  } catch (error) {
    return [{ type: 'note', note: `The worker did not answer (${error instanceof Error ? error.message : String(error)})` }]
  }
}
