// Demo ekranlarının son bilinen durumu: sekme değişince ekran sıfırdan "bağlantı kontrolü" ile açılmasın.
// Yalnız bellekte ve yalnız aynı üye için tutulur; emir izinlerini her zaman sunucu denetler.
const KEEP_MS = 60_000
const store = new Map<string, {userId: string; at: number; value: unknown}>()

export function rememberDemo(name: string, userId: string | null | undefined, value: unknown, now = Date.now()) {
  if (!userId || value === null || value === undefined) { store.delete(name); return }
  store.set(name, {userId, at: now, value})
}

export function recallDemo<T>(name: string, userId: string | null | undefined, now = Date.now()): T | null {
  const hit = store.get(name)
  return hit && userId && hit.userId === userId && now - hit.at <= KEEP_MS ? hit.value as T : null
}
