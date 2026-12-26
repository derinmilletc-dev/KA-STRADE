import test from 'node:test'
import assert from 'node:assert/strict'
import {suggestFaqs} from '../support-suggest.ts'
import {diagnosticText} from '../support-diagnostics.ts'

test('yazılan soruya ilgili cevap önerilir', async () => {
  const faqs = [{id: 'a', category: 'binance', q: 'Bağlantı kuramıyorum veya API hatası alıyorum.', a: 'Anahtarı kontrol et.'}, {id: 'b', category: 'billing', q: 'Ücretsiz deneme nasıl çalışır?', a: 'Yedi gün.'}]
  assert.deepEqual(suggestFaqs('api bağlanmıyor', faqs, 'tr', text => text).map(item => item.id), ['a'])
  assert.deepEqual(suggestFaqs('merhaba', faqs, 'tr', text => text), [])
})

test('teknik bilgi anahtar benzeri dizileri gizler', async () => {
  const text = diagnosticText({plan: 'PRO', userAgent: 'Mozilla/5.0 (iPhone) Safari', lang: 'tr', connections: {LIVE: {last_error: `hata ${'A1b2'.repeat(16)}`}}})
  assert.match(text, /iPhone · Safari/)
  assert.match(text, /Canlı bağlantı hatası: hata \*\*\*/)
})
