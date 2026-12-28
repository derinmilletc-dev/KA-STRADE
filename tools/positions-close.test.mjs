import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activePlan, closeSteps, tradeRows} from '../positions-live.ts'

test('tek işlem kalınca satır anahtarı değişir; kalan işlem kimliği yine okunur', () => {
  const tickets = [{id: 't3', quantity: 1, entry: 10}]
  const [row] = tradeRows([{symbol: 'BTCUSDT', quantity: 1, tickets}])
  assert.equal(row.key, 'BTCUSDT')
  assert.equal(row.source.tickets[0].id, 't3')
})

test('"başka işlem var mı" sorusu satır anahtarına değil işlem kimliğine bakar', () => {
  const panel = readFileSync(new URL('../OpenPositionsPanel.tsx', import.meta.url), 'utf8')
  assert.match(panel, /const others = \(\) => \(rowsNow\.current\.find[^\n]*tickets[^\n]*\n\s*\.some\(item => item\.id !== step\.ticketId/)
})

test('hedge: aynı coinde al ve sat ayrı kapanır, "tümünü kapat" iki tarafa da emir gönderir', () => {
  const all = tradeRows([{symbol: 'BTCUSDT', direction: 'LONG', quantity: 1}, {symbol: 'BTCUSDT', direction: 'SHORT', quantity: 2}])
  assert.equal(new Set(all.map(row => row.key)).size, 2)
  assert.deepEqual(closeSteps(all, all).map(step => step.direction), ['LONG', 'SHORT'])
})

test('eski, ölü kayıt açık pozisyonun planı sanılmaz; işlemler ayrı satır kalır', () => {
  const stale = {id: 'eski', symbol: 'BTCUSDT', direction: 'SHORT', status: 'ACİL DURDURULDU'}
  const closed = {id: 'kapali', symbol: 'BTCUSDT', direction: 'SHORT', status: 'OPEN', position_status: 'CLOSED'}
  const live = {id: 'yeni', symbol: 'BTCUSDT', direction: 'SHORT', status: 'OPEN', position_status: 'OPEN'}
  assert.equal(activePlan([stale, closed, live], 'BTCUSDT', 'SHORT'), live)
  assert.equal(activePlan([stale, {...stale, status: 'GÜVENLİK İÇİN KAPATILDI'}], 'BTCUSDT', 'SHORT'), null)
})
