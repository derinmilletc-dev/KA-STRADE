import type {Faq} from './support-faq'

// Müşteri yazarken ilgili sık soruyu önerir. Sunucuya istek atmaz.
const STOP = new Set(['nasıl', 'neden', 'için', 'bir', 'bu', 've', 'ile', 'ama', 'çok', 'ben', 'benim', 'var', 'yok', 'how', 'the', 'and', 'why', 'what', 'with', 'can', 'not', 'for', 'you', 'does'])
const stems = (text: string, locale: string) => text.toLocaleLowerCase(locale).split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 3 && !STOP.has(word)).map(word => word.slice(0, 5))

export function suggestFaqs(message: string, faqs: Faq[], locale: 'tr' | 'en', translate: (text: string) => string, limit = 2): Faq[] {
  const words = [...new Set(stems(message, locale))]
  if (!words.length) return []
  return faqs.map(faq => {
    const title = new Set(stems(translate(faq.q), locale)), body = new Set(stems(translate(faq.a), locale))
    return {faq, score: words.reduce((sum, word) => sum + (title.has(word) ? 3 : body.has(word) ? 1 : 0), 0)}
  }).filter(item => item.score >= 3).sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.faq)
}
