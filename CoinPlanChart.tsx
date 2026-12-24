import {useEffect, useRef, useState} from 'react'
import {CandlestickSeries, ColorType, LineStyle, createChart, type IChartApi, type UTCTimestamp} from 'lightweight-charts'
import {API_BASE} from './frontend/src/api'

// Coin sayfasındaki küçük mum grafiği: giriş, stop ve hedef çizgileriyle. Yalnız okuma.
export type PlanLine = {label: string; price: number; tone: 'entry' | 'stop' | 'target'}
const COLOR = {entry: '#c9cdd6', stop: '#f6465d', target: '#2ebd85'}

export default function CoinPlanChart({symbol, interval, lines}: {symbol: string; interval: string; lines: PlanLine[]}) {
  const box = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const key = lines.map(line => `${line.label}:${line.price}`).join('|')
  useEffect(() => {
    const node = box.current
    if (!node) return
    let chart: IChartApi | null = createChart(node, {
      autoSize: true, handleScroll: false, handleScale: false,
      layout: {background: {type: ColorType.Solid, color: 'transparent'}, textColor: '#8e8e93', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {visible: false}, horzLines: {visible: false}},
      crosshair: {vertLine: {visible: false, labelVisible: false}, horzLine: {visible: false, labelVisible: false}},
      rightPriceScale: {borderVisible: false, scaleMargins: {top: 0.08, bottom: 0.06}, entireTextOnly: true}, timeScale: {borderVisible: false, timeVisible: true, secondsVisible: false},
    })
    const series = chart.addSeries(CandlestickSeries, {
      lastValueVisible: false, priceLineVisible: false, upColor: '#2ebd85', downColor: '#f6465d', wickUpColor: '#2ebd85', wickDownColor: '#f6465d', borderVisible: false,
      // Stop ve hedefler de görünür kalsın diye ölçek onları da kapsar.
      autoscaleInfoProvider: (original: () => {priceRange: {minValue: number; maxValue: number}} | null) => {
        const info = original()
        if (!info || !lines.length) return info
        const prices = lines.map(line => line.price)
        return {...info, priceRange: {minValue: Math.min(info.priceRange.minValue, ...prices), maxValue: Math.max(info.priceRange.maxValue, ...prices)}}
      },
    })
    lines.forEach(line => series.createPriceLine({price: line.price, color: COLOR[line.tone], lineWidth: 1, lineStyle: line.tone === 'entry' ? LineStyle.Solid : LineStyle.Dashed, axisLabelVisible: true, title: line.label}))
    let alive = true
    let first = true
    const load = async () => {
      try {
        const response = await fetch(`${API_BASE}/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=60`, {cache: 'no-store'})
        if (!response.ok) throw new Error('klines')
        const rows = (await response.json() as Record<string, number>[]).map(row => ({time: Number(row.time) as UTCTimestamp, open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close)}))
          .filter(row => [row.time, row.open, row.high, row.low, row.close].every(Number.isFinite))
        if (!alive || !chart) return
        if (rows.length < 2) throw new Error('empty')
        const last = rows[rows.length - 1].close
        const precision = last >= 100 ? 2 : last >= 1 ? 4 : last >= 0.01 ? 6 : 8
        series.applyOptions({priceFormat: {type: 'price', precision, minMove: 1 / 10 ** precision}})
        series.setData(rows)
        if (first) { chart.timeScale().fitContent(); first = false }
        setFailed(false)
      } catch { if (alive && first) setFailed(true) }
    }
    setFailed(false)
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 20000)
    return () => { alive = false; window.clearInterval(timer); chart?.remove(); chart = null }
  }, [symbol, interval, key])
  return <div className="cdChart"><div ref={box} role="img" aria-label={`${symbol} mum grafiği`}/>{failed && <p>Grafik şu an alınamadı.</p>}</div>
}
