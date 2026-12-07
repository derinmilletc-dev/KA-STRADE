// Coin karşılaştırma: 2-3 coini aynı satırlarda yan yana koyar; her satırda en iyi değeri işaretler (yalnız "daha yüksek iyidir" olan satırlarda).
import {buildSnapshot, type SnapshotInput} from './coin-snapshot.ts'
import type {Lang} from './i18n'

export const COMPARE_MAX = 3
export type CompareInput = SnapshotInput & {score?: number | null; rr?: number | null}
export type CompareRow = {key: string; label: string; values: string[]; best: number | null}

const pct = (value: number) => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : '—'
const num = (value: number | null | undefined, digits = 0) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'
const priceText = (value: number) => !Number.isFinite(value) || value <= 0 ? '—' : value.toLocaleString('en-US', {maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 6})

const argmax = (values: (number | null | undefined)[]): number | null => {
  let best: number | null = null
  values.forEach((value, index) => { if (typeof value === 'number' && Number.isFinite(value) && (best === null || value > (values[best] as number))) best = index })
  const numeric = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  return numeric.length >= 2 && new Set(numeric).size > 1 ? best : null    // hepsi eşitse ya da tek veri varsa kimseyi öne çıkarma
}

export function pickCompare(selected: string[], symbol: string): string[] {
  const unique = [...new Set(selected)]
  if (unique.includes(symbol)) return unique.slice(0, COMPARE_MAX)
  return [...unique.slice(0, COMPARE_MAX - 1), symbol]
}

export function toggleCompare(current: string[], symbol: string): string[] {
  if (current.includes(symbol)) return current.filter(item => item !== symbol)
  return current.length >= COMPARE_MAX ? [...current.slice(1), symbol] : [...current, symbol]
}

export function buildCompare(inputs: CompareInput[], lang: Lang = 'tr'): CompareRow[] {
  const snaps = inputs.map(input => buildSnapshot(input, lang))
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  return [
    {key: 'price', label: L('Fiyat', 'Price'), values: inputs.map(i => priceText(i.price)), best: null},
    {key: 'change', label: L('24 saat', '24h'), values: inputs.map(i => pct(i.change)), best: argmax(inputs.map(i => i.change))},
    {key: 'trend', label: L('Büyük trend', 'Big trend'), values: snaps.map(s => s.context.title), best: null},
    {key: 'rsi', label: 'RSI', values: inputs.map(i => num(i.rsi)), best: null},
    {key: 'volume', label: L('Hacim', 'Volume'), values: inputs.map(i => Number.isFinite(i.volume_ratio) ? `${i.volume_ratio.toFixed(1)}x` : '—'), best: argmax(inputs.map(i => i.volume_ratio))},
    {key: 'analyst', label: L('Analist puanı', 'Analyst score'), values: inputs.map(i => i.analystScore === null ? '—' : `${i.analystScore}/100`), best: argmax(inputs.map(i => i.analystScore))},
    {key: 'score', label: L('Teknik skor', 'Technical score'), values: inputs.map(i => num(i.score)), best: argmax(inputs.map(i => i.score))},
    {key: 'rr', label: L('Risk / ödül', 'Risk / reward'), values: inputs.map(i => num(i.rr, 2)), best: argmax(inputs.map(i => i.rr))},
  ]
}
