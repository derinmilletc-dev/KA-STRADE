// Çoklu bakış: 2 ya da 4 coini yan yana küçük grafiklerle izler. Yalnız okunur piyasa verisi; emir yok.
export const SLOT_OPTIONS = [2, 4] as const
export type SlotCount = typeof SLOT_OPTIONS[number]
export const MULTI_KEY = 'kaistrade-multiwatch'
const SYMBOL = /^[A-Z0-9]+USDT$/
export const FALLBACK = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']

export type MultiState = {count: SlotCount; symbols: string[]}

/** Boş/yinelenen/geçersiz sembolleri ayıklar; eksikleri önce takip listesi, sonra hacimli coinlerle doldurur. */
export function fillSlots(wanted: readonly string[], favorites: readonly string[], volumeRank: readonly string[], count: SlotCount): string[] {
  const result: string[] = []
  const add = (symbol: string) => { if (result.length < count && SYMBOL.test(symbol) && !result.includes(symbol)) result.push(symbol) }
  wanted.forEach(add); favorites.forEach(add); volumeRank.forEach(add); FALLBACK.forEach(add)
  return result
}

export function parseMulti(raw: string | null): {count: SlotCount; symbols: string[]} | null {
  try {
    const value: unknown = JSON.parse(raw ?? 'null')
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    const count = record.count === 4 ? 4 : record.count === 2 ? 2 : null
    if (count === null || !Array.isArray(record.symbols)) return null
    return {count, symbols: record.symbols.filter((item): item is string => typeof item === 'string' && SYMBOL.test(item)).slice(0, 4)}
  } catch { return null }
}

/** Kapanışlardan SVG çizgi yolu (0..width, 0..height). Tek değer ya da düz seri için ortada düz çizgi. */
export function sparkPath(closes: readonly number[], width: number, height: number): string {
  const values = closes.filter(Number.isFinite)
  if (values.length < 2) return ''
  const min = Math.min(...values), max = Math.max(...values), span = max - min
  return values.map((value, index) => {
    const x = index / (values.length - 1) * width
    const y = span === 0 ? height / 2 : height - (value - min) / span * height
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}

export const changePct = (closes: readonly number[]): number | null => {
  const values = closes.filter(Number.isFinite)
  if (values.length < 2 || values[0] <= 0) return null
  return (values[values.length - 1] - values[0]) / values[0] * 100
}
