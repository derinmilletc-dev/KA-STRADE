// Grafik ayarlarının (gösterge, ızgara, grafik türü…) hesapla eşitlenmesi. Kural: son yazan kazanır (damga, ms).
// Sunucu yoksa yerel kayıt çalışmaya devam eder; hata ekranı çıkmaz.
import {isGuest} from './guest-mode.ts'

export type PrefsRecord = {prefs: Record<string, unknown>; updatedAt: number}

const STAMP_KEY = 'kaistrade-chart-prefs-stamp'
const BASE = '/api/v22/studio/prefs'

export function readPrefsStamp(): number {
  try { const value = Number(localStorage.getItem(STAMP_KEY)); return Number.isFinite(value) && value > 0 ? value : 0 } catch { return 0 }
}
export function writePrefsStamp(stamp: number) {
  try { localStorage.setItem(STAMP_KEY, String(stamp)) } catch { /* yerel kayıt kapalı olabilir */ }
}

/** Hangi taraf kazanır: `adopt` uzaktaki ayarı alır, `push` yerel olanı sunucuya yollar. Yerelde hiç değişiklik yoksa (damga 0) uzak kazanır. */
export function mergePrefs(localStamp: number, remote: PrefsRecord | null): 'adopt' | 'push' | 'same' {
  if (remote === null) return localStamp > 0 ? 'push' : 'same'
  if (remote.updatedAt > localStamp) return 'adopt'
  if (localStamp > remote.updatedAt) return 'push'
  return 'same'
}

export function parsePrefsRemote(value: unknown): PrefsRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as {prefs?: unknown; updated_at?: unknown}
  if (typeof raw.updated_at !== 'number' || !Number.isFinite(raw.updated_at)) return null
  if (typeof raw.prefs !== 'object' || raw.prefs === null || Array.isArray(raw.prefs)) return null
  return {prefs: raw.prefs as Record<string, unknown>, updatedAt: raw.updated_at}
}

export async function fetchPrefsRemote(): Promise<PrefsRecord | null | 'unavailable' | 'denied'> {
  if (isGuest()) return 'denied'
  try {
    const response = await fetch(BASE, {credentials: 'include'})
    if (response.status === 404) return null
    if (response.status === 401 || response.status === 403) return 'denied'
    if (!response.ok) return 'unavailable'
    return parsePrefsRemote(await response.json()) ?? 'unavailable'
  } catch { return 'unavailable' }
}

export async function pushPrefsRemote(record: PrefsRecord, keepalive = false): Promise<boolean> {
  if (isGuest()) return false
  try {
    const response = await fetch(BASE, {
      method: 'PUT', credentials: 'include', keepalive, headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({prefs: record.prefs, updated_at: record.updatedAt}),
    })
    return response.ok
  } catch { return false }
}
