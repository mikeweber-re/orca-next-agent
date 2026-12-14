// Scenarios for `orca plugin check` and `orca plugin shot . --scenario <name>`.
import { defineCheck } from 'orca/testing'

import { DEFAULT_CONFIG, type GroupBy } from './config'
import { toItems } from './feed'
import type { PanelRow } from './protocol'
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
const ago = (minutes: number): number => at - minutes * 60_000

/** In jump order: asking agents oldest first. */
const grouped: PanelRow[] = [
  { key: 't3', title: 'Pick a button colour', state: 'waiting', since: ago(9), workspace: 'web', project: 'orca' },
  { key: 't1', title: 'Fix the login test', state: 'blocked', since: ago(4), workspace: 'api', project: 'orca' },
  { key: 't5', title: 'Run the e2e suite', state: 'waiting', since: ago(3), host: 'runtime:ffdell' },
  { key: 't4', title: 'Write the README', state: 'waiting', since: ago(2), workspace: 'docs', project: 'site' },
  { key: 't2', title: 'Review the API diff', state: 'waiting', since: ago(1), workspace: 'api', project: 'orca' }
]

const groupedBy = (groupBy: GroupBy) => ({
  requests: {
    'queue.get': { rows: grouped, snoozed: [] },
    'config.get': { ...DEFAULT_CONFIG, panel: { enabled: true, groupBy } }
  }
})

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
  finished: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': {
        rows: [
          withPreviews[0],
          {
            key: 'term_d',
            title: 'Token restyle',
            state: 'done' as const,
            since: at - 2 * 60_000,
            preview: '⏺ Done. The light rail and the Swagger page now use the new tokens.\n  - Tests: npm run ci passes, and the e2e suite passes 24/24.'
          }
        ],
        snoozed: []
      }
    }
  },
  previewsOff: {
    requests: {
      'config.get': { ...DEFAULT_CONFIG, preview: { ...DEFAULT_CONFIG.preview, enabled: false } },
      'queue.get': { rows: withPreviews.map(({ preview: _, ...row }) => row), snoozed: [] }
    }
  },
  stats: { requests: { 'config.get': DEFAULT_CONFIG }, storage: { [storageKey(at)]: [wait('REN-1', 4), wait('REN-2', 12.5), wait('REN-1', 2), wait('docs', 1)] } },
  byWorkspace: groupedBy('workspace'),
  byProject: groupedBy('project'),
  flat: groupedBy('none'),
  autoApproved: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': {
        rows: grouped.slice(0, 2),
        snoozed: [],
        autoApproved: [{ title: 'Run the e2e suite', summary: 'Bash `npm test`', answer: 'Yes', at: ago(0.5) }]
      }
    }
  },
  longPrompt: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': {
        rows: [
          {
            key: 'term_q',
            title: 'Plan the migration',
            state: 'waiting' as const,
            since: ago(12),
            workspace: 'api',
            preview: Array.from({ length: 12 }, (_, i) => `  ${i + 9}. step ${i + 9}`).join('\n'),
            prompt: ['⏺ Before I start, which of these should go first?', ...Array.from({ length: 20 }, (_, i) => `  ${i + 1}. step ${i + 1}`)].join('\n')
          },
          { key: 'term_r', title: 'Bump deps', state: 'blocked' as const, since: ago(2), workspace: 'web', pending: 'Bash `pnpm up --latest`' }
        ],
        snoozed: []
      }
    }
  },
  feed: {
    requests: {
      'config.get': DEFAULT_CONFIG,
      'queue.get': { rows: withPreviews, snoozed: [] },
      'feed.get': {
        items: toItems(
          withPreviews.map((row) => ({ ...row, workspace: row.host ? undefined : 'orca-next-agent' })),
          new Set(['term_a', 'term_c'])
        ),
        history: [
          { key: 'term_z', title: 'Bump deps', since: ago(30), kind: 'permission', wants: 'Bash `pnpm up`', local: true, how: 'approved', at: ago(12) },
          { key: 'term_y', title: 'Lint fixes', since: ago(40), kind: 'question', wants: 'Keep the old rule?', local: true, how: 'terminal', at: ago(20) }
        ]
      }
    }
  }
})
