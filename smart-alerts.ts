import {isGuest} from './guest-mode.ts'
// Akıllı alarm (RSI / hacim): sunucu mumları izler, koşul olunca telefona bildirim gönderir. Emir göndermez.
export type SmartKind = 'rsi_above' | 'rsi_below' | 'volume_spike'
export type SmartFrame = '15m' | '1h' | '4h'
export type SmartAlert = {id: number; symbol: string; kind: SmartKind; timeframe: SmartFrame; threshold: string; value?: string}
type Lang = 'tr' | 'en'

export const SMART_KINDS: SmartKind[] = ['rsi_above', 'rsi_below', 'volume_spike']
export const SMART_FRAMES: SmartFrame[] = ['15m', '1h', '4h']
export const PRESETS: Record<SmartKind, number[]> = {rsi_above: [70, 75, 80], rsi_below: [30, 25, 20], volume_spike: [2, 3, 5]}
const BASE = '/api/v22/indicator-alerts'

export function kindLabel(kind: SmartKind, lang: Lang): string {
  const labels: Record<SmartKind, [string, string]> = {
    rsi_above: ['RSI yukarı', 'RSI above'], rsi_below: ['RSI aşağı', 'RSI below'], volume_spike: ['Hacim fırlasın', 'Volume spike']}
  return labels[kind][lang === 'en' ? 1 : 0]
}

export function frameLabel(frame: SmartFrame, lang: Lang): string {
  return ({'15m': ['15 dk', '15m'], '1h': ['1 saat', '1h'], '4h': ['4 saat', '4h']} as const)[frame][lang === 'en' ? 1 : 0]
}

/** Girilen değer bu alarm türü için geçerli mi (sunucuyla aynı sınırlar). */
export function thresholdValid(kind: SmartKind, text: string): boolean {
  const value = Number(String(text).trim().replace(',', '.'))
  if (!Number.isFinite(value) || String(text).trim() === '') return false
  return kind === 'volume_spike' ? value >= 1.5 && value <= 20 : value >= 1 && value <= 99
}

/** Tek satırlık sade anlatım: "BTC · 1 saat · RSI 70'in üstüne çıkınca". */
export function describeAlert(alert: Pick<SmartAlert, 'symbol' | 'kind' | 'timeframe' | 'threshold'>, lang: Lang): string {
  const name = alert.symbol.replace(/USDT$/, '')
  const frame = frameLabel(alert.timeframe, lang)
  const value = Number(alert.threshold)
  const shown = Number.isFinite(value) ? String(value) : alert.threshold
  if (alert.kind === 'volume_spike') return lang === 'en' ? `${name} · ${frame} · volume reaches ${shown}x normal` : `${name} · ${frame} · hacim normalin ${shown} katına çıkınca`
  if (alert.kind === 'rsi_above') return lang === 'en' ? `${name} · ${frame} · RSI rises above ${shown}` : `${name} · ${frame} · RSI ${shown} üstüne çıkınca`
  return lang === 'en' ? `${name} · ${frame} · RSI falls below ${shown}` : `${name} · ${frame} · RSI ${shown} altına inince`
}

/** Seçilen türün ne anlama geldiğini tek cümleyle açıklar. */
export function kindHelp(kind: SmartKind, lang: Lang): string {
  const help: Record<SmartKind, [string, string]> = {
    rsi_above: ['RSI, fiyatın ne kadar hızlı yükseldiğini gösterir. 70 üstü genelde "fazla ısındı" demektir.', 'RSI shows how fast price rose. Above 70 usually means "heated up".'],
    rsi_below: ['RSI, fiyatın ne kadar hızlı düştüğünü gösterir. 30 altı genelde "fazla satıldı" demektir.', 'RSI shows how fast price fell. Below 30 usually means "oversold".'],
    volume_spike: ['Son mumun hacmi, öncekilerin ortalamasının kaç katına çıktı? Büyük hareketlerden önce sık görülür.', 'How many times the last candle volume exceeds the recent average. Often seen before big moves.']}
  return help[kind][lang === 'en' ? 1 : 0]
}

async function call(path: string, init?: RequestInit): Promise<Response | null> {
  if (isGuest()) return null
  try { return await fetch(`${BASE}${path}`, {credentials: 'include', ...init}) } catch { return null }
}

export async function fetchSmart(): Promise<{alerts: SmartAlert[]; fired: SmartAlert[]; max: number} | 'denied' | null> {
  if (isGuest()) return 'denied'
  const response = await call('/alerts')
  if (!response) return null
  if (response.status === 401 || response.status === 403) return 'denied'
  if (!response.ok) return null
  try {
    const body = await response.json() as {alerts?: SmartAlert[]; fired?: SmartAlert[]; max?: number}
    return {alerts: Array.isArray(body.alerts) ? body.alerts : [], fired: Array.isArray(body.fired) ? body.fired : [], max: typeof body.max === 'number' ? body.max : 10}
  } catch { return null }
}

export async function createSmart(input: {symbol: string; kind: SmartKind; timeframe: SmartFrame; threshold: string}): Promise<{ok: true; current: number | null} | {ok: false; message: string}> {
  const response = await call('/alerts', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(input)})
  if (!response) return {ok: false, message: ''}
  let body: {detail?: unknown; current?: unknown} = {}
  try { body = await response.json() } catch { /* gövde yok */ }
  if (response.ok) return {ok: true, current: typeof body.current === 'number' ? body.current : null}
  return {ok: false, message: typeof body.detail === 'string' ? body.detail : ''}
}

export async function deleteSmart(id: number): Promise<void> { await call(`/alerts/${id}`, {method: 'DELETE'}) }
export async function ackSmart(): Promise<void> { await call('/alerts/ack', {method: 'POST'}) }
