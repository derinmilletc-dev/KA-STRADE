// Haftalık performans kartı: takip listendeki coinlerin son 7 günü. Tek resim (1080x1350). Yalnız bilgi; tavsiye değildir.
import {formatChange, formatPrice, CARD_HEIGHT, CARD_WIDTH} from './share-card.ts'
import type {Lang} from './i18n'

export type WeekCoin = {symbol: string; price: number; change: number}
export type WeekRow = {name: string; price: string; change: string; value: number; tone: 'positive' | 'negative' | 'neutral'; share: number}
export type WeekCardModel = {title: string; date: string; rows: WeekRow[]; best: WeekRow | null; worst: WeekRow | null; mood: string; disclaimer: string; brand: string}

const toneOf = (change: number): WeekRow['tone'] => !Number.isFinite(change) || change === 0 ? 'neutral' : change > 0 ? 'positive' : 'negative'

/** Haftanın genel havası: coinlerin ortalama değişimi. */
export function weekMood(coins: readonly WeekCoin[], lang: Lang = 'tr'): string {
  const en = lang === 'en'
  if (!coins.length) return ''
  const avg = coins.reduce((sum, coin) => sum + coin.change, 0) / coins.length
  const up = coins.filter(coin => coin.change > 0).length
  const lead = en ? `${up} of ${coins.length} coins rose this week.` : `Bu hafta ${coins.length} coinden ${up} tanesi yükseldi.`
  if (avg >= 5) return en ? `A strong week. ${lead}` : `Güçlü bir hafta. ${lead}`
  if (avg >= 1) return en ? `A mildly positive week. ${lead}` : `Hafif pozitif bir hafta. ${lead}`
  if (avg > -1) return en ? `A calm, almost flat week. ${lead}` : `Sakin, neredeyse yatay bir hafta. ${lead}`
  if (avg > -5) return en ? `A mildly negative week. ${lead}` : `Hafif negatif bir hafta. ${lead}`
  return en ? `A weak week. ${lead}` : `Zayıf bir hafta. ${lead}`
}

/** Karttaki tüm metni üretir. Saf: aynı girdi aynı kart. Coinler en çok yükselenden en çok düşene sıralanır. */
export function buildWeekCard(coins: readonly WeekCoin[], lang: Lang = 'tr', now: Date = new Date()): WeekCardModel {
  const en = lang === 'en'
  const sorted = [...coins].filter(coin => Number.isFinite(coin.change) && Number.isFinite(coin.price)).sort((a, b) => b.change - a.change).slice(0, 8)
  const biggest = Math.max(1, ...sorted.map(coin => Math.abs(coin.change)))
  const rows: WeekRow[] = sorted.map(coin => ({name: coin.symbol.replace(/USDT$/, ''), price: formatPrice(coin.price), change: formatChange(coin.change), value: coin.change, tone: toneOf(coin.change), share: Math.min(1, Math.abs(coin.change) / biggest)}))
  return {
    title: en ? 'My week' : 'Haftam', date: now.toISOString().slice(0, 10), rows,
    best: rows.length > 1 && rows[0].value > 0 ? rows[0] : null, worst: rows.length > 1 && rows[rows.length - 1].value < 0 ? rows[rows.length - 1] : null,
    mood: weekMood(sorted, lang),
    disclaimer: en ? 'For information only. Not investment advice.' : 'Yalnız bilgi amaçlıdır. Yatırım tavsiyesi değildir.', brand: 'kaistrade.com',
  }
}

export const weekCardFileName = (date: string): string => `kaistrade-hafta-${date}.png`
const COLORS = {positive: '#3ee8a4', negative: '#ff6b73', neutral: '#9fb4b8'} as const

export function drawWeekCard(canvas: HTMLCanvasElement, model: WeekCardModel): void {
  canvas.width = CARD_WIDTH; canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const font = (size: number, weight = 500) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`
  const background = ctx.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT)
  background.addColorStop(0, '#071a20'); background.addColorStop(1, '#0b1114')
  ctx.fillStyle = background; ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  const glow = ctx.createRadialGradient(CARD_WIDTH * 0.8, 120, 10, CARD_WIDTH * 0.8, 120, 560)
  glow.addColorStop(0, 'rgba(35,203,189,.30)'); glow.addColorStop(1, 'rgba(35,203,189,0)')
  ctx.fillStyle = glow; ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#23cbbd'; ctx.font = font(34, 700); ctx.fillText('kaistrade', 80, 120)
  ctx.fillStyle = '#9fb4b8'; ctx.font = font(30); ctx.textAlign = 'right'; ctx.fillText(model.date, CARD_WIDTH - 80, 120); ctx.textAlign = 'left'
  ctx.fillStyle = '#ffffff'; ctx.font = font(120, 800); ctx.fillText(model.title, 80, 270)
  const rowHeight = model.rows.length > 6 ? 104 : 120
  model.rows.forEach((row, index) => {
    const y = 330 + index * (rowHeight + 10)
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(80, y, CARD_WIDTH - 160, rowHeight, 24); ctx.fill()
    const barWidth = Math.max(10, (CARD_WIDTH - 160) * 0.3 * row.share)
    ctx.fillStyle = COLORS[row.tone]; ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.roundRect(100, y + rowHeight - 26, barWidth, 10, 5); ctx.fill(); ctx.globalAlpha = 1
    ctx.fillStyle = '#ffffff'; ctx.font = font(48, 800); ctx.fillText(row.name, 108, y + 56)
    ctx.fillStyle = '#9fb4b8'; ctx.font = font(26); ctx.fillText(row.price, 360, y + 56)
    ctx.textAlign = 'right'; ctx.fillStyle = COLORS[row.tone]; ctx.font = font(50, 800); ctx.fillText(row.change, CARD_WIDTH - 110, y + 60); ctx.textAlign = 'left'
  })
  ctx.fillStyle = '#e8f4f5'; ctx.font = font(38, 500)
  const words = model.mood.split(' '); let line = ''; let y = 1196
  for (const word of words) { if (line && (line + ' ' + word).length > 40) { ctx.fillText(line, 80, y); y += 52; line = word } else line = line ? `${line} ${word}` : word }
  ctx.fillText(line, 80, y)
  ctx.fillStyle = '#7f979b'; ctx.font = font(26); ctx.fillText(model.disclaimer, 80, 1310)
  ctx.textAlign = 'right'; ctx.fillStyle = '#23cbbd'; ctx.fillText(model.brand, CARD_WIDTH - 80, 1310); ctx.textAlign = 'left'
}

export async function shareWeekCard(model: WeekCardModel): Promise<'shared' | 'downloaded' | 'cancelled' | 'failed'> {
  try {
    const canvas = document.createElement('canvas')
    drawWeekCard(canvas, model)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return 'failed'
    const name = weekCardFileName(model.date)
    const file = new File([blob], name, {type: 'image/png'})
    const nav = navigator as Navigator & {canShare?: (data: ShareData) => boolean}
    if (nav.share && nav.canShare?.({files: [file]})) {
      try { await nav.share({files: [file], title: `${model.title} · kaistrade`}); return 'shared' }
      catch (error) { if ((error as {name?: string}).name === 'AbortError') return 'cancelled' }
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    return 'downloaded'
  } catch { return 'failed' }
}

export async function fetchWeekCard(symbols: readonly string[], signal?: AbortSignal): Promise<WeekCoin[] | 'denied' | null> {
  if (!symbols.length) return []
  try {
    const response = await fetch(`/api/v22/week-card?symbols=${encodeURIComponent(symbols.join(','))}`, {credentials: 'include', signal})
    if (response.status === 401 || response.status === 403) return 'denied'
    if (!response.ok) return null
    const body = await response.json() as {items?: unknown}
    return (Array.isArray(body.items) ? body.items : []).filter((item): item is WeekCoin => !!item && typeof (item as WeekCoin).symbol === 'string' && Number.isFinite((item as WeekCoin).price) && Number.isFinite((item as WeekCoin).change))
  } catch { return null }
}
