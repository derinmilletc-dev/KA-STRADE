// Bildirimden gelen "?coin=BTCUSDT" adresi: uygulama o coini seçili açar. Geçersiz değer yok sayılır.
const COIN = /^[A-Z0-9]{2,30}USDT$/

export function readCoinParam(search: string = typeof window === 'undefined' ? '' : window.location.search): string | null {
  try {
    const value = new URLSearchParams(search).get('coin')?.trim().toUpperCase() ?? ''
    return COIN.test(value) ? value : null
  } catch { return null }
}

/** Adresteki ?coin değerini temizler (sayfa yenilenince tekrar tekrar zıplamasın). Diğer parametrelere dokunmaz. */
export function stripCoinParam(): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('coin')) return
    url.searchParams.delete('coin')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  } catch { /* adres değişmezse sorun değil */ }
}
