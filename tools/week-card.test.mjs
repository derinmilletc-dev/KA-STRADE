import test from 'node:test'
import assert from 'node:assert/strict'
import {buildWeekCard, weekMood, weekCardFileName} from '../week-card.ts'

const c = (symbol, change, price = 100) => ({symbol, price, change})

test('rows are sorted best to worst, capped at 8, with best/worst marked', () => {
  const m = buildWeekCard([c('ETHUSDT', -3), c('BTCUSDT', 4), c('SOLUSDT', 12.5, 150)], 'tr', new Date('2026-12-08T10:00:00Z'))
  assert.deepEqual(m.rows.map(r => r.name), ['SOL', 'BTC', 'ETH'])
  assert.equal(m.best.name, 'SOL'); assert.equal(m.worst.name, 'ETH'); assert.equal(m.date, '2026-12-08')
  assert.equal(m.rows[0].share, 1); assert.ok(m.rows[2].share < 0.3)
  assert.equal(buildWeekCard(Array.from({length: 12}, (_, i) => c(`C${i}USDT`, i))).rows.length, 8)
})

test('no best when nothing rose, no worst when nothing fell, single coin has neither', () => {
  assert.equal(buildWeekCard([c('AUSDT', -1), c('BUSDT', -2)]).best, null)
  assert.equal(buildWeekCard([c('AUSDT', 1), c('BUSDT', 2)]).worst, null)
  const one = buildWeekCard([c('AUSDT', 5)]); assert.equal(one.best, null); assert.equal(one.worst, null)
})

test('mood levels and language, invalid values dropped', () => {
  assert.match(weekMood([c('A', 8), c('B', 6)]), /Güçlü/)
  assert.match(weekMood([c('A', 2)]), /Hafif pozitif/)
  assert.match(weekMood([c('A', 0.2), c('B', -0.2)]), /yatay/)
  assert.match(weekMood([c('A', -2)]), /Hafif negatif/)
  assert.match(weekMood([c('A', -9)]), /Zayıf/)
  assert.match(weekMood([c('A', 8), c('B', -1)], 'en'), /1 of 2 coins rose/)
  assert.equal(weekMood([]), '')
  assert.equal(buildWeekCard([c('AUSDT', NaN), c('BUSDT', 1)]).rows.length, 1)
})

test('file name and disclaimer', () => {
  assert.equal(weekCardFileName('2026-12-08'), 'kaistrade-hafta-2026-12-08.png')
  assert.match(buildWeekCard([c('AUSDT', 1)]).disclaimer, /tavsiyesi değildir/)
})
