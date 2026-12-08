import test from 'node:test'
import assert from 'node:assert/strict'
import {buildMarketCard, moodSentence, marketCardFileName} from '../market-card.ts'

const data = (b, e, riser = null, faller = null) => ({btc: {symbol: 'BTCUSDT', price: 90000, change: b}, eth: {symbol: 'ETHUSDT', price: 3000.5, change: e}, riser, faller})

test('mood follows BTC/ETH average', () => {
  assert.match(moodSentence(data(4, 4)), /Güçlü/)
  assert.match(moodSentence(data(1, 0.5)), /pozitif/)
  assert.match(moodSentence(data(0.1, -0.1)), /yatay/)
  assert.match(moodSentence(data(-1, -1)), /negatif/)
  assert.match(moodSentence(data(-5, -4)), /Zayıf/)
  assert.match(moodSentence(data(-5, -4), 'en'), /weak/i)
})

test('card rows: always BTC+ETH, riser/faller only when present', () => {
  const m = buildMarketCard(data(1, -1), 'tr', new Date('2026-12-08T10:00:00Z'))
  assert.equal(m.rows.length, 2); assert.equal(m.date, '2026-12-08')
  assert.equal(m.rows[0].change, '+1.00%'); assert.equal(m.rows[1].tone, 'negative')
  const full = buildMarketCard(data(1, 1, {symbol: 'SOLUSDT', price: 150, change: 9}, {symbol: 'XRPUSDT', price: 2, change: -7}))
  assert.deepEqual(full.rows.map(r => r.name), ['BTC', 'ETH', 'SOL', 'XRP'])
  assert.match(full.disclaimer, /tavsiyesi değildir/)
})

test('file name', () => assert.equal(marketCardFileName('2026-12-08'), 'kaistrade-piyasa-2026-12-08.png'))
