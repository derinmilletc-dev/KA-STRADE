import assert from 'node:assert/strict'
import {test} from 'node:test'
import {matchOutcome, outcomeOf, journalStats, MATCH_WINDOW_MS} from '../journal-match.ts'

const T0 = Date.parse('2026-12-01T10:00:00Z')
const entry = (o = {}) => ({id: 'e1', ts: T0, account: 'LIVE', symbol: 'BTCUSDT', side: 'LONG', kind: 'MARKET', entry: 1, stop: 1, tp1: 1, tp2: 1, tp3: 1, margin: 1, leverage: 1, riskUsdt: 1, rewardRisk: 2, analysis: '', followedAnalysis: true, note: '', ...o})
const trade = (o = {}) => ({id: 't1', symbol: 'BTCUSDT', side: 'LONG', openTime: new Date(T0 + 60_000).toISOString(), closeTime: new Date(T0 + 3_600_000).toISOString(), realizedPnl: 5, closeReason: 'TP1', ...o})

test('aynı coin, yön ve yakın zamanlı işlem eşleşir', () => {
  assert.equal(matchOutcome(entry(), [trade()])?.id, 't1')
})
test('farklı coin, yön ya da zaman penceresi dışı eşleşmez', () => {
  assert.equal(matchOutcome(entry(), [trade({symbol: 'ETHUSDT'})]), null)
  assert.equal(matchOutcome(entry(), [trade({side: 'SHORT'})]), null)
  assert.equal(matchOutcome(entry(), [trade({openTime: new Date(T0 + MATCH_WINDOW_MS + 1000).toISOString()})]), null)
  assert.equal(matchOutcome(entry(), [trade({openTime: 'bozuk'})]), null)
})
test('birden çok adaydan en yakını seçilir', () => {
  const near = trade({id: 'near', openTime: new Date(T0 + 10_000).toISOString()})
  const far = trade({id: 'far', openTime: new Date(T0 + 600_000).toISOString()})
  assert.equal(matchOutcome(entry(), [far, near])?.id, 'near')
})
test('eşleşme yoksa sonuç uydurulmaz', () => {
  assert.deepEqual(outcomeOf(null), {state: 'PENDING', pnl: null})
  assert.equal(outcomeOf(trade({realizedPnl: -2})).state, 'LOSS')
  assert.equal(outcomeOf(trade({realizedPnl: 0})).state, 'FLAT')
})
test('istatistik: uyan ve uymayan işlemler ayrı toplanır', () => {
  const list = [entry({id: 'a'}), entry({id: 'b', followedAnalysis: false, ts: T0 + 86_400_000})]
  const history = [trade({id: 'x', realizedPnl: 10}), trade({id: 'y', realizedPnl: -4, openTime: new Date(T0 + 86_400_000 + 1000).toISOString()})]
  const stats = journalStats(list, history)
  assert.equal(stats.matched, 2); assert.equal(stats.wins, 1); assert.equal(stats.losses, 1)
  assert.deepEqual(stats.followed, {count: 1, pnl: 10}); assert.deepEqual(stats.against, {count: 1, pnl: -4})
  assert.equal(journalStats([], history).followed, null)
})
