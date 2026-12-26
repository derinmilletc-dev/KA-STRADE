import {useEffect, useRef, useState} from 'react'
import {AreaSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, type UTCTimestamp} from 'lightweight-charts'
import {ChartCandlestick, ChartLine} from 'lucide-react'
import {history, type Candle} from './kais-swap'

export const price = (value: number) => `$${value.toLocaleString('en-US', {maximumSignificantDigits: 4, maximumFractionDigits: 12})}`
const RANGES = [7, 30, 0] as const

export default function KaisChart({en, current}: {en: boolean; current: number | null}) {
  const [candles, setCandles] = useState<Candle[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [days, setDays] = useState<number>(7)
  const [candle, setCandle] = useState(false)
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
      grid: {vertLines: {visible: false}, horzLines: {visible: candle, color: 'rgba(255,255,255,.04)'}},
      rightPriceScale: {visible: candle, borderVisible: false, scaleMargins: {top: 0.08, bottom: 0.04}},
      timeScale: {borderVisible: false, fixLeftEdge: true, fixRightEdge: true},
      crosshair: {mode: CrosshairMode.Magnet, horzLine: {visible: false, labelVisible: false}, vertLine: {color: 'rgba(255,255,255,.25)', width: 1, labelBackgroundColor: '#232a35'}},
      handleScroll: false,
      handleScale: false,
      // Telefonda parmak grafikte gezerken sayfa kaymaya devam etsin.
      trackingMode: {exitMode: 0},
      localization: {locale},
    })
    const priceFormat = {type: 'custom' as const, minMove: 1e-12, formatter: (value: number) => value > 1e-12 ? price(value) : ''}
    if (candle) {
      chart.addSeries(CandlestickSeries, {upColor: '#2ebd85', downColor: '#f6465d', wickUpColor: '#2ebd85', wickDownColor: '#f6465d', borderVisible: false, priceLineVisible: false, lastValueVisible: false, priceFormat})
        .setData(shown.map(item => ({...item, time: item.time as UTCTimestamp})))
    } else {
      chart.addSeries(AreaSeries, {lineColor: color, lineWidth: 2, topColor: `${color}33`, bottomColor: `${color}00`,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 5, priceFormat})
        .setData(shown.map(item => ({time: item.time as UTCTimestamp, value: item.close})))
    }
    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove(event => {
      const item = event.time != null ? shown.find(one => one.time === event.time) : undefined
      setHover(item ? {time: item.time, value: item.close} : null)
    })
    return () => { chart.remove(); setHover(null) }
  }, [candles, days, candle, en])

  const high = shown.length ? Math.max(...shown.map(item => item.high)) : null
  const low = shown.length ? Math.min(...shown.map(item => item.low)) : null

  return <div className="kcCard kcChart">
    <div className="kcPrice">
      <b>{now != null ? price(now) : '—'}</b>
      <p>{change != null && <strong data-down={change < 0 || undefined}>{change >= 0 ? '▲' : '▼'} {Math.abs(change).toLocaleString(locale, {maximumFractionDigits: 1})}%</strong>}
        <span>{hover ? date(hover.time) : days ? (en ? `last ${days} days` : `son ${days} gün`) : (en ? 'since first trade' : 'ilk işlemden beri')}</span></p>
    </div>
    {failed ? <p className="kcChartEmpty">{en ? 'Could not load the chart.' : 'Grafik yüklenemedi.'} <button type="button" onClick={load}>{en ? 'Retry' : 'Tekrar dene'}</button></p>
      : !candles ? <p className="kcChartEmpty">{en ? 'Loading chart…' : 'Grafik yükleniyor…'}</p>
      : shown.length < 2 ? <p className="kcChartEmpty">{en ? 'No trades yet.' : 'Henüz işlem yok.'}</p>
      : <div ref={box} className="kcCanvas"/>}
    <div className="kcChartFoot">
      <div role="group" aria-label={en ? 'Range' : 'Aralık'}>{RANGES.map(value => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>{value ? `${value}${en ? 'D' : 'G'}` : en ? 'All' : 'Tümü'}</button>)}</div>
      <button type="button" className="kcKind" aria-label={candle ? (en ? 'Line chart' : 'Çizgi grafik') : (en ? 'Candle chart' : 'Mum grafik')} onClick={() => setCandle(value => !value)}>{candle ? <ChartLine aria-hidden="true"/> : <ChartCandlestick aria-hidden="true"/>}</button>
    </div>
    {high != null && low != null && <p className="kcRange"><span>{en ? 'Low' : 'En düşük'} <b>{price(low)}</b></span><span>{en ? 'High' : 'En yüksek'} <b>{price(high)}</b></span></p>}
  </div>
}
