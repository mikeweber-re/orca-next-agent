import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import type { PanelLine } from '../protocol'
import { actionOf, ago, esc, renderPanel, runAction, type Bridge } from './view'
import { keyHints } from '../keys'
import { PANEL_CSS } from './style'

const line: PanelLine = {
  rows: [
    { key: 't_a', title: 'REN-1 <susan>', state: 'blocked', since: 0, workspace: 'REN-1', pending: 'Bash `git push`' },
    { key: 't_b', title: 'beth', state: 'waiting', since: 30_000, pinned: true }
  ],
  snoozed: []
}
const panes = {
  working: [{ key: 't_w', title: 'cody', state: 'working' as const, since: 0, agent: 'codex' }],
  idle: [{ key: 't_i', title: 'don', state: 'idle' as const }]
}

test('esc turns every HTML-special character into an entity', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
})

test('ago reads seconds, minutes, hours and days', () => {
  assert.deepEqual([ago(-5), ago(59_000), ago(4 * 60_000), ago(3 * 3_600_000), ago(72 * 3_600_000)], ['0s', '59s', '4m', '3h', '3d'])
})

test('loading shows until the worker answers', () => {
  assert.ok(renderPanel({ line: null, panes, note: null, keys: null, now: 0 }).includes('Loading'))
})

test('three sections with counts; one Jump per row; only the top row is the filled next button', () => {
  const html = renderPanel({ line, panes, note: null, keys: null, now: 240_000 })
  for (const [section, count] of [['needs', 2], ['working', 1], ['idle', 1]] as const) {
    assert.match(html, new RegExp(`data-section="${section}">\\s*<h2 class="na-head"><span>[^<]+</span><span class="na-count">${count}</span>`))
  }
  assert.equal(html.match(/data-act="jump-line"/g)?.length, 2)
  assert.equal(html.match(/data-act="jump-pane"/g)?.length, 2)
  assert.equal(html.match(/na-jump--next/g)?.length, 1)
  assert.ok(html.includes('class="na-jump na-jump--next" data-act="jump-line" data-key="t_a"'))
  assert.ok(html.includes('<span class="na-age">4m</span>'))
  assert.ok(html.includes('na-row--working'))
  assert.ok(html.includes('codex'))
})

test('worker text is escaped, the hover card carries the pending call, pins show', () => {
  const html = renderPanel({ line, panes, note: 'Orca <did not> move', keys: null, now: 0 })
  assert.ok(!html.includes('<susan>'))
  assert.ok(html.includes('REN-1 &lt;susan&gt;'))
  assert.ok(html.includes('<div class="na-card" role="tooltip">'))
  assert.ok(html.includes('<code>Bash `git push`</code>'))
  assert.ok(html.includes('na-pin'))
  assert.ok(html.includes('Orca &lt;did not&gt; move'))
})

test('nobody waiting: empty lines and a disabled next button', () => {
  const html = renderPanel({ line: { rows: [], snoozed: [] }, panes: { working: [], idle: [] }, note: null, keys: null, now: 0 })
  assert.ok(html.includes('No agent needs you'))
  assert.match(html, /data-act="next"[^>]* disabled>/)
})

test('the next button names this machine\'s key on hover, and none while the keys are off', () => {
  const view = { line: { rows: [], snoozed: [] }, panes: { working: [], idle: [] }, note: null, now: 0 }
  assert.ok(renderPanel({ ...view, keys: keyHints('mac') }).includes('title="Jump to next (Cmd+Shift+U)"'))
  assert.ok(renderPanel({ ...view, keys: keyHints('other') }).includes('title="Jump to next (Ctrl+Shift+U)"'))
  assert.ok(renderPanel({ ...view, keys: null }).includes('title="Jump to next"'))
})

test('actionOf reads the data attributes a press lands on', () => {
  assert.deepEqual(actionOf({ act: 'jump-line', key: 't_a' }), { kind: 'jump-line', key: 't_a' })
  assert.deepEqual(actionOf({ act: 'jump-pane', key: 't_w' }), { kind: 'jump-pane', key: 't_w' })
  assert.deepEqual(actionOf({ act: 'next' }), { kind: 'next' })
  assert.equal(actionOf({ act: 'jump-line' }), null)
  assert.equal(actionOf({ act: 'rm -rf' }), null)
})

test('runAction sends Jump through the bridge, and shows the answer only when it did not work', async () => {
  const calls: unknown[] = []
  const bridge: Bridge = {
    request: async (name: string, input?: { key: string }) => {
      calls.push([name, input])
      return { message: input?.key === 't_gone' ? 'That agent no longer needs you' : 'Jumped to x' }
    }
  }
  assert.equal(await runAction({ kind: 'jump-line', key: 't_a' }, bridge), null)
  assert.equal(await runAction({ kind: 'jump-pane', key: 't_w' }, bridge), null)
  assert.equal(await runAction({ kind: 'next' }, bridge), null)
  assert.equal(await runAction({ kind: 'jump-line', key: 't_gone' }, bridge), 'That agent no longer needs you')
  assert.equal(await runAction({ kind: 'dismiss' }, bridge), null)
  assert.deepEqual(calls, [
    ['queue.jump', { key: 't_a' }],
    ['panes.jump', { key: 't_w' }],
    ['queue.next', undefined],
    ['queue.jump', { key: 't_gone' }]
  ])
  const broken: Bridge = { request: async () => Promise.reject(new Error('timeout')) }
  assert.equal(await runAction({ kind: 'next' }, broken), 'The worker did not answer (timeout)')
})

test('the orange and black palette is scoped to the frame and has a light variant', () => {
  assert.ok(PANEL_CSS.includes('--na-orange: #ff7a1a'))
  assert.ok(PANEL_CSS.includes('--na-bg: #0b0b0b'))
  assert.ok(PANEL_CSS.includes('html.light'))
  assert.ok(PANEL_CSS.includes('var(--orca-font-sans'))
})

test('the manifest lists the HTML panel beside the kit panel', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { panels: { id: string; ui: string; entry: string }[] }
  }
  assert.deepEqual(
    manifest.contributes.panels.map((p) => [p.id, p.ui, p.entry]),
    [
      ['queue', 'components', 'src/panel.tsx'],
      ['queue-html', 'html', 'src/html/panel.ts']
    ]
  )
})
