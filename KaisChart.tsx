import {useEffect, useRef, useState, type ReactNode} from 'react'
import {AreaSeries, ColorType, createChart, CrosshairMode, type UTCTimestamp} from 'lightweight-charts'
import {history, type Candle} from './kais-swap'

export const price = (value: number) => `$${value.toLocaleString('en-US', {maximumSignificantDigits: 4, maximumFractionDigits: 12})}`
const RANGES = [7, 30, 0] as const

export default function KaisChart({en, current, children}: {en: boolean; current: number | null; children?: ReactNode}) {
  const [candles, setCandles] = useState<Candle[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [days, setDays] = useState<number>(7)
  const [hover, setHover] = useState<{time: number; value: number} | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const locale = en ? 'en-US' : 'tr-TR'
  const date = (time: number) => new Date(time * 1000).toLocaleDateString(locale, {day: 'numeric', month: 'short', timeZone: 'UTC'})

  const load = () => { setFailed(false); history().then(setCandles).catch(() => setFailed(true)) }
  useEffect(load, [])

  const shown = candles ? (days ? candles.slice(-(days + 1)) : candles) : []
  const last = shown.length ? shown[shown.length - 1] : null
  const now = hover?.value ?? current ?? last?.close ?? null
  const change = now != null && shown.length > 1 ? (now / shown[0].close - 1) * 100 : null
  const down = shown.length > 1 && shown[shown.length - 1].close < shown[0].close

  useEffect(() => {
    if (!box.current || shown.length < 2) return
    const color = down ? '#f6465d' : '#2ebd85'
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: 'transparent'}, textColor: '#6b7a8c', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {visible: false}, horzLines: {visible: false}},
      rightPriceScale: {visible: false},
      timeScale: {borderVisible: false, fixLeftEdge: true, fixRightEdge: true},
      crosshair: {mode: CrosshairMode.Magnet, horzLine: {visible: false, labelVisible: false}, vertLine: {color: 'rgba(255,255,255,.25)', width: 1, labelBackgroundColor: '#232a35'}},
      handleScroll: false,
      handleScale: false,
      // Telefonda parmak grafikte gezerken sayfa kaymaya devam etsin.
      trackingMode: {exitMode: 0},
      localization: {locale},
    })
    chart.addSeries(AreaSeries, {lineColor: color, lineWidth: 2, topColor: `${color}24`, bottomColor: `${color}00`, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 5})
      .setData(shown.map(item => ({time: item.time as UTCTimestamp, value: item.close})))
    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove(event => {
      const item = event.time != null ? shown.find(one => one.time === event.time) : undefined
      setHover(item ? {time: item.time, value: item.close} : null)
    })
    return () => { chart.remove(); setHover(null) }
  }, [candles, days, en])

  return <div className="kcCard kcChart">
    <div className="kcPrice">
      <h1>KAIS <span>KAIS / SOL</span></h1>
      <b>{now != null ? price(now) : '—'}</b>
      <p>{change != null && <strong data-down={change < 0 || undefined}>{change >= 0 ? '▲' : '▼'} {Math.abs(change).toLocaleString(locale, {maximumFractionDigits: 1})}%</strong>}
        <span>{hover ? date(hover.time) : days ? (en ? `last ${days} days` : `son ${days} gün`) : (en ? 'since first trade' : 'ilk işlemden beri')}</span></p>
    </div>
    {failed ? <p className="kcChartEmpty">{en ? 'Could not load the chart.' : 'Grafik yüklenemedi.'} <button type="button" onClick={load}>{en ? 'Retry' : 'Tekrar dene'}</button></p>
      : !candles ? <p className="kcChartEmpty">{en ? 'Loading chart…' : 'Grafik yükleniyor…'}</p>
      : shown.length < 2 ? <p className="kcChartEmpty">{en ? 'No trades yet.' : 'Henüz işlem yok.'}</p>
      : <div ref={box} className="kcCanvas"/>}
    <div className="kcRanges" role="group" aria-label={en ? 'Range' : 'Aralık'}>{RANGES.map(value => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>{value ? `${value}${en ? 'D' : 'G'}` : en ? 'All' : 'Tümü'}</button>)}</div>
    {children}
  </div>
}
