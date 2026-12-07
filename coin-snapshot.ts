// Analist ekranındaki "Kais özeti": satırdaki verilerden tek bakışlık durum. Yalnız GÖSTERİM; emir/puan etkilemez.
import {buildContextRead, type ContextRead} from './master-trade-context.ts'
import type {DecisionDirection, MtfRow} from './masterTradeDecision'
import type {Lang} from './i18n'

export type SnapshotInput = {
  symbol: string; display: string; price: number; change: number; rsi: number; volume_ratio: number
  mtf_timeframes: {timeframe: string; direction: string; confidence: number}[]
  analystScore: number | null; analystDirection: string | null
}
export type Snapshot = {context: ContextRead; chips: {label: string; value: string; tone: 'positive' | 'negative' | 'neutral'}[]; sentence: string}

const toDirection = (value: string): DecisionDirection => /long|bull|yük/i.test(value) ? 'LONG' : /short|bear|düş/i.test(value) ? 'SHORT' : 'NEUTRAL'

export const mtfRows = (frames: SnapshotInput['mtf_timeframes']): MtfRow[] =>
  frames.map(item => ({timeframe: String(item.timeframe).toLowerCase(), trend: '', momentum: '', direction: toDirection(String(item.direction)), available: true}))

export const rsiNote = (rsi: number, lang: Lang): string => {
  if (!Number.isFinite(rsi)) return '—'
  if (rsi >= 70) return lang === 'en' ? 'stretched up' : 'yukarıda gergin'
  if (rsi <= 30) return lang === 'en' ? 'stretched down' : 'aşağıda gergin'
  return lang === 'en' ? 'balanced' : 'dengeli'
}

export const volumeNote = (ratio: number, lang: Lang): string => {
  if (!Number.isFinite(ratio)) return '—'
  if (ratio >= 1.5) return lang === 'en' ? 'above normal' : 'olağanın üstünde'
  if (ratio < 0.5) return lang === 'en' ? 'quiet' : 'sakin'
  return lang === 'en' ? 'normal' : 'olağan'
}

export function buildSnapshot(input: SnapshotInput, lang: Lang = 'tr'): Snapshot {
  const context = buildContextRead(mtfRows(input.mtf_timeframes), lang)
  const tone = (state: ContextRead['state']): 'positive' | 'negative' | 'neutral' =>
    state === 'WITH_TREND' ? (context.bigTrend === 'LONG' ? 'positive' : 'negative') : 'neutral'
  const chips: Snapshot['chips'] = [
    {label: lang === 'en' ? 'Big trend' : 'Büyük trend', value: context.title, tone: tone(context.state)},
    {label: 'RSI', value: `${Number.isFinite(input.rsi) ? Math.round(input.rsi) : '—'} · ${rsiNote(input.rsi, lang)}`, tone: 'neutral'},
    {label: lang === 'en' ? 'Volume' : 'Hacim', value: volumeNote(input.volume_ratio, lang), tone: 'neutral'},
  ]
  if (input.analystScore !== null) chips.push({label: lang === 'en' ? 'Analyst' : 'Analist', value: `${input.analystScore}/100`, tone: 'neutral'})
  const sentence = `${input.display}: ${context.text}`
  return {context, chips, sentence}
}

export const snapshotQuestion = (snapshot: Snapshot, display: string, lang: Lang = 'tr'): string => lang === 'en'
  ? `${display}: ${snapshot.context.title}. Explain this simply: what should I watch for, and what would change the picture?`
  : `${display}: ${snapshot.context.title}. Bunu sade anlat: nelere dikkat etmeliyim, durumu ne değiştirir?`
