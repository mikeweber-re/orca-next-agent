// Scenarios for `orca plugin check` and `orca plugin shot . --scenario <name>`.
import { defineCheck } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'

const at = Date.now()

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
      }
    }
  }
})
