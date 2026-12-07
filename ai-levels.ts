// Kais AI (Grafik AI) metnindeki destek/direnç fiyatlarını grafiğe çizgi olarak taşır. Yalnız GÖSTERİM.
// Metin serbest yazıdır: yalnız anahtar sözcüğün yanındaki ve güncel fiyata yakın sayılar alınır; emin olunmayan atlanır.
export type AiLevel = {kind: 'support' | 'resistance'; price: number}

export const MAX_LEVELS = 6
export const RANGE_FRACTION = 0.2   // güncel fiyatın ±%20'si dışındaki sayılar seviye sayılmaz

/** "64.250,5", "64,250.5", "64 250", "0.0123", "1,234" gibi yazımları sayıya çevirir; belirsizse null. */
export function parseNumber(token: string): number | null {
  const text = token.trim().replace(/\s/g, '')
  if (!/^\d[\d.,]*$/.test(text)) return null
  const dots = (text.match(/\./g) ?? []).length, commas = (text.match(/,/g) ?? []).length
  let normalized: string
  if (dots && commas) {
    const decimal = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ','
    normalized = decimal === '.' ? text.replace(/,/g, '') : text.replace(/\./g, '').replace(',', '.')
  } else if (dots > 1 || commas > 1) {
    normalized = text.replace(/[.,]/g, '')
  } else if (dots === 1 || commas === 1) {
    const sep = dots ? '.' : ','
    const [head, tail] = text.split(sep)
    normalized = tail.length === 3 && head.length <= 3 && head !== '0' ? head + tail : head + '.' + tail
  } else normalized = text
  const value = Number(normalized)
  return Number.isFinite(value) && value > 0 ? value : null
}

const KEYWORDS: {kind: AiLevel['kind']; pattern: RegExp}[] = [
  {kind: 'support', pattern: /destek|support/i},
  {kind: 'resistance', pattern: /diren[çc]|resistance/i},
]

export function extractLevels(text: string, currentPrice: number): AiLevel[] {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !text) return []
  const lo = currentPrice * (1 - RANGE_FRACTION), hi = currentPrice * (1 + RANGE_FRACTION)
  const found: AiLevel[] = []
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-ZÇĞİÖŞÜ0-9])|\n+/)) {
    const hits = KEYWORDS.filter(item => item.pattern.test(sentence))
    if (hits.length !== 1) continue   // iki tür bir arada ise hangi sayının hangisine ait olduğu belirsiz: atla
    const kind = hits[0].kind
    const start = sentence.search(hits[0].pattern)
    const after = sentence.slice(start)
    for (const match of after.matchAll(/\d[\d.,\s]*\d|\d/g)) {
      const price = parseNumber(match[0].replace(/[.,\s]+$/, ''))
      if (price === null || price < lo || price > hi) continue
      if (found.some(item => item.kind === kind && Math.abs(item.price - price) / price < 0.001)) continue
      found.push({kind, price})
    }
  }
  return found.slice(0, MAX_LEVELS)
}
