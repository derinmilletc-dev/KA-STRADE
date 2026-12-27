// Cüzdanla Hyperliquid işlemi. YALNIZ DENEME AĞI (testnet): gerçek para kullanılmaz.
// Kullanıcının anahtarı siteye gelmez. Cüzdan bir kez, yalnız emir verebilen (para çekemeyen) geçici bir işlem anahtarını onaylar.
import {ExchangeClient, HttpTransport} from '@nktkas/hyperliquid'
import {formatPrice, formatSize} from '@nktkas/hyperliquid/utils'
import {createWalletClient, custom, getAddress} from 'viem'
import {generatePrivateKey, privateKeyToAccount} from 'viem/accounts'

import {info, type Account} from './wallet-account'
export {account, linkedWallet, linkWallet, type Account, type Linked} from './wallet-account'
export const DRIP_URL = 'https://app.hyperliquid-testnet.xyz/drip'
export const MIN_ORDER = 10
export const MAX_LEVERAGE = 10
const SLIPPAGE = 0.01
const AGENT_DAYS = 30

export type Coin = {name: string; asset: number; szDecimals: number; maxLeverage: number}
export type Candle = {time: number; open: number; high: number; low: number; close: number}

// Sitede öne çıkan coinler listenin başında durur; kalanlar ada göre.
const FIRST = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK']
export async function coins(): Promise<Coin[]> {
  const meta = await info<{universe: {name: string; szDecimals: number; maxLeverage: number; isDelisted?: boolean}[]}>({type: 'meta'})
  const rank = (name: string) => { const i = FIRST.indexOf(name); return i < 0 ? FIRST.length : i }
  return meta.universe.map((item, asset) => ({name: item.name, asset, szDecimals: item.szDecimals, maxLeverage: item.maxLeverage, gone: item.isDelisted}))
    .filter(item => !item.gone).sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
}
export const mids = async () => Object.fromEntries(Object.entries(await info<Record<string, string>>({type: 'allMids'})).map(([k, v]) => [k, Number(v)]))

export async function candles(coin: string, interval: string, seconds: number): Promise<Candle[]> {
  const rows = await info<{t: number; o: string; h: string; l: string; c: string}[]>({type: 'candleSnapshot', req: {coin, interval, startTime: Date.now() - seconds * 1000 * 200, endTime: Date.now()}})
  return rows.map(r => ({time: Math.floor(r.t / 1000), open: Number(r.o), high: Number(r.h), low: Number(r.l), close: Number(r.c)}))
}

export type Provider = {request: (args: {method: string; params?: unknown[]}) => Promise<any>}
export type EvmWallet = {name: string; icon?: string; provider: Provider; wc?: string}

/** Tarayıcıdaki cüzdanlar (EIP-6963; eski yöntem de desteklenir). */
export function watchEvmWallets(update: (wallets: EvmWallet[]) => void): () => void {
  const found = new Map<string, EvmWallet>()
  const publish = () => {
    const old = (window as any).ethereum as Provider | undefined
    update(found.size ? [...found.values()] : old ? [{name: 'Cüzdan', provider: old}] : [])
  }
  const listen = (event: Event) => {
    const {info: about, provider} = (event as CustomEvent).detail ?? {}
    if (!provider || typeof about?.name !== 'string') return
    found.set(about.name, {name: about.name, provider, icon: typeof about.icon === 'string' && about.icon.startsWith('data:image/') ? about.icon : undefined})
    publish()
  }
  window.addEventListener('eip6963:announceProvider', listen)
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  const later = window.setTimeout(publish, 500)
  return () => { window.removeEventListener('eip6963:announceProvider', listen); window.clearTimeout(later) }
}

export async function connect(wallet: EvmWallet): Promise<`0x${string}`> {
  const list = await wallet.provider.request({method: 'eth_requestAccounts'}) as string[]
  if (!list?.[0]) throw new Error('wallet')
  return getAddress(list[0])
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

export type Ticket = {coin: Coin; isBuy: boolean; margin: number; leverage: number; price: number; stop: number | null; target: number | null}
/** Emri gönderilmeden önce denetler; sorun yoksa null döner. */
export function ticketProblem(t: Omit<Ticket, 'coin'>): 'amount' | 'min' | 'price' | 'stop' | 'target' | null {
  if (!(t.margin > 0)) return 'amount'
  if (t.margin * t.leverage < MIN_ORDER) return 'min'
  if (!(t.price > 0)) return 'price'
  if (t.stop !== null && !(t.stop > 0 && (t.isBuy ? t.stop < t.price : t.stop > t.price))) return 'stop'
  if (t.target !== null && !(t.target > 0 && (t.isBuy ? t.target > t.price : t.target < t.price))) return 'target'
  return null
}

const limitPrice = (price: number, isBuy: boolean, coin: Coin) => formatPrice(price * (isBuy ? 1 + SLIPPAGE : 1 - SLIPPAGE), coin.szDecimals, 'perp')

export function orders(t: Ticket) {
  const size = formatSize(t.margin * t.leverage / t.price, t.coin.szDecimals)
  const exit = (level: number, tpsl: 'sl' | 'tp') => ({a: t.coin.asset, b: !t.isBuy, p: limitPrice(level, !t.isBuy, t.coin), s: size, r: true,
    t: {trigger: {isMarket: true, triggerPx: formatPrice(level, t.coin.szDecimals, 'perp'), tpsl}}})
  const list = [
    {a: t.coin.asset, b: t.isBuy, p: limitPrice(t.price, t.isBuy, t.coin), s: size, r: false, t: {limit: {tif: 'Ioc' as const}}},
    ...(t.stop !== null ? [exit(t.stop, 'sl')] : []),
    ...(t.target !== null ? [exit(t.target, 'tp')] : []),
  ]
  return {orders: list, grouping: list.length > 1 ? 'normalTpsl' as const : 'na' as const}
}

export async function open(user: string, t: Ticket): Promise<void> {
  const client = trader(user)
  await client.updateLeverage({asset: t.coin.asset, isCross: false, leverage: t.leverage})
  await client.order(orders(t))
}

export async function close(user: string, coin: Coin, size: number, price: number): Promise<void> {
  const isBuy = size < 0
  await trader(user).order({orders: [{a: coin.asset, b: isBuy, p: limitPrice(price, isBuy, coin), s: formatSize(Math.abs(size), coin.szDecimals), r: true, t: {limit: {tif: 'Ioc'}}}], grouping: 'na'})
}

export async function cancel(user: string, coin: Coin, oid: number): Promise<void> {
  await trader(user).cancel({cancels: [{a: coin.asset, o: oid}]})
}
