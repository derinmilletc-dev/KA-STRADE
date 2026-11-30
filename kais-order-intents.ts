// Kais ajanı — aşama 2: sesli/yazılı komuttan Demo emir TASLAĞI çıkarır. Taslak hiçbir yere gönderilmez;
// eksik alanları kullanıcı kartta kendisi doldurur (Kais SL/TP uydurmaz).
import {foldCommand} from './kais-text.ts'

export type OrderDraft = {symbol: string; direction: 'LONG' | 'SHORT' | ''; margin: string; leverage: string; stop: string; tp1: string; tp2: string; tp3: string}

const COINS = ['btc', 'eth', 'sol', 'bnb', 'xrp', 'doge', 'ada', 'avax', 'link', 'dot', 'ltc', 'trx', 'sui', 'arb', 'op', 'near', 'atom', 'inj', 'apt']
const NAMES: Record<string, string> = {bitcoin: 'btc', ethereum: 'eth', solana: 'sol', ripple: 'xrp', dogecoin: 'doge', cardano: 'ada', avalanche: 'avax', chainlink: 'link', litecoin: 'ltc'}

const number = (text: string, pattern: RegExp) => { const hit = text.match(pattern); return hit ? hit[1] : '' }

/** "BTC long 100 usdt demo emir hazırla stop 60000 tp1 63000" → taslak. Emir niyeti yoksa null. */
export function parseOrderDraft(message: string): OrderDraft | null {
  const text = foldCommand(message).replace(/\b(bitcoin|ethereum|solana|ripple|dogecoin|cardano|avalanche|chainlink|litecoin)\b/g, name => NAMES[name])
  if (text.split(' ').length > 30) return null
  // İngilizce soru, iptal/gösterme isteği ve olumsuz cümle taslak açmaz ("cancel the open order", "show my open order").
  if (/^\s*(?:(?:hey|hi)\s+)?(?:kais\W+)?(?:how|why|what|when|which|where|explain|did|do you|is|are|was|were|has|have|show|list|check|cancel|close|delete|remove)\b|\b(?:do not|don't|dont|never)\s+(?:\w+\s+)?(?:place|create|open|send|submit|prepare|make|draft|set)\b|\b(?:cancel|close|delete|remove)\s+(?:\w+\s+){0,3}orders?\b/.test(text)) return null
  const wantsOrder = (/\b(emir|emri|order|siparis)\b/.test(text) || /\b(?:trade|position) draft\b|\bdraft (?:a |an )?(?:\w+ ){0,3}(?:trade|position)\b/.test(text)) && /\b(hazirla|hazir et|ver|gir|ac|olustur|gonder|prepare|place|create|open|draft|make|set up|send|submit)\b/.test(text)
  if (!wantsOrder) return null
  const symbolHit = text.match(/\b([a-z]{2,6})\s?(?:\/)?usdt\b/)?.[1]
  const coin = symbolHit && symbolHit.length >= 2 ? symbolHit : COINS.find(name => new RegExp(`\\b${name}\\b`).test(text)) ?? ''
  // İngilizce "take profit" Türkçe "al" ile karışmaz; "buy/sell" de yön sayılır. İki yön birden geçerse boş bırakılır.
  const wantsLong = /\b(long|alis|al|buy)\b/.test(text), wantsShort = /\b(short|satis|sat|sell)\b/.test(text)
  const direction = wantsLong === wantsShort ? '' : wantsLong ? 'LONG' : 'SHORT'
  const gap = String.raw`\s*(?:price\s*)?(?:at\s*|of\s*|is\s*|=\s*|:\s*)?(\d+(?:\.\d+)?)`
  return {
    symbol: coin ? `${coin.toUpperCase()}USDT` : '', direction,
    margin: number(text, /\b(?:margin|marjin|teminat)\s*(?:of\s*|at\s*|is\s*|=\s*|:\s*)?(\d+(?:\.\d+)?)(?!\d|\.\d|\s*(?:x\b|kat\b|times\b))/) || number(text, /(\d+(?:\.\d+)?)\s*(?:usdt|dolar|\$)/),
    leverage: number(text, /(\d+)\s*x\b/) || number(text, /(?:kaldirac|\bleverage)\s*(?:of\s*|at\s*|is\s*|=\s*|:\s*)?(\d+)/) || '1',
    stop: number(text, new RegExp(String.raw`\b(?:stop(?:[\s-]?loss)?|sl|zarar)\w*` + gap)), tp1: number(text, new RegExp(String.raw`\b(?:tp|take[\s-]?profit|target)\s?1\b` + gap)),
    tp2: number(text, new RegExp(String.raw`\b(?:tp|take[\s-]?profit|target)\s?2\b` + gap)), tp3: number(text, new RegExp(String.raw`\b(?:tp|take[\s-]?profit|target)\s?3\b` + gap)),
  }
}

export type OrderBody = {symbol: string; direction: 'LONG' | 'SHORT'; order_type: 'MARKET'; margin_usdt: number; leverage: number; stop_loss: number; tp1: number; tp2: number; tp3: number}

/** Eksik/geçersiz alan varsa Türkçe açıklama, yoksa gövde. Sunucu yine kendi doğrulamasını yapar. */
export function buildOrderBody(draft: OrderDraft): {body: OrderBody; error?: undefined} | {body?: undefined; error: string} {
  const n = (value: string) => Number(value.replace(',', '.'))
  if (!/^[A-Z]{2,12}USDT$/.test(draft.symbol.trim().toUpperCase())) return {error: 'Parite gir (ör. BTCUSDT).'}
  if (!draft.direction) return {error: 'Yön seç: Long veya Short.'}
  const margin = n(draft.margin), leverage = n(draft.leverage), stop = n(draft.stop), tp1 = n(draft.tp1), tp2 = n(draft.tp2), tp3 = n(draft.tp3)
  if (!(margin >= 5 && margin <= 100)) return {error: 'Marjin 5–100 USDT arasında olmalı.'}
  if (!Number.isInteger(leverage) || leverage < 1) return {error: 'Kaldıraç 1 veya daha büyük bir tam sayı olmalı.'}
  if (![stop, tp1, tp2, tp3].every(value => Number.isFinite(value) && value > 0)) return {error: 'Stop ve TP1–TP3 fiyatlarını gir; Kais bunları uydurmaz.'}
  return {body: {symbol: draft.symbol.trim().toUpperCase(), direction: draft.direction, order_type: 'MARKET', margin_usdt: margin, leverage, stop_loss: stop, tp1, tp2, tp3}}
}
