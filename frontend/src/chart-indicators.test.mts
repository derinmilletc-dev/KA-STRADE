import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bollinger, ema, macd, rsi} from './chart-indicators.ts'

const flat = Array.from({length: 40}, () => 10)
const rising = Array.from({length: 40}, (_, at) => at + 1)

test('yeterli mum yoksa değer uydurulmaz', () => {
  assert.deepEqual(ema([1, 2], 3), [null, null])
  assert.ok(rsi([1, 2, 3], 14).every(value => value === null))
})

test('düz fiyatta göstergeler düz kalır', () => {
  assert.equal(ema(flat, 9)[39], 10)
  assert.equal(bollinger(flat).upper[39], 10)
  assert.equal(rsi(flat)[39], 50)
  assert.equal(macd(flat).histogram[39], 0)
})

test('sürekli yükselişte RSI 100, MACD artı', () => {
  assert.equal(rsi(rising)[39], 100)
  assert.ok((macd(rising).line[39] as number) > 0)
  assert.equal(ema([1, 2, 3, 4], 3)[2], 2)
  assert.equal(ema([1, 2, 3, 4], 3)[3], 3)
})
