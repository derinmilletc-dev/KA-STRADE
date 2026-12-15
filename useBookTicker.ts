import {useEffect, useState} from 'react'

// Seçili coinin anlık alış (bid) ve satış (ask) fiyatı: Binance Futures bookTicker yayını. Yalnız okunur veri.
// Al düğmesi satış tarafını (ask), Sat düğmesi alış tarafını (bid) gösterir; emir de gerçekte bu fiyatlardan dolar.
export type Book = {symbol: string; bid: number; ask: number; at: number}
const SAFE = /^[A-Z0-9]{2,30}$/
const URL_BASE = 'wss://fstream.binance.com/public/ws'

export function useBookTicker(symbol: string) {
  const [book, setBook] = useState<Book | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setBook(null); setOpen(false)
    const upper = symbol.toUpperCase()
    if (!SAFE.test(upper) || typeof WebSocket === 'undefined') return
    let socket: WebSocket | undefined
    let retry: number | undefined
    let delay = 2000
    let active = true
    let latest: Book | null = null
    let shown: Book | null = null
    let lastMsg = Date.now()
    const flush = window.setInterval(() => { if (latest !== shown) { shown = latest; setBook(shown) } }, 250)
    const connect = () => {
      if (!active) return
      try { socket = new WebSocket(`${URL_BASE}/${upper.toLowerCase()}@bookTicker`) } catch { retry = window.setTimeout(connect, delay); return }
      const openTimer = window.setTimeout(() => { if (socket?.readyState !== WebSocket.OPEN) socket?.close() }, 8000)
      socket.onopen = () => { window.clearTimeout(openTimer); if (!active) return; delay = 2000; lastMsg = Date.now(); setOpen(true) }
      socket.onerror = () => socket?.close()
      socket.onclose = () => {
        window.clearTimeout(openTimer)
        if (!active) return
        setOpen(false)
        retry = window.setTimeout(connect, delay)
        delay = Math.min(delay * 2, 30000)
      }
      socket.onmessage = event => {
        if (!active) return
        try {
          const data = JSON.parse(String(event.data)) as Record<string, unknown>
          const bid = Number(data.b)
          const ask = Number(data.a)
          if (String(data.s).toUpperCase() !== upper || !(bid > 0) || !(ask > 0) || ask < bid) return
          lastMsg = Date.now()
          latest = {symbol: upper, bid, ask, at: lastMsg}
        } catch { /* bozuk mesajı yok say */ }
      }
    }
    connect()
    const resume = () => {
      if (!active || document.hidden) return
      const state = socket?.readyState
      if (state === WebSocket.OPEN) { if (Date.now() - lastMsg > 15000) socket?.close(); return }
      if (state === WebSocket.CONNECTING || state === WebSocket.CLOSING) return
      window.clearTimeout(retry); delay = 2000; connect()
    }
    const watchdog = window.setInterval(() => { if (active && !document.hidden && socket?.readyState === WebSocket.OPEN && Date.now() - lastMsg > 30000) socket.close() }, 5000)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    return () => {
      active = false; window.clearInterval(flush); window.clearInterval(watchdog); window.clearTimeout(retry)
      document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume)
      socket?.close()
    }
  }, [symbol])

  return {book: book && book.symbol === symbol.toUpperCase() ? book : null, open}
}
