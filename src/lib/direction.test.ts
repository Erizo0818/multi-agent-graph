import { assert, test } from 'orca/testing'
import { atNewestEnd, drawnAs, drawOrder, newestScrollTop } from './direction'

test('rows are drawn oldest first when time runs down, newest first when it runs up', () => {
  const rows = ['start', 'dispatch', 'round', 'step', 'merge']
  assert.deepEqual(drawOrder(rows, 'down'), ['start', 'dispatch', 'round', 'step', 'merge'])
  assert.deepEqual(drawOrder(rows, 'up'), ['merge', 'step', 'round', 'dispatch', 'start'])
  assert.deepEqual(rows, ['start', 'dispatch', 'round', 'step', 'merge'])
  assert.deepEqual(drawOrder([], 'up'), [])
})

test('turned up, a line piece takes the shape of its opposite', () => {
  const types = ['through', 'fork', 'merge', 'start', 'end'] as const
  assert.deepEqual(types.map((type) => drawnAs(type, 'down')), ['through', 'fork', 'merge', 'start', 'end'])
  assert.deepEqual(types.map((type) => drawnAs(type, 'up')), ['through', 'merge', 'fork', 'end', 'start'])
})

test('the newest end is the bottom of the scroll box when time runs down, else the top', () => {
  assert.equal(newestScrollTop('down', 900, 300), 600)
  assert.equal(newestScrollTop('up', 900, 300), 0)
  // A graph shorter than the panel has both ends in view.
  assert.equal(newestScrollTop('down', 200, 300), 0)
  assert.equal(atNewestEnd('down', 0, 200, 300), true)
  assert.equal(atNewestEnd('up', 0, 200, 300), true)

  assert.equal(atNewestEnd('down', 600, 900, 300), true)
  assert.equal(atNewestEnd('down', 599.4, 900, 300), true)
  assert.equal(atNewestEnd('down', 560, 900, 300), false)
  assert.equal(atNewestEnd('down', 0, 900, 300), false)
  assert.equal(atNewestEnd('up', 0, 900, 300), true)
  assert.equal(atNewestEnd('up', 0.5, 900, 300), true)
  assert.equal(atNewestEnd('up', 40, 900, 300), false)
  assert.equal(atNewestEnd('up', 600, 900, 300), false)
  // New rows make the graph taller: the old bottom is no longer the newest end.
  assert.equal(atNewestEnd('down', 600, 952, 300), false)
})
