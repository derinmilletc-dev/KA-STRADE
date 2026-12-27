// KAIS al-sat: Jupiter'in herkese açık takas servisi. KaisTrade para veya anahtar tutmaz; imzayı kullanıcının cüzdanı atar.
export const KAIS_MINT = '8QPkvwZCZ3yhgkbK1ksRcXRnpYhNshyewnebCeGvAKmC'
export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const KAIS_POOL = '5JfBk7aVnYw4DpZZjeRrGdMiwr6KsS8yg5f2nHAhiVhj'
export const COINS = {SOL: SOL_MINT, USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'}
export type Coin = keyof typeof COINS
export const DECIMALS = {[SOL_MINT]: 9, [COINS.USDC]: 6, [COINS.USDT]: 6, [KAIS_MINT]: 6} as Record<string, number>
const API = 'https://api.jup.ag'

export type Side = 'buy' | 'sell'
export const mintsFor = (side: Side, coin: Coin = 'SOL') => side === 'buy' ? {inputMint: COINS[coin], outputMint: KAIS_MINT} : {inputMint: KAIS_MINT, outputMint: COINS[coin]}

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

export type Order = {inUsdValue?: number; inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string; priceImpact: number | null; transaction: string; requestId: string; lastValidBlockHeight?: string; errorCode?: number}
/** Havuzdan hesaplanan fiyat etkisi (%): sabit çarpımlı havuzda tutar / (bir tarafın değeri + tutar). */
export function poolImpact(usd: number | null, liquidity: number | null): number | null {
  if (!usd || !liquidity || usd <= 0 || liquidity <= 0) return null
  return usd / (liquidity / 2 + usd) * 100
}
export type TokenInfo = {holders: number | null}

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
  return {holders: num(token.holderCount)}
}

export async function solPrice(): Promise<number> {
  const list = await call(`${API}/tokens/v2/search?query=${SOL_MINT}`) as Record<string, any>[]
  const price = num(list.find(item => item.id === SOL_MINT)?.usdPrice)
  if (!price || price <= 0) throw new Error('network')
  return price
}
/** Dolar tutarını ödeme coininin miktarına çevirir. SOL fiyatı yoksa null. */
export function usdToAmount(usd: number, coin: Coin, sol: number | null): string | null {
  if (coin !== 'SOL') return String(usd)
  return sol && sol > 0 ? String(Number((usd / sol).toFixed(4))) : null
}
/** Hazır dolar tutarları havuza göre seçilir: fiyat etkisi sınırı aşacak tutar hiç gösterilmez. */
export function quickUsd(liquidity: number | null, maxImpact: number): number[] {
  const fits = [1, 2, 5, 10, 25, 50, 100].filter(usd => { const impact = poolImpact(usd, liquidity); return impact != null && impact <= maxImpact })
  return liquidity == null ? [1, 2, 5, 10] : fits.slice(-4)
}
/** Phantom'un kendi takas ekranını coinler seçili açan bağlantı. SOL verilmezse Phantom onu kendisi seçer. */
export function phantomSwapLink(side: Side, coin: Coin): string {
  const {inputMint, outputMint} = mintsFor(side, coin)
  const token = (mint: string) => encodeURIComponent(`solana:101/address:${mint}`)
  return `https://phantom.app/ul/v1/swap?buy=${outputMint === SOL_MINT ? '' : token(outputMint)}&sell=${inputMint === SOL_MINT ? '' : token(inputMint)}`
}
/** Ağ ücreti için cüzdanda kalması gereken SOL. */
export const FEE_SOL = 0.005

export async function order(side: Side, amount: string, taker?: string, coin: Coin = 'SOL'): Promise<Order> {
  const {inputMint, outputMint} = mintsFor(side, coin)
  const query = new URLSearchParams({inputMint, outputMint, amount, ...(taker ? {taker} : {})})
  const data = await call(`${API}/swap/v2/order?${query}`) as Record<string, any>
  // İstenenden farklı bir coin ya da tutar dönerse hiçbir şey imzalatılmaz.
  if (data.inputMint !== inputMint || data.outputMint !== outputMint || data.inAmount !== amount || !/^\d+$/.test(data.outAmount ?? '')) throw new Error('mismatch')
  // Jupiter KAIS'in dolar fiyatını bilmediğinde etkiyi -%100 döndürüyor; o sayıya yalnız iki taraf da fiyatlıysa güvenilir.
  const priced = (num(data.inUsdValue) ?? 0) > 0 && (num(data.outUsdValue) ?? 0) > 0
  const impact = num(data.priceImpact) ?? (num(data.priceImpactPct) ?? NaN) * 100
  return {...data, priceImpact: priced && Number.isFinite(impact) ? Math.abs(impact) : null, transaction: data.transaction ?? ''} as Order
}

export async function execute(signedTransaction: string, requestId: string, lastValidBlockHeight?: string): Promise<{status: string; signature?: string; code?: number}> {
  return await call(`${API}/swap/v2/execute`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({signedTransaction, requestId, ...(lastValidBlockHeight ? {lastValidBlockHeight} : {})})}) as {status: string; signature?: string; code?: number}
}

export type Balances = Record<Coin | 'KAIS', number>
export async function balances(address: string): Promise<Balances> {
  const data = await call(`${API}/ultra/v1/holdings/${encodeURIComponent(address)}`) as Record<string, any>
  const held = (mint: string) => ((data.tokens?.[mint] ?? []) as {uiAmount?: number}[]).reduce((sum, item) => sum + (num(item.uiAmount) ?? 0), 0)
  return {SOL: num(data.uiAmount) ?? 0, USDC: held(COINS.USDC), USDT: held(COINS.USDT), KAIS: held(KAIS_MINT)}
}

export type Candle = {time: number; open: number; high: number; low: number; close: number}
/** Günlük mumlar; işlem olmayan günler son fiyatla düz geçer, böylece zaman ekseni doğru kalır. */
export function fillDays(rows: number[][], now: number): Candle[] {
  const trades = rows.filter(row => Number.isFinite(row[0]) && row[4] > 0).sort((a, b) => a[0] - b[0])
  if (!trades.length) return []
  const day = (time: number) => Math.floor(time / 86400) * 86400
  const byDay = new Map(trades.map(row => [day(row[0]), row]))
  const candles: Candle[] = []
  let last = trades[0][1]
  for (let time = day(trades[0][0]); time <= day(now); time += 86400) {
    const row = byDay.get(time)
    candles.push(row ? {time, open: last, high: Math.max(last, row[2]), low: Math.min(last, row[3]), close: row[4]} : {time, open: last, high: last, low: last, close: last})
    if (row) last = row[4]
  }
  return candles
}
const GECKO = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${KAIS_POOL}`
export async function history(): Promise<Candle[]> {
  const data = await call(`${GECKO}/ohlcv/day?limit=365&currency=usd&token=${KAIS_MINT}`) as Record<string, any>
  return fillDays(data.data?.attributes?.ohlcv_list ?? [], Date.now() / 1000)
}
export type Pool = {price: number | null; liquidity: number | null; volume: number | null}
export async function poolInfo(): Promise<Pool> {
  const data = await call(GECKO) as Record<string, any>
  const attributes = data.data?.attributes ?? {}
  return {price: num(attributes.base_token_price_usd), liquidity: num(attributes.reserve_in_usd), volume: num(attributes.volume_usd?.h24)}
}
