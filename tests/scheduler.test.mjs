import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scheduler} from '../simulation/scheduler.mjs'

test('heap orders timestamp, priority and stable insertion', () => {
  const s = new Scheduler()
  for (const [t, p, name] of [[20, 0, 'later'], [10, 5, 'timeout'], [10, 4, 'ack'],
    [10, 4, 'duplicate'], [0, 7, 'earliest']]) s.schedule(t, p, name)
  assert.deepEqual(Array.from({length: 5}, () => s.next().type),
    ['earliest', 'ack', 'duplicate', 'timeout', 'later'])
  assert.equal(s.next(), undefined)
  for (const t of [-1, 1.5, NaN, Infinity, 19]) assert.throws(() => s.schedule(t, 1, 'bad'))
  assert.throws(() => s.schedule(20, Infinity, 'bad'))
})
