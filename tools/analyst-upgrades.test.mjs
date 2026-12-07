import test from 'node:test'
import assert from 'node:assert/strict'
import {buildScorecard} from '../signal-scorecard.ts'
import {buildCompare, pickCompare, toggleCompare} from '../coin-compare.ts'
import {addSaved, isSaved, parseSaved, removeSaved, suggestName, SAVED_FILTERS_MAX} from '../saved-filters.ts'
import {takeHandoff, validHandoff, writeHandoff, HANDOFF_TTL_MS} from '../plan-handoff.ts'

test('karne: az veri uyarısı, yeterli veri, veri yok', () => {
  assert.equal(buildScorecard(null).state, 'none')
  assert.equal(buildScorecard({available: false, total_signals: 3}).state, 'none')
  const thin = buildScorecard({available: true, total_signals: 8, tp1_hit_rate: 50, tp2_hit_rate: 25, stop_rate: 37.5, average_risk_reward: 1.6})
  assert.equal(thin.state, 'thin'); assert.match(thin.note, /kaba bir ipucu/)
  const ok = buildScorecard({available: true, total_signals: 40, tp1_hit_rate: 45, tp2_hit_rate: 20, stop_rate: 40, average_risk_reward: 1.8}, 'tr')
  assert.equal(ok.state, 'ok'); assert.match(ok.text, /10 sinyalden yaklaşık 5/); assert.match(ok.note, /garanti etmez/)
  assert.ok(ok.hit + ok.stop + ok.other <= 100.01)
  assert.match(buildScorecard({available: true, total_signals: 40, tp1_hit_rate: 45, stop_rate: 40}, 'en').text, /Out of every 10/)
})
test('karne: bozuk sayılar çökertmez', () => {
  const card = buildScorecard({available: true, total_signals: 30, tp1_hit_rate: NaN, stop_rate: 150})
  assert.equal(card.state, 'ok'); assert.ok(card.stop <= 100 && card.hit >= 0)
})

const coin = (display, extra = {}) => ({symbol: display + 'USDT', display, price: 100, change: 1, rsi: 55, volume_ratio: 1.2, mtf_timeframes: [], analystScore: 50, analystDirection: 'LONG', ...extra})
test('karşılaştırma: en iyi işaretlenir, eşitlikte işaretlenmez', () => {
  const rows = buildCompare([coin('BTC', {analystScore: 40, score: 70, rr: 2}), coin('ETH', {analystScore: 80, score: 60, rr: 1}), coin('SOL', {analystScore: 80, score: 65})])
  const by = key => rows.find(row => row.key === key)
  assert.equal(by('analyst').best, 1)           // ilk yüksek olan (eşit 80'de ilki)
  assert.equal(by('score').best, 0); assert.equal(by('rr').best, 0)
  assert.equal(by('price').best, null)           // 100/100/100 ve zaten işaretsiz satır
  assert.equal(buildCompare([coin('A'), coin('B')]).find(row => row.key === 'change').best, null)   // eşit
  assert.ok(rows.every(row => row.values.length === 3))
})
test('karşılaştırma seçimi en çok üç coin tutar', () => {
  assert.deepEqual(toggleCompare(['A', 'B', 'C'], 'D'), ['B', 'C', 'D'])
  assert.deepEqual(toggleCompare(['A', 'B'], 'A'), ['B'])
  assert.deepEqual(pickCompare(['A', 'B', 'C'], 'Z'), ['A', 'B', 'Z']); assert.deepEqual(pickCompare(['A'], 'A'), ['A'])
})

test('kayıtlı filtreler: ekleme, tekrar, sınır, silme, bozuk veri', () => {
  let list = addSaved([], 'Güçlü long', {signal: 'LONG'}, '1')
  assert.equal(list.length, 1)
  assert.equal(addSaved(list, 'Aynısı', {signal: 'LONG'}, '2').length, 1)
  assert.equal(addSaved(list, '   ', {signal: 'SHORT'}, '3').length, 1)
  assert.ok(isSaved(list, {signal: 'LONG'})); assert.ok(!isSaved(list, {signal: 'SHORT'}))
  for (let i = 0; i < 12; i += 1) list = addSaved(list, `f${i}`, {n: i}, `id${i}`)
  assert.equal(list.length, SAVED_FILTERS_MAX); assert.equal(list.at(-1).name, 'f11')
  assert.equal(removeSaved(list, 'id11').length, SAVED_FILTERS_MAX - 1)
  assert.deepEqual(parseSaved('{bozuk'), []); assert.deepEqual(parseSaved(null), []); assert.deepEqual(parseSaved('[{"id":1}]'), [])
  assert.equal(suggestName(['LONG', '', 'RSI 0-35'], 'Filtre'), 'LONG · RSI 0-35'); assert.equal(suggestName([], 'Filtre'), 'Filtre')
})

const memory = () => { const map = new Map(); return {setItem: (k, v) => map.set(k, v), getItem: k => map.get(k) ?? null, removeItem: k => map.delete(k)} }
test('plan taşıma: geçerlilik, tek okuma, süre, başka coin', () => {
  const plan = {symbol: 'BTCUSDT', side: 'LONG', entry: 100, stop: 95, target: 110}
  assert.ok(validHandoff(plan)); assert.ok(!validHandoff({...plan, stop: 105})); assert.ok(!validHandoff({...plan, side: 'SHORT'})); assert.ok(!validHandoff({...plan, symbol: 'BTC'}))
  const store = memory()
  assert.ok(writeHandoff(plan, 1000, store)); assert.ok(!writeHandoff({...plan, stop: 0}, 1000, store))
  assert.equal(takeHandoff('ETHUSDT', 1500, store), null)           // başka coin: silinmez
  assert.equal(takeHandoff('BTCUSDT', 1500, store).target, 110)     // okundu
  assert.equal(takeHandoff('BTCUSDT', 1600, store), null)           // tek kullanımlık
  writeHandoff(plan, 1000, store); assert.equal(takeHandoff('BTCUSDT', 1000 + HANDOFF_TTL_MS + 1, store), null)   // süresi geçti
})
