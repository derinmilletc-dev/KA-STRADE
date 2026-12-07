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
    markLocalChange(userId)
  } catch { /* depolama kapalı: liste değişmez */ }
  return next
}

// ---------- Hesapla eşitleme: aynı liste telefonda da bilgisayarda da ----------
const REV_KEY = (userId: string) => `protrebot:master-market-favorites-rev:${userId}`
const SYNC_URL = '/api/v22/watchlist'

export type SyncPlan = {action: 'adopt' | 'push' | 'none'; list: string[]; rev: number}

/** Yerel ve sunucu listesini karşılaştırır. En yeni değişiklik kazanır; hiç eşitlenmemiş cihazda iki liste birleşir (yıldız kaybolmaz). */
export function reconcile(input: {local: readonly string[]; localRev: number; server: readonly string[]; serverRev: number}, now = Date.now()): SyncPlan {
  const {local, localRev, server, serverRev} = input
  if (localRev === 0) {
    const merged = [...new Set([...server, ...local])].slice(0, FAVORITES_MAX)
    const same = merged.length === server.length && merged.every((item, index) => item === server[index])
    return same ? {action: serverRev === 0 && merged.length === 0 ? 'none' : 'adopt', list: merged, rev: serverRev} : {action: 'push', list: merged, rev: Math.max(now, serverRev + 1)}
  }
  if (localRev < serverRev) return {action: 'adopt', list: [...server], rev: serverRev}
  if (localRev > serverRev) return {action: 'push', list: [...local], rev: localRev}
  return {action: 'none', list: [...local], rev: localRev}
}

function readRev(userId: string): number {
  try { const value = Number(localStorage.getItem(REV_KEY(userId))); return Number.isFinite(value) && value > 0 ? value : 0 } catch { return 0 }
}
function writeLocal(userId: string, list: readonly string[], rev: number) {
  try {
    localStorage.setItem(favoritesKey(userId), JSON.stringify(list))
    localStorage.setItem(REV_KEY(userId), String(rev))
    window.dispatchEvent(new Event(FAVORITES_EVENT))
  } catch { /* depolama kapalı */ }
}

async function pushList(list: readonly string[], rev: number): Promise<{symbols: string[]; rev: number} | null> {
  try {
    const response = await fetch(SYNC_URL, {method: 'PUT', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({symbols: list, rev})})
    if (!response.ok) return null
    const body = await response.json() as {symbols?: unknown; rev?: unknown}
    return {symbols: parseFavorites(JSON.stringify(Array.isArray(body.symbols) ? body.symbols : [])), rev: Number(body.rev) || 0}
  } catch { return null }
}

let pushTimer: number | undefined
/** Yerelde değişiklik olunca çağrılır: yeni sürüm damgası yazar, kısa beklemeyle sunucuya gönderir. */
export function markLocalChange(userId: string) {
  const rev = Date.now()
  try { localStorage.setItem(REV_KEY(userId), String(rev)) } catch { return }
  if (typeof window === 'undefined') return
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => { void pushList(readFavorites(userId), rev) }, 700)
}

let lastSync = 0
/** Sunucudaki listeyle eşitler. Oturum yoksa ya da sunucuya ulaşılamazsa yerel liste olduğu gibi kalır. */
export async function syncFavorites(userId: string | null, force = false): Promise<void> {
  if (!userId || (!force && Date.now() - lastSync < 20_000)) return
  lastSync = Date.now()
  try {
    const response = await fetch(SYNC_URL, {credentials: 'include'})
    if (!response.ok) return
    const body = await response.json() as {symbols?: unknown; rev?: unknown}
    const server = parseFavorites(JSON.stringify(Array.isArray(body.symbols) ? body.symbols : []))
    const plan = reconcile({local: readFavorites(userId), localRev: readRev(userId), server, serverRev: Number(body.rev) || 0})
    if (plan.action === 'adopt') writeLocal(userId, plan.list, plan.rev)
    else if (plan.action === 'push') {
      const saved = await pushList(plan.list, plan.rev)
      if (saved) writeLocal(userId, saved.symbols, saved.rev)
    }
  } catch { /* çevrimdışı: yerel liste geçerli */ }
}
