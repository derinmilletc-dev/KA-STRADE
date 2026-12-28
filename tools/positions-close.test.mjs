import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {closeSteps, tradeRows} from '../positions-live.ts'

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
