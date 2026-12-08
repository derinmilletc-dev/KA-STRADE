// Sabah özeti: takip listendeki coinlerin kısa durumu, seçtiğin saatte telefona gelir. Bilgi amaçlıdır; emir göndermez.
export type DigestKind = 'morning' | 'evening' | 'weekly'
export type DigestSettings = {enabled: boolean; hour: number; tz: string; symbols: string[]; evening_enabled?: boolean; evening_hour?: number; weekly_enabled?: boolean; weekly_hour?: number; event_alert?: boolean; signal_alert?: boolean; quiet_enabled?: boolean; quiet_start?: number; quiet_end?: number}
export const DIGEST_HOURS = [7, 8, 9, 10, 12, 18]
export const EVENING_HOURS = [18, 20, 21, 22]
export const WEEKLY_HOURS = [10, 14, 18, 20]
export const DIGEST_MAX = 8
export const DEFAULT_COINS = ['BTC', 'ETH', 'SOL']
const BASE = '/api/v22/morning-digest'

export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`

export function deviceZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

/** Sunucunun kabul edeceği, tekrarsız ve en çok 8 coinlik liste. */
export function digestSymbols(favorites: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of favorites) {
    const symbol = String(raw).trim().toUpperCase()
    if (/^[A-Z0-9]{2,30}USDT$/.test(symbol) && !out.includes(symbol)) out.push(symbol)
  }
  return out.slice(0, DIGEST_MAX)
}

export const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index])

/** Bu ayarlarla bir sonraki gönderim için tek cümle. */
export function digestSummary(settings: Pick<DigestSettings, 'enabled' | 'hour'>, count: number, lang: 'tr' | 'en'): string {
  if (!settings.enabled) return lang === 'en' ? 'Off. Turn on to get a short watchlist summary each morning.' : 'Kapalı. Açarsan her sabah takip listenin kısa özeti telefona gelir.'
  const time = hourLabel(settings.hour)
  if (count === 0) return lang === 'en' ? `Every day at ${time} · ${DEFAULT_COINS.join(', ')}` : `Her gün ${time} · ${DEFAULT_COINS.join(', ')}`
  return lang === 'en' ? `Every day at ${time} · ${count} coin${count === 1 ? '' : 's'}` : `Her gün ${time} · ${count} coin`
}

async function call(path: string, init?: RequestInit): Promise<{status: number; body: Record<string, unknown>} | null> {
  try {
    const response = await fetch(`${BASE}${path}`, {credentials: 'include', ...init})
    let body: Record<string, unknown> = {}
    try { body = await response.json() as Record<string, unknown> } catch { /* gövde yok */ }
    return {status: response.status, body}
  } catch { return null }
}

const parse = (body: Record<string, unknown>): DigestSettings => ({
  enabled: body.enabled === true,
  hour: typeof body.hour === 'number' ? body.hour : 8,
  tz: typeof body.tz === 'string' ? body.tz : 'UTC',
  symbols: Array.isArray(body.symbols) ? digestSymbols(body.symbols as string[]) : [],
  evening_enabled: body.evening_enabled === true,
  evening_hour: typeof body.evening_hour === 'number' ? body.evening_hour : 20,
  weekly_enabled: body.weekly_enabled === true,
  weekly_hour: typeof body.weekly_hour === 'number' ? body.weekly_hour : 18,
  event_alert: body.event_alert === true,
  signal_alert: body.signal_alert === true,
  quiet_enabled: body.quiet_enabled === true,
  quiet_start: typeof body.quiet_start === 'number' ? body.quiet_start : 23,
  quiet_end: typeof body.quiet_end === 'number' ? body.quiet_end : 7,
})

export async function fetchDigest(): Promise<DigestSettings | 'denied' | null> {
  const result = await call('')
  if (!result) return null
  if (result.status === 401 || result.status === 403) return 'denied'
  return result.status === 200 ? parse(result.body) : null
}

export async function saveDigest(input: DigestSettings): Promise<{ok: true; settings: DigestSettings} | {ok: false; message: string}> {
  const result = await call('', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(input)})
  if (!result) return {ok: false, message: ''}
  if (result.status === 200) return {ok: true, settings: parse(result.body)}
  return {ok: false, message: typeof result.body.detail === 'string' ? result.body.detail : ''}
}

export async function testDigest(kind: DigestKind = 'morning'): Promise<{ok: boolean; message: string}> {
  const result = await call(`/test?kind=${kind}`, {method: 'POST'})
  if (!result) return {ok: false, message: ''}
  if (result.status === 200) return {ok: true, message: typeof result.body.message === 'string' ? result.body.message : ''}
  return {ok: false, message: typeof result.body.detail === 'string' ? result.body.detail : ''}
}

/** Sessiz saat aralığı: yerel saat; gece yarısını aşabilir (23 → 07). Başlangıç = bitiş ise sessiz saat yoktur. */
export function quietSummary(start: number, end: number, lang: 'tr' | 'en' = 'tr'): string {
  if (start === end) return lang === 'en' ? 'Not active (start and end are the same)' : 'Etkin değil (başlangıç ve bitiş aynı)'
  const hours = (end - start + 24) % 24
  return lang === 'en' ? `${hourLabel(start)} – ${hourLabel(end)} · ${hours} hours quiet` : `${hourLabel(start)} – ${hourLabel(end)} · ${hours} saat sessiz`
}
