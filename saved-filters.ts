// Kayıtlı filtreler: sık kullandığın filtre birleşimini adıyla sakla, tek tıkla aç. Yalnız bu tarayıcıda tutulur.
export const SAVED_FILTERS_KEY = 'kaistrade-saved-filters'
export const SAVED_FILTERS_MAX = 8
export type SavedFilter<T> = {id: string; name: string; filters: T}

const sameFilters = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function parseSaved<T>(raw: string | null): SavedFilter<T>[] {
  try {
    const parsed = JSON.parse(raw ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.filters && typeof item.filters === 'object').slice(0, SAVED_FILTERS_MAX)
  } catch { return [] }
}

/** Aynı filtre zaten kayıtlıysa yenisini eklemez; sınır dolunca en eskiyi atar. */
export function addSaved<T>(list: SavedFilter<T>[], name: string, filters: T, id: string): SavedFilter<T>[] {
  const cleanName = name.trim().slice(0, 40)
  if (!cleanName || list.some(item => sameFilters(item.filters, filters))) return list
  return [...list, {id, name: cleanName, filters}].slice(-SAVED_FILTERS_MAX)
}

export const removeSaved = <T,>(list: SavedFilter<T>[], id: string): SavedFilter<T>[] => list.filter(item => item.id !== id)
export const isSaved = <T,>(list: SavedFilter<T>[], filters: T): boolean => list.some(item => sameFilters(item.filters, filters))

/** Filtreden okunur bir ad üretir: "Yalnız LONG · RSI 0-35 · Hacim artıyor". */
export function suggestName(parts: string[], fallback: string): string {
  const name = parts.filter(Boolean).join(' · ')
  return (name || fallback).slice(0, 40)
}
