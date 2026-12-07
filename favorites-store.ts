// Takip listesi (favoriler): Master Trade piyasa listesiyle AYNI kayıt anahtarı ve biçim (["BTCUSDT", ...]).
// Burada okunur/yazılır; böylece iki ekranda da aynı liste görünür.
const SYMBOL = /^[A-Z0-9]+USDT$/
export const FAVORITES_EVENT = 'kais:favorites-changed'
export const FAVORITES_MAX = 100
export const favoritesKey = (userId: string) => `protrebot:master-market-favorites:${userId}`

export function parseFavorites(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const payload: unknown = JSON.parse(raw)
    if (!Array.isArray(payload) || !payload.every(item => typeof item === 'string' && SYMBOL.test(item))) return []
    return [...new Set(payload as string[])]
  } catch { return [] }
}

export function readFavorites(userId: string | null): string[] {
  if (!userId) return []
  try { return parseFavorites(localStorage.getItem(favoritesKey(userId))) } catch { return [] }
}

/** Sembol listede yoksa ekler, varsa çıkarır. Geçersiz sembol ya da dolu liste değişiklik yapmaz. */
export function toggled(list: readonly string[], symbol: string): string[] {
  if (!SYMBOL.test(symbol)) return [...list]
  if (list.includes(symbol)) return list.filter(item => item !== symbol)
  return list.length >= FAVORITES_MAX ? [...list] : [...list, symbol]
}

export function toggleFavorite(userId: string | null, symbol: string): string[] {
  if (!userId) return []
  const next = toggled(readFavorites(userId), symbol)
  try {
    localStorage.setItem(favoritesKey(userId), JSON.stringify(next))
    window.dispatchEvent(new Event(FAVORITES_EVENT))
  } catch { /* depolama kapalı: liste değişmez */ }
  return next
}
