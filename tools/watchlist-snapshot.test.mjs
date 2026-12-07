import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseFavorites, toggled, favoritesKey, FAVORITES_MAX} from '../favorites-store.ts'
import {buildSnapshot, mtfRows, rsiNote, volumeNote, snapshotQuestion} from '../coin-snapshot.ts'

test('favori kaydı piyasa listesiyle aynı anahtar ve biçimi kullanır', () => {
  assert.equal(favoritesKey('u1'), 'protrebot:master-market-favorites:u1')
  assert.deepEqual(parseFavorites('["BTCUSDT","ETHUSDT","BTCUSDT"]'), ['BTCUSDT', 'ETHUSDT'])
})
test('bozuk ya da geçersiz favori kaydı boş liste verir', () => {
  assert.deepEqual(parseFavorites(null), [])
  assert.deepEqual(parseFavorites('{bozuk'), [])
  assert.deepEqual(parseFavorites('["btc","DROP TABLE"]'), [])
  assert.deepEqual(parseFavorites('"BTCUSDT"'), [])
})
test('toggled ekler, çıkarır, geçersiz sembolü ve dolu listeyi değiştirmez', () => {
  assert.deepEqual(toggled(['BTCUSDT'], 'ETHUSDT'), ['BTCUSDT', 'ETHUSDT'])
  assert.deepEqual(toggled(['BTCUSDT', 'ETHUSDT'], 'BTCUSDT'), ['ETHUSDT'])
  assert.deepEqual(toggled(['BTCUSDT'], 'evil'), ['BTCUSDT'])
  const full = Array.from({length: FAVORITES_MAX}, (_, i) => `C${i}USDT`)
  assert.equal(toggled(full, 'NEWUSDT').length, FAVORITES_MAX)
})
const frames = (m15, h1, h4) => [{timeframe: '15m', direction: m15, confidence: 70}, {timeframe: '1h', direction: h1, confidence: 70}, {timeframe: '4h', direction: h4, confidence: 70}]
const input = (f, extra = {}) => ({symbol: 'BTCUSDT', display: 'BTC', price: 100, change: 1, rsi: 55, volume_ratio: 1, mtf_timeframes: f, analystScore: 40, analystDirection: 'BEKLE', ...extra})

test('özet: 15 dakikalık düşüş büyük trend yukarıyken geri çekilme olarak okunur', () => {
  const snap = buildSnapshot(input(frames('SHORT', 'LONG', 'LONG')))
  assert.equal(snap.context.state, 'PULLBACK')
  assert.match(snap.sentence, /tek başına SHORT/)
  assert.equal(snap.chips.find(c => c.label === 'Analist').value, '40/100')
})
test('özet: zaman dilimi eksikse veri yok der ve çökmez', () => {
  const snap = buildSnapshot(input([]))
  assert.equal(snap.context.state, 'UNAVAILABLE')
  assert.equal(buildSnapshot(input(frames('LONG', 'LONG', 'LONG'), {analystScore: null})).chips.some(c => c.label === 'Analist'), false)
})
test('mtfRows yön metnini normalleştirir', () => {
  assert.deepEqual(mtfRows([{timeframe: '1H', direction: 'Bullish', confidence: 1}, {timeframe: '4h', direction: 'düşüş', confidence: 1}, {timeframe: '15m', direction: 'x', confidence: 1}]).map(r => [r.timeframe, r.direction]), [['1h', 'LONG'], ['4h', 'SHORT'], ['15m', 'NEUTRAL']])
})
test('rsi ve hacim notları', () => {
  assert.equal(rsiNote(75, 'tr'), 'yukarıda gergin'); assert.equal(rsiNote(20, 'en'), 'stretched down'); assert.equal(rsiNote(50, 'tr'), 'dengeli'); assert.equal(rsiNote(NaN, 'tr'), '—')
  assert.equal(volumeNote(2, 'tr'), 'olağanın üstünde'); assert.equal(volumeNote(0.2, 'en'), 'quiet')
})
test('Kais sorusu coin adını ve durumu içerir', () => {
  const snap = buildSnapshot(input(frames('SHORT', 'LONG', 'LONG')))
  assert.match(snapshotQuestion(snap, 'BTC'), /BTC.*geri çekilme/i)
})
