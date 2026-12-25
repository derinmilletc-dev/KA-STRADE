import {useEffect, useState} from 'react'
import {ChevronRight} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import {homeCache} from './home-cache'

/** Ana sayfadaki yana kaydırmalı özetler (kripto, altın, gümüş, hisse): fiyat, 24 saatlik değişim, son 24 saatin çizgisi ve 15 dk sinyali. */
type Coin = {symbol: string; display: string; price: number; change: number; volume: number; high: number | null; low: number | null; line: number[]; direction: string; score: number | null}
type Market = {symbol: string; display: string; price: number; change: number; volume: number; category?: string}

// Binance'te en çok işlem gören TradFi sözleşmelerinden üçü; listede BTC ve ETH'den hemen sonra durur.
const TRADFI: Record<string, [string, string]> = {XAUUSDT: ['Altın', 'Gold'], XAGUSDT: ['Gümüş', 'Silver'], NVDAUSDT: ['Nvidia hissesi', 'Nvidia stock']}

const price = (value: number) => value.toLocaleString('tr-TR', {maximumFractionDigits: value >= 100 ? 2 : value >= 1 ? 4 : 8})
const get = async (path: string) => { try { const response = await fetch(`${API_BASE}${path}`, {credentials: 'include'}); return response.ok ? await response.json() : null } catch { return null } }

export default function HomeCoins({onOpen, onAll}: {onOpen: (symbol: string) => void; onAll: () => void}) {
  const en = currentLang() === 'en'
  const [gainers, setGainers] = useState((homeCache.gainers ?? []) as Market[])
  const [coins, setCoins] = useState((homeCache.coins ?? []) as Coin[])
  useEffect(() => {
    let alive = true
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      const [list, found] = await Promise.all([get('/markets?limit=500&tradfi=true'), get('/market-signals')])
      if (!alive || !Array.isArray(list) || !list.length) return
      const sorted = (list as Market[]).slice().sort((a, b) => b.volume - a.volume)
      const liquid = sorted.filter(item => item.category !== 'TRADFI')
      const main = liquid.filter(item => item.symbol === 'BTCUSDT' || item.symbol === 'ETHUSDT')
      const tradfi = Object.keys(TRADFI).map(symbol => sorted.find(item => item.symbol === symbol)).filter((item): item is Market => Boolean(item))
      const top = [...main, ...tradfi, ...liquid.filter(item => !main.includes(item))].slice(0, 10)
      const rising = liquid.slice(0, 100).filter(item => item.change > 0).sort((a, b) => b.change - a.change).slice(0, 3)
      homeCache.gainers = rising
      setGainers(rising)
      const next = await Promise.all(top.map(async market => {
        const candles = await get(`/klines/${encodeURIComponent(market.symbol)}?interval=1h&limit=50`)
        const rows: unknown[] = Array.isArray(candles) ? candles : Array.isArray(candles?.candles) ? candles.candles : []
        const day = rows.slice(-24)
        const field = (row: unknown, index: number, name: 'high' | 'low' | 'close') => Number(Array.isArray(row) ? row[index] : (row as Record<string, unknown>)[name])
        const line = day.map(row => field(row, 4, 'close')).filter(Number.isFinite)
        const highs = day.map(row => field(row, 2, 'high')).filter(Number.isFinite), lows = day.map(row => field(row, 3, 'low')).filter(Number.isFinite)
        const signal = found?.signals?.[market.symbol] as [string, number | null] | undefined
        const known = signal && !(signal[0] === 'BEKLE' && signal[1] === null)
        return {symbol: market.symbol, display: market.display, price: market.price, change: market.change, volume: market.volume, high: highs.length ? Math.max(...highs) : null, low: lows.length ? Math.min(...lows) : null, line, direction: known ? signal[0] : '', score: known ? signal[1] : null}
      }))
      if (!alive) return
      homeCache.coins = next
      setCoins(next)
    }
    void load()
    const timer = window.setInterval(() => void load(), 60_000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  const path = (line: number[]) => {
    const low = Math.min(...line), span = Math.max(...line) - low || 1
    return line.map((value, index) => `${index ? 'L' : 'M'}${(index / (line.length - 1) * 100).toFixed(1)} ${(30 - (value - low) / span * 28).toFixed(1)}`).join('')
  }
  return <><section className="hcoins" aria-label="Briefs">
    <header><b data-i18n-skip>Briefs</b>
      <button type="button" onClick={onAll}>{en ? 'All' : 'Tümü'}<ChevronRight aria-hidden="true"/></button>
    </header>
    {coins.length ? <ol>{coins.map(coin => {
      const tone = coin.change > 0 ? 'up' : coin.change < 0 ? 'down' : ''
      return <li key={coin.symbol}><button type="button" onClick={() => onOpen(coin.symbol)}>
        <span><b>{coin.display.replace('/USDT', '')}</b><em className={tone}>{coin.change > 0 ? '+' : coin.change < 0 ? '−' : ''}{en ? `${Math.abs(coin.change).toFixed(2)}%` : `%${Math.abs(coin.change).toLocaleString('tr-TR', {maximumFractionDigits: 2})}`}</em></span>
        <strong>{price(coin.price)}</strong>
        {coin.line.length > 1 ? <svg className={tone} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path d={path(coin.line)}/></svg> : <i/>}
        {TRADFI[coin.symbol] && !coin.direction ? <small>{TRADFI[coin.symbol][en ? 1 : 0]}<b>24/7</b></small> : <small>{en ? '15m signal' : '15 dk sinyal'}<b className={coin.direction === 'LONG' ? 'up' : coin.direction === 'SHORT' ? 'down' : ''}>{coin.direction === 'LONG' ? 'Long' : coin.direction === 'SHORT' ? 'Short' : coin.direction ? (en ? 'Wait' : 'Bekle') : '—'}{coin.score !== null && (coin.direction === 'LONG' || coin.direction === 'SHORT') ? <>{` · ${Math.round(coin.score)}`}<i>/100</i></> : ''}</b></small>}
      </button></li>
    })}</ol> : <p>{en ? 'Loading…' : 'Yükleniyor…'}</p>}
  </section>
  {gainers.length > 0 && <section className="hgain" aria-label={en ? 'Top gainers' : 'En çok yükselenler'}>
    <header><b>{en ? 'Top gainers today' : 'Günün en çok yükselenleri'}</b></header>
    <ol>{gainers.map(coin => <li key={coin.symbol}><button type="button" onClick={() => onOpen(coin.symbol)}>
      <b>{coin.display.replace('/USDT', '')}</b><span>{price(coin.price)}</span><em>+{en ? `${coin.change.toFixed(2)}%` : `%${coin.change.toLocaleString('tr-TR', {maximumFractionDigits: 2})}`}</em>
    </button></li>)}</ol>
  </section>}</>
}
