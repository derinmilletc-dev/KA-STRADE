import test from 'node:test'
import assert from 'node:assert/strict'
import {closeSteps, liveRow, orderLines, tradeRows} from './positions-live.ts'

const NOW = 1_000_000
const quotes = {BTCUSDT: {bid: 101, ask: 102, at: NOW}}

test('canlı fiyat: al alıştan, sat satıştan hesaplanır; işlemler de yenilenir', () => {
  const long = liveRow({symbol: 'BTCUSDT', direction: 'LONG', quantity: 2, entryValue: 100, unrealized_pnl: 0}, quotes, NOW)
  assert.equal(long.unrealized_pnl, 2); assert.equal(long.markValue, 101)
  const short = liveRow({symbol: 'BTCUSDT', direction: 'SHORT', quantity: 2, entryValue: 100, unrealized_pnl: 0, tickets: [{id: 't1', quantity: 1, entry: 103}, {id: 't2', quantity: 1, entry: 97}]}, quotes, NOW)
  assert.equal(short.unrealized_pnl, -4)
  assert.deepEqual(short.tickets?.map(item => item.pnl), [1, -5])
})

test('fiyat yoksa ya da eskiyse sunucudaki değer kalır', () => {
  const row = {symbol: 'BTCUSDT', direction: 'LONG', quantity: 2, entryValue: 100, unrealized_pnl: 7}
  assert.equal(liveRow(row, {}, NOW), row)
  assert.equal(liveRow(row, quotes, NOW + 60_000), row)
})

test('emirler: pozisyonun stop/hedefi tekrar edilmez, boşta kalan gizlenmez, limit görünür', () => {
  const lines = orderLines([{symbol: 'ETHUSDT', side: 'BUY', type: 'LIMIT', price: 10, quantity: 1}],
    [{symbol: 'BTCUSDT', side: 'BUY', type: 'TAKE_PROFIT_MARKET', trigger_price: 90, quantity: 0}, {symbol: 'SOLUSDT', side: 'SELL', type: 'STOP_MARKET', trigger_price: 5, quantity: 0}], ['BTCUSDT'])
  assert.deepEqual(lines.map(item => [item.symbol, item.kind, item.quantity]), [['ETHUSDT', 'limit', 1], ['SOLUSDT', 'stop', null]])
})

test('aynı coindeki işlemler ayrı satır; hepsi seçilirse tek emir, bir kısmı seçilirse işlem işlem kapanır', () => {
  const rows = tradeRows([{symbol: 'BTCUSDT', quantity: 2, unrealized_pnl: 1, tickets: [{id: 't1', quantity: 1, entry: 1, pnl: 3}, {id: 't2', quantity: 1, entry: 2, pnl: -2}]}, {symbol: 'ETHUSDT', quantity: 1, unrealized_pnl: 5, tickets: [{id: 't1', quantity: 1, entry: 1}]}])
  assert.deepEqual(rows.map(row => row.key), ['BTCUSDT:t1', 'BTCUSDT:t2', 'ETHUSDT'])
  assert.deepEqual(closeSteps(rows, rows).map(step => [step.symbol, step.ticketId]), [['BTCUSDT', null], ['ETHUSDT', null]])
  assert.deepEqual(closeSteps(rows, rows.filter(row => row.pnl! > 0)).map(step => [step.symbol, step.ticketId]), [['BTCUSDT', 't1'], ['ETHUSDT', null]])
})
