// Paylaşılabilir analiz kartı: coin özetinden tek resim (1080x1350, Instagram dikey). Yalnız bilgi; işlem tavsiyesi değildir.
import {buildSnapshot, type SnapshotInput} from './coin-snapshot.ts'
import type {Lang} from './i18n'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

export type CardModel = {
  title: string; sub: string; price: string; change: string; tone: 'positive' | 'negative' | 'neutral'
  sentence: string; chips: {label: string; value: string}[]; disclaimer: string; brand: string; date: string
}

export function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '—'
  const digits = price >= 1000 ? 2 : price >= 1 ? 4 : 6
  return price.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: digits})
}

export function formatChange(change: number): string {
  if (!Number.isFinite(change)) return '—'
  return `${change > 0 ? '+' : ''}${change.toFixed(2)}%`
}

/** Karttaki tüm metni üretir. Saf: aynı girdi aynı kart. */
export function buildCardModel(input: SnapshotInput, lang: Lang = 'tr', now: Date = new Date()): CardModel {
  const snapshot = buildSnapshot(input, lang)
  return {
    title: input.display,
    sub: lang === 'en' ? 'Kais summary' : 'Kais özeti',
    price: formatPrice(input.price),
    change: formatChange(input.change),
    tone: !Number.isFinite(input.change) || input.change === 0 ? 'neutral' : input.change > 0 ? 'positive' : 'negative',
    sentence: snapshot.context.text,
    chips: snapshot.chips.map(chip => ({label: chip.label, value: chip.value})),
    disclaimer: lang === 'en' ? 'For information only. Not investment advice.' : 'Yalnız bilgi amaçlıdır. Yatırım tavsiyesi değildir.',
    brand: 'kaistrade.com',
    date: now.toISOString().slice(0, 10),
  }
}

/** Uzun cümleyi kartta okunur satırlara böler (kelime kırmaz). */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + word).length > maxChars) { lines.push(line); line = word } else line = line ? `${line} ${word}` : word
  }
  if (line) lines.push(line)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  kept[maxLines - 1] = kept[maxLines - 1].replace(/[\s.,;:]+$/, '') + '…'
  return kept
}

export const cardFileName = (display: string, date: string): string => `kaistrade-${display.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'analiz'}-${date}.png`

const COLORS = {positive: '#3ee8a4', negative: '#ff6b73', neutral: '#9fb4b8'} as const

/** Kartı tuvale çizer (tarayıcıda). */
export function drawCard(canvas: HTMLCanvasElement, model: CardModel): void {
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
  ctx.fillStyle = '#9fb4b8'; ctx.font = font(36, 600); ctx.fillText(model.sub.toUpperCase(), 80, 250)
  ctx.fillStyle = '#ffffff'; ctx.font = font(150, 800); ctx.fillText(model.title, 80, 400)
  ctx.font = font(84, 700); ctx.fillText(model.price, 80, 530)
  ctx.fillStyle = COLORS[model.tone]; ctx.font = font(52, 700); ctx.fillText(model.change, 80, 610)
  ctx.fillStyle = '#e8f4f5'; ctx.font = font(44, 500)
  wrapText(model.sentence, 34, 5).forEach((line, index) => ctx.fillText(line, 80, 720 + index * 66))
  const top = 1000
  model.chips.slice(0, 4).forEach((chip, index) => {
    const x = 80 + (index % 2) * 450, y = top + Math.floor(index / 2) * 130
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(x, y, 420, 110, 22); ctx.fill()
    ctx.fillStyle = '#9fb4b8'; ctx.font = font(26); ctx.fillText(chip.label, x + 24, y + 38)
    ctx.fillStyle = '#ffffff'; ctx.font = font(34, 650); ctx.fillText(wrapText(chip.value, 22, 1)[0] ?? '', x + 24, y + 84)
  })
  ctx.fillStyle = '#7f979b'; ctx.font = font(26); ctx.fillText(model.disclaimer, 80, 1290)
  ctx.textAlign = 'right'; ctx.fillStyle = '#23cbbd'; ctx.fillText(model.brand, CARD_WIDTH - 80, 1290); ctx.textAlign = 'left'
}

/** Kartı PNG'ye çevirir; paylaşım menüsü varsa onu açar, yoksa indirir. Sonuç: 'shared' | 'downloaded' | 'cancelled' | 'failed'. */
export async function shareCard(model: CardModel): Promise<'shared' | 'downloaded' | 'cancelled' | 'failed'> {
  try {
    const canvas = document.createElement('canvas')
    drawCard(canvas, model)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return 'failed'
    const name = cardFileName(model.title, model.date)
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
