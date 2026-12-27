// Sanal bakiye (mevcut Demo ekranında işlem) ve bağlanan cüzdanın hatırlanması. Ağır kütüphane içermez.
import {API_BASE} from './api'

async function post(path: string) {
  const response = await fetch(`${API_BASE}${path}`, {method: 'POST', cache: 'no-store', credentials: 'include', headers: {'X-Requested-With': 'XMLHttpRequest'}})
  if (!response.ok) throw new Error(String(response.status))
}

/** Sanal bakiyeyi açar ve Demo hesabını bağlar. Kayıtlı bir Binance demo anahtarı etkinse o korunur. */
export async function startVirtual() {
  await post('/v22/virtual/enable')
  await post('/binance-demo/connect').catch(() => undefined) // bağlanamazsa Demo ekranı durumu kendisi gösterir
}
export const resetVirtual = () => post('/v22/virtual/reset')
export const stopVirtual = () => post('/v22/virtual/disable')

// wc: WalletConnect ile bağlandıysa hangi uygulama olduğu
export type Linked = {address: `0x${string}`; name: string; wc?: string}
const KEY = 'kt_hl_wallet'
export function linkedWallet(): Linked | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Linked | null
    return value && /^0x[0-9a-fA-F]{40}$/.test(value.address) && typeof value.name === 'string' ? value : null
  } catch { return null }
}
export function linkWallet(value: Linked | null) {
  try { if (value) localStorage.setItem(KEY, JSON.stringify(value)); else localStorage.removeItem(KEY) } catch { /* depolama kapalı */ }
}
