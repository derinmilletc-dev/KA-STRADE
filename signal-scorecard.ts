// Sinyal karnesi: bir coinin geçmiş sinyallerinin ne kadarı hedefe ulaştı, ne kadarı stopa takıldı. Dürüst ve sade; tahmin değildir.
import type {Lang} from './i18n'

export type PerformanceInput = {available: boolean; total_signals?: number; tp1_hit_rate?: number; tp2_hit_rate?: number; stop_rate?: number; average_risk_reward?: number}
export type Scorecard =
  | {state: 'none'; total: number; text: string}
  | {state: 'thin' | 'ok'; total: number; hit: number; stop: number; other: number; best: number; reward: number | null; text: string; note: string}

export const THIN_BELOW = 20   // bundan az sinyalle yüzde vermek yanıltıcı olur: "az veri" uyarısı gösterilir

const clamp = (value: unknown): number => { const number = Number(value); return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : 0 }

export function buildScorecard(perf: PerformanceInput | null | undefined, lang: Lang = 'tr'): Scorecard {
  const total = Math.max(0, Math.round(Number(perf?.total_signals) || 0))
  if (!perf?.available || total < 5) return {state: 'none', total, text: lang === 'en' ? 'Not enough past signals for this coin yet.' : 'Bu coin için henüz yeterli geçmiş sinyal yok.'}
  const hit = clamp(perf.tp1_hit_rate), stop = clamp(perf.stop_rate), best = Math.min(hit, clamp(perf.tp2_hit_rate) || 0)
  const other = Math.max(0, Math.round((100 - hit - stop) * 10) / 10)
  const per10 = (value: number) => Math.round(value / 10)
  const state = total < THIN_BELOW ? 'thin' : 'ok'
  const text = lang === 'en'
    ? `Out of every 10 past signals, about ${per10(hit)} reached the first target and about ${per10(stop)} hit the stop.`
    : `Geçmiş her 10 sinyalden yaklaşık ${per10(hit)}'i ilk hedefe ulaştı, yaklaşık ${per10(stop)}'u stopa takıldı.`
  const note = state === 'thin'
    ? (lang === 'en' ? `Only ${total} signals so far: treat these numbers as a rough hint.` : `Şimdilik yalnız ${total} sinyal var: bu oranları kaba bir ipucu say.`)
    : (lang === 'en' ? 'Past results do not guarantee the future.' : 'Geçmiş sonuç geleceği garanti etmez.')
  const reward = Number.isFinite(Number(perf.average_risk_reward)) ? Number(perf.average_risk_reward) : null
  return {state, total, hit, stop, other, best, reward, text, note}
}
