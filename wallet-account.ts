// Sanal Hesap (KaisTrade'in kendi sanal parası) ve bağlanan cüzdanın hatırlanması. Ağır kütüphane içermez; ana sayfa da kullanır.
import {API_BASE} from './api'

export type Position = {id: string; symbol: string; side: 'long' | 'short'; qty: number; entry: number; leverage: number; margin: number
  stop: number | null; target: number | null; price: number; pnl: number; liquidation: number; opened_at: number}
export type Trade = {id: string; symbol: string; side: 'long' | 'short'; leverage: number; margin: number; entry: number; exit: number
  reason: 'manual' | 'stop' | 'target' | 'liquidation'; pnl: number; closed_at: number}
export type Account = {balance: number; available: number; open_pnl: number; start_balance: number; positions: Position[]; history: Trade[]
  stats: {closed: number; wins: number; win_rate: number; net: number}; rules: {fee_rate: number; max_leverage: number; min_size: number}; price?: number | null}

export class VirtualError extends Error { constructor(readonly status: number, message: string) { super(message) } }

async function call<T>(path: string, body?: object, method?: 'POST'): Promise<T> {
  const response = await fetch(`${API_BASE}/v22/virtual${path}`, {
    method: body ? 'POST' : method ?? 'GET', cache: 'no-store', credentials: 'include',
    headers: {'X-Requested-With': 'XMLHttpRequest', ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json().catch(() => null) as (T & {detail?: unknown}) | null
  if (!response.ok || !data) throw new VirtualError(response.status, typeof data?.detail === 'string' ? data.detail : '')
  return data
}

export const account = (symbol?: string) => call<Account>(symbol ? `?symbol=${encodeURIComponent(symbol)}` : '')
export const symbols = () => call<{symbols: string[]}>('/symbols').then(data => data.symbols)
export const open = (order: {symbol: string; side: 'long' | 'short'; margin: number; leverage: number; stop: number | null; target: number | null}) => call<Account>('/open', order)
export const close = (id: string) => call<Account>('/close', {id})
export const reset = () => call<Account>('/reset', undefined, 'POST')

// wc: WalletConnect ile bağlandıysa hangi uygulama olduğu
export type Linked = {address: `0x${string}`; name: string; wc?: string}
const KEY = 'kt_hl_wallet'
const PRACTICE = 'kt_virtual'
export const WALLET_EVENT = 'kt-wallet'
export function linkedWallet(): Linked | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Linked | null
    return value && /^0x[0-9a-fA-F]{40}$/.test(value.address) && typeof value.name === 'string' ? value : null
  } catch { return null }
}
export function linkWallet(value: Linked | null) {
  try { if (value) { localStorage.setItem(KEY, JSON.stringify(value)); localStorage.setItem(PRACTICE, '1') } else localStorage.removeItem(KEY) } catch { /* depolama kapalı */ }
  window.dispatchEvent(new Event(WALLET_EVENT))
}
/** Bu cihazda sanal hesap kullanılmaya başlandı mı (cüzdanlı ya da cüzdansız). */
export function practicing(): boolean {
  try { return localStorage.getItem(PRACTICE) === '1' || Boolean(linkedWallet()) } catch { return false }
}
export function startPractice() {
  try { localStorage.setItem(PRACTICE, '1') } catch { /* depolama kapalı */ }
  window.dispatchEvent(new Event(WALLET_EVENT))
}
