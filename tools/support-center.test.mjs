import test from 'node:test'
import assert from 'node:assert/strict'
import {guessTopic, suggestFaqs} from '../support-suggest.ts'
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

test('konu yazılan metinden tahmin edilir', () => {
  assert.equal(guessTopic('API anahtarım bağlanmıyor'), 'Binance bağlantısı')
  assert.equal(guessTopic('I want a refund for my subscription'), 'Abonelik ve ödeme')
  assert.equal(guessTopic('Bot neden işlem açmıyor'), 'İşlem ve strateji')
  assert.equal(guessTopic('Şifremi unuttum'), 'Hesap ve giriş')
  assert.equal(guessTopic('Merhaba'), 'Diğer')
})
