import { assert, test } from 'orca/testing'

import { frameVisible, HEARTBEAT_MS, panelShown, reportVisible, SEEN_TTL_MS, shouldReport } from './sidebar'

test('a panel that says it is visible counts until it says hidden', () => {
  const seen = reportVisible(new Map(), 'p1', true, 0)
  assert.equal(panelShown(seen, 1_000), true)
  assert.equal(panelShown(reportVisible(seen, 'p1', false, 1_000), 1_000), false)
  assert.equal(panelShown(new Map(), 0), false)
})

test('a panel that went quiet drops out after the TTL; another visible panel still counts', () => {
  const seen = reportVisible(reportVisible(new Map(), 'p1', true, 0), 'p2', true, SEEN_TTL_MS)
  assert.equal(panelShown(seen, SEEN_TTL_MS + 1), true)
  assert.equal(panelShown(reportVisible(seen, 'p2', false, SEEN_TTL_MS + 1), SEEN_TTL_MS + 1), false)
})

test('the HTML frame counts as visible only when the page shows and it has a size', () => {
  assert.equal(frameVisible('visible', 300, 600), true)
  assert.equal(frameVisible('hidden', 300, 600), false)
  assert.equal(frameVisible('visible', 0, 0), false)
})

test('reports go out on a change and as a heartbeat while visible, never repeating hidden', () => {
  assert.equal(shouldReport(null, false, 0, 0), true)
  assert.equal(shouldReport(true, true, 0, HEARTBEAT_MS - 1), false)
  assert.equal(shouldReport(true, true, 0, HEARTBEAT_MS), true)
  assert.equal(shouldReport(true, false, 0, 1), true)
  assert.equal(shouldReport(false, false, 0, HEARTBEAT_MS * 5), false)
})
