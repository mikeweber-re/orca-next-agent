import { assert, test } from 'orca/testing'
import { ENTER, enterState, enterTitle, NO_TARGET } from './enter'

const live = (ids: readonly string[]) => (id: string) => ids.includes(id)

test('enter target: none before a jump; paired, nameless and closed panes say why; a live local pane is named', () => {
  assert.deepEqual(enterState(null, live([])), NO_TARGET)
  assert.deepEqual(enterState({ terminalId: null, title: 'far', remote: true }, live([])), { ok: false, why: 'far is on a paired host; Enter reaches this machine only' })
  assert.deepEqual(enterState({ terminalId: null, title: 'x', remote: false }, live([])), { ok: false, why: 'Orca named no terminal for x' })
  assert.deepEqual(enterState({ terminalId: 't1', title: 'api', remote: false }, live([])), { ok: false, why: 'api is gone (its terminal closed)' })
  const ok = enterState({ terminalId: 't1', title: 'api', remote: false }, live(['t1']))
  assert.deepEqual(ok, { ok: true, title: 'api', terminalId: 't1' })
  assert.equal(enterTitle(ok), 'Press Enter in api')
  assert.equal(enterTitle(NO_TARGET), NO_TARGET.why)
  assert.equal(ENTER, '\r')
})
