// Günlük piyasa kartı: BTC, ETH, günün en çok yükselen/düşen coini. Tek resim (1080x1350). Yalnız bilgi; tavsiye değildir.
import {formatChange, formatPrice, CARD_HEIGHT, CARD_WIDTH} from './share-card.ts'
import type {Lang} from './i18n'

export type CardCoin = {symbol: string; price: number; change: number}
export type MarketCardData = {btc: CardCoin; eth: CardCoin; riser: CardCoin | null; faller: CardCoin | null}
export type MarketCardRow = {label: string; name: string; price: string; change: string; tone: 'positive' | 'negative' | 'neutral'}
export type MarketCardModel = {title: string; date: string; rows: MarketCardRow[]; mood: string; disclaimer: string; brand: string}

const coinName = (symbol: string): string => symbol.replace(/USDT$/, '')
const toneOf = (change: number): MarketCardRow['tone'] => !Number.isFinite(change) || change === 0 ? 'neutral' : change > 0 ? 'positive' : 'negative'

/** Genel hava: BTC ve ETH'ye bakarak tek cümle. */
export function moodSentence(data: MarketCardData, lang: Lang = 'tr'): string {
  const avg = (data.btc.change + data.eth.change) / 2
  const en = lang === 'en'
  if (avg >= 3) return en ? 'A strong day: the big coins are rising clearly.' : 'Güçlü bir gün: büyük coinler belirgin yükseliyor.'
  if (avg >= 0.5) return en ? 'A mild positive day for the big coins.' : 'Büyük coinler için hafif pozitif bir gün.'
  if (avg > -0.5) return en ? 'A calm day: the big coins are almost flat.' : 'Sakin bir gün: büyük coinler neredeyse yatay.'
  if (avg > -3) return en ? 'A mild negative day for the big coins.' : 'Büyük coinler için hafif negatif bir gün.'
  return en ? 'A weak day: the big coins are falling clearly.' : 'Zayıf bir gün: büyük coinler belirgin düşüyor.'
}

/** Karttaki tüm metni üretir. Saf: aynı girdi aynı kart. */
export function buildMarketCard(data: MarketCardData, lang: Lang = 'tr', now: Date = new Date()): MarketCardModel {
  const en = lang === 'en'
  const make = (label: string, coin: CardCoin): MarketCardRow => ({label, name: coinName(coin.symbol), price: formatPrice(coin.price), change: formatChange(coin.change), tone: toneOf(coin.change)})
  const rows = [make('Bitcoin', data.btc), make('Ethereum', data.eth)]
  if (data.riser) rows.push(make(en ? 'Top riser' : 'Günün yükseleni', data.riser))
  if (data.faller) rows.push(make(en ? 'Top faller' : 'Günün düşeni', data.faller))
  return {
    title: en ? 'Market today' : 'Bugün piyasa', date: now.toISOString().slice(0, 10), rows, mood: moodSentence(data, en ? 'en' : 'tr'),
    disclaimer: en ? 'For information only. Not investment advice.' : 'Yalnız bilgi amaçlıdır. Yatırım tavsiyesi değildir.', brand: 'kaistrade.com',
  }
}

export const marketCardFileName = (date: string): string => `kaistrade-piyasa-${date}.png`
const COLORS = {positive: '#3ee8a4', negative: '#ff6b73', neutral: '#9fb4b8'} as const

export function drawMarketCard(canvas: HTMLCanvasElement, model: MarketCardModel): void {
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
  ctx.fillStyle = '#ffffff'; ctx.font = font(110, 800); ctx.fillText(model.title, 80, 270)
  model.rows.slice(0, 4).forEach((row, index) => {
    const y = 330 + index * 210
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(80, y, CARD_WIDTH - 160, 180, 28); ctx.fill()
    ctx.fillStyle = COLORS[row.tone]; ctx.beginPath(); ctx.roundRect(80, y, 12, 180, 6); ctx.fill()
    ctx.fillStyle = '#9fb4b8'; ctx.font = font(28, 600); ctx.fillText(row.label.toUpperCase(), 124, y + 54)
    ctx.fillStyle = '#ffffff'; ctx.font = font(64, 800); ctx.fillText(row.name, 124, y + 130)
    ctx.textAlign = 'right'; ctx.fillStyle = COLORS[row.tone]; ctx.font = font(60, 800); ctx.fillText(row.change, CARD_WIDTH - 124, y + 90)
    ctx.fillStyle = '#c7d6d9'; ctx.font = font(32, 500); ctx.fillText(row.price, CARD_WIDTH - 124, y + 138); ctx.textAlign = 'left'
  })
  ctx.fillStyle = '#e8f4f5'; ctx.font = font(40, 500)
  const words = model.mood.split(' '); let line = ''; let y = 1196
  for (const word of words) { if (line && (line + ' ' + word).length > 38) { ctx.fillText(line, 80, y); y += 54; line = word } else line = line ? `${line} ${word}` : word }
  ctx.fillText(line, 80, y)
  ctx.fillStyle = '#7f979b'; ctx.font = font(26); ctx.fillText(model.disclaimer, 80, 1310)
  ctx.textAlign = 'right'; ctx.fillStyle = '#23cbbd'; ctx.fillText(model.brand, CARD_WIDTH - 80, 1310); ctx.textAlign = 'left'
}

export async function shareMarketCard(model: MarketCardModel): Promise<'shared' | 'downloaded' | 'cancelled' | 'failed'> {
  try {
    const canvas = document.createElement('canvas')
    drawMarketCard(canvas, model)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return 'failed'
    const name = marketCardFileName(model.date)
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

export async function fetchMarketCard(signal?: AbortSignal): Promise<MarketCardData | 'denied' | null> {
  try {
    const response = await fetch('/api/v22/market-card', {credentials: 'include', signal})
    if (response.status === 401 || response.status === 403) return 'denied'
    if (!response.ok) return null
    const body = await response.json() as Record<string, unknown>
    const coin = (value: unknown): CardCoin | null => {
      const c = value as CardCoin | null
      return c && typeof c.symbol === 'string' && Number.isFinite(c.price) && Number.isFinite(c.change) ? c : null
    }
    const btc = coin(body.btc), eth = coin(body.eth)
    return btc && eth ? {btc, eth, riser: coin(body.riser), faller: coin(body.faller)} : null
  } catch { return null }
}
