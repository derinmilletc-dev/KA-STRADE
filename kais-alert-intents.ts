// Kais ajanı — fiyat alarmı. Yalnızca site açıkken çalışır; emir vermez, veri uydurmaz (fiyat Binance herkese açık uç noktasından).
import {foldCommand, hasAmbiguousThousands} from './kais-text.ts'

export type PriceAlert = {id: string; symbol: string; level: number; side: 'above' | 'below'; tag?: 'target' | 'stop'; pairId?: string}

const COINS = ['btc', 'eth', 'sol', 'bnb', 'xrp', 'doge', 'ada', 'avax', 'link', 'dot', 'ltc', 'trx', 'sui', 'arb', 'op', 'near', 'atom', 'inj', 'apt']
const NAMES: Record<string, string> = {bitcoin: 'btc', ethereum: 'eth', solana: 'sol', ripple: 'xrp', dogecoin: 'doge', cardano: 'ada', avalanche: 'avax', chainlink: 'link', litecoin: 'ltc'}

/** "BTC 90 bini geçerse haber ver" / "ETH 3000 altına inerse uyar" → alarm. Emin değilse null. */
export function parseAlert(message: string): Omit<PriceAlert, 'id'> | null {
  if (hasAmbiguousThousands(message)) return null  // "3.500" binlik mi ondalık mı belli değil: yanlış seviyeye alarm kurulmaz
  const text = foldCommand(message).replace(/\b(bitcoin|ethereum|solana|ripple|dogecoin|cardano|avalanche|chainlink|litecoin)\b/g, name => NAMES[name])
  if (text.split(' ').length > 14 || !/\b(haber ver|uyar|bildir|alarm|alert|notify|inform me|tell me|let me know|ping me)/.test(text)) return null
  const coin = COINS.find(name => new RegExp(`\\b${name}\\b`).test(text)); if (!coin) return null
  const amount = /(\d+(?:\.\d+)?)\s*(bin(?:i|e|in|den|lik)?\b|k\b|milyon(?:u|a|un|dan|luk)?\b|thousand\b|grand\b|million\b)?/
  const hit = text.match(new RegExp(amount, 'g'))?.map(part => part.match(amount)!).find(m => Number(m[1]) > 0)
  if (!hit) return null
  const unit = hit[2] ?? ''
  const level = Number(hit[1]) * (/^(bin|k$|thousand|grand)/.test(unit) ? 1000 : /^(milyon|million)/.test(unit) ? 1e6 : 1)
  // "in" yalnız Türkçe "iner/inince/indiğinde" biçimlerinde aşağı demektir; İngilizce "in" yön değildir.
  const below = /\b(alt|dus|in(?:er|ince|di|meye)|asagi|below|under|drops?\b|dropping|falls?\b|falling|dips?\b|goes down|less than|lower than)/.test(text)
  const above = /\b(ust|gec|asar|yuksel|cik|above|over\b|exceeds?|cross(?:es)? above|rises?\b|rising|goes up|climbs?|greater than|higher than|more than)/.test(text)
  if (!level || (below === above)) return null
  return {symbol: `${coin.toUpperCase()}USDT`, level, side: above ? 'above' : 'below'}
}

export async function fetchPrice(symbol: string): Promise<number | null> {
  try {
    const response = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`)
    if (!response.ok) return null
    const price = Number((await response.json()).price)
    return Number.isFinite(price) && price > 0 ? price : null
  } catch { return null }
}

const KEY = 'kais-price-alerts'
export const loadAlerts = (): PriceAlert[] => { try { const rows = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(rows) ? rows : [] } catch { return [] } }
export const saveAlerts = (rows: PriceAlert[]) => { try { localStorage.setItem(KEY, JSON.stringify(rows.slice(-10))) } catch { /* yok say */ } }
