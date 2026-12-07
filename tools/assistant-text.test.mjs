import test from 'node:test'
import assert from 'node:assert/strict'
import {textBlocks} from '../assistant-text.ts'
import {quickAsks, viewLabel} from '../kais-quick-asks.ts'

test('paragraf ve madde listesi ayrılır', () => {
  const blocks = textBlocks('Platformun sunduğu şeyler:\n- Demo ve canlı işlem\n- Stop ve hedef\n\nSon söz.')
  assert.deepEqual(blocks.map(b => b.type), ['p', 'ul', 'p'])
  assert.deepEqual(blocks[1].items, ['Demo ve canlı işlem', 'Stop ve hedef'])
})
test('numaralı liste ve boş metin', () => {
  assert.deepEqual(textBlocks('1. Bir\n2) İki')[0], {type: 'ol', items: ['Bir', 'İki']})
  assert.deepEqual(textBlocks(''), [])
  assert.deepEqual(textBlocks(undefined), [])
})
test('tek satır sonları korunur', () => {
  assert.deepEqual(textBlocks('a\nb')[0], {type: 'p', lines: ['a', 'b']})
})
test('hazır sorular sayfaya göre değişir, hep dört tane ve iki dilde', () => {
  for (const view of ['master-trade', 'analyst', 'dashboard', 'pricing', 'bilinmeyen']) for (const lang of ['tr', 'en']) {
    const asks = quickAsks(view, lang)
    assert.equal(asks.length, 4); assert.equal(new Set(asks.map(a => a.text)).size, 4)
  }
  assert.notDeepEqual(quickAsks('analyst', 'tr'), quickAsks('pricing', 'tr'))
  assert.equal(viewLabel('analyst', 'tr'), 'Analist'); assert.equal(viewLabel('x', 'tr'), null)
})
