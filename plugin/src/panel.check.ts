// Scenarios for `orca plugin check` and `orca plugin shot . --scenario <name>`.
import { defineCheck } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'
import { storageKey } from './stats'

const at = Date.now()
const wait = (title: string, minutes: number) => ({ title, workspace: 'w', state: 'waiting', start: at - minutes * 60_000, end: at, duration: minutes * 60_000 })

/** Agents with terminal previews: a permission prompt, a paired host, and one Orca could not read. */
const withPreviews = [
  {
    key: 'term_a',
    title: 'Refactor auth middleware',
    state: 'blocked' as const,
    since: at - 7 * 60_000,
    pending: 'Edit src/auth/middleware.ts',
    preview:
      '● Update(src/auth/session.ts)\n  ⎿  Updated src/auth/session.ts with 12 additions\n\nDo you want to make this edit to middleware.ts?\n❯ 1. Yes\n  2. Yes, allow all edits during this session (shift+tab)\n  3. No, and tell Claude what to do differently (esc)'
  },
  { key: 'runtime:env|t:l', title: 'Flaky e2e test', state: 'waiting' as const, since: at - 3 * 60_000, host: 'runtime:ffdell', preview: 'Which browser should I pin for CI?\n> ' },
  { key: 'term_c', title: 'Docs pass', state: 'waiting' as const, since: at - 60_000, preview: null }
]

export default defineCheck({
  holds: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': {
        rows: [
          { key: 'a', title: 'REN-12 auth fix', state: 'blocked', since: at - 900_000, pinned: true },
          { key: 'b', title: 'docs pass', state: 'waiting', since: at - 120_000 }
        ],
        snoozed: [{ key: 'c', title: 'flaky test hunt', state: 'waiting', since: at - 60_000, until: at + 420_000 }]
      },
      'stalled.get': { stalled: [] }
    }
  },
  stalled: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': { rows: [{ key: 'b', title: 'docs pass', state: 'waiting', since: at - 120_000 }], snoozed: [] },
      'stalled.get': {
        stalled: [
          { key: 't1', title: 'REN-7 migration', lostAt: at - 300_000, resumable: true },
          { key: 't2', title: 'scratch agent', lostAt: at - 1_800_000, resumable: false }
        ]
      }
    }
  },
  previews: { requests: { 'config.get': DEFAULT_CONFIG, 'queue.get': { rows: withPreviews, snoozed: [] } } },
  previewsOff: {
    requests: {
      'config.get': { ...DEFAULT_CONFIG, preview: { enabled: false, lines: 12 } },
      'queue.get': { rows: withPreviews.map(({ preview: _, ...row }) => row), snoozed: [] }
    }
  },
  stats: { storage: { [storageKey(at)]: [wait('REN-1', 4), wait('REN-2', 12.5), wait('REN-1', 2), wait('docs', 1)] } }
})
