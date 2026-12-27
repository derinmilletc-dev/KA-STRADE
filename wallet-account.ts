// Cüzdan hesabının okunması (Hyperliquid DENEME AĞI) ve bağlanan cüzdanın hatırlanması. Ağır kütüphane içermez; ana sayfa da kullanır.
export const API = 'https://api.hyperliquid-testnet.xyz'

export type Position = {coin: string; size: number; entry: number; pnl: number; leverage: number}
export type OpenOrder = {coin: string; oid: number; isBuy: boolean; price: number; size: number; kind: 'sl' | 'tp' | 'limit'}
export type Account = {value: number; free: number; spot: number; positions: Position[]; orders: OpenOrder[]}

export async function info<T>(body: object): Promise<T> {
  const response = await fetch(`${API}/info`, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  if (!response.ok) throw new Error('network')
  return response.json() as Promise<T>
}

export async function account(user: string): Promise<Account> {
  const [state, orders, spot] = await Promise.all([
    info<any>({type: 'clearinghouseState', user}),
    info<any[]>({type: 'frontendOpenOrders', user}),
    info<any>({type: 'spotClearinghouseState', user}),
  ])
  return {
    value: Number(state.marginSummary?.accountValue ?? 0),
    free: Number(state.withdrawable ?? 0),
    spot: Number(spot.balances?.find((item: any) => item.coin === 'USDC')?.total ?? 0),
    positions: (state.assetPositions ?? []).map((item: any) => item.position).filter((p: any) => Number(p.szi) !== 0)
      .map((p: any) => ({coin: p.coin, size: Number(p.szi), entry: Number(p.entryPx), pnl: Number(p.unrealizedPnl), leverage: p.leverage?.value ?? 1})),
    orders: orders.map(o => ({coin: o.coin, oid: o.oid, isBuy: o.side === 'B', size: Number(o.sz),
      price: Number(o.isTrigger ? o.triggerPx : o.limitPx), kind: !o.isTrigger ? 'limit' as const : String(o.orderType).startsWith('Stop') ? 'sl' as const : 'tp' as const})),
  }
}

// wc: WalletConnect ile bağlandıysa hangi uygulama olduğu
export type Linked = {address: `0x${string}`; name: string; wc?: string}
const KEY = 'kt_hl_wallet'
export const WALLET_EVENT = 'kt-wallet'
export function linkedWallet(): Linked | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Linked | null
    return value && /^0x[0-9a-fA-F]{40}$/.test(value.address) && typeof value.name === 'string' ? value : null
  } catch { return null }
}
export function linkWallet(value: Linked | null) {
  try { if (value) localStorage.setItem(KEY, JSON.stringify(value)); else localStorage.removeItem(KEY) } catch { /* depolama kapalı */ }
  window.dispatchEvent(new Event(WALLET_EVENT))
}
