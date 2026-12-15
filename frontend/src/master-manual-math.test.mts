import test from 'node:test'
import assert from 'node:assert/strict'
import {buildDraft, checkTicket, conflictNote, levelFrom, lossAtStop, readPositions} from './master-manual-math.ts'

test('stop ters, hedef aynı tarafta; LONG ve SHORT ayna', () => {
  assert.equal(levelFrom(100, 'LONG', 2, 'stop'), 98)
  assert.equal(levelFrom(100, 'LONG', 2, 'target'), 102)
  assert.equal(levelFrom(100, 'SHORT', 2, 'stop'), 102)
  assert.equal(levelFrom(100, 'SHORT', 2, 'target'), 98)
})

test('stopsuz taslakta stop null, hedefler yöne uygun sırada', () => {
  const long = buildDraft(100, 'LONG', 0, [1, 2, 3])
  assert.equal(long?.stop, null)
  assert.deepEqual(long?.targets, [101, 102, 103])
  const short = buildDraft(100, 'SHORT', 2, [1, 2, 3])
  assert.equal(short?.stop, 102)
  assert.deepEqual(short?.targets, [99, 98, 97])
})

test('fiyat yoksa taslak yok', () => {
  assert.equal(buildDraft(NaN, 'LONG', 1, [1, 2, 3]), null)
  assert.equal(buildDraft(0, 'LONG', 1, [1, 2, 3]), null)
})

test('stopta zarar = marjin x kaldıraç x stop yüzdesi; stop yoksa null', () => {
  assert.equal(lossAtStop(50, 10, 2), 10)
  assert.equal(lossAtStop(50, 10, 0), null)
})

test('bilet kontrolü: marjin, kaldıraç ve bakiye', () => {
  assert.equal(checkTicket(4, 5, 100).ok, false)
  assert.equal(checkTicket(10, 0, 100).ok, false)
  assert.equal(checkTicket(10, 2.5, 100).ok, false)
  assert.equal(checkTicket(50, 5, 20).ok, false)
  assert.equal(checkTicket(50, 5, null).ok, true)
  assert.equal(checkTicket(10, 5, 100).ok, true)
})

test('pozisyon okuma: bozuk satır atılır, uydurma değer yok', () => {
  const rows = readPositions([
    {symbol: 'btcusdt', direction: 'long', entry_price: '100', mark_price: 101, unrealized_pnl: 1.5, leverage: 5},
    {symbol: '', direction: 'LONG'}, {symbol: 'ETHUSDT', direction: 'BOTH'},
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].symbol, 'BTCUSDT')
  assert.equal(rows[0].side, 'LONG')
  assert.equal(rows[0].leverage, 5)
  assert.equal(readPositions([{symbol: 'SOLUSDT', direction: 'SHORT'}])[0].leverage, null)
})

test('çakışma uyarısı yalnız otomatik açıkken ve aynı coinde pozisyon varsa', () => {
  const open = readPositions([{symbol: 'BTCUSDT', direction: 'LONG'}])
  assert.equal(conflictNote('ETHUSDT', open, true), null)
  assert.equal(conflictNote('BTCUSDT', open, false), null)
  assert.equal(conflictNote('BTCUSDT', [], true), null)
  assert.match(conflictNote('BTCUSDT', open, true) ?? '', /otomatik işlem açık/)
})
