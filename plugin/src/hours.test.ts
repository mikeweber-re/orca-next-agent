import { assert, test } from 'orca/testing'

import { hoursProblem, inHours, msUntilEnd, toMinutes } from './hours'

const at = (h: number, m = 0): number => new Date(2026, 0, 15, h, m).getTime()

test('a day window and one that runs past midnight', () => {
  const day = { from: '09:00', to: '18:00' }
  assert.ok(inHours(day, at(9)) && inHours(day, at(17, 59)))
  assert.ok(!inHours(day, at(18)) && !inHours(day, at(3)))
  const night = { from: '22:00', to: '07:00' }
  assert.ok(inHours(night, at(23)) && inHours(night, at(2)))
  assert.ok(!inHours(night, at(12)))
  assert.ok(inHours({ from: '05:00', to: '05:00' }, at(13)))
})

test('ms until the window ends, across midnight too', () => {
  assert.equal(msUntilEnd({ from: '09:00', to: '18:00' }, at(17)), 3_600_000)
  assert.equal(msUntilEnd({ from: '22:00', to: '07:00' }, at(23)), 8 * 3_600_000)
  assert.equal(msUntilEnd({ from: '09:00', to: '18:00' }, at(20)), 0)
})

test('only HH:MM windows are accepted', () => {
  assert.equal(toMinutes('07:30'), 450)
  assert.equal(toMinutes('24:00'), null)
  assert.equal(hoursProblem({ from: '09:00', to: '18:00' }), null)
  assert.equal(hoursProblem({ from: '9am', to: '18:00' }), 'from: expected "HH:MM" (00:00 to 23:59), got "9am"')
  assert.equal(hoursProblem({ from: '09:00', to: '18:00', tz: 'x' }), 'tz: unknown key')
  assert.ok(hoursProblem('09:00-18:00'))
})
