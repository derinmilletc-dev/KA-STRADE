import test from 'node:test'
import assert from 'node:assert/strict'
import {applyOpened} from '../order-overlay.ts'

const plan = tickets => ({id: 'p1', symbol: 'BTCUSDT', direction: 'SHORT', position_status: 'OPEN', quantity: String(tickets.length), entry_price: '100', leverage: 5, tickets: tickets.map(id => ({id}))})

test('emir cevabı liste yenilenmeden pozisyonu ve işlemi gösterir', () => {
  const out = applyOpened([], [], [{plan: plan(['t1']), at: 1000}], 1500)
  assert.equal(out.positions[0].quantity, 1)
  assert.equal(out.plans.length, 1)
})

test('eski liste yeni işlemi silmez; sunucu yetişince veya süre dolunca bindirme biter', () => {
  const old = plan(['t1'])
  const opened = [{plan: plan(['t1', 't2']), at: 1000}]
  assert.equal(applyOpened([{symbol: 'BTCUSDT', direction: 'SHORT', quantity: 1}], [old], opened, 1500).positions[0].quantity, 2)
  const newer = plan(['t1', 't2', 't3'])
  assert.equal(applyOpened([], [newer], opened, 1500).plans[0], newer)
  assert.equal(applyOpened([], [old], opened, 20000).plans[0], old)
})
