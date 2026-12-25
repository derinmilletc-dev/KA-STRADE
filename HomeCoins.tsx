import {useEffect, useState} from 'react'
import {ChevronRight} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import {homeCache} from './home-cache'

/** Ana sayfadaki yana kaydırmalı coin özetleri: fiyat, 24 saatlik değişim, son 24 saatin çizgisi ve 15 dk sinyali. */
type Coin = {symbol: string; display: string; price: number; change: number; line: number[]; direction: string; score: number | null}
type Market = {symbol: string; display: string; price: number; change: number; volume: number}

const price = (value: number) => value.toLocaleString('tr-TR', {maximumFractionDigits: value >= 100 ? 2 : value >= 1 ? 4 : 8})
const get = async (path: string) => { try { const response = await fetch(`${API_BASE}${path}`, {credentials: 'include'}); return response.ok ? await response.json() : null } catch { return null } }

export default function HomeCoins({onOpen, onAll}: {onOpen: (symbol: string) => void; onAll: () => void}) {
  const en = currentLang() === 'en'
  const [coins, setCoins] = useState((homeCache.coins ?? []) as Coin[])
  useEffect(() => {
    let alive = true
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      const [list, found] = await Promise.all([get('/markets?limit=500'), get('/market-signals')])
      if (!alive || !Array.isArray(list) || !list.length) return
      const top = (list as Market[]).slice().sort((a, b) => b.volume - a.volume).slice(0, 8)
      const next = await Promise.all(top.map(async market => {
        const candles = await get(`/klines/${encodeURIComponent(market.symbol)}?interval=1h&limit=24`)
        const rows: unknown[] = Array.isArray(candles) ? candles : Array.isArray(candles?.candles) ? candles.candles : []
        const line = rows.map(row => Number(Array.isArray(row) ? row[4] : (row as {close?: unknown}).close)).filter(Number.isFinite)
        const signal = found?.signals?.[market.symbol] as [string, number | null] | undefined
        const known = signal && !(signal[0] === 'BEKLE' && signal[1] === null)
        return {symbol: market.symbol, display: market.display, price: market.price, change: market.change, line, direction: known ? signal[0] : '', score: known ? signal[1] : null}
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
  return <section className="hcoins" aria-label={en ? 'Coin briefs' : 'Coin özetleri'}>
    <header><b>{en ? 'Coin briefs' : 'Coin özetleri'}</b>
      <button type="button" onClick={onAll}>{en ? 'All' : 'Tümü'}<ChevronRight aria-hidden="true"/></button>
    </header>
    {coins.length ? <ol>{coins.map(coin => {
      const tone = coin.change > 0 ? 'up' : coin.change < 0 ? 'down' : ''
      return <li key={coin.symbol}><button type="button" onClick={() => onOpen(coin.symbol)}>
        <span><b>{coin.display.replace('/USDT', '')}</b><em className={tone}>{coin.change > 0 ? '+' : coin.change < 0 ? '−' : ''}{en ? `${Math.abs(coin.change).toFixed(2)}%` : `%${Math.abs(coin.change).toLocaleString('tr-TR', {maximumFractionDigits: 2})}`}</em></span>
        <strong>{price(coin.price)}</strong>
        {coin.line.length > 1 ? <svg className={tone} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path d={path(coin.line)}/></svg> : <i/>}
        <small>{en ? '15m signal' : '15 dk sinyal'}<b className={coin.direction === 'LONG' ? 'up' : coin.direction === 'SHORT' ? 'down' : ''}>{coin.direction === 'LONG' ? 'Long' : coin.direction === 'SHORT' ? 'Short' : coin.direction ? (en ? 'Wait' : 'Bekle') : '—'}{coin.score !== null ? ` · ${Math.round(coin.score)}` : ''}</b></small>
      </button></li>
    })}</ol> : <p>{en ? 'Loading coins…' : 'Coinler yükleniyor…'}</p>}
  </section>
}
