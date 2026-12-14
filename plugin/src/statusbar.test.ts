import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import { age, countRest, statusItems, type StatusInput } from './statusbar'

const ALL = { needsYou: true, autoJump: true, working: true, idle: true }
const input = (over: Partial<StatusInput> = {}): StatusInput => ({
  counts: { needs: 2, blocked: 0, next: { title: 'REN-3423', since: 0 }, working: 5, idle: 3 },
  autoOn: true,
  keys: true,
  show: ALL,
  paired: false,
  now: 4 * 60_000,
  ...over
})
const brief = (i: StatusInput): string[] => statusItems(i).map((s) => `${s.id}:${s.text}:${s.icon}:${s.tone}:${s.visible ? 'shown' : 'hidden'}`)

test('four items in order: Auto, needs you, working, idle, each with its own icon and colour', () => {
  assert.deepEqual(brief(input()), [
    'auto-next:Auto:play:success:shown',
    'needs-you:2:bell:warning:shown',
    'working:5:activity:accent:shown',
    'idle:3:check:neutral:shown'
  ])
  assert.deepEqual(brief(input({ autoOn: false }))[0], 'auto-next:Auto:stop:neutral:shown')
})

test('needs you turns red when one is blocked; a count of 0 hides its item but never Auto', () => {
  const blocked = input({ counts: { needs: 1, blocked: 1, next: null, working: 0, idle: 0 } })
  assert.deepEqual(brief(blocked), [
    'auto-next:Auto:play:success:shown',
    'needs-you:1:bell:danger:shown',
    'working:0:activity:accent:hidden',
    'idle:0:check:neutral:hidden'
  ])
  const none = input({ counts: { needs: 0, blocked: 0, next: null, working: 0, idle: 0 } })
  assert.deepEqual(statusItems(none).map((s) => s.visible), [true, false, false, false])
})

test('config.json hides each item on its own', () => {
  const show = { needsYou: false, autoJump: false, working: false, idle: true }
  assert.deepEqual(statusItems(input({ show })).map((s) => s.visible), [false, false, false, true])
})

test('tooltips carry the words: who is next and for how long, keys only while they work, no notes', () => {
  const [auto, needs, working, idle] = statusItems(input({ counts: { needs: 2, blocked: 1, next: { title: 'REN-3423', since: 0 }, working: 1, idle: 3 } }))
  assert.equal(needs.tooltip, '2 agents need you (1 blocked). Next: REN-3423, waiting 4m. Click or press Ctrl+Shift+U (or Cmd+Shift+U on macOS) to jump to it.')
  assert.equal(working.tooltip, '1 agent working (this machine).')
  assert.ok(idle.tooltip.startsWith('3 agents finished and idle (this machine).'))
  assert.ok(auto.tooltip.includes('Ctrl+Shift+Alt+U'))
  const quiet = statusItems(input({ keys: false, paired: true }))
  assert.ok(!quiet.some((s) => s.tooltip.includes('Ctrl+')))
  assert.equal(quiet[2].tooltip, '5 agents working (this machine and paired hosts).')
  statusItems(input()).forEach((s) => {
    assert.ok(!s.text.includes('no one else'))
    assert.ok(s.text.length <= 64 && s.tooltip.length <= 256, s.id)
  })
  const long = statusItems(input({ counts: { needs: 1, blocked: 0, next: { title: 'x'.repeat(300), since: 0 }, working: 0, idle: 0 } }))
  assert.ok(long[1].tooltip.length <= 256)
})

test('ages read in seconds, minutes or hours', () => {
  assert.deepEqual([age(-5), age(40_000), age(4 * 60_000 + 59_000), age(2 * 3_600_000)], ['0s', '40s', '4m', '2h'])
})

test('working panes count as working; done panes count as idle unless they are in line', () => {
  const states = [
    ['a', 'working'],
    ['b', 'done'],
    ['c', 'done'],
    ['d', 'waiting'],
    ['e', 'blocked']
  ] as const
  assert.deepEqual(countRest(states, new Set(['d', 'e'])), { working: 1, idle: 2 })
  // Finished turns counted in line (includeDone) are not idle too.
  assert.deepEqual(countRest(states, new Set(['c', 'd', 'e'])), { working: 1, idle: 1 })
})

test('the manifest declares the five items in status bar order; Auto, needs you and Form run a command', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { statusBarItems: { id: string; command?: string }[] }
  }
  assert.deepEqual(
    manifest.contributes.statusBarItems.map((s) => [s.id, s.command ?? null]),
    [
      ['auto-next', 'toggle-auto'],
      ['needs-you', 'next'],
      ['working', null],
      ['idle', null],
      ['auto-form', 'toggle-auto-form']
    ]
  )
  // auto-form has its own item, updated by the worker (src/worker.ts refreshAutoFormItem), not by statusItems.
  assert.deepEqual(statusItems(input()).map((s) => s.id), manifest.contributes.statusBarItems.map((s) => s.id).filter((id) => id !== 'auto-form'))
})
