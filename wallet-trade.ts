// Cüzdanla Hyperliquid işlemi. YALNIZ DENEME AĞI (testnet): gerçek para kullanılmaz.
// Kullanıcının anahtarı siteye gelmez. Cüzdan bir kez, yalnız emir verebilen (para çekemeyen) geçici bir işlem anahtarını onaylar.
import {ExchangeClient, HttpTransport} from '@nktkas/hyperliquid'
import {formatPrice, formatSize} from '@nktkas/hyperliquid/utils'
import {createWalletClient, custom, getAddress} from 'viem'
import {generatePrivateKey, privateKeyToAccount} from 'viem/accounts'

import {info} from './wallet-testnet-account'
import type {EvmWallet} from './wallet-detect'
export {account, type Account} from './wallet-testnet-account'
import type {Linked} from './wallet-account'
// Test sayfasının cüzdan kaydı sanal hesaptan ayrıdır.
const WALLET_KEY = 'kt_hl_test_wallet'
export function linkedWallet(): Linked | null {
  try {
    const value = JSON.parse(localStorage.getItem(WALLET_KEY) ?? 'null') as Linked | null
    return value && /^0x[0-9a-fA-F]{40}$/.test(value.address) && typeof value.name === 'string' ? value : null
  } catch { return null }
}
export function linkWallet(value: Linked | null) {
  try { if (value) localStorage.setItem(WALLET_KEY, JSON.stringify(value)); else localStorage.removeItem(WALLET_KEY) } catch { /* depolama kapalı */ }
}
export {watchEvmWallets, connect, type EvmWallet} from './wallet-detect'
export const DRIP_URL = 'https://app.hyperliquid-testnet.xyz/drip'
export const MIN_ORDER = 10
export const MAX_LEVERAGE = 50
const SLIPPAGE = 0.01
const AGENT_DAYS = 30

export type Coin = {name: string; asset: number; szDecimals: number; maxLeverage: number}
export type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}

// Sitede öne çıkan coinler listenin başında durur; kalanlar ada göre.
const FIRST = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK']
export async function coins(): Promise<Coin[]> {
  const meta = await info<{universe: {name: string; szDecimals: number; maxLeverage: number; isDelisted?: boolean}[]}>({type: 'meta'})
  const rank = (name: string) => { const i = FIRST.indexOf(name); return i < 0 ? FIRST.length : i }
  return meta.universe.map((item, asset) => ({name: item.name, asset, szDecimals: item.szDecimals, maxLeverage: item.maxLeverage, gone: item.isDelisted}))
    .filter(item => !item.gone).sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
}
export const mids = async () => Object.fromEntries(Object.entries(await info<Record<string, string>>({type: 'allMids'})).map(([k, v]) => [k, Number(v)]))

export async function candles(coin: string, interval: string, bars = 500): Promise<Candle[]> {
  const seconds = Number.parseInt(interval, 10) * ({m: 60, h: 3600, d: 86400}[interval.slice(-1)] ?? 60)
  const rows = await info<{t: number; o: string; h: string; l: string; c: string; v: string}[]>({type: 'candleSnapshot', req: {coin, interval, startTime: Date.now() - seconds * 1000 * bars, endTime: Date.now()}})
  return rows.map(r => ({time: Math.floor(r.t / 1000), open: Number(r.o), high: Number(r.h), low: Number(r.l), close: Number(r.c), volume: Number(r.v)}))
}
export async function book(coin: string): Promise<{bid: number; ask: number} | null> {
  const data = await info<{levels?: {px: string}[][]}>({type: 'l2Book', coin})
  const bid = Number(data.levels?.[0]?.[0]?.px), ask = Number(data.levels?.[1]?.[0]?.px)
  return bid > 0 && ask >= bid ? {bid, ask} : null
}

const storeKey = (user: string) => `kt_hl_test_agent_${user.toLowerCase()}`
type Saved = {key: `0x${string}`; until: number}
function saved(user: string): Saved | null {
  try {
    const value = JSON.parse(localStorage.getItem(storeKey(user)) ?? 'null') as Saved | null
    return value && value.until > Date.now() ? value : null
  } catch { return null }
}
export const forget = (user: string) => { try { localStorage.removeItem(storeKey(user)) } catch { /* yoksa sorun değil */ } }

/** Kayıtlı işlem anahtarı borsada hâlâ onaylı mı? */
export async function authorized(user: string): Promise<boolean> {
  const item = saved(user)
  if (!item) return false
  const address = privateKeyToAccount(item.key).address.toLowerCase()
  const agents = await info<{address: string}[]>({type: 'extraAgents', user})
  return agents.some(agent => agent.address.toLowerCase() === address)
}

const transport = () => new HttpTransport({isTestnet: true})

export async function authorize(wallet: EvmWallet, user: `0x${string}`): Promise<void> {
  const key = generatePrivateKey()
  const until = Date.now() + AGENT_DAYS * 86_400_000
  const owner = new ExchangeClient({transport: transport(), wallet: createWalletClient({account: user, transport: custom(wallet.provider)})})
  await owner.approveAgent({agentAddress: privateKeyToAccount(key).address, agentName: `KaisTrade valid_until ${until}`})
  localStorage.setItem(storeKey(user), JSON.stringify({key, until}))
}

function trader(user: string): ExchangeClient {
  const item = saved(user)
  if (!item) throw new Error('auth')
  return new ExchangeClient({transport: transport(), wallet: privateKeyToAccount(item.key)})
}

const trigger = (coin: Coin, holdBuy: boolean, size: string, level: number, tpsl: 'sl' | 'tp') => ({a: coin.asset, b: !holdBuy, p: limitPrice(level, !holdBuy, coin), s: size, r: true,
  t: {trigger: {isMarket: true, triggerPx: formatPrice(level, coin.szDecimals, 'perp'), tpsl}}})
const limitPrice = (price: number, isBuy: boolean, coin: Coin, slippage = SLIPPAGE) => formatPrice(price * (isBuy ? 1 + slippage : 1 - slippage), coin.szDecimals, 'perp')

export type Entry = {coin: Coin; isBuy: boolean; margin: number; leverage: number; price: number; limit: boolean; slippage?: number; stop: number | null; targets: number[]}
/** Giriş emri ve koruma emirleri. Üç hedefte %60-20-20 bölünür; bir dilim borsanın alt sınırının altında kalırsa tek hedef konur. */
export function orders(t: Entry) {
  const total = t.margin * t.leverage / t.price
  const size = formatSize(total, t.coin.szDecimals)
  const shares = t.targets.length === 3 && total * 0.2 * t.price >= MIN_ORDER ? [0.6, 0.2, 0.2] : [1]
  let left = Number(size)
  const exits = t.targets.slice(0, shares.length).map((level, i) => {
    const part = i === shares.length - 1 ? formatSize(left, t.coin.szDecimals) : formatSize(Number(size) * shares[i], t.coin.szDecimals)
    left = Number((left - Number(part)).toFixed(t.coin.szDecimals))
    return trigger(t.coin, t.isBuy, part, level, 'tp')
  })
  const list = [
    {a: t.coin.asset, b: t.isBuy, p: t.limit ? formatPrice(t.price, t.coin.szDecimals, 'perp') : limitPrice(t.price, t.isBuy, t.coin, t.slippage), s: size, r: false, t: {limit: {tif: t.limit ? 'Gtc' as const : 'Ioc' as const}}},
    ...(t.stop !== null ? [trigger(t.coin, t.isBuy, size, t.stop, 'sl')] : []),
    ...exits,
  ]
  return {orders: list, grouping: list.length > 1 ? 'normalTpsl' as const : 'na' as const}
}

/** Dolum olduysa ortalama fiyatı döner. */
export async function open(user: string, t: Entry): Promise<number | null> {
  const client = trader(user)
  await client.updateLeverage({asset: t.coin.asset, isCross: false, leverage: t.leverage})
  const result = await client.order(orders(t))
  const first = result.response.data.statuses[0] as {filled?: {avgPx: string}} | string
  return typeof first === 'object' && first.filled ? Number(first.filled.avgPx) : null
}

export async function close(user: string, coin: Coin, holdBuy: boolean, size: number, price: number): Promise<void> {
  await trader(user).order({orders: [{a: coin.asset, b: !holdBuy, p: limitPrice(price, !holdBuy, coin), s: formatSize(size, coin.szDecimals), r: true, t: {limit: {tif: 'Ioc'}}}], grouping: 'na'})
}

export async function protect(user: string, coin: Coin, holdBuy: boolean, size: number, level: number, tpsl: 'sl' | 'tp'): Promise<void> {
  await trader(user).order({orders: [trigger(coin, holdBuy, formatSize(size, coin.szDecimals), level, tpsl)], grouping: 'na'})
}

export async function cancel(user: string, coin: Coin, oids: number[]): Promise<void> {
  if (oids.length) await trader(user).cancel({cancels: oids.map(o => ({a: coin.asset, o}))})
}

/** Bekleyen limit emrin yalnız fiyatı değişir; kaldıraç ve miktar aynı kalır. */
export async function reprice(user: string, coin: Coin, oid: number, isBuy: boolean, size: number, price: number): Promise<void> {
  await trader(user).modify({oid, order: {a: coin.asset, b: isBuy, p: formatPrice(price, coin.szDecimals, 'perp'), s: formatSize(size, coin.szDecimals), r: false, t: {limit: {tif: 'Gtc'}}}})
}
