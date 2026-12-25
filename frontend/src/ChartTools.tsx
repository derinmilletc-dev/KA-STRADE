import {useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode} from 'react'
import {HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {Activity, ChartCandlestick, ChartLine, Crosshair, PenLine, Volume2, VolumeX} from 'lucide-react'
import {bollinger, ema, macd, rsi, type Series} from './chart-indicators'

// MT5 benzeri grafik araçları: göstergeler, artı imleç, çizim ve grafik tipi. Yalnız görüntü; emirlere dokunmaz.
type Candle = {time: number; open: number; high: number; low: number; close: number}
type Bar = {open: number; high: number; low: number; close: number}
type Point = {time: number; price: number}
type Trend = {a: Point; b: Point}
type Extra = {ema: boolean; bb: boolean; rsi: boolean; macd: boolean; line: boolean}
export type DrawMode = 'level' | 'trend' | null

const NONE: Extra = {ema: false, bb: false, rsi: false, macd: false, line: false}
const UP = '#4fa59b', DOWN = '#e05c55'
const load = <T,>(key: string, fallback: T): T => { try { const value = JSON.parse(window.localStorage.getItem(key) || 'null'); return value ?? fallback } catch { return fallback } }
const save = (key: string, value: unknown) => { try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* depolama kapalı */ } }
const quiet = {priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, lineWidth: 1 as const}

export function useChartTools({chart, series, candles, symbol, interval, onBar}: {
  chart: MutableRefObject<IChartApi | null>; series: MutableRefObject<ISeriesApi<'Candlestick'> | null>
  candles: Candle[]; symbol: string; interval: string; onBar: (bar: Bar | null) => void
}) {
  const [extra, setExtra] = useState<Extra>(() => ({...NONE, ...load<Partial<Extra>>('mmt-ind', {})}))
  const [cross, setCross] = useState(false)
  const [draw, setDraw] = useState<DrawMode>(null)
  const [first, setFirst] = useState<Point | null>(null)   // trend çizgisinin ilk noktası
  const [levels, setLevels] = useState<number[]>([])
  const [trends, setTrends] = useState<Trend[]>([])
  const levelKey = `mmt-levels:${symbol}`, trendKey = `mmt-trends:${symbol}:${interval}`

  useEffect(() => { setLevels(load<number[]>(levelKey, [])) }, [levelKey])
  useEffect(() => { setTrends(load<Trend[]>(trendKey, [])); setFirst(null) }, [trendKey])
  const toggle = (name: keyof Extra) => setExtra(current => { const next = {...current, [name]: !current[name]}; save('mmt-ind', next); return next })

  // Gösterge serileri: seçim değişince yeniden kurulur.
  const made = useRef<Record<string, ISeriesApi<'Line'> | ISeriesApi<'Histogram'>>>({})
  useEffect(() => {
    const api = chart.current
    if (!api) return
    const add = (name: string, color: string, pane = 0, more: object = {}) => { made.current[name] = api.addSeries(LineSeries, {...quiet, color, ...more}, pane) }
    if (extra.line) add('close', UP, 0, {lineWidth: 2})
    if (extra.ema) { add('ema9', '#38bdf8'); add('ema21', '#fb7185') }
    if (extra.bb) { add('bbu', '#64748b'); add('bbm', '#64748b', 0, {lineStyle: LineStyle.Dashed}); add('bbl', '#64748b') }
    let pane = 0
    if (extra.rsi) { pane += 1; add('rsi', '#c084fc', pane, {lastValueVisible: true, title: 'RSI'}) }
    if (extra.macd) {
      pane += 1
      made.current.hist = api.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, pane)
      add('macd', '#38bdf8', pane, {title: 'MACD'}); add('signal', '#f0b429', pane)
    }
    api.panes().forEach((item, at) => item.setStretchFactor(at === 0 ? 3 : 1))
    const clear = extra.line ? 'transparent' : null
    series.current?.applyOptions({upColor: clear ?? UP, downColor: clear ?? DOWN, wickUpColor: clear ?? UP, wickDownColor: clear ?? DOWN})
    return () => {
      const created = Object.values(made.current); made.current = {}
      if (chart.current !== api) return
      created.forEach(item => api.removeSeries(item))
    }
  }, [chart, series, extra])
  useEffect(() => {
    const closes = candles.map(item => item.close)
    const put = (name: string, values: Series, color?: (value: number) => string) => made.current[name]?.setData(candles.flatMap((item, at) => values[at] === null ? [] : [{time: item.time as never, value: values[at] as number, ...(color ? {color: color(values[at] as number)} : {})}]))
    put('close', closes)
    if (extra.ema) { put('ema9', ema(closes, 9)); put('ema21', ema(closes, 21)) }
    if (extra.bb) { const band = bollinger(closes); put('bbu', band.upper); put('bbm', band.middle); put('bbl', band.lower) }
    if (extra.rsi) put('rsi', rsi(closes))
    if (extra.macd) { const data = macd(closes); put('macd', data.line); put('signal', data.signal); put('hist', data.histogram, value => value >= 0 ? 'rgba(79,165,155,.6)' : 'rgba(224,92,85,.6)') }
  }, [candles, extra])

  // Çizimler.
  useEffect(() => {
    const target = series.current
    if (!target) return
    const drawn: IPriceLine[] = levels.map(price => target.createPriceLine({price, color: '#f0b429', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: ''}))
    return () => { if (series.current === target) drawn.forEach(line => target.removePriceLine(line)) }
  }, [series, levels])
  const oldest = candles.length ? candles[0].time : 0
  useEffect(() => {
    const api = chart.current
    if (!api || !oldest) return
    const drawn = trends.filter(item => item.a.time >= oldest && item.b.time >= oldest).map(item => {
      const line = api.addSeries(LineSeries, {...quiet, color: '#f0b429', lineWidth: 2, autoscaleInfoProvider: () => null})
      line.setData([item.a, item.b].map(point => ({time: point.time as never, value: point.price})))
      return line
    })
    return () => { if (chart.current === api) drawn.forEach(line => api.removeSeries(line)) }
  }, [chart, trends, oldest])

  /** Dokunulan yerdeki en yakın mum ve fiyat. */
  const locate = useCallback((x: number, y: number) => {
    const api = chart.current, target = series.current
    if (!api || !target || !candles.length) return null
    const logical = api.timeScale().coordinateToLogical(x), price = target.coordinateToPrice(y)
    if (logical === null || price === null || !(price > 0)) return null
    const bar = candles[Math.min(candles.length - 1, Math.max(0, Math.round(Number(logical))))]
    return {bar, price: Number(price.toPrecision(7))}
  }, [chart, series, candles])

  /** Çizim modunda dokunuş. */
  const place = (x: number, y: number) => {
    const at = locate(x, y)
    if (!at) return
    if (draw === 'level') { const next = [...levels, at.price].slice(-10); setLevels(next); save(levelKey, next); setDraw(null); return }
    const point = {time: at.bar.time, price: at.price}
    if (!first) { setFirst(point); return }
    if (first.time === point.time) return
    const [a, b] = first.time < point.time ? [first, point] : [point, first]
    const next = [...trends, {a, b}].slice(-10); setTrends(next); save(trendKey, next); setFirst(null); setDraw(null)
  }
  const aim = (x: number, y: number) => {
    const at = locate(x, y)
    if (!at || !series.current) return
    chart.current?.setCrosshairPosition(at.price, at.bar.time as never, series.current)
    onBar(at.bar)
  }

  // Artı imleç açıkken parmak grafiği kaydırmaz, imleci gezdirir.
  useEffect(() => {
    const api = chart.current
    api?.applyOptions({handleScroll: {pressedMouseMove: !cross, horzTouchDrag: !cross}})
    if (!cross) { api?.clearCrosshairPosition(); onBar(null) }
  }, [chart, cross])  // eslint-disable-line react-hooks/exhaustive-deps

  return {
    extra, toggle,
    cross, setCross: (value: boolean) => { setCross(value); if (value) { setDraw(null); setFirst(null) } },
    draw, setDraw: (value: DrawMode) => { setDraw(value); setFirst(null); if (value) setCross(false) },
    first, place, aim,
    drawings: levels.length + trends.length,
    removeLast: () => {
      if (trends.length) { const next = trends.slice(0, -1); setTrends(next); save(trendKey, next) }
      else { const next = levels.slice(0, -1); setLevels(next); save(levelKey, next) }
    },
    removeAll: () => { setLevels([]); setTrends([]); save(levelKey, []); save(trendKey, []) },
  }
}

export function ChartToolbar({tools, ma, vol, sound, onMa, onVol, onSound, tx}: {
  tools: ReturnType<typeof useChartTools>; ma: boolean; vol: boolean; sound: boolean
  onMa: () => void; onVol: () => void; onSound: () => void; tx: (tr: string, en: string) => string
}) {
  const [open, setOpen] = useState<'ind' | 'draw' | null>(null)
  const {extra, toggle} = tools
  const items: Array<[string, boolean, () => void]> = [
    [tx('Hacim', 'Volume'), vol, onVol], ['MA 20 · 50', ma, onMa], ['EMA 9 · 21', extra.ema, () => toggle('ema')],
    ['Bollinger', extra.bb, () => toggle('bb')], ['RSI', extra.rsi, () => toggle('rsi')], ['MACD', extra.macd, () => toggle('macd')],
  ]
  const button = (label: string, pressed: boolean, click: () => void, icon: ReactNode) =>
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={click}>{icon}</button>
  const pick = (mode: DrawMode) => { tools.setDraw(mode); setOpen(null) }
  return <div className="mmtTooling" data-i18n-skip>
    <div className="mmtPills" role="group" aria-label={tx('Grafik araçları', 'Chart tools')}>
      {button(tx('Göstergeler', 'Indicators'), open === 'ind' || items.some(([, on], at) => on && at > 0), () => setOpen(open === 'ind' ? null : 'ind'), <Activity aria-hidden="true"/>)}
      {button(tx('Artı imleç', 'Crosshair'), tools.cross, () => { setOpen(null); tools.setCross(!tools.cross) }, <Crosshair aria-hidden="true"/>)}
      {button(tx('Çizim', 'Drawing'), open === 'draw' || tools.draw !== null, () => { if (tools.draw) pick(null); else setOpen(open === 'draw' ? null : 'draw') }, <PenLine aria-hidden="true"/>)}
      {button(extra.line ? tx('Mum grafiğine geç', 'Switch to candles') : tx('Çizgi grafiğe geç', 'Switch to line'), false, () => { setOpen(null); toggle('line') }, extra.line ? <ChartCandlestick aria-hidden="true"/> : <ChartLine aria-hidden="true"/>)}
      {button(tx('Dolunca ses ve titreşim', 'Sound and vibration on fill'), sound, onSound, sound ? <Volume2 aria-hidden="true"/> : <VolumeX aria-hidden="true"/>)}
    </div>
    {open === 'ind' && <div className="mmtToolPop" role="group" aria-label={tx('Göstergeler', 'Indicators')}>
      {items.map(([label, on, click]) => <button type="button" key={label} role="switch" aria-checked={on} onClick={click}><span>{label}</span><i aria-hidden="true"/></button>)}
    </div>}
    {open === 'draw' && <div className="mmtToolPop" role="group" aria-label={tx('Çizim', 'Drawing')}>
      <button type="button" onClick={() => pick('level')}><span>{tx('Yatay çizgi', 'Horizontal line')}</span></button>
      <button type="button" onClick={() => pick('trend')}><span>{tx('Trend çizgisi', 'Trend line')}</span></button>
      <button type="button" disabled={!tools.drawings} onClick={() => { tools.removeLast(); setOpen(null) }}><span>{tx('Son çizimi sil', 'Delete last')}</span></button>
      <button type="button" disabled={!tools.drawings} onClick={() => { tools.removeAll(); setOpen(null) }}><span>{tx('Tümünü sil', 'Delete all')}</span></button>
    </div>}
    {tools.draw && <p className="mmtDrawPopHint" role="status">{tools.draw === 'level' ? tx('Çizgi için grafiğe dokun', 'Tap the chart to place the line') : tools.first ? tx('İkinci noktaya dokun', 'Tap the second point') : tx('İlk noktaya dokun', 'Tap the first point')}</p>}
  </div>
}
