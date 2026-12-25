import {useEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {CandlestickSeries, ColorType, createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {Maximize2, X} from 'lucide-react'
import {API_BASE} from './api'
import {fetchWithTimeout} from '../../master-trade-request'
import {useLiveCandles} from '../../useLiveCandles'
import {currentLang} from '../../i18n'
import './auto-watch.css'

// Otomatik ekranı: botun açık işlemini grafikte izleme. Yalnız görüntü; emir göndermez, motora dokunmaz.
type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}
type Row = Record<string, unknown>
type Props = {positions: Row[]; findPlan: (position: Row) => Row | undefined; running: boolean}

const num = (value: unknown) => { const out = Number(value); return Number.isFinite(out) && out > 0 ? out : null }
const parse = (rows: unknown): Candle[] => (Array.isArray(rows) ? rows : []).map(row => {
  const item = row as Row
  return {time: Number(item.time), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close), volume: Number(item.volume ?? 0)}
}).filter(candle => [candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite))
const priceFormat = (value: number) => { const precision = value >= 1000 ? 2 : value >= 1 ? 4 : value >= 0.01 ? 6 : 8; return {type: 'price' as const, precision, minMove: 10 ** -precision} }

function Chart({symbol, levels}: {symbol: string; levels: Array<{price: number; color: string; title: string}>}) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const range = useRef<number[]>([])
  const fitted = useRef('')
  const [base, setBase] = useState<{symbol: string; candles: Candle[]; error: boolean} | null>(null)
  const live = useLiveCandles(symbol, '15m', base && base.symbol === symbol ? base.candles : [])
  useEffect(() => {
    const controller = new AbortController()
    void fetchWithTimeout(`${API_BASE}/klines/${encodeURIComponent(symbol)}?interval=15m&limit=96`, {cache: 'no-store', signal: controller.signal}).then(async response => {
      if (!response.ok) throw new Error('klines')
      const candles = parse(await response.json())
      if (!controller.signal.aborted) setBase({symbol, candles, error: !candles.length})
    }).catch(() => { if (!controller.signal.aborted) setBase({symbol, candles: [], error: true}) })
    return () => controller.abort()
  }, [symbol])
  useEffect(() => {
    if (!box.current) return
    const api = createChart(box.current, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: '#000000'}, textColor: '#c9ccd1', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {visible: false}, horzLines: {color: '#1f1f1f', style: LineStyle.Dashed}},
      rightPriceScale: {borderVisible: false}, timeScale: {borderVisible: false, timeVisible: true},
      // Küçük grafik sayfa kaydırmasını yutmasın: yakınlaştırma ve sürükleme tam ekranda da gerekmez.
      handleScroll: false, handleScale: false,
    })
    series.current = api.addSeries(CandlestickSeries, {upColor: '#4fa59b', downColor: '#e05c55', wickUpColor: '#4fa59b', wickDownColor: '#e05c55', borderVisible: false,
      // Giriş, stop ve hedef çizgileri ölçeğe girer.
      autoscaleInfoProvider: (original: () => {priceRange: {minValue: number; maxValue: number} | null} | null) => {
        const found = original()
        if (!found?.priceRange) return found
        const values = [found.priceRange.minValue, found.priceRange.maxValue, ...range.current]
        return {...found, priceRange: {minValue: Math.min(...values), maxValue: Math.max(...values)}}
      }})
    chart.current = api
    return () => { api.remove(); chart.current = null; series.current = null }
  }, [])
  const signature = levels.map(item => `${item.title}:${item.price}`).join('|')
  useEffect(() => {
    const target = series.current
    if (!target) return
    range.current = levels.map(item => item.price)
    const lines: IPriceLine[] = levels.map(item => target.createPriceLine({price: item.price, color: item.color, title: item.title, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true}))
    return () => { if (series.current === target) lines.forEach(line => target.removePriceLine(line)) }
  }, [signature])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!series.current) return
    const candles = base && base.symbol === symbol ? live.candles : []
    if (candles.length) series.current.applyOptions({priceFormat: priceFormat(candles[candles.length - 1].close)})
    series.current.setData(candles.map(item => ({time: item.time as never, open: item.open, high: item.high, low: item.low, close: item.close})))
    if (candles.length && fitted.current !== symbol) { fitted.current = symbol; chart.current?.timeScale().fitContent() }
  }, [live.candles, base, symbol])
  return <div className="awChart">
    <div ref={box} aria-label={`${symbol} grafiği`}/>
    {base?.symbol === symbol && base.error && <p>{currentLang() === 'en' ? 'Chart data could not be loaded.' : 'Grafik verisi alınamadı.'}</p>}
  </div>
}

export default function AutoWatch({positions, findPlan, running}: Props) {
  const tx = (tr: string, en: string) => currentLang() === 'en' ? en : tr
  const [picked, setPicked] = useState('')
  const [full, setFull] = useState(false)
  const open = positions.filter(item => String(item.symbol ?? ''))
  const keyOf = (item: Row) => `${String(item.symbol).toUpperCase()}|${String(item.direction ?? item.side ?? '')}`
  const current = open.find(item => keyOf(item) === picked) ?? open[0]
  useEffect(() => { if (!current && full) setFull(false) }, [current, full])
  useEffect(() => {
    if (!full) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setFull(false) }
    document.body.classList.add('aw-full-open')
    window.addEventListener('keydown', onKey)
    return () => { document.body.classList.remove('aw-full-open'); window.removeEventListener('keydown', onKey) }
  }, [full])

  if (!current) return <section className="aw awIdle" aria-label={tx('Bot işlemi', 'Bot trade')} data-i18n-skip>
    <b>{running ? tx('Bot fırsat arıyor', 'The bot is looking for a setup') : tx('Açık işlem yok', 'No open trade')}</b>
    <span>{running ? tx('İşlem açınca grafiği burada izlersin.', 'When it opens a trade you can watch it here.') : tx('Botu başlatınca açtığı işlemi burada izlersin.', 'Start the bot to watch its trade here.')}</span>
  </section>

  const symbol = String(current.symbol).toUpperCase()
  const coin = (value: unknown) => String(value).toUpperCase().replace(/USDT$/, '')
  const pnlOf = (item: Row) => Number(item.unrealized_pnl)
  const money = (value: number) => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}` : '—'
  const tone = (value: number) => !Number.isFinite(value) || value === 0 ? undefined : value > 0 ? 'up' : 'down'
  const long = String(current.direction ?? current.side ?? '').toUpperCase() !== 'SHORT'
  const plan = findPlan(current)
  const entry = num(current.entry_price), stop = num(plan?.stop_loss), target = num(Array.isArray(plan?.targets) ? (plan.targets as unknown[])[0] : undefined)
  const levels = [
    ...(target ? [{price: target, color: '#2ebd85', title: tx('Hedef', 'Target')}] : []),
    ...(entry ? [{price: entry, color: '#4c9bff', title: tx('Giriş', 'Entry')}] : []),
    ...(stop ? [{price: stop, color: '#f6465d', title: 'Stop'}] : []),
  ]
  const body = <section className="aw" data-full={full || undefined} aria-label={tx('Bot işlemi', 'Bot trade')} data-i18n-skip>
    <header>
      <div className="awTabs" role="tablist">{open.map(item => <button type="button" role="tab" key={keyOf(item)} aria-selected={keyOf(item) === keyOf(current)} onClick={() => setPicked(keyOf(item))}>
        <b>{coin(item.symbol)}</b><em data-tone={tone(pnlOf(item))}>{money(pnlOf(item))}</em>
      </button>)}</div>
      <button type="button" className="awSize" aria-label={full ? tx('Tam ekrandan çık', 'Exit full screen') : tx('Tam ekran', 'Full screen')} onClick={() => setFull(value => !value)}>{full ? <X aria-hidden="true"/> : <Maximize2 aria-hidden="true"/>}</button>
    </header>
    <Chart key={full ? 'full' : 'small'} symbol={symbol} levels={levels}/>
    <p className="awLine"><span>{coin(symbol)} {long ? tx('al', 'buy') : tx('sat', 'sell')}{current.leverage ? ` ${String(current.leverage)}x` : ''}{stop ? '' : ` · ${tx('stop yok', 'no stop')}`}</span><b data-tone={tone(pnlOf(current))}>{money(pnlOf(current))} USDT</b></p>
  </section>
  return full ? createPortal(body, document.body) : body
}
