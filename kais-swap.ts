// KAIS al-sat: Jupiter'in herkese açık takas servisi. KaisTrade para veya anahtar tutmaz; imzayı kullanıcının cüzdanı atar.
export const KAIS_MINT = '8QPkvwZCZ3yhgkbK1ksRcXRnpYhNshyewnebCeGvAKmC'
export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const KAIS_POOL = '5JfBk7aVnYw4DpZZjeRrGdMiwr6KsS8yg5f2nHAhiVhj'
export const DECIMALS = {[SOL_MINT]: 9, [KAIS_MINT]: 6} as Record<string, number>
const API = 'https://api.jup.ag'

export type Side = 'buy' | 'sell'
export const mintsFor = (side: Side) => side === 'buy' ? {inputMint: SOL_MINT, outputMint: KAIS_MINT} : {inputMint: KAIS_MINT, outputMint: SOL_MINT}

/** "1,5" veya "1.5" → en küçük birim. Geçersiz, sıfır ya da fazla küsurlu değer için null. */
export function toUnits(text: string, decimals: number): string | null {
  const match = /^(\d{0,12})(?:[.,](\d*))?$/.exec(text.trim())
  if (!match || !(match[1] || match[2])) return null
  const fraction = match[2] ?? ''
  if (fraction.length > decimals) return null
  const units = BigInt((match[1] || '0') + fraction.padEnd(decimals, '0'))
  return units > 0n ? units.toString() : null
}
export const fromUnits = (units: string, decimals: number) => Number(units) / 10 ** decimals

export type Order = {inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string; priceImpact: number; transaction: string; requestId: string; lastValidBlockHeight?: string; errorCode?: number}
export type TokenInfo = {usdPrice: number | null; liquidity: number | null; holders: number | null; topHolders: number | null}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
// Anahtarsız kullanımda sınır düşük (iki saniyede bir istek); 429 gelirse bir kez daha denenir.
async function call(url: string, init?: RequestInit): Promise<unknown> {
  let response = await fetch(url, {...init, credentials: 'omit'})
  if (response.status === 429) { await wait(2500); response = await fetch(url, {...init, credentials: 'omit'}) }
  if (!response.ok) throw new Error(response.status === 429 ? 'busy' : 'network')
  return response.json()
}

const num = (value: unknown) => { const n = Number(value); return value !== null && value !== undefined && Number.isFinite(n) ? n : null }

export async function tokenInfo(): Promise<TokenInfo> {
  const list = await call(`${API}/tokens/v2/search?query=${KAIS_MINT}`) as Record<string, any>[]
  const token = list.find(item => item.id === KAIS_MINT)
  if (!token) throw new Error('network')
  return {usdPrice: num(token.usdPrice), liquidity: num(token.liquidity), holders: num(token.holderCount), topHolders: num(token.audit?.topHoldersPercentage)}
}

export async function order(side: Side, amount: string, taker?: string): Promise<Order> {
  const {inputMint, outputMint} = mintsFor(side)
  const query = new URLSearchParams({inputMint, outputMint, amount, ...(taker ? {taker} : {})})
  const data = await call(`${API}/swap/v2/order?${query}`) as Record<string, any>
  // İstenenden farklı bir coin ya da tutar dönerse hiçbir şey imzalatılmaz.
  if (data.inputMint !== inputMint || data.outputMint !== outputMint || data.inAmount !== amount || !/^\d+$/.test(data.outAmount ?? '')) throw new Error('mismatch')
  const impact = num(data.priceImpact) ?? (num(data.priceImpactPct) ?? 0) * 100
  return {...data, priceImpact: Math.abs(impact), transaction: data.transaction ?? ''} as Order
}

export async function execute(signedTransaction: string, requestId: string, lastValidBlockHeight?: string): Promise<{status: string; signature?: string; code?: number}> {
  return await call(`${API}/swap/v2/execute`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({signedTransaction, requestId, ...(lastValidBlockHeight ? {lastValidBlockHeight} : {})})}) as {status: string; signature?: string; code?: number}
}
