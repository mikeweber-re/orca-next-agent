// The Next Agent panel: an HTML panel in Orca's sandboxed frame. Orca wraps this module in a page
// and gives it the global `orca`. It holds the state (src/html/state.ts), listens to the worker,
// and renders src/html/view.ts with the vendored Preact. Everything it decides is in pure modules;
// this file only wires DOM events, timers and the bridge.
import type { Disposable } from 'orca/host'
import type { DataChange } from 'orca'
import { frameVisible, shouldReport } from '../sidebar'
import { parseDay, storageKey, summarize, waitsByType, weekKeys } from '../stats'
import { before, runAction, type Action, type Bridge } from './actions'
import { cardFlips, chordMatches, moveFocus, rowKeyIntent, screenOrder } from './model'
import { TICKER_MS } from './events'
import { initialState, reduce, type Msg, type PanelState } from './state'
import { PANEL_CSS } from './style'
import { FULL_CLASS, themeCss } from './theme'
import { shownTheme } from './themes'
import { html } from './ui'
import { useEffect, useReducer, useRef } from './vendor/hooks.mjs'
import { render } from './vendor/preact.mjs'
import { previewAction } from './types-view'
import { Panel, type On } from './view'

/** Ages on screen move on without a worker post. */
const TICK_MS = 15_000
/** How often the frame checks whether it can be seen (src/sidebar.ts); it tells the worker on a change. */
const VISIBLE_CHECK_MS = 2_000
/** How long a settings row says "Saved". */
const SAVED_MS = 1_500
/** How long the session types grid waits after an edit before asking who lands where. */
const PREVIEW_MS = 250
/** How long a focused section stays lit; matches the na-flash animation in src/html/style.ts. */
const FLASH_MS = 1_600

/**
 * Tells the worker whether the person can see this panel (`panel.visible`), so a Working or Idle
 * status bar click does not toggle an open sidebar shut. Answers a stop that sends `false`.
 */
const reportVisibility = (): (() => void) => {
  const send = (visible: boolean): void => void orca.plugin.request('panel.visible', { visible }).catch(() => undefined)
  let last: boolean | null = null
  let sentAt = 0
  const check = (): void => {
    const visible = frameVisible(document.visibilityState, window.innerWidth, window.innerHeight)
    const now = Date.now()
    if (!shouldReport(last, visible, sentAt, now)) return
    last = visible
    sentAt = now
    send(visible)
  }
  check()
  const timer = setInterval(check, VISIBLE_CHECK_MS)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('resize', check)
  const hide = (): void => send(false)
  window.addEventListener('pagehide', hide)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('resize', check)
    window.removeEventListener('pagehide', hide)
    hide()
  }
}

const bridge: Bridge = {
  request: orca.plugin.request.bind(orca.plugin),
  setSetting: (key, value) => orca.settings.set(key, value)
}

const loadToday = async (): Promise<Msg> => {
  return { type: 'today', today: summarize(parseDay(await orca.storage.get(storageKey(Date.now())))) }
}

const loadWeek = async (): Promise<Msg> => {
  const days = await Promise.all(weekKeys(Date.now()).map((key) => orca.storage.get(key)))
  return { type: 'week', week: waitsByType(days.map(parseDay)) }
}

const loadSettings = async (): Promise<Msg> => ({ type: 'settings', values: await orca.settings.get() })

const failed = (error: unknown): Msg => ({ type: 'note', note: `Could not reach the worker (${error instanceof Error ? error.message : String(error)})` })

/** Asks the worker for everything once, as each answer comes in. */
const loadAll = (send: (msg: Msg) => void): void => {
  const loads: readonly Promise<Msg>[] = [
    orca.plugin.request('queue.get').then((line): Msg => {
      send({ type: 'tick', now: Date.now() })
      return { type: 'line', line }
    }),
    orca.plugin.request('panes.get').then((panes): Msg => ({ type: 'panes', panes })),
    orca.plugin.request('hosts.get').then(({ hosts }): Msg => ({ type: 'hosts', hosts })),
    orca.plugin.request('agentStats.get').then((agentStats): Msg => ({ type: 'agent-stats', agentStats })),
    orca.plugin.request('stalled.get').then(({ stalled }): Msg => ({ type: 'stalled', stalled })),
    orca.plugin.request('config.get').then((config): Msg => ({ type: 'config', config })),
    orca.plugin.request('feed.get').then((feed): Msg => ({ type: 'feed', feed })),
    orca.plugin.request('keys.get').then(({ keys }): Msg => ({ type: 'keys', keys })),
    orca.plugin.request('enter.get').then((enter): Msg => ({ type: 'enter', enter })),
    orca.plugin.request('back.get').then((back): Msg => ({ type: 'back', back })),
    orca.plugin.request('buttons.get').then((buttons): Msg => ({ type: 'buttons', buttons })),
    orca.plugin.request('decisions.get', {}).then((decisions): Msg => ({ type: 'decisions', decisions })),
    orca.plugin.request('events.get').then(({ events }): Msg => ({ type: 'events', events })),
    orca.plugin.request('update.get').then((update): Msg => ({ type: 'update', update })),
    loadSettings(),
    loadToday(),
    loadWeek()
  ]
  loads.forEach((load) => void load.then(send, (error: unknown) => send(failed(error))))
}

const listen = (send: (msg: Msg) => void): readonly Disposable[] => [
  orca.plugin.on('queue.changed', (line) => {
    send({ type: 'line', line })
    send({ type: 'tick', now: Date.now() })
  }),
  orca.plugin.on('panes.changed', (panes) => send({ type: 'panes', panes })),
  orca.plugin.on('hosts.changed', ({ hosts }) => {
    send({ type: 'hosts', hosts })
    send({ type: 'tick', now: Date.now() })
  }),
  orca.plugin.on('agentStats.changed', (agentStats) => {
    send({ type: 'agent-stats', agentStats })
    send({ type: 'tick', now: Date.now() })
  }),
  orca.plugin.on('stalled.changed', ({ stalled }) => send({ type: 'stalled', stalled })),
  orca.plugin.on('config.changed', (config) => send({ type: 'config', config })),
  orca.plugin.on('feed.changed', (feed) => send({ type: 'feed', feed })),
  orca.plugin.on('keys.changed', ({ keys }) => send({ type: 'keys', keys })),
  orca.plugin.on('enter.changed', (enter) => send({ type: 'enter', enter })),
  orca.plugin.on('back.changed', (back) => send({ type: 'back', back })),
  orca.plugin.on('buttons.changed', (buttons) => send({ type: 'buttons', buttons })),
  orca.plugin.on('panel.focusSection', ({ section }) => send({ type: 'focus-section', section })),
  orca.plugin.on('decisions.changed', (decisions) => send({ type: 'decisions', decisions })),
  orca.plugin.on('update.changed', (update) => send({ type: 'update', update })),
  orca.plugin.on('events.added', ({ event }) => {
    send({ type: 'event-added', event })
    send({ type: 'tick', now: Date.now() })
  }),
  orca.settings.onDidChange((_change: DataChange) => void loadSettings().then(send)),
  orca.storage.onDidChange(({ key }: DataChange) => {
    if (key !== storageKey(Date.now())) return
    void loadToday().then(send)
    void loadWeek().then(send)
  })
]

/** The rows the arrow keys move between, in screen order (the bottom layout reverses lists with CSS). */
const navRows = (): HTMLElement[] => screenOrder([...document.querySelectorAll<HTMLElement>('[data-nav]')], (row) => row.getBoundingClientRect().top)

/**
 * Keys while focus is in the frame. Orca's own shortcuts do not reach it from inside the frame, so
 * the panel runs the same ones itself; then arrows move between rows, Enter jumps, Space opens.
 */
const onKey = (event: KeyboardEvent, state: PanelState, act: (action: Action) => void, send: (msg: Msg) => void): void => {
  if (state.keys && chordMatches(state.keys.next, event)) {
    event.preventDefault()
    act({ kind: 'next' })
    return
  }
  if (state.keys && chordMatches(state.keys.back, event)) {
    event.preventDefault()
    act({ kind: 'back' })
    return
  }
  if (state.keys && chordMatches(state.keys.toggleAuto, event)) {
    event.preventDefault()
    act({ kind: 'auto', on: !state.auto })
    return
  }
  if (state.keys && chordMatches(state.keys.toggleAutoForm, event)) {
    event.preventDefault()
    act({ kind: 'setting', key: 'autoForm', value: state.orcaSettings.autoForm !== true })
    return
  }
  const row = event.target instanceof HTMLElement && event.target.matches('[data-nav]') ? event.target : null
  if (!row) return
  const rows = navRows()
  const to = moveFocus(rows.indexOf(row), rows.length, event.key)
  if (to !== null) {
    event.preventDefault()
    rows[to]?.focus()
    return
  }
  const key = row.dataset.key
  const intent = rowKeyIntent(event.key)
  if (!key || intent === null) return
  event.preventDefault()
  if (intent === 'jump') act(row.dataset.nav === 'pane' ? { kind: 'jump-pane', key } : { kind: 'jump-line', key })
  else if (row.dataset.nav === 'line') send({ type: 'toggle-card', key })
}

/** Copies through the clipboard API, else a selected text box; answers the note to show. */
const copyText = async (text: string): Promise<string | null> => {
  try {
    await navigator.clipboard.writeText(text)
    return 'Copied'
  } catch {
    const box = document.createElement('textarea')
    box.value = text
    document.body.append(box)
    box.select()
    // NOTE: execCommand is deprecated but is the only copy left when the frame has no clipboard access.
    const done = document.execCommand('copy')
    box.remove()
    return done ? 'Copied' : 'Could not copy: select the path and copy it'
  }
}

const App = () => {
  const [state, send] = useReducer(reduce, initialState(Date.now()))
  const current = useRef(state)
  current.current = state

  const act = (action: Action): void => {
    before(action).forEach(send)
    void runAction(action, bridge).then((msgs) => msgs.forEach(send))
  }

  const hover = (key: string, row: Element): void => {
    const box = row.getBoundingClientRect()
    send({ type: 'flip', key: cardFlips(current.current.config.panel.layout, box.top, box.bottom, window.innerHeight) ? key : null })
  }

  useEffect(() => {
    const subscriptions = listen(send)
    loadAll(send)
    const tick = setInterval(() => send({ type: 'tick', now: Date.now() }), TICK_MS)
    const keydown = (event: KeyboardEvent): void => onKey(event, current.current, act, send)
    document.addEventListener('keydown', keydown)
    const stopVisibility = reportVisibility()
    return () => {
      stopVisibility()
      subscriptions.forEach((s) => s.dispose())
      clearInterval(tick)
      document.removeEventListener('keydown', keydown)
    }
  }, [])

  // A status bar click asked for a section: scroll to it once drawn, then let the orange fade.
  useEffect(() => {
    if (state.flash === null) return
    const block = current.current.config.panel.layout === 'bottom' ? 'end' : 'start'
    document.querySelector(`[data-section="${state.flash.section}"]`)?.scrollIntoView({ block, behavior: 'smooth' })
    const done = setTimeout(() => send({ type: 'flash-done' }), FLASH_MS)
    return () => clearTimeout(done)
  }, [state.flash?.n])

  // The ticker shows an event for TICKER_MS: one more tick after the newest one hides it again.
  const newestEvent = state.events?.[0]?.id ?? 0
  useEffect(() => {
    if (newestEvent === 0) return
    const done = setTimeout(() => send({ type: 'tick', now: Date.now() }), TICKER_MS + 100)
    return () => clearTimeout(done)
  }, [newestEvent])

  // A settings row that saved shows "Saved" for a moment.
  // "Who lands where": asked again when the draft, the config or the panes change, while the grid is open.
  const typesShown = state.view === 'settings' && (state.groups.includes('categories') || state.search.trim() !== '')
  const previewKey = typesShown ? JSON.stringify(previewAction(state)) : ''
  useEffect(() => {
    if (!typesShown) return
    const timer = setTimeout(() => act(previewAction(current.current)), PREVIEW_MS)
    return () => clearTimeout(timer)
  }, [previewKey, state.panes, state.line])

  useEffect(() => {
    if (state.saved.length === 0) return
    const ids = state.saved
    const done = setTimeout(() => ids.forEach((id) => send({ type: 'saved-done', id })), SAVED_MS)
    return () => clearTimeout(done)
  }, [state.saved.join(' ')])

  // panel.theme (or the theme editor's draft while it previews on the whole panel): variables over the sheet, and the full-accent class.
  const theme = shownTheme(state)
  useEffect(() => {
    themeStyle.textContent = themeCss(theme)
    document.documentElement.classList.toggle(FULL_CLASS, theme.accentUsage === 'full')
  }, [JSON.stringify(theme)])

  const copy = (text: string): void => void copyText(text).then((note) => send({ type: 'note', note }))

  const on: On = { msg: send, act, hover, copy }
  return Panel({ state, on })
}

const style = document.createElement('style')
style.textContent = PANEL_CSS
document.head.append(style)
const themeStyle = document.createElement('style')
document.head.append(themeStyle)

const root = document.createElement('div')
root.id = 'next-agent'
document.body.append(root)
render(html`<${App} />`, root)
