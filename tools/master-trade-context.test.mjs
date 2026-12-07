import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildContextRead} from '../master-trade-context.ts'

const rows = (m15, h1, h4, available = true) => [['15m', m15], ['1h', h1], ['4h', h4]].map(([timeframe, direction]) => ({timeframe, trend: '', momentum: '', direction, available}))

test('15 dakikalık düşüş büyük trend yukarıyken SHORT değil geri çekilme olarak okunur', () => {
  const read = buildContextRead(rows('SHORT', 'LONG', 'LONG'))
  assert.equal(read.state, 'PULLBACK')
  assert.equal(read.bigTrend, 'LONG')
  assert.match(read.title, /geri çekilme/i)
  assert.match(read.text, /tek başına SHORT/)
})

test('15 dakikalık yükseliş büyük trend aşağıyken tepki olarak okunur', () => {
  const read = buildContextRead(rows('LONG', 'SHORT', 'SHORT'))
  assert.equal(read.state, 'PULLBACK')
  assert.match(read.text, /tek başına LONG/)
})

test('üç zaman dilimi aynı yöndeyse trend yönünde ve uyum 3/3', () => {
  for (const side of ['LONG', 'SHORT']) {
    const read = buildContextRead(rows(side, side, side))
    assert.equal(read.state, 'WITH_TREND')
    assert.equal(read.agree, 3)
  }
})

test('1s ile 4s ayrışıyorsa karışık; kısa vade tek başına karar vermez', () => {
  assert.equal(buildContextRead(rows('SHORT', 'LONG', 'SHORT')).state, 'MIXED')
  assert.equal(buildContextRead(rows('LONG', 'NEUTRAL', 'LONG')).state, 'MIXED')
})

test('kısa vade nötrse bekleme; uyum nötr oyları saymaz', () => {
  const read = buildContextRead(rows('NEUTRAL', 'LONG', 'LONG'))
  assert.equal(read.state, 'WAITING')
  assert.equal(read.agree, 2)
})

test('eksik veri uydurulmaz', () => {
  assert.equal(buildContextRead(rows('LONG', 'LONG', 'LONG', false)).state, 'UNAVAILABLE')
  assert.equal(buildContextRead([]).state, 'UNAVAILABLE')
  assert.equal(buildContextRead([]).agree, null)
})

test('İngilizce metin de var', () => {
  assert.match(buildContextRead(rows('SHORT', 'LONG', 'LONG'), 'en').title, /Pullback/)
})
