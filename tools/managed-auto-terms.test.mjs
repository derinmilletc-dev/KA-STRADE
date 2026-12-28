import assert from 'node:assert/strict'
import test from 'node:test'
import {autoTerms, monthlyFromDaily, netTargetFor, AMOUNT_PICKS, FEE_PCT} from '../managed-auto-terms.ts'

test('kaldıraç tutardan dolar, kayıp limiti yok, bakiye azsa bakiyeden', () => {
  assert.deepEqual(autoTerms(1000, 150, 1100), {dailyTarget: 9, leverage: 5, targetMax: 200})
  assert.equal(autoTerms(1000, 150, 400).leverage, 3)
  assert.equal('dailyLoss' in autoTerms(1000, 150, 400), false)
})

test('tutar 150 altındaysa doldurmaz, hedefsiz günlük hedef boş', () => {
  for (const bad of [null, NaN, 149]) assert.equal(autoTerms(bad, 10, 500), null)
  assert.equal(autoTerms(500, null, 500).dailyTarget, null)
})

test('aylık hedef kaydedilip geri okununca aynı görünür', () => {
  for (const monthly of [50, 100, 137, 200]) assert.equal(monthlyFromDaily(autoTerms(1000, monthly, 1000).dailyTarget, 1000), String(monthly))
  assert.equal(monthlyFromDaily(1, 1000), '')     // ücreti karşılamayan eski hedef boş görünür
})

test('bütçeden hedef: 500 için hedef 160, ücret 60, üyeye 100', () => {
  assert.deepEqual([AMOUNT_PICKS[0], AMOUNT_PICKS.at(-1), netTargetFor(500), 500 * FEE_PCT / 100], [150, 2000, 100, 60])
  assert.equal(autoTerms(500, netTargetFor(500), 500).dailyTarget, 5.33)
})

test('bütçede üst sınır yok', () => {
  assert.deepEqual([netTargetFor(100000), autoTerms(100000, netTargetFor(100000), 100000).leverage], [20000, 5])
})
