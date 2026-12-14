import { assert, test } from 'orca/testing'
import { formatClock, formatDayTime, formatDuration, parseTime } from './time'

test('a bare timestamp is UTC, not local time', () => {
  assert.equal(parseTime('2026-12-13 20:44:14'), Date.UTC(2026, 11, 13, 20, 44, 14))
})

test('the three formats Orca writes agree', () => {
  const expected = Date.UTC(2026, 11, 13, 20, 48, 25)
  assert.equal(parseTime('2026-12-13 20:48:25'), expected)
  assert.equal(parseTime('2026-12-13T20:48:25Z'), expected)
  assert.equal(parseTime('2026-12-13T20:48:25.401Z'), expected + 401)
})

test('an explicit offset is applied', () => {
  assert.equal(parseTime('2026-12-14T04:44:14+08:00'), Date.UTC(2026, 11, 13, 20, 44, 14))
  assert.equal(parseTime('2026-12-13T15:44:14-0500'), Date.UTC(2026, 11, 13, 20, 44, 14))
})

test('numbers pass through and junk is null', () => {
  assert.equal(parseTime(1797194658885), 1797194658885)
  assert.equal(parseTime(null), null)
  assert.equal(parseTime(''), null)
  assert.equal(parseTime('yesterday'), null)
})

test('clock and day formatting use the given offset', () => {
  const time = Date.UTC(2026, 11, 13, 20, 44, 14)
  assert.equal(formatClock(time, 480), '04:44:14')
  assert.equal(formatClock(time, 0), '20:44:14')
  assert.equal(formatDayTime(time, 480), '12-14 04:44')
})

test('durations', () => {
  assert.equal(formatDuration(38_400), '38秒')
  assert.equal(formatDuration(251_401), '4分11秒')
  assert.equal(formatDuration(3_725_000), '1时02分')
  assert.equal(formatDuration(-5), '0秒')
  assert.equal(formatDuration(38_400, 'en'), '38s')
  assert.equal(formatDuration(251_401, 'en'), '4m 11s')
  assert.equal(formatDuration(3_725_000, 'en'), '1h 02m')
})
