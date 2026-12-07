import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fillSlots, parseMulti, sparkPath, changePct} from '../multi-watch.ts'

test('boş yerler önce takip listesi, sonra hacim sırası ile dolar; yineleme olmaz', () => {
  assert.deepEqual(fillSlots(['BTCUSDT'], ['ETHUSDT', 'BTCUSDT'], ['XRPUSDT'], 4), ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'SOLUSDT'])
  assert.deepEqual(fillSlots([], [], [], 2), ['BTCUSDT', 'ETHUSDT'])
})
test('geçersiz semboller ayıklanır', () => {
  assert.deepEqual(fillSlots(['evil', '<x>USDT'], [], [], 2), ['BTCUSDT', 'ETHUSDT'])
})
test('kayıtlı tercih okunur, bozuksa null', () => {
  assert.deepEqual(parseMulti('{"count":4,"symbols":["BTCUSDT","x"]}'), {count: 4, symbols: ['BTCUSDT']})
  assert.equal(parseMulti('{"count":3,"symbols":[]}'), null)
  assert.equal(parseMulti('bozuk'), null)
  assert.equal(parseMulti(null), null)
})
test('sparkPath ve değişim', () => {
  assert.equal(sparkPath([1], 100, 20), '')
  assert.equal(sparkPath([5, 5, 5], 100, 20), 'M0.0,10.0 L50.0,10.0 L100.0,10.0')
  assert.match(sparkPath([1, 2, 3], 100, 20), /^M0\.0,20\.0 L50\.0,10\.0 L100\.0,0\.0$/)
  assert.equal(changePct([100, 110]), 10)
  assert.equal(changePct([0, 5]), null)
  assert.equal(changePct([NaN]), null)
})
