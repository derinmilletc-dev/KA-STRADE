import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source = readFileSync(new URL('../score-help.ts', import.meta.url), 'utf8')
const entries = [...source.matchAll(/'([^']+)': \['([^']+)', '([^']+)'\]/g)].map(([, key, tr, en]) => ({key, tr, en}))

test('her açıklama iki dilde dolu ve kısa', () => {
  assert.ok(entries.length >= 12)
  for (const {key, tr, en} of entries) {
    assert.ok(tr.length > 20 && tr.length < 240, `${key} tr uzunluğu`)
    assert.ok(en.length > 20 && en.length < 240, `${key} en uzunluğu`)
  }
})
test('açıklamalar kazanç garantisi vaat etmez', () => {
  for (const {key, tr, en} of entries) {
    assert.doesNotMatch(tr, /garanti eder|kesin kazan|kesinlikle/i, key)
    assert.doesNotMatch(en, /guarantees|will profit|certainly/i, key)
  }
})
test('skor açıklamaları tahmin olmadığını belirtir', () => {
  for (const key of ['TEKNİK SKOR', 'ANALİST PUANI']) {
    const row = entries.find(item => item.key === key)
    assert.match(row.tr, /değildir/)
    assert.match(row.en, /(not|does not)/i)
  }
})
