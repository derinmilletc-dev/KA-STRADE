import test from 'node:test'
import assert from 'node:assert/strict'
import {breakevenReady, liquidationGap, movingAverage, repriceProblem, pressOutcome, readTickets, buildDraft, checkTicket, conflictNote, levelFrom, lossAtStop, readPositions, parsePrice, fillTargets, levelProblem} from './master-manual-math.ts'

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
  assert.deepEqual(plan, {id: 'plan-123456', side: 'LONG', stop: 99, targets: [101, 102, null], manual: true, trailPct: null})
  assert.equal(readPlan({id: 'plan-123456', direction: 'LONG', trail: {pct: 1}})?.trailPct, 1)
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

const pos = (over: Record<string, unknown> = {}) => ({symbol: 'BTCUSDT', side: 'LONG' as const, quantity: 2, liquidation: NaN, entry: 105, mark: 110, pnl: 10, leverage: 5, planKey: 'BTCUSDT|LONG', ...over})

test('tickets: no list = one ticket with position pnl', () => {
  const rows = readTickets(null, pos())
  assert.equal(rows.length, 1)
  assert.equal(rows[0].quantity, 2)
  assert.equal(rows[0].pnl, 10)
})

test('tickets: separate entries and pnl, sum matches', () => {
  const rows = readTickets({tickets: [{id: 't1', quantity: '1', entry_price: '100'}, {id: 't2', quantity: '1', entry_price: '110'}]}, pos())
  assert.deepEqual(rows.map(row => [row.id, row.pnl]), [['t1', 10], ['t2', 0]])
  const short = readTickets({tickets: [{id: 't1', quantity: '1', entry_price: '100'}]}, pos({side: 'SHORT', quantity: 1, entry: 100, mark: 90}))
  assert.equal(short[0].pnl, 10)
})

test('tickets: trimmed oldest first when position shrank', () => {
  const rows = readTickets({tickets: [{id: 't1', quantity: '1', entry_price: '100'}, {id: 't2', quantity: '1', entry_price: '110'}]}, pos({quantity: 1.4}), 0.001)
  assert.deepEqual(rows.map(row => [row.id, Number(row.quantity.toFixed(6))]), [['t1', 0.4], ['t2', 1]])
  assert.equal(rows.reduce((sum, row) => sum + row.quantity, 0).toFixed(6), '1.400000')
  assert.equal(rows[0].id, 't1')
  assert.equal(Number(rows[0].quantity.toFixed(6)), 0.4)
})

test('tickets: missing quantity shown as matching ticket', () => {
  const rows = readTickets({tickets: [{id: 't1', quantity: '1', entry_price: '100'}]}, pos({quantity: 2, entry: 105}), 0.001)
  assert.equal(rows.length, 2)
  assert.equal(rows[1].entry, 110)
  assert.equal(rows[1].unmatched, true)
})

test('press outcome', () => {
  assert.deepEqual(pressOutcome('LONG', 'MARKET', [], false, false), {kind: 'new'})
  assert.deepEqual(pressOutcome('LONG', 'MARKET', [pos()], false, false), {kind: 'add'})
  assert.equal(pressOutcome('SHORT', 'MARKET', [pos()], false, false).kind, 'blocked')
  assert.equal(pressOutcome('LONG', 'LIMIT', [pos()], false, false).kind, 'blocked')
  assert.equal(pressOutcome('LONG', 'MARKET', [], true, false).kind, 'blocked')
  assert.equal(pressOutcome('LONG', 'MARKET', [], false, true).kind, 'blocked')
  assert.deepEqual(pressOutcome('LONG', 'LIMIT', [], false, false), {kind: 'new'})
})

test('liquidation gap', () => {
  assert.equal(liquidationGap(pos({liquidation: 99, mark: 110})), 10)
  assert.equal(liquidationGap(pos()), null)
})

test('breakeven only in profit and not already there', () => {
  assert.equal(breakevenReady(pos(), null), true)
  assert.equal(breakevenReady(pos({mark: 100}), null), false)
  assert.equal(breakevenReady(pos(), 105), false)
  assert.equal(breakevenReady(pos({side: 'SHORT', entry: 105, mark: 100}), 110), true)
})

test('reprice problem', () => {
  assert.equal(repriceProblem('LONG', 100, 95, 105), null)
  assert.ok(repriceProblem('LONG', 94, 95, 105))
  assert.ok(repriceProblem('LONG', 106, 95, 105))
  assert.equal(repriceProblem('SHORT', 100, null, null), null)
  assert.ok(repriceProblem('SHORT', 100, 99, null))
})

test('moving average', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5])
})

import {priceFreshness, seenPrice, fillNote, PRICE_QUIET_MS, PRICE_STALE_MS} from './master-manual-math.ts'
import {localPreview, blockerLine, stepMargin} from './master-manual-math.ts'
test('priceFreshness: canlı, sessiz, bayat', () => {
  assert.equal(priceFreshness(1000, 1000 + 1000, true), 'live')
  assert.equal(priceFreshness(1000, 1000 + PRICE_QUIET_MS + 1, true), 'quiet')
  assert.equal(priceFreshness(1000, 1000 + PRICE_STALE_MS + 1, true), 'stale')
  assert.equal(priceFreshness(1000, 1500, false), 'stale')
  assert.equal(priceFreshness(0, 1500, true), 'stale')
})
test('seenPrice: Al=ask, Sat=bid, yayın yoksa son fiyat', () => {
  assert.equal(seenPrice('LONG', 99, 101, 100), 101)
  assert.equal(seenPrice('SHORT', 99, 101, 100), 99)
  assert.equal(seenPrice('LONG', null, null, 100), 100)
  assert.equal(seenPrice('SHORT', 0, 101, 100), 100)
})
test('fillNote: kayma metni', () => {
  assert.match(String(fillNote({avg_price: 100.04, seen_price: 100, slippage_pct: 0.04})), /%0,04 kötü/)
  assert.match(String(fillNote({avg_price: 99.9, seen_price: 100, slippage_pct: -0.1})), /%0,10 iyi/)
  assert.match(String(fillNote({avg_price: 100, seen_price: 100, slippage_pct: 0.001})), /kayma yok/)
  assert.match(String(fillNote({avg_price: 100, slippage_pct: null})), /^Ortalama dolum 100\.$/)
  assert.equal(fillNote(null), null)
  assert.equal(fillNote({avg_price: 0}), null)
})

test('yerel ön hesap sunucu (/ticket/preview) ile aynı rakamları verir', () => {
  const request = {symbol: 'BTCUSDT', order_type: 'MARKET' as const, margin_usdt: 100, leverage: 5, reference_price: 45000.5, limit_price: null,
    stop_pct: 2, tp_pcts: [1, 2, 3], tp_split: '60-20-20' as const, max_slippage_pct: 0.1}
  const result = localPreview(request, 45000, 45001, 1000, 0.0005, 3, 0.001)
  assert.ok(result)
  // Beklenenler backend/tests/test_manual_preview.py içindeki aynı girdilerle sunucu fonksiyonundan alındı.
  const expect = {long: [0.011, 495.011, 11.0362, 6.9206, 0.63, 0.495, 99.2497], short: [0.011, 495.0, 11.052, 6.9285, 0.63, 0.495, 99.2475]}
  for (const key of ['long', 'short'] as const) {
    const side = result[key]
    const got = [side.quantity, side.notional_usdt, side.loss_at_stop_usdt, side.profit_at_targets_usdt, side.reward_risk, side.fees_usdt, side.required_usdt]
    got.forEach((value, index) => assert.ok(Math.abs(Number(value) - expect[key][index]) < 1e-3, `${key}[${index}] ${value} != ${expect[key][index]}`))
    assert.deepEqual(side.blockers, [])
  }
  const noStop = localPreview({...request, stop_pct: 0}, 45000, 45001, 1000, 0.0005, 3, 0.001)
  assert.ok(noStop && Math.abs((noStop.long.max_loss_usdt ?? 0) - 99.7447) < 1e-3)
  assert.equal(noStop?.long.loss_at_stop_usdt, null)
})

test('yerel ön hesap bakiye yetmezse iki yönü de engeller ve tek satır üretir', () => {
  const request = {symbol: 'BTCUSDT', order_type: 'MARKET' as const, margin_usdt: 100, leverage: 5, reference_price: 45000.5, limit_price: null,
    stop_pct: 2, tp_pcts: [], tp_split: '60-20-20' as const, max_slippage_pct: 0.1}
  const result = localPreview(request, 45000, 45001, 50)
  assert.ok(result)
  assert.equal(result.long.blockers[0].code, 'balance')
  const line = blockerLine(result)
  assert.ok(line.text && line.text.startsWith('Bakiye yetmiyor'))   // iki yönde aynı sebep: tek satır
  assert.equal(localPreview({...request, order_type: 'LIMIT'}, 1, 2, 10), null)   // limit fiyatı yoksa hesap yok
})

test('marjin −/+ adımları düzgün değerlere gider ve 1 USDT altına inmez', () => {
  const up = (value: number) => stepMargin(value, 1), down = (value: number) => stepMargin(value, -1)
  assert.deepEqual([up(25), up(27.24), up(45), up(50), up(195), up(200), up(950), up(1000)], [30, 30, 50, 60, 200, 250, 1000, 1100])
  assert.deepEqual([down(25), down(27.24), down(50), down(60), down(200), down(250), down(1000), down(5), down(3), down(1)], [20, 25, 45, 50, 190, 200, 950, 1, 1, 1])
  assert.equal(up(NaN), 5)
  assert.equal(down(NaN), 1)
})

test('yazılan fiyat: virgül kabul, bozuk metin NaN', () => {
  assert.equal(parsePrice('98,5'), 98.5)
  assert.equal(parsePrice('98500'), 98500)
  assert.ok(Number.isNaN(parsePrice('98.500,5')))
  assert.ok(Number.isNaN(parsePrice('')))
})

test('boş hedef 2 ve 3, hedef 1 uzaklığının katı olur', () => {
  assert.deepEqual(fillTargets(100, 102, NaN, NaN), [102, 104, 106])
  assert.deepEqual(fillTargets(100, 98, NaN, 90), [98, 96, 90])
})

test('yazılan fiyatlar yöne göre denetlenir; binlik nokta hatası yakalanır', () => {
  const both = {stop: true, targets: true}
  assert.equal(levelProblem(100, 'LONG', {stop: 98, targets: [102, 104, 106]}, both), null)
  assert.match(levelProblem(100, 'SHORT', {stop: 98, targets: [102, 104, 106]}, both) ?? '', /stop/i)
  assert.equal(levelProblem(100, 'SHORT', {stop: 102, targets: [98, 96, 94]}, both), null)
  assert.match(levelProblem(100000, 'LONG', {stop: 98.5, targets: null}, {stop: true, targets: false}) ?? '', /uzak/)
  assert.match(levelProblem(100, 'LONG', {stop: null, targets: null}, {stop: true, targets: false}) ?? '', /yaz/)
  assert.match(levelProblem(100, 'LONG', {stop: null, targets: [104, 102, 106]}, {stop: false, targets: true}) ?? '', /sırayla/)
})
