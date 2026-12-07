import assert from 'node:assert/strict'
import {test} from 'node:test'
import {defaultPlan, planMetrics, flipSide, planQuestion} from '../trade-plan.ts'

test('LONG plan: risk/ödül, miktar ve olası kâr/zarar', () => {
  const m = planMetrics({side: 'LONG', entry: 100, stop: 98, target: 106, riskUsdt: 20})
  assert.equal(m.valid, true)
  assert.equal(m.rewardRisk, 3)
  assert.equal(m.quantity, 10)
  assert.equal(m.loss, 20)
  assert.equal(m.gain, 60)
  assert.equal(m.stopPct, 2)
})
test('SHORT plan aynı hesabı ters yönde yapar', () => {
  const m = planMetrics({side: 'SHORT', entry: 100, stop: 102, target: 96, riskUsdt: 10})
  assert.equal(m.valid, true); assert.equal(m.rewardRisk, 2); assert.equal(m.gain, 20)
})
test('stop ya da hedef yanlış tarafta ise plan geçersiz sayılır', () => {
  assert.deepEqual(planMetrics({side: 'LONG', entry: 100, stop: 101, target: 106, riskUsdt: 10}).issues, ['STOP_SIDE'])
  assert.deepEqual(planMetrics({side: 'LONG', entry: 100, stop: 98, target: 99, riskUsdt: 10}).issues, ['TARGET_SIDE'])
  assert.equal(planMetrics({side: 'SHORT', entry: 100, stop: 99, target: 96, riskUsdt: 10}).valid, false)
})
test('çok yakın stop ve bozuk değerler hesap üretmez', () => {
  assert.deepEqual(planMetrics({side: 'LONG', entry: 100, stop: 99.99, target: 106, riskUsdt: 10}).issues, ['TOO_CLOSE'])
  for (const bad of [NaN, 0, -5, Infinity]) assert.equal(planMetrics({side: 'LONG', entry: bad, stop: 98, target: 106, riskUsdt: 10}).valid, false)
  assert.equal(planMetrics({side: 'LONG', entry: 100, stop: 98, target: 106, riskUsdt: -1}).valid, false)
})
test('varsayılan plan geçerlidir ve yön çevirme aynalar', () => {
  const plan = defaultPlan(200, 'LONG')
  assert.equal(planMetrics(plan).valid, true)
  assert.equal(planMetrics(plan).rewardRisk, 2)
  const flipped = flipSide(plan)
  assert.equal(flipped.side, 'SHORT'); assert.equal(planMetrics(flipped).valid, true); assert.ok(Math.abs(planMetrics(flipped).rewardRisk - 2) < 1e-9)
  assert.equal(defaultPlan(NaN, 'LONG'), null)
})
test('Kais sorusu planı içerir', () => {
  const plan = defaultPlan(100, 'SHORT')
  assert.match(planQuestion('BTCUSDT', plan, planMetrics(plan)), /BTCUSDT.*SHORT.*1:2\.00/)
})
