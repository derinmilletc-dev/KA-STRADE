import assert from 'node:assert/strict'
import test from 'node:test'
import {beforeClose, droppedByClose, orderStamp, trackOrder} from '../../order-flight.ts'

test('close waits for orders in flight and drops queued ones', async () => {
  const log: string[] = []
  let done = () => {}
  const queued = orderStamp()
  void trackOrder('BTCUSDT', 'SHORT', new Promise<void>(resolve => { done = resolve })).then(() => log.push('order'))
  const closing = beforeClose('BTCUSDT', 'SHORT').then(() => log.push('close'))
  assert.equal(droppedByClose('BTCUSDT', 'SHORT', queued), true)
  assert.equal(droppedByClose('BTCUSDT', 'LONG', queued), false)
  assert.equal(droppedByClose('BTCUSDT', 'SHORT', orderStamp()), false)
  done(); await closing
  assert.deepEqual(log, ['order', 'close'])
})

test('a stuck or failed order cannot block closing', async () => {
  void trackOrder('ETHUSDT', 'LONG', new Promise(() => {}))
  await beforeClose('ETHUSDT', 'LONG', 10)
  await trackOrder('XRPUSDT', 'LONG', Promise.reject(new Error('x'))).catch(() => {})
  await beforeClose('XRPUSDT', 'LONG', 10000)
})
