import test from 'node:test'
import assert from 'node:assert/strict'
import {reconcile} from '../favorites-store.ts'

const NOW = 1_000_000
test('ilk eşitleme: iki liste birleşir ve sunucuya gider', () => {
  const plan = reconcile({local: ['BTCUSDT'], localRev: 0, server: ['ETHUSDT'], serverRev: 500}, NOW)
  assert.equal(plan.action, 'push'); assert.deepEqual(plan.list, ['ETHUSDT', 'BTCUSDT']); assert.ok(plan.rev > 500)
})
test('ilk eşitleme: yerel boş, sunucu dolu: sunucu alınır', () => {
  const plan = reconcile({local: [], localRev: 0, server: ['ETHUSDT'], serverRev: 500}, NOW)
  assert.equal(plan.action, 'adopt'); assert.deepEqual(plan.list, ['ETHUSDT'])
})
test('ikisi de boş: iş yok', () => {
  assert.equal(reconcile({local: [], localRev: 0, server: [], serverRev: 0}, NOW).action, 'none')
})
test('sunucu daha yeni: sunucu kazanır (silinen yıldız geri gelmez)', () => {
  const plan = reconcile({local: ['BTCUSDT', 'ETHUSDT'], localRev: 100, server: ['BTCUSDT'], serverRev: 200}, NOW)
  assert.equal(plan.action, 'adopt'); assert.deepEqual(plan.list, ['BTCUSDT'])
})
test('yerel daha yeni: yerel gönderilir', () => {
  const plan = reconcile({local: ['BTCUSDT'], localRev: 300, server: [], serverRev: 200}, NOW)
  assert.equal(plan.action, 'push'); assert.equal(plan.rev, 300)
})
test('aynı sürüm: değişiklik yok', () => {
  assert.equal(reconcile({local: ['BTCUSDT'], localRev: 200, server: ['BTCUSDT'], serverRev: 200}, NOW).action, 'none')
})
