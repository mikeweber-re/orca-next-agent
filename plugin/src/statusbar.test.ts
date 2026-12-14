import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { keyHints } from './keys'
import { byProvider, countRest, formItem, statusItems, TOOLTIP_MAX, type Named, type StatusInput } from './statusbar'

const ALL = { needsYou: true, autoJump: true, working: true, idle: true }
const panes = (n: number, agent: string | null = 'claude', prefix = 'w'): Named[] => [...Array(n).keys()].map((i) => ({ title: `${prefix}${i + 1}`, agent }))
const input = (over: Partial<StatusInput> = {}): StatusInput => ({
  counts: { needs: 2, blocked: 0, working: panes(5), idle: panes(3, null, 'i') },
  autoOn: true,
  keys: keyHints('other'),
  show: ALL,
  ...over
})
const brief = (i: StatusInput): string[] => statusItems(i).map((s) => `${s.id}:${s.text}:${s.icon}:${s.tone}:${s.visible ? 'shown' : 'hidden'}`)
const none = { needs: 0, blocked: 0, working: [], idle: [] }

test('counts first, then Auto: needs you, working, idle, Auto, each with its own icon and colour', () => {
  assert.deepEqual(brief(input()), [
    'needs-you:2:bell:warning:shown',
    'working:5:activity:accent:shown',
    'idle:3:check:neutral:shown',
    'auto-next:Auto:next:success:shown',
    'bots:0:bot:neutral:hidden'
  ])
  assert.deepEqual(brief(input({ autoOn: false }))[3], 'auto-next:Auto:pause:neutral:shown')
})

test('bots: hidden unless a session type turns statusItem on; then "N" with the bot icon, hidden at 0', () => {
  assert.equal(statusItems(input({ bots: null }))[4].visible, false)
  assert.equal(statusItems(input({ bots: [] }))[4].visible, false)
  const bots = statusItems(input({ bots: [{ title: 'structured-agent-session-1', agent: 'claude' }, { title: 'job', agent: null }] }))[4]
  assert.deepEqual([bots.id, bots.text, bots.icon, bots.visible, bots.tooltip], ['bots', '2', 'bot', true, 'Bots 2 (claude 1, other 1)'])
})

test('pauseAll: the Auto item reads Paused in amber, shown even when config hides Auto, and a click resumes', () => {
  const auto = statusItems(input({ paused: true, show: { needsYou: true, autoJump: false, working: true, idle: true } }))[3]
  assert.deepEqual([auto.id, auto.text, auto.icon, auto.tone, auto.visible], ['auto-next', 'Paused', 'pause', 'warning', true])
  assert.ok(auto.tooltip.endsWith('Click to resume'))
})

test('panes a session type keeps out of the line show as +N hidden in the needs-you hover', () => {
  assert.ok(statusItems(input({ hidden: 3 }))[0].tooltip.startsWith('Needs you 2 +3 hidden.'))
  assert.ok(!statusItems(input())[0].tooltip.includes('hidden'))
})

test('needs you turns red when one is blocked; a count of 0 hides its item but never Auto', () => {
  const blocked = input({ counts: { ...none, needs: 1, blocked: 1 } })
  assert.deepEqual(brief(blocked), [
    'needs-you:1:bell:danger:shown',
    'working:0:activity:accent:hidden',
    'idle:0:check:neutral:hidden',
    'auto-next:Auto:next:success:shown',
    'bots:0:bot:neutral:hidden'
  ])
  assert.deepEqual(statusItems(input({ counts: none })).map((s) => s.visible), [false, false, false, true, false])
})

test('config.json hides each item on its own', () => {
  const show = { needsYou: false, autoJump: false, working: false, idle: true }
  assert.deepEqual(statusItems(input({ show })).map((s) => s.visible), [false, false, true, false, false])
})

test('hovers are short: counts, the provider split and the key, never names', () => {
  const counts = {
    needs: 2,
    blocked: 1,
    working: [{ title: 'bravo', agent: 'claude' }, { title: 'coder', agent: 'codex' }, { title: 'PROJ-1', agent: 'claude' }],
    idle: [{ title: 'delta', agent: null }]
  }
  const [needs, working, idle, auto] = statusItems(input({ counts }))
  assert.equal(needs.tooltip, 'Needs you 2 (1 blocked). Click to jump (Ctrl+Shift+U)')
  assert.equal(working.tooltip, 'Working 3 (claude 2, codex 1)')
  assert.equal(idle.tooltip, 'Idle 1')
  assert.equal(auto.tooltip, 'Auto jump on. Click to stop (Ctrl+Shift+Alt+U)')
  assert.equal(statusItems(input())[0].tooltip, 'Needs you 2. Click to jump (Ctrl+Shift+U)')
  const quiet = statusItems(input({ keys: null, autoOn: false }))
  assert.ok(!quiet.some((s) => s.tooltip.includes('Ctrl+')))
  assert.equal(quiet[0].tooltip, 'Needs you 2. Click to jump')
  assert.equal(quiet[3].tooltip, 'Auto jump off. Click to start')
})

test('on macOS the hovers name the Cmd keys and never Ctrl', () => {
  const [needs, , , auto] = statusItems(input({ keys: keyHints('mac') }))
  assert.equal(needs.tooltip, 'Needs you 2. Click to jump (Cmd+Shift+U)')
  assert.equal(auto.tooltip, 'Auto jump on. Click to stop (Cmd+Shift+Alt+U)')
  assert.ok(statusItems(input({ keys: keyHints('mac') })).every((s) => !s.tooltip.includes('Ctrl')))
})

test('many panes keep the hovers short and one line', () => {
  const many = panes(40, 'claude', 'PROJ-12345 a long workspace name ')
  const items = statusItems(input({ counts: { needs: 40, blocked: 0, working: many, idle: many } }))
  items.forEach((s) => {
    assert.ok(s.tooltip.length <= 64, `${s.id} ${s.tooltip.length}`)
    assert.ok(s.tooltip.length <= TOOLTIP_MAX && !s.tooltip.includes('\n') && !s.tooltip.includes('more'))
  })
  assert.equal(items[1].tooltip, 'Working 40 (claude 40)')
})

test('providers count most first; a pane with none counts as other', () => {
  assert.equal(byProvider([{ title: 'a', agent: 'codex' }, { title: 'b', agent: null }, { title: 'c', agent: 'codex' }, { title: 'd', agent: 'claude' }]), 'codex 2, claude 1, other 1')
  assert.equal(byProvider([]), '')
})

test('the Form item: short text, form icon, green when on', () => {
  assert.deepEqual(formItem(true), { id: 'auto-form', text: 'Form', icon: 'file-text', tone: 'success', tooltip: 'Auto-form on. Click to stop', visible: true })
  assert.equal(formItem(false).tone, 'neutral')
  assert.equal(formItem(false).tooltip, 'Auto-form off. Click to start')
})

test('working panes count as working; done panes count as idle unless they are in line', () => {
  const pane = (state: 'working' | 'done' | 'waiting' | 'blocked', title: string, agent: string | null = null) => ({ state, title, agent })
  const states = [
    ['a', pane('working', 'A', 'claude')],
    ['b', pane('done', 'B')],
    ['c', pane('done', 'C', 'codex')],
    ['d', pane('waiting', 'D')],
    ['e', pane('blocked', 'E')]
  ] as const
  assert.deepEqual(countRest(states, new Set(['d', 'e'])), {
    working: [{ title: 'A', agent: 'claude' }],
    idle: [{ title: 'B', agent: null }, { title: 'C', agent: 'codex' }]
  })
  // Finished turns counted in line (includeDone) are not idle too.
  assert.deepEqual(countRest(states, new Set(['c', 'd', 'e'])).idle, [{ title: 'B', agent: null }])
})

test('the manifest declares the six items in status bar order (Bots after Idle); each runs a command', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { statusBarItems: { id: string; command?: string; icon?: string }[] }
  }
  assert.deepEqual(
    manifest.contributes.statusBarItems.map((s) => [s.id, s.command ?? null]),
    [
      ['needs-you', 'next'],
      ['working', 'show-working'],
      ['idle', 'show-idle'],
      ['bots', 'show-working'],
      ['auto-next', 'toggle-auto'],
      ['auto-form', 'toggle-auto-form']
    ]
  )
  // Orca caps a plugin at 8; Bots (0.9.4) is the sixth and shows only for session types with statusItem on.
  assert.ok(manifest.contributes.statusBarItems.length <= 6)
  // The manifest's starting icons match what the worker sends (Auto off, Form off). The worker sends
  // Bots last; the manifest order places it.
  const items = new Map([...statusItems(input({ autoOn: false })), formItem(false)].map((s) => [s.id, s.icon]))
  assert.deepEqual([...items.keys()].sort(), manifest.contributes.statusBarItems.map((s) => s.id).sort())
  assert.deepEqual(manifest.contributes.statusBarItems.map((s) => items.get(s.id)), manifest.contributes.statusBarItems.map((s) => s.icon))
})
