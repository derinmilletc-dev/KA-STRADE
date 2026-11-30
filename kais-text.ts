// Kais komut çözümleyicilerinin ortak metin hazırlığı: Türkçe/İngilizce sayı yazımı ve Demo/Canlı okuma. Saf yardımcılar.

/** Cümlede Türkçe harf ya da Türkçe komut sözcüğü varsa Türkçe sayılır (sayı yazımı buna göre okunur). */
const TURKISH = /[çğışöüÇĞİŞÖÜ]|\b(emir|emri|haber ver|uyar|bildir|dolar|ustu|ustune|altina|altinda|hazirla|islem|marjin|kaldirac|gecerse|inerse|olsun|firsat|gercek|canli)/i

const baseFold = (value: string) => value.replace(/’/g, "'").toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '')

export const isTurkishText = (message: string) => TURKISH.test(message) || TURKISH.test(baseFold(message))

/**
 * Küçük harf + aksansız metin; ondalık ayracı her zaman nokta.
 * İngilizce: "90,000" → 90000, "$100" → "100 dolar", "100 dollars/USD" → "100 dolar".
 * Türkçe: "90.000" → 90000, "1,5" → 1.5. Tek haneli başlayan "3.500" belirsizdir ve olduğu gibi bırakılır.
 */
export function foldCommand(message: string): string {
  let text = message
  if (isTurkishText(message)) {
    text = text.replace(/(?<![\d.,])(?:[1-9]\d{1,2}(?:\.\d{3})+|[1-9](?:\.000)+)(?![\d]|\.\d)/g, hit => hit.replace(/\./g, ''))
  } else {
    text = text.replace(/(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?!\d)/g, hit => hit.replace(/,/g, ''))
  }
  return baseFold(text).replace(/,/g, '.')
    .replace(/\$\s?(\d+(?:\.\d+)?)(\s?(?:k\b|dolar\b|dollars?\b|usdt\b|usd\b))?/g, (_all, amount, unit = '') => (unit.trim() === 'k' ? `${amount}k dolar` : `${amount} dolar`))
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:dollars?|bucks|usd)\b/g, '$1 dolar')
}

/** Tek haneli "3.500" gibi, binlik mi ondalık mı olduğu belli olmayan Türkçe yazım. */
export const hasAmbiguousThousands = (message: string) => isTurkishText(message) && /(?<![\d.,])[1-9]\.(?!000)\d{3}(?![\d]|\.\d)/.test(message)

/**
 * Cümledeki hesap seçimi. Emin değilse '' döner ve Kais sorar: iki hesap birden geçiyorsa ya da "canlı değil / not live" gibi
 * bir olumsuzlama varsa tahmin edilmez. "live price/data" gibi veri ifadeleri hesap seçimi sayılmaz.
 */
export function accountOf(folded: string): 'demo' | 'live' | '' {
  const text = folded.replace(/\b(?:live|real)[\s-]+(?:price|prices|data|market|scan|chart|feed|time)s?\b/g, ' ')
    .replace(/\b(?:canli|gercek)\s+(?:fiyat|veri|piyasa|tarama|grafik|zaman)\w*/g, ' ')
    .replace(/\b(?:follow|track|watch|monitor)(?:\s+(?:them|it))?\s+live\b/g, ' ')
  // İngilizcede tek başına "real" ("real quick") hesap seçimi değildir; "real account/money/trades" ya da "on my real" gerekir.
  const live = /\b(canli|gercek|live)\b/.test(text)
    || /\breal[\s-]+(?:account|money|funds|trad\w*|orders?|positions?)\b|\b(?:on|in|using)\s+(?:the\s+|my\s+|a\s+)?real\b/.test(text)
  const demo = /\bdemo\b/.test(text)
  const negated = /\b(?:not|no|never|without|dont|don't|do not)\b(?:\s+\w+){0,3}?\s+(?:live|real|demo)\b|\b(?:canli|gercek|demo)\w*(?:\s+hesap\w*)?\s+(?:degil|olmasin|olmaz|istemiyorum|kullanma)/.test(text)
  if (negated || live === demo) return ''
  return live ? 'live' : 'demo'
}
