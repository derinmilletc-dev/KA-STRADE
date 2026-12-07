import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseNumber, extractLevels, MAX_LEVELS} from '../ai-levels.ts'

test('sayı yazımları doğru okunur', () => {
  assert.equal(parseNumber('64.250,5'), 64250.5)
  assert.equal(parseNumber('64,250.5'), 64250.5)
  assert.equal(parseNumber('64.250'), 64250)
  assert.equal(parseNumber('0.0123'), 0.0123)
  assert.equal(parseNumber('2.5'), 2.5)
  assert.equal(parseNumber('1,234,567'), 1234567)
  assert.equal(parseNumber('abc'), null)
  assert.equal(parseNumber('0'), null)
})
test('destek ve direnç cümlelerinden seviye çıkarır', () => {
  const text = 'Yakın destek 64.200 seviyesinde. Güçlü direnç 66.500 civarında.'
  assert.deepEqual(extractLevels(text, 65000), [{kind: 'support', price: 64200}, {kind: 'resistance', price: 66500}])
})
test('İngilizce metni de okur', () => {
  assert.deepEqual(extractLevels('Key support sits near 64,200. Resistance at 66,500.', 65000), [{kind: 'support', price: 64200}, {kind: 'resistance', price: 66500}])
})
test('güncel fiyattan çok uzak sayılar (tarih, yüzde, saat) atlanır', () => {
  assert.deepEqual(extractLevels('Destek 3 gün boyunca %2 ile test edildi, 4 saatlik grafikte.', 65000), [])
  assert.deepEqual(extractLevels('Destek 30000 civarı.', 65000), [])
})
test('tek cümlede hem destek hem direnç varsa atlanır, uydurma yapılmaz', () => {
  assert.deepEqual(extractLevels('Destek 64.200, direnç 66.500 arasında sıkışık.', 65000), [])
})
test('geçersiz girdi boş döner; sayı sınırı korunur', () => {
  assert.deepEqual(extractLevels('', 65000), [])
  assert.deepEqual(extractLevels('Destek 64.200', NaN), [])
  const many = Array.from({length: 10}, (_, i) => `Destek ${64000 + i * 100}.`).join(' ')
  assert.equal(extractLevels(many, 64500).length, MAX_LEVELS)
})
test('aynı seviye iki kez eklenmez', () => {
  assert.equal(extractLevels('Destek 64.200. Tekrar destek 64.200 güçlü.', 65000).length, 1)
})
