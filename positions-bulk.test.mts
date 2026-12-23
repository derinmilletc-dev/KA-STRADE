import test from 'node:test'
import assert from 'node:assert/strict'
import {closeRequest, pickPositions, totalPnl} from './positions-bulk.ts'

const rows = [
  {symbol: 'BTCUSDT', direction: 'LONG', quantity: 1, unrealized_pnl: 5},
  {symbol: 'ETHUSDT', direction: 'SHORT', quantity: 2, unrealized_pnl: -3},
  {symbol: 'SOLUSDT', direction: 'LONG', quantity: 3},
  {symbol: 'XRPUSDT', direction: 'LONG', quantity: 3, unrealized_pnl: 0},
  {symbol: 'BNBUSDT', direction: 'LONG', quantity: 0, unrealized_pnl: 9},
]
const names = (list: Array<{symbol: string}>) => list.map(item => item.symbol)

test('kârdakiler ve zarardakiler yalnız bilinen işaretli K/Z ile seçilir', () => {
  assert.deepEqual(names(pickPositions(rows, 'all')), ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'])
  assert.deepEqual(names(pickPositions(rows, 'profit')), ['BTCUSDT'])
  assert.deepEqual(names(pickPositions(rows, 'loss')), ['ETHUSDT'])
  assert.equal(totalPnl(pickPositions(rows, 'all')), 2)
})

test('plan yalnız aynı coin ve yönde, etkinse kullanılır; yoksa dış kapatma', () => {
  const plans = [{id: 'plan-old', symbol: 'BTCUSDT', direction: 'LONG', status: 'KAPANDI'}, {id: 'plan-short', symbol: 'BTCUSDT', direction: 'SHORT', status: 'AÇIK'}, {id: 'plan-live', symbol: 'BTCUSDT', direction: 'LONG', status: 'AÇIK'}]
  assert.deepEqual(closeRequest(rows[0], plans, 'x'), {path: '/v25/position/close', body: {plan_id: 'plan-live', confirmation: 'x'}})
  assert.deepEqual(closeRequest(rows[1], plans, 'x'), {path: '/v25/position/close-external', body: {symbol: 'ETHUSDT', confirmation: 'x'}})
})

test('yönü yazılmamış etkin plan yine planıyla kapatılır', () => {
  assert.deepEqual(closeRequest(rows[0], [{id: 'plan-nodir', symbol: 'BTCUSDT', status: 'KORUMA AKTİF'}], 'x'), {path: '/v25/position/close', body: {plan_id: 'plan-nodir', confirmation: 'x'}})
})
