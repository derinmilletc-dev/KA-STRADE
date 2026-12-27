import assert from 'node:assert/strict'
import test from 'node:test'
import {poolImpact, fillDays, fromUnits, mintsFor, toUnits, usdToAmount, quickUsd, phantomSwapLink, KAIS_MINT, SOL_MINT} from '../kais-swap.ts'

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

test('grafik işlemsiz günleri son fiyatla düz geçer', () => {
  const candles = fillDays([[172800, 3, 4, 3, 4, 0], [0, 2, 2, 2, 2, 0]], 259200)
  assert.deepEqual(candles.map(candle => [candle.time, candle.open, candle.close]), [[0, 2, 2], [86400, 2, 2], [172800, 2, 4], [259200, 4, 4]])
})

test('havuzdan fiyat etkisi', () => {
  assert.equal(Math.round(poolImpact(3, 108) * 10) / 10, 5.3)
  assert.equal(poolImpact(3, null), null)
  assert.equal(poolImpact(0, 108), null)
})

test('dolar tutarı ödeme coinine çevrilir', () => {
  assert.equal(usdToAmount(10, 'USDC', null), '10')
  assert.equal(usdToAmount(10, 'SOL', 200), '0.05')
  assert.equal(toUnits(usdToAmount(5, 'SOL', 173.21), 9), '28900000')
  assert.equal(usdToAmount(10, 'SOL', null), null)
})

test('hazır tutarlar havuza göre: sınırı aşan tutar gösterilmez', () => {
  assert.deepEqual(quickUsd(112, 30), [1, 2, 5, 10])
  assert.deepEqual(quickUsd(5000, 30), [10, 25, 50, 100])
  assert.deepEqual(quickUsd(null, 30), [1, 2, 5, 10])
  for (const usd of quickUsd(112, 30)) assert.ok(poolImpact(usd, 112) <= 30)
})

test('Phantom takas bağlantısı doğru yönü seçer', () => {
  const kais = encodeURIComponent(`solana:101/address:${KAIS_MINT}`)
  assert.equal(phantomSwapLink('buy', 'SOL'), `https://phantom.app/ul/v1/swap?buy=${kais}&sell=`)
  assert.equal(phantomSwapLink('sell', 'SOL'), `https://phantom.app/ul/v1/swap?buy=&sell=${kais}`)
  assert.match(phantomSwapLink('buy', 'USDC'), /sell=solana%3A101%2Faddress%3AEPjF/)
})
