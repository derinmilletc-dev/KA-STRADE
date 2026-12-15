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
  assert.equal(buildDraft(100, 'LONG', 2, null)?.targets, null)
  assert.equal(buildDraft(100, 'LONG', 2, null)?.stop, 98)
  assert.equal(buildDraft(100, 'SHORT', 0, null)?.stop, null)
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

import {handleProblem, limitFromPct, limitProblem, readPending, readPlan} from './master-manual-math.ts'

test('limit fiyatı: yüzde uzaklık ve yanlış taraf uyarısı', () => {
  assert.equal(limitFromPct(100, -1), 99)
  assert.equal(limitFromPct(100, 0.5), 100.5)
  assert.equal(limitProblem('LONG', 0, 100)?.block, true)
  assert.equal(limitProblem('LONG', NaN, 100)?.block, true)
  assert.equal(limitProblem('LONG', 99, 100), null)
  assert.equal(limitProblem('SHORT', 101, 100), null)
  assert.equal(limitProblem('LONG', 101, 100)?.block, false)
  assert.equal(limitProblem('SHORT', 99, 100)?.block, false)
})

test('sürüklenen seviye yöne göre doğru tarafta olmalı', () => {
  assert.equal(handleProblem('stop', 'LONG', 100, 98), null)
  assert.notEqual(handleProblem('stop', 'LONG', 100, 101), null)
  assert.equal(handleProblem('stop', 'SHORT', 100, 102), null)
  assert.notEqual(handleProblem('stop', 'SHORT', 100, 99), null)
  assert.equal(handleProblem('tp1', 'LONG', 100, 103), null)
  assert.notEqual(handleProblem('tp2', 'LONG', 100, 99), null)
  assert.equal(handleProblem('tp3', 'SHORT', 100, 95), null)
  assert.notEqual(handleProblem('tp3', 'SHORT', 100, 105), null)
  assert.notEqual(handleProblem('stop', 'LONG', 100, NaN), null)
  assert.notEqual(handleProblem('stop', 'LONG', 100, -5), null)
  assert.notEqual(handleProblem('stop', 'LONG', 0, 98), null)
})

test('plan okuma: eksik alan null, bozuk plan atılır', () => {
  const plan = readPlan({id: 'plan-123456', direction: 'long', stop_loss: '99', targets: ['101', '102'], source: 'MANUAL'})
  assert.deepEqual(plan, {id: 'plan-123456', side: 'LONG', stop: 99, targets: [101, 102, null], manual: true})
  assert.equal(readPlan({id: 'x', direction: 'LONG'}), null)
  assert.equal(readPlan({id: 'plan-123456', direction: 'BOTH'}), null)
  assert.equal(readPlan({id: 'plan-123456', direction: 'SHORT', stop_loss: null, no_stop: true})?.stop, null)
})

test('bekleyen emir: yalnız dolum bekleyen manuel limit planları', () => {
  const rows = readPending([
    {id: 'plan-aaaaaa', symbol: 'ethusdt', direction: 'LONG', status: 'DOLUM BEKLİYOR', source: 'MANUAL', order_type: 'LIMIT', entry_price: '3400', margin_usdt: 25},
    {id: 'plan-bbbbbb', symbol: 'BTCUSDT', direction: 'LONG', status: 'KORUMA AKTİF', source: 'MANUAL', order_type: 'LIMIT', entry_price: '1'},
    {id: 'plan-cccccc', symbol: 'SOLUSDT', direction: 'LONG', status: 'DOLUM BEKLİYOR', source: 'AUTO', order_type: 'LIMIT', entry_price: '1'},
    {id: 'plan-dddddd', symbol: 'XRPUSDT', direction: 'LONG', status: 'DOLUM BEKLİYOR', source: 'MANUAL', order_type: 'LIMIT', entry_price: 'abc'},
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].symbol, 'ETHUSDT')
  assert.equal(rows[0].price, 3400)
})
