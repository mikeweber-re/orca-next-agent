import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { keyHints } from './keys'
import { age, byProvider, countRest, formItem, nameList, statusItems, TOOLTIP_MAX, type Named, type StatusInput } from './statusbar'

const ALL = { needsYou: true, autoJump: true, working: true, idle: true }
const panes = (n: number, agent: string | null = 'claude', prefix = 'w'): Named[] => [...Array(n).keys()].map((i) => ({ title: `${prefix}${i + 1}`, agent }))
const input = (over: Partial<StatusInput> = {}): StatusInput => ({
  counts: { needs: 2, blocked: 0, needsNames: ['REN-3423', 'susan'], next: { title: 'REN-3423', since: 0 }, working: panes(5), idle: panes(3, null, 'i') },
  autoOn: true,
  keys: keyHints('other'),
  show: ALL,
  now: 4 * 60_000,
  ...over
})
const brief = (i: StatusInput): string[] => statusItems(i).map((s) => `${s.id}:${s.text}:${s.icon}:${s.tone}:${s.visible ? 'shown' : 'hidden'}`)
const none = { needs: 0, blocked: 0, needsNames: [], next: null, working: [], idle: [] }

test('counts first, then Auto: needs you, working, idle, Auto, each with its own icon and colour', () => {
  assert.deepEqual(brief(input()), [
    'needs-you:2:bell:warning:shown',
    'working:5:activity:accent:shown',
    'idle:3:check:neutral:shown',
    'auto-next:Auto:next:success:shown'
  ])
  assert.deepEqual(brief(input({ autoOn: false }))[3], 'auto-next:Auto:pause:neutral:shown')
})

test('needs you turns red when one is blocked; a count of 0 hides its item but never Auto', () => {
  const blocked = input({ counts: { ...none, needs: 1, blocked: 1, needsNames: ['a'] } })
  assert.deepEqual(brief(blocked), [
    'needs-you:1:bell:danger:shown',
    'working:0:activity:accent:hidden',
    'idle:0:check:neutral:hidden',
    'auto-next:Auto:next:success:shown'
  ])
  assert.deepEqual(statusItems(input({ counts: none })).map((s) => s.visible), [false, false, false, true])
})

test('config.json hides each item on its own', () => {
  const show = { needsYou: false, autoJump: false, working: false, idle: true }
  assert.deepEqual(statusItems(input({ show })).map((s) => s.visible), [false, false, true, false])
})

test('hovers list who: needs you names the next one with its wait, working splits by provider, idle names', () => {
  const counts = {
    needs: 2,
    blocked: 1,
    needsNames: ['REN-3423', 'susan'],
    next: { title: 'REN-3423', since: 0 },
    working: [{ title: 'beth', agent: 'claude' }, { title: 'cody', agent: 'codex' }, { title: 'REN-1', agent: 'claude' }],
    idle: [{ title: 'don', agent: null }]
  }
  const [needs, working, idle, auto] = statusItems(input({ counts }))
  assert.equal(needs.tooltip, 'Needs you 2 (1 blocked): REN-3423 4m, susan. Click to jump (Ctrl+Shift+U)')
  assert.equal(working.tooltip, 'Working 3 (claude 2, codex 1): beth, cody, REN-1')
  assert.equal(idle.tooltip, 'Idle 1: don')
  assert.equal(auto.tooltip, 'Auto jump on. Click to stop (Ctrl+Shift+Alt+U)')
  const quiet = statusItems(input({ keys: null, autoOn: false }))
  assert.ok(!quiet.some((s) => s.tooltip.includes('Ctrl+')))
  assert.equal(quiet[3].tooltip, 'Auto jump off. Click to start')
})

test('on macOS the hovers name the Cmd keys and never Ctrl', () => {
  const [needs, , , auto] = statusItems(input({ keys: keyHints('mac') }))
  assert.equal(needs.tooltip, 'Needs you 2: REN-3423 4m, susan. Click to jump (Cmd+Shift+U)')
  assert.equal(auto.tooltip, 'Auto jump on. Click to stop (Cmd+Shift+Alt+U)')
  assert.ok(statusItems(input({ keys: keyHints('mac') })).every((s) => !s.tooltip.includes('Ctrl')))
})

test('long lists end in "+N more" and stay one line within 256 chars', () => {
  const many = panes(40, 'claude', 'REN-12345 a long workspace name ')
  const [needs, working, idle] = statusItems(input({ counts: { needs: 40, blocked: 0, needsNames: many.map((p) => p.title), next: { title: many[0].title, since: 0 }, working: many, idle: many } }))
  ;[needs, working, idle].forEach((s) => {
    assert.ok(s.tooltip.length <= TOOLTIP_MAX, `${s.id} ${s.tooltip.length}`)
    assert.ok(!s.tooltip.includes('\n'))
  })
  assert.match(working.tooltip, /\+\d+ more$/)
  assert.match(needs.tooltip, /\+\d+ more\. Click to jump \(Ctrl\+Shift\+U\)$/)
  assert.equal(nameList('X: ', ['a\nb', 'c'], ''), 'X: a b, c')
  assert.equal(nameList('X: ', ['aaaa', 'bbbb', 'cccc'], '', 18), 'X: aaaa, +2 more')
  assert.ok(nameList('X: ', ['y'.repeat(300)], '').length <= TOOLTIP_MAX)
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

test('ages read in seconds, minutes or hours', () => {
  assert.deepEqual([age(-5), age(40_000), age(4 * 60_000 + 59_000), age(2 * 3_600_000)], ['0s', '40s', '4m', '2h'])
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

test('the manifest declares the five items in status bar order; needs you, Auto and Form run a command', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { statusBarItems: { id: string; command?: string; icon?: string }[] }
  }
  assert.deepEqual(
    manifest.contributes.statusBarItems.map((s) => [s.id, s.command ?? null]),
    [
      ['needs-you', 'next'],
      ['working', null],
      ['idle', null],
      ['auto-next', 'toggle-auto'],
      ['auto-form', 'toggle-auto-form']
    ]
  )
  assert.ok(manifest.contributes.statusBarItems.length <= 5)
  // The manifest's starting icons match what the worker sends (Auto off, Form off).
  const items = [...statusItems(input({ autoOn: false })), formItem(false)]
  assert.deepEqual(items.map((s) => s.id), manifest.contributes.statusBarItems.map((s) => s.id))
  assert.deepEqual(items.map((s) => s.icon), manifest.contributes.statusBarItems.map((s) => s.icon))
})
