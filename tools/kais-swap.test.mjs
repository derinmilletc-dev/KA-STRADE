import assert from 'node:assert/strict'
import test from 'node:test'
import {fillHours, fromUnits, mintsFor, toUnits, KAIS_MINT, SOL_MINT} from '../kais-swap.ts'

test('tutar en küçük birime hatasız çevrilir', () => {
  assert.equal(toUnits('0.01', 9), '10000000')
  assert.equal(toUnits('1,5', 9), '1500000000')
  assert.equal(toUnits('.5', 6), '500000')
  for (const bad of ['', '0', '.', '-1', '1e5', 'abc', '1.0000000001']) assert.equal(toUnits(bad, 9), null)
  assert.equal(fromUnits('1500000', 6), 1.5)
})

test('al ve sat doğru yönde', () => {
  assert.deepEqual(mintsFor('buy'), {inputMint: SOL_MINT, outputMint: KAIS_MINT})
  assert.deepEqual(mintsFor('sell'), {inputMint: KAIS_MINT, outputMint: SOL_MINT})
})

test('grafik boş saatleri son fiyatla doldurur', () => {
  const rows = [[7200, 0, 0, 0, 3, 0], [0, 0, 0, 0, 2, 0]]
  assert.deepEqual(fillHours(rows, 10800), [{time: 0, value: 2}, {time: 3600, value: 2}, {time: 7200, value: 3}, {time: 10800, value: 3}])
})
