// Ana sayfanın son bilgileri (yalnız bellekte): sayfaya dönünce bekleme kutuları yerine hemen görünür, arkada yenilenir.
export const homeCache: Record<string, unknown> = {}
export function clearHomeCache() { for (const key of Object.keys(homeCache)) delete homeCache[key] }
