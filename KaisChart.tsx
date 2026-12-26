import {useEffect, useRef, useState} from 'react'
import {AreaSeries, ColorType, createChart, type UTCTimestamp} from 'lightweight-charts'
import {history, type Point} from './kais-swap'

export const price = (value: number) => `$${value.toLocaleString('en-US', {maximumSignificantDigits: 4, maximumFractionDigits: 12})}`
const RANGES = [['week', 7], ['month', 30], ['all', 0]] as const

export default function KaisChart({en}: {en: boolean}) {
  const [points, setPoints] = useState<Point[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [days, setDays] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const labels = en ? {week: '7D', month: '30D', all: 'All'} : {week: '7G', month: '30G', all: 'Tümü'}

  const load = () => { setFailed(false); history().then(setPoints).catch(() => setFailed(true)) }
  useEffect(load, [])

  const from = days ? Date.now() / 1000 - days * 86400 : 0
  const shown = points?.filter(point => point.time >= from) ?? []
  const change = shown.length > 1 ? (shown[shown.length - 1].value / shown[0].value - 1) * 100 : null

  useEffect(() => {
    if (!box.current || shown.length < 2) return
    const color = (change ?? 0) < 0 ? '#f87171' : '#34d399'
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: 'transparent'}, textColor: '#7d8da0', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {visible: false}, horzLines: {color: 'rgba(255,255,255,.05)'}},
      rightPriceScale: {borderVisible: false},
      timeScale: {borderVisible: false, timeVisible: days === 7, fixLeftEdge: true, fixRightEdge: true},
      handleScroll: false,
      handleScale: false,
      localization: {locale: en ? 'en-US' : 'tr-TR', priceFormatter: price},
    })
    const series = chart.addSeries(AreaSeries, {lineColor: color, lineWidth: 2, topColor: `${color}38`, bottomColor: `${color}00`, priceLineVisible: false,
      priceFormat: {type: 'custom', minMove: 1e-12, formatter: price}})
    series.setData(shown.map(point => ({time: point.time as UTCTimestamp, value: point.value})))
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [points, days])

  return <div className="kcCard kcChart">
    <div className="kcChartTop">
      <p>{change != null && <b data-down={change < 0 || undefined}>{change >= 0 ? '+' : ''}{change.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: 1})}%</b>}<span>{days ? (en ? `last ${days} days` : `son ${days} gün`) : (en ? 'since first trade' : 'ilk işlemden beri')}</span></p>
      <div role="group" aria-label={en ? 'Range' : 'Aralık'}>{RANGES.map(([key, value]) => <button key={key} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>{labels[key]}</button>)}</div>
    </div>
    {failed ? <p className="kcChartEmpty">{en ? 'Could not load the chart.' : 'Grafik yüklenemedi.'} <button type="button" onClick={load}>{en ? 'Retry' : 'Tekrar dene'}</button></p>
      : !points ? <p className="kcChartEmpty">{en ? 'Loading chart…' : 'Grafik yükleniyor…'}</p>
      : shown.length < 2 ? <p className="kcChartEmpty">{en ? 'No trades in this range.' : 'Bu aralıkta işlem yok.'}</p>
      : <div ref={box} className="kcCanvas"/>}
  </div>
}
