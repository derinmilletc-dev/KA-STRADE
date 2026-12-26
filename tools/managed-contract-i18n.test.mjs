import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

// Sözleşmedeki her metnin İngilizce karşılığı olmalı (hukuki metin yarım çevrilmiş görünmesin).
test('managed contract strings all have English entries', () => {
  const contract = JSON.parse(readFileSync(new URL('../backend/app/legal/managed-contract.json', import.meta.url), 'utf8'))
  const en = JSON.parse(readFileSync(new URL('../i18n-en.json', import.meta.url), 'utf8')).e
  const strings = [contract.title, contract.intro, ...contract.summary]
  for (const clause of contract.clauses) strings.push(clause.title, clause.text, ...(clause.items ?? []), ...(clause.after ? [clause.after] : []))
  const missing = strings.filter(text => !en[text])
  assert.deepEqual(missing, [])
})
