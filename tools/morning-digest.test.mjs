import test from 'node:test'
import assert from 'node:assert/strict'
import {digestSymbols, digestSummary, sameList, hourLabel, DIGEST_MAX} from '../morning-digest.ts'

test('coin listesi temizlenir, tekrarsız ve en çok 8', () => {
  assert.deepEqual(digestSymbols(['btcusdt', 'BTCUSDT', 'ETHUSDT', 'x;drop', 'abc']), ['BTCUSDT', 'ETHUSDT'])
  assert.equal(digestSymbols(Array.from({length: 20}, (_, i) => `A${i}BCUSDT`)).length, DIGEST_MAX)
})
test('saat ve özet cümlesi', () => {
  assert.equal(hourLabel(8), '08:00')
  assert.match(digestSummary({enabled: true, hour: 9}, 3, 'tr'), /09:00.*3 coin/)
  assert.match(digestSummary({enabled: false, hour: 9}, 3, 'tr'), /Kapalı/)
  assert.match(digestSummary({enabled: true, hour: 9}, 1, 'en'), /09:00.*1 coin$/)
})
test('boş listede varsayılan coinler yazılır', () => {
  assert.match(digestSummary({enabled: true, hour: 8}, 0, 'tr'), /BTC, ETH, SOL/)
})
test('listeler karşılaştırılır', () => {
  assert.ok(sameList(['A'], ['A'])); assert.ok(!sameList(['A'], ['B'])); assert.ok(!sameList(['A'], ['A', 'B']))
})
test('akşam ve haftalık saat seçenekleri makul', async () => {
  const {EVENING_HOURS, WEEKLY_HOURS} = await import('../morning-digest.ts')
  assert.ok(EVENING_HOURS.every(hour => hour >= 17 && hour <= 23)); assert.ok(WEEKLY_HOURS.every(hour => hour >= 8 && hour <= 22))
})

test('quiet hours summary describes overnight windows and an empty window', async () => {
  const {quietSummary} = await import('../morning-digest.ts')
  assert.equal(quietSummary(23, 7), '23:00 – 07:00 · 8 saat sessiz')
  assert.equal(quietSummary(23, 7, 'en'), '23:00 – 07:00 · 8 hours quiet')
  assert.equal(quietSummary(12, 14), '12:00 – 14:00 · 2 saat sessiz')
  assert.match(quietSummary(5, 5), /Etkin değil/)
})
