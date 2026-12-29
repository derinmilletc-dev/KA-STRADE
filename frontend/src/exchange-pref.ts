// Seçili borsa (Binance / Coinbase) cihazda hatırlanır; ana sayfa ve Master Trade aynı seçimi kullanır.
import type {Exchange} from './CoinbaseExchangeSwitch'
import {showToast} from '../../toast-center'

const KEY = 'kt_exchange'

/** Coinbase ekranı geçici olarak donduruldu: sekme görünür ama tıklanınca açılmaz, "çok yakında" bildirimi çıkar. */
export const COINBASE_FROZEN = true

export function notifyCoinbaseSoon(): void {
  showToast({title: 'Coinbase', body: 'Coinbase çok yakında burada! Şimdilik Binance ile devam edebilirsin.', tone: 'info'})
}

export function readExchange(): Exchange | null {
  try {
    const saved = window.localStorage.getItem(KEY)
    return saved === 'binance' || saved === 'coinbase' || saved === 'wallet' ? saved : null
  } catch { return null }
}

export function writeExchange(value: Exchange): void {
  try { window.localStorage.setItem(KEY, value) } catch { /* depolama kapalı olabilir; seçim yalnız bu oturumda geçerli */ }
}
