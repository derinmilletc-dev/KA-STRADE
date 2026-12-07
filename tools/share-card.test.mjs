import test from 'node:test'
import assert from 'node:assert/strict'
import {buildCardModel, wrapText, cardFileName, formatPrice, formatChange} from '../share-card.ts'

const input = {symbol: 'BTCUSDT', display: 'BTC', price: 65000.5, change: -1.234, rsi: 72, volume_ratio: 1.8,
  mtf_timeframes: [{timeframe: '15m', direction: 'SHORT', confidence: 70}, {timeframe: '1h', direction: 'LONG', confidence: 70}, {timeframe: '4h', direction: 'LONG', confidence: 70}],
  analystScore: 55, analystDirection: 'LONG'}

test('kart modeli iki dilde, uyarı metniyle', () => {
  const tr = buildCardModel(input, 'tr', new Date('2026-12-07T10:00:00Z'))
  assert.equal(tr.title, 'BTC'); assert.equal(tr.date, '2026-12-07'); assert.equal(tr.tone, 'negative'); assert.equal(tr.change, '-1.23%')
  assert.match(tr.disclaimer, /tavsiyesi değildir/); assert.ok(tr.chips.length >= 3)
  assert.match(buildCardModel(input, 'en').disclaimer, /Not investment advice/)
})
test('tavsiye dili yok: kartta al/sat emri geçmez', () => {
  const text = JSON.stringify(buildCardModel(input, 'tr')).toLowerCase()
  assert.ok(!/\bal\b|\bsat\b|buy now|sell now/.test(text))
})
test('fiyat ve değişim biçimi', () => {
  assert.equal(formatPrice(65000.5), '65,000.50'); assert.equal(formatPrice(0.000123), '0.000123'); assert.equal(formatPrice(NaN), '—')
  assert.equal(formatChange(2), '+2.00%'); assert.equal(formatChange(NaN), '—')
})
test('satır bölme kelime kırmaz ve sınırı aşmaz', () => {
  const lines = wrapText('bir iki üç dört beş altı yedi sekiz dokuz on', 12, 2)
  assert.equal(lines.length, 2); assert.ok(lines[1].endsWith('…')); assert.ok(lines.every(l => l.length <= 13))
  assert.deepEqual(wrapText('kısa', 20, 3), ['kısa']); assert.deepEqual(wrapText('', 20, 3), [])
})
test('dosya adı güvenli', () => {
  assert.equal(cardFileName('BTC', '2026-12-07'), 'kaistrade-btc-2026-12-07.png')
  assert.equal(cardFileName('..//', '2026-12-07'), 'kaistrade-analiz-2026-12-07.png')
})
