// Piyasa takvimi: büyük haber günleri (faiz kararı, enflasyon, istihdam). Yalnız bilgi verir; işlem sinyali değildir.
export type CalendarKind = 'fomc' | 'cpi' | 'jobs'
export type CalendarItem = {kind: CalendarKind; name: string; at: string; minutes: number}
export type CalendarData = {covered: boolean; items: CalendarItem[]}
type Lang = 'tr' | 'en'

const NAMES: Record<CalendarKind, [string, string]> = {
  fomc: ['Faiz kararı (FOMC)', 'Interest rate decision (FOMC)'],
  cpi: ['Enflasyon verisi (TÜFE)', 'Inflation data (CPI)'],
  jobs: ['İstihdam raporu', 'Jobs report'],
}
const WHY: Record<CalendarKind, [string, string]> = {
  fomc: ['ABD faizini belirler. Açıklamadan önce ve sonra kripto sert hareket edebilir.', 'Sets US interest rates. Crypto can swing hard before and after.'],
  cpi: ['ABD’de fiyatların ne kadar arttığını gösterir. Faiz beklentisini değiştirdiği için piyasayı oynatır.', 'Shows how fast US prices rise. It shifts rate expectations, so it moves markets.'],
  jobs: ['ABD’de kaç kişinin işe girdiğini gösterir. Güçlü ya da zayıf çıkması faiz beklentisini oynatır.', 'Shows US hiring. A strong or weak number shifts rate expectations.'],
}
const pick = (pair: [string, string], lang: Lang) => pair[lang === 'en' ? 1 : 0]
export const kindName = (kind: CalendarKind, lang: Lang) => pick(NAMES[kind] ?? NAMES.fomc, lang)
export const kindWhy = (kind: CalendarKind, lang: Lang) => pick(WHY[kind] ?? WHY.fomc, lang)

/** "3 sa 20 dk", "2 gün" gibi kısa kalan süre. Geçmiş için null. */
export function countdown(minutes: number, lang: Lang): string | null {
  if (!Number.isFinite(minutes)) return null
  if (minutes < 0) return lang === 'en' ? 'just released' : 'az önce açıklandı'
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), mins = Math.round(minutes % 60)
  if (days >= 1) return lang === 'en' ? `in ${days} day${days > 1 ? 's' : ''}` : `${days} gün sonra`
  if (hours >= 1) return lang === 'en' ? `in ${hours}h ${mins}m` : `${hours} sa ${mins} dk sonra`
  return lang === 'en' ? `in ${Math.max(mins, 1)} min` : `${Math.max(mins, 1)} dk sonra`
}

/** Yaklaşma seviyesi: 3 saat içinde acil, 24 saat içinde yakın, diğeri sakin. */
export const urgency = (minutes: number): 'now' | 'soon' | 'later' => minutes <= 180 ? 'now' : minutes <= 1440 ? 'soon' : 'later'

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Bugün", "Yarın" ya da "Çar 10 Ara" (cihazın saat diliminde). */
export function dayLabel(iso: string, lang: Lang, now = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  if (sameDay(at, now)) return lang === 'en' ? 'Today' : 'Bugün'
  const tomorrow = new Date(now.getTime() + 86_400_000)
  if (sameDay(at, tomorrow)) return lang === 'en' ? 'Tomorrow' : 'Yarın'
  return at.toLocaleDateString(lang === 'en' ? 'en-GB' : 'tr-TR', {weekday: 'short', day: 'numeric', month: 'short'})
}
export const timeLabel = (iso: string, lang: Lang) => {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleTimeString(lang === 'en' ? 'en-GB' : 'tr-TR', {hour: '2-digit', minute: '2-digit'})
}

export async function fetchCalendar(signal?: AbortSignal): Promise<CalendarData | 'denied' | null> {
  try {
    const response = await fetch('/api/v22/market-calendar?days=21', {credentials: 'include', signal})
    if (response.status === 401 || response.status === 403) return 'denied'
    if (!response.ok) return null
    const body = await response.json() as {covered?: unknown; items?: unknown}
    const items = (Array.isArray(body.items) ? body.items : []).filter((item): item is CalendarItem => !!item && typeof item === 'object'
      && ['fomc', 'cpi', 'jobs'].includes((item as CalendarItem).kind) && typeof (item as CalendarItem).at === 'string' && Number.isFinite((item as CalendarItem).minutes))
    return {covered: body.covered !== false, items}
  } catch { return null }
}
