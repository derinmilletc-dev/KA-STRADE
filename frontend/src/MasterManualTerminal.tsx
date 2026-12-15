import {useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent} from 'react'
import {CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {ChevronDown, ChevronUp, ChevronsRight, GripHorizontal, Maximize2, Minimize2, Search, TrendingDown, TrendingUp, X, Zap} from 'lucide-react'
import {API_BASE} from './api'
import {fetchWithTimeout} from '../../master-trade-request'
import {useLiveCandles} from '../../useLiveCandles'
import {useBookTicker} from '../../useBookTicker'
import {currentLang} from '../../i18n'
import {
  EXPIRY_CHOICES, SLIPPAGE_CHOICES, DEFAULT_SLIPPAGE, priceFreshness, seenPrice, fillNote, STOP_CHOICES, TARGET_CHOICES, TRAIL_CHOICES, breakevenReady, buildDraft, liquidationGap, movingAverage, repriceProblem, checkTicket, conflictNote, formatPx, formatUsd, handleProblem, limitFromPct, limitProblem,
  lossAtStop, pressOutcome, readPending, readPlan, readPositions, readTickets, type Expiry, type Ticket, type HandleKind, type OpenPosition, type PlanView, type Side,
} from './master-manual-math'
import './master-manual-terminal.css'

// Master > Canlı İşlem > Manuel: tek ekranda coin listesi, grafik, Al/Sat (piyasa ve limit), açık pozisyonlar,
// bekleyen emirler ve grafikte sürüklenen stop/hedef çizgileri.
// Bu bileşen sunucuya kendisi gitmez; emri, kapatmayı, koruma değişikliğini ve iptali üst bileşen (LiveTradingPanel) iletir.
// Sunucu kuralları (risk, limit, sıra, aynı coinde tek işlem) aynen geçerlidir; ekran yalnız bariz hataları önceden yakalar.

export type CoinRow = {symbol: string; display: string; price: number; change: number; volume: number}
export type ManualOrder = {
  symbol: string; direction: Side; order_type: 'MARKET' | 'LIMIT'; margin_usdt: number; leverage: number; limit_price: number | null
  stop_loss: number | null; no_stop?: true; no_targets?: true; tp1?: number; tp2?: number; tp3?: number; tp_split: '60-20-20'; limit_expiry_minutes: 60 | 240 | 1440 | null; intent_id: string
  // Piyasa emrinde: ekranda görülen alış/satış fiyatı ve izin verilen en kötü kayma (%). Sunucu gönderimden hemen önce doğrular.
  seen_price?: number; max_slippage_pct?: number
}
export type ProtectionChange = {stop_loss?: number; tp1?: number; tp2?: number; tp3?: number}
type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}
type Props = {
  rows: CoinRow[]; initialSymbol: string; livePrice: (symbol: string) => number | null
  positions: Array<Record<string, unknown>>; plans: Array<Record<string, unknown>>; orders: Array<Record<string, unknown>>; available: number | null
  ready: boolean; blocker: string; autoRunning: boolean
  oneClick: boolean; onOneClick: (value: boolean) => Promise<void>
  // confirmed=true: kullanıcı az önce onay kutusunda onayladı. false: "tek tıkla" ayarına güvenilir (sunucu ayarı doğrular).
  // Sonuç: added=true ise aynı coine ayrı işlem eklendi; false ise yeni pozisyon açıldı.
  onOrder: (order: ManualOrder, confirmed: boolean) => Promise<{added: boolean; fill?: unknown}>
  onClose: (symbol: string, side: Side, confirmed: boolean) => Promise<void>
  onProtection: (planId: string, change: ProtectionChange, confirmed: boolean) => Promise<void>
  onCancelPending: (planId: string, confirmed: boolean) => Promise<void>
  // Aynı coindeki işlemlerden yalnız birini kapatır (sunucu: /ticket/close).
  onCloseTicket: (planId: string, ticketId: string, confirmed: boolean) => Promise<void>
  // Bugünkü günlük zarar sınırı (sunucudan). null: bilgi yok, ekran sormaz.
  dailyLimit: DailyLimit | null
  onDailyLimit: (mode: 'fixed' | 'auto' | 'none', usdt: number | null) => Promise<void>
  onReduce: (planId: string, percent: 25 | 50 | 75, confirmed: boolean) => Promise<void>
  onTrail: (planId: string, pct: number | null, confirmed: boolean) => Promise<void>
  onReprice: (planId: string, price: number, confirmed: boolean) => Promise<void>
}
export type DailyLimit = {set_today: boolean; mode: 'fixed' | 'auto' | 'none' | null; usdt: number | null; auto_pct: number; fallback_usdt: number | null}

const INTERVALS = ['1m', '5m', '15m', '1h', '4h'] as const
const MARGINS = [10, 25, 50, 100]
const LEVERAGES = [1, 3, 5, 10, 20]
const LIMIT_STEPS = [-2, -1, -0.5, 0.5, 1, 2]
const TERMINAL_PLAN = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL']
const sig = (value: number) => Number(value.toPrecision(7))
const parse = (rows: unknown): Candle[] => (Array.isArray(rows) ? rows : []).map(row => {
  const item = row as Record<string, unknown>
  return {time: Number(item.time), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close), volume: Number(item.volume ?? 0)}
}).filter(candle => [candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite))
const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message.trim() : ''
  if (!raw) return 'İşlem tamamlanamadı. Tekrar dene.'
  const text = raw.toLowerCase()
  if (/insufficient|yetersiz|not enough|-2019|-2018/.test(text) && /margin|marj|teminat|balance|bakiye/.test(text)) return `Yetersiz teminat: kullanılabilir bakiye bu işlem için yetmiyor. Marjini azalt ya da bakiye ekle. (${raw})`
  if (/min.?notional|minimum|en az|-4164|-1111|lot size|step size/.test(text)) return `Emir büyüklüğü borsanın alt sınırının altında. Marjini ya da kaldıracı artır. (${raw})`
  if (/failed to fetch|network|timeout|zaman aşım|bağlan|502|503|504|econn/.test(text)) return 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene. Emir gönderilmedi.'
  if (/reject|reddet|-2010|-2022|-4061/.test(text)) return `Borsa emri reddetti. (${raw})`
  if (/invalid|geçersiz|-1102|-1013|-4003|-4028/.test(text)) return `Emir bilgileri geçersiz. (${raw})`
  return raw
}
const legendPx = (value: number) => value >= 1000 ? value.toLocaleString('tr-TR', {maximumFractionDigits: 1}) : formatPx(value)
const coin = (symbol: string) => symbol.replace('USDT', '')
const formatQty = (value: number) => Number.isFinite(value) ? value.toLocaleString('tr-TR', {maximumFractionDigits: 6}) : '—'
const sideWord = (side: Side) => side === 'LONG' ? 'Long' : 'Short'
const cols = (count: number) => ({'--n': count} as CSSProperties)
type LevelKind = HandleKind | 'limit'
const EN = () => currentLang() === 'en'
const KIND_NAME: Record<LevelKind, string> = {stop: 'Stop', tp1: 'Hedef 1', tp2: 'Hedef 2', tp3: 'Hedef 3', limit: 'Limit'}
const DAILY_CHOICES = [20, 50, 100] as const
const readFlag = (name: string, fallback: boolean) => { try { const value = window.localStorage.getItem(name); return value === null ? fallback : value === '1' } catch { return fallback } }
const writeFlag = (name: string, value: boolean) => { try { window.localStorage.setItem(name, value ? '1' : '0') } catch { /* tarayıcı depolaması kapalı olabilir */ } }

// Son seçimler (marjin, kaldıraç, stop, hedef) bu cihazda hatırlanır; bozuk/eski kayıt varsayılana düşer.
const PREFS_KEY = 'mmt-order-prefs'
type OrderPrefs = {margin: string; leverage: string; stopPct: number; targetSet: number; slippage: number}
const readPrefs = (): OrderPrefs => {
  const fallback: OrderPrefs = {margin: '25', leverage: '5', stopPct: 0, targetSet: 0, slippage: DEFAULT_SLIPPAGE}
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) || 'null') as Partial<OrderPrefs> | null
    if (!raw || typeof raw !== 'object') return fallback
    const margin = typeof raw.margin === 'string' && /^\d+(\.\d+)?$/.test(raw.margin) && Number(raw.margin) >= 5 && Number(raw.margin) <= 100000 ? raw.margin : fallback.margin
    const leverage = typeof raw.leverage === 'string' && /^\d+$/.test(raw.leverage) && Number(raw.leverage) >= 1 && Number(raw.leverage) <= 50 ? raw.leverage : fallback.leverage
    const stopPct = (STOP_CHOICES as readonly number[]).includes(Number(raw.stopPct)) ? Number(raw.stopPct) : fallback.stopPct
    const targetSet = Number.isInteger(raw.targetSet) && Number(raw.targetSet) >= 0 && Number(raw.targetSet) <= TARGET_CHOICES.length ? Number(raw.targetSet) : fallback.targetSet
    const slippage = (SLIPPAGE_CHOICES as readonly number[]).includes(Number(raw.slippage)) ? Number(raw.slippage) : fallback.slippage
    return {margin, leverage, stopPct, targetSet, slippage}
  } catch { return fallback }
}

type Handle = {key: string; kind: LevelKind; price: number; side: Side; planId: string; symbol: string; ghost: boolean}
type Group = {position: OpenPosition; planId: string | null; tickets: Ticket[]}
type Ask = {kind: 'order'; order: ManualOrder; add: boolean} | {kind: 'close'; position: OpenPosition} | {kind: 'ticket'; group: Group; ticket: Ticket} | {kind: 'closeAll'} | {kind: 'level'; handle: Handle; price: number} | {kind: 'cancel'; id: string; symbol: string}
  | {kind: 'action'; text: string; button: string; okText: string; run: (confirmed: boolean) => Promise<void>} | {kind: 'daily'}

export default function MasterManualTerminal({rows, initialSymbol, livePrice, positions, plans, orders, available, ready, blocker, autoRunning, oneClick, onOneClick, onOrder, onClose, onProtection, onCancelPending, onCloseTicket, dailyLimit, onDailyLimit, onReduce, onTrail, onReprice}: Props) {
  const [symbol, setSymbol] = useState(initialSymbol || 'BTCUSDT')
  const [interval, setIntervalValue] = useState<(typeof INTERVALS)[number]>('15m')
  const [prefs] = useState(readPrefs)
  const [margin, setMargin] = useState(prefs.margin)
  const [leverage, setLeverage] = useState(prefs.leverage)
  const [stopPct, setStopPct] = useState<number>(prefs.stopPct)
  const [slippage, setSlippage] = useState<number>(prefs.slippage)   // piyasa emrinde izin verilen en kötü kayma, %
  const [targetSet, setTargetSet] = useState(prefs.targetSet)   // TARGET_CHOICES sırası; TARGET_CHOICES.length = hedefsiz
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET')
  const [limitText, setLimitText] = useState('')
  const [expiry, setExpiry] = useState<Expiry>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [ask, setAsk] = useState<Ask | null>(null)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(0)   // sıradaki emir sayısı (art arda basışlar)
  const queue = useRef<Array<{order: ManualOrder; confirmed: boolean}>>([])
  const chimeRef = useRef<() => void>(() => undefined)
  const draining = useRef(false)
  const [note, setNote] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)
  const [base, setBase] = useState<{key: string; candles: Candle[]; error: boolean} | null>(null)
  const [drag, setDrag] = useState<{key: string; price: number} | null>(null)
  const [layoutTick, setLayoutTick] = useState(0)
  const [showMa, setShowMa] = useState(() => readFlag('mmt-ma', false))
  const [showVol, setShowVol] = useState(() => readFlag('mmt-vol', true))
  const [sound, setSound] = useState(() => readFlag('mmt-sound', true))
  useEffect(() => {
    try { window.localStorage.setItem(PREFS_KEY, JSON.stringify({margin, leverage, stopPct, targetSet, slippage})) } catch { /* depolama kapalı */ }
  }, [margin, leverage, stopPct, targetSet, slippage])
  // Sabit Al/Sat çubuğu: yüzen Al/Sat paneli ekrandan çıkınca (aşağı kaydırınca) görünür; istenirse küçültülür.
  const rootRef = useRef<HTMLElement | null>(null)
  const tradeRef = useRef<HTMLDivElement | null>(null)
  const [rootInView, setRootInView] = useState(true)
  const [tradeInView, setTradeInView] = useState(true)
  const [dockHidden, setDockHidden] = useState(() => readFlag('mmt-dock-hidden', false))
  const [listOpen, setListOpen] = useState(() => readFlag('mmt-list-open', true))
  const [full, setFull] = useState(false)   // tam ekran grafik
  const [flash, setFlash] = useState(false)   // listeden seçilen pozisyonun seviyeleri kısa süre vurgulanır
  const [awayFromLatest, setAwayFromLatest] = useState(false)   // grafik son muma bakmıyorsa "güncele dön" çıkar
  const [hoverBar, setHoverBar] = useState<{open: number; high: number; low: number; close: number} | null>(null)
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const watch = (element: Element | null, apply: (value: boolean) => void) => {
      if (!element) return null
      const observer = new IntersectionObserver(entries => { const last = entries[entries.length - 1]; if (last) apply(last.isIntersecting) }, {threshold: [0, 0.6]})
      observer.observe(element)
      return observer
    }
    const a = watch(rootRef.current, setRootInView)
    const b = watch(tradeRef.current, setTradeInView)
    return () => { a?.disconnect(); b?.disconnect() }
  }, [])
  const [dailyMode, setDailyMode] = useState<'fixed' | 'auto' | 'none'>('fixed')
  const [dailyText, setDailyText] = useState('50')
  const audio = useRef<AudioContext | null>(null)
  const maSeries = useRef<Array<ISeriesApi<'Line'>>>([])
  const volSeries = useRef<ISeriesApi<'Histogram'> | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<IPriceLine[]>([])
  const dragging = useRef<string | null>(null)
  const levelRange = useRef<{min: number; max: number; far: number[]} | null>(null)   // stop/hedefler ölçeğe dahil: görünür aralığın dışında kalmasınlar
  const key = `${symbol}|${interval}`

  const open = useMemo(() => readPositions(positions), [positions])
  const pending = useMemo(() => readPending(plans), [plans])
  const mine = open.filter(item => item.symbol === symbol)
  const minePending = pending.filter(item => item.symbol === symbol)
  const row = rows.find(item => item.symbol === symbol)
  const marginValue = Number(margin)
  const leverageValue = Number(leverage)
  const check = checkTicket(marginValue, leverageValue, available)
  const conflict = conflictNote(symbol, open, autoRunning)
  const loss = lossAtStop(marginValue, leverageValue, stopPct)
  const pendingOnCoin = minePending.length > 0
  const foreignOrders = orders.some(item => String(item.symbol ?? '').toUpperCase() === symbol)
  const adding = mine.length > 0   // bu coinde açık işlem var: yeni basış ayrı işlem olarak eklenir

  useEffect(() => { if (initialSymbol && rows.some(item => item.symbol === initialSymbol)) setSymbol(initialSymbol) }, [initialSymbol])  // eslint-disable-line react-hooks/exhaustive-deps

  // Geçmiş mumlar (REST) + canlı akan son mum.
  useEffect(() => {
    const controller = new AbortController()
    setBase(null)
    void fetchWithTimeout(`${API_BASE}/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=160`, {cache: 'no-store', signal: controller.signal}).then(async response => {
      if (!response.ok) throw new Error('klines')
      const candles = parse(await response.json())
      if (candles.length < 2) throw new Error('empty')
      if (!controller.signal.aborted) setBase({key, candles, error: false})
    }).catch(failure => { if (failure?.name !== 'AbortError' && !controller.signal.aborted) setBase({key, candles: [], error: true}) })
    return () => controller.abort()
  }, [symbol, interval])  // eslint-disable-line react-hooks/exhaustive-deps
  const live = useLiveCandles(symbol, interval, base && base.key === key ? base.candles : [])
  // Fiyat: canlı akan son mum; yoksa panelin canlı fiyatı; o da yoksa liste fiyatı.
  const lastClose = live.candles.length ? live.candles[live.candles.length - 1].close : NaN
  const price = Number.isFinite(lastClose) ? lastClose : livePrice(symbol) ?? (row && Number.isFinite(row.price) ? row.price : NaN)
  // Canlılık: kline ve alış/satış (bookTicker) yayınlarından en yenisi. 5 sn sessizlik "sessiz", 15 sn veya bağlantı yoksa "bayat" (Al/Sat kilitlenir).
  const {book, open: bookOpen} = useBookTicker(symbol)
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const freshness = priceFreshness(Math.max(live.updatedAt, book?.at ?? 0), clock, live.connected || bookOpen)
  const quote = freshness === 'stale' ? null : book
  const buyPx = quote ? quote.ask : price
  const sellPx = quote ? quote.bid : price
  const limitValue = Number(limitText.replace(',', '.'))
  const entry = orderType === 'LIMIT' && Number.isFinite(limitValue) && limitValue > 0 ? limitValue : price
  const noTargets = targetSet >= TARGET_CHOICES.length
  const targetPct = noTargets ? null : TARGET_CHOICES[targetSet]
  const draftLong = buildDraft(entry, 'LONG', stopPct, targetPct)
  const draftShort = buildDraft(entry, 'SHORT', stopPct, targetPct)

  // Coin değişince limit fiyatı eskimesin.
  useEffect(() => { setLimitText(''); setDrag(null); dragging.current = null }, [symbol])
  const switchType = (next: 'MARKET' | 'LIMIT') => {
    setOrderType(next)
    if (next === 'LIMIT' && !limitText && Number.isFinite(price)) setLimitText(String(limitFromPct(price, -0.5)))
  }

  // Grafik bir kez kurulur; veri, çizgiler ve tutamaçlar aşağıda güncellenir.
  useEffect(() => {
    if (!box.current) return
    const container = box.current
    const instance = createChart(container, {
      autoSize: true,
      layout: {background: {type: ColorType.Solid, color: '#0b0f14'}, textColor: '#8b97a7', fontSize: 11},
      grid: {vertLines: {color: '#141b24'}, horzLines: {color: '#141b24'}},
      rightPriceScale: {borderColor: '#1c2530', scaleMargins: {top: 0.22, bottom: 0.1}}, timeScale: {borderColor: '#1c2530', timeVisible: true, rightOffset: 5, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, minBarSpacing: 2},
      handleScale: {axisDoubleClickReset: {time: true, price: true}},
      crosshair: {mode: 0, horzLine: {color: '#4b5a6c', labelBackgroundColor: '#2a3646'}, vertLine: {color: '#4b5a6c', labelBackgroundColor: '#2a3646'}},
    })
    series.current = instance.addSeries(CandlestickSeries, {upColor: '#26a69a', downColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350', borderVisible: false, priceLineColor: '#6b7a8c',
      autoscaleInfoProvider: (original: () => {priceRange: {minValue: number; maxValue: number} | null; margins?: {above: number; below: number}} | null) => {
        const base = original(); const extra = levelRange.current
        if (!base || !base.priceRange || !extra) return base
        // Giriş ve bekleyen emir her zaman ölçeğe girer. Stop ve hedefler en yakından başlayarak, mumlar grafiğin yarısından az
        // kalmayacaksa girer; girmeyenler grafiğin kenarında ok işaretiyle durur (aşağıda), mumlar ezilmez.
        let low = Math.min(base.priceRange.minValue, extra.min), high = Math.max(base.priceRange.maxValue, extra.max)
        const mid = (base.priceRange.minValue + base.priceRange.maxValue) / 2
        const allowed = Math.max((base.priceRange.maxValue - base.priceRange.minValue) * 2.2, high - low)
        for (const value of [...extra.far].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))) {
          const nextLow = Math.min(low, value), nextHigh = Math.max(high, value)
          if (nextHigh - nextLow <= allowed) { low = nextLow; high = nextHigh }
        }
        return {...base, priceRange: {minValue: low, maxValue: high}}
      }})
    maSeries.current = [['#f0b429', 20], ['#a78bfa', 50]].map(([color]) => instance.addSeries(LineSeries, {color: color as string, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false}))
    volSeries.current = instance.addSeries(HistogramSeries, {priceScaleId: 'vol', priceFormat: {type: 'volume'}, priceLineVisible: false, lastValueVisible: false})
    instance.priceScale('vol').applyOptions({scaleMargins: {top: 0.84, bottom: 0}, visible: false})
    chart.current = instance
    const bump = () => {
      setLayoutTick(value => value + 1)
      try { const offset = instance.timeScale().scrollPosition(); setAwayFromLatest(offset < -1.5 || offset > 8) } catch { /* grafik kapanıyor */ }
    }
    instance.timeScale().subscribeVisibleLogicalRangeChange(bump)
    instance.subscribeCrosshairMove(param => {
      const bar = series.current ? param.seriesData.get(series.current) as {open?: number; high?: number; low?: number; close?: number} | undefined : undefined
      setHoverBar(bar && Number.isFinite(bar.open) && Number.isFinite(bar.close) ? {open: bar.open as number, high: bar.high as number, low: bar.low as number, close: bar.close as number} : null)
    })
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(bump) : null
    observer?.observe(container)
    const timer = window.setInterval(bump, 500)   // dikey ölçek değişimi için olay yok; tutamaçlar buradan yerini bulur
    return () => { window.clearInterval(timer); observer?.disconnect(); instance.remove(); chart.current = null; series.current = null; lines.current = []; maSeries.current = []; volSeries.current = null }
  }, [])
  useEffect(() => {
    if (!series.current || !live.candles.length) return
    series.current.setData(live.candles.map(item => ({time: item.time as never, open: item.open, high: item.high, low: item.low, close: item.close})))
    setLayoutTick(value => value + 1)
  }, [live.candles])
  // Göstergeler: 20 ve 50 mumluk ortalama, hacim çubukları (açılıp kapanır, tercih saklanır).
  useEffect(() => {
    const candles = live.candles
    const closes = candles.map(item => item.close)
    ;[20, 50].forEach((length, index) => {
      const target = maSeries.current[index]
      if (!target) return
      const values = movingAverage(closes, length)
      target.setData(showMa ? candles.flatMap((item, at) => values[at] === null ? [] : [{time: item.time as never, value: values[at] as number}]) : [])
    })
    volSeries.current?.setData(showVol ? candles.map(item => ({time: item.time as never, value: Number.isFinite(item.volume) ? item.volume : 0,
      color: item.close >= item.open ? 'rgba(38,166,154,.35)' : 'rgba(239,83,80,.35)'})) : [])
  }, [live.candles, showMa, showVol])
  const firstFit = useRef('')
  useEffect(() => { if (base && base.key === key && base.candles.length && firstFit.current !== key) { firstFit.current = key; chart.current?.timeScale().fitContent() } }, [base, key])

  // Sürüklenebilir seviyeler: yalnız bu coindeki MANUEL planların stop ve hedefleri. Stopsuz pozisyonda soluk "Stop ekle" tutamacı.
  const planRecordFor = useCallback((position: OpenPosition): Record<string, unknown> | null => plans.find(item => {
    const view = readPlan(item)
    const status = String(item.status ?? '').toUpperCase()
    return view !== null && String(item.symbol ?? '').toUpperCase() === position.symbol && view.side === position.side
      && !TERMINAL_PLAN.includes(status) && status !== 'DOLUM BEKLİYOR'
  }) ?? null, [plans])
  const groups = useMemo<Group[]>(() => open.map(position => {
    const record = planRecordFor(position)
    const view = record ? readPlan(record) : null
    return {position, planId: view && view.manual ? view.id : null, tickets: readTickets(view && view.manual ? record : null, position)}
  }), [open, planRecordFor])
  const totalPnl = open.reduce((sum, item) => sum + (Number.isFinite(item.pnl) ? item.pnl : 0), 0)
  const ticketCount = groups.reduce((sum, group) => sum + Math.max(1, group.tickets.length), 0)
  const mineTickets = groups.filter(group => group.position.symbol === symbol).flatMap(group => group.tickets.length > 1 ? group.tickets : [])
  const handles = useMemo<Handle[]>(() => {
    const result: Handle[] = []
    for (const position of mine) {
      const record = planRecordFor(position)
      const plan: PlanView | null = record ? readPlan(record) : null
      if (!plan || !plan.manual) continue
      const add = (kind: HandleKind, value: number | null, ghost = false) => { if (value !== null) result.push({key: `${plan.id}:${kind}`, kind, price: value, side: plan.side, planId: plan.id, symbol: position.symbol, ghost}) }
      if (plan.stop !== null) add('stop', plan.stop)
      else if (Number.isFinite(position.entry)) add('stop', sig(position.entry * (plan.side === 'LONG' ? 0.98 : 1.02)), true)
      add('tp1', plan.targets[0]); add('tp2', plan.targets[1]); add('tp3', plan.targets[2])
    }
    // Bekleyen limit emir: çizgisi sürüklenerek fiyatı değiştirilir.
    for (const item of minePending) result.push({key: `${item.id}:limit`, kind: 'limit', price: item.price, side: item.side, planId: item.id, symbol: item.symbol, ghost: false})
    return result
  }, [mine.map(item => item.planKey).join(','), minePending.map(item => item.id + item.price).join(','), planRecordFor, symbol])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const good = (value: number) => Number.isFinite(value) && value > 0
    const core = [...mine.map(item => item.entry), ...minePending.map(item => item.price), ...handles.filter(item => item.kind === 'limit').map(item => item.price)].filter(good)
    const far = handles.filter(item => item.kind !== 'limit').map(item => item.price).filter(good)
    const next = core.length || far.length ? {min: core.length ? Math.min(...core) : Math.min(...far), max: core.length ? Math.max(...core) : Math.max(...far), far: core.length ? far : []} : null
    const before = levelRange.current
    if (before?.min === next?.min && before?.max === next?.max && before?.far.join() === next?.far.join()) return
    levelRange.current = next
    chart.current?.priceScale('right').applyOptions({autoScale: true})
    setLayoutTick(value => value + 1)
  }, [handles, symbol])  // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (handle: Handle) => drag && drag.key === handle.key ? drag.price : handle.price

  // Çizgiler: açık pozisyonun girişi, stop/hedefler (sürüklerken önizleme), bekleyen limit emirleri ve taslak limit fiyatı.
  const lineSignature = [mine.map(item => item.planKey + item.entry + item.liquidation).join(','), mineTickets.map(item => item.id + item.entry).join(','), handles.map(item => `${item.key}${shown(item)}`).join(','), minePending.map(item => item.id + item.price).join(','), orderType === 'LIMIT' ? entry : ''].join('|')
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    lines.current = []
    const add = (value: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Dashed, label = true) => {
      if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return
      lines.current.push(target.createPriceLine({price: value, color, lineWidth: 1, lineStyle: style, axisLabelVisible: label, title}))
    }
    mineTickets.slice(0, 20).forEach(item => add(item.entry, 'rgba(139,151,167,.45)', '', LineStyle.Dotted, false))   // her işlemin girişi: sade, etiketsiz
    mine.forEach(item => add(item.entry, '#cbd5e1', mineTickets.length > 1 ? (EN() ? 'Average' : 'Ortalama') : `${sideWord(item.side)} ${EN() ? 'entry' : 'giriş'}`, LineStyle.Solid))
    mine.forEach(item => { if (item.liquidation > 0) add(item.liquidation, '#ff8a3d', EN() ? 'Liquidation' : 'Likidasyon', LineStyle.SparseDotted) })
    handles.forEach(item => { if (!item.ghost || (drag && drag.key === item.key)) add(shown(item), item.kind === 'stop' ? '#ef5350' : item.kind === 'limit' ? '#f0b429' : '#4aa3ff', '') })   // adı tutamaçta yazıyor
    if (orderType === 'LIMIT' && Number.isFinite(entry)) add(entry, '#f0b429', EN() ? 'Limit (draft)' : 'Limit (taslak)')
  }, [lineSignature])  // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase().replace('/', '')
    const list = q ? rows.filter(item => item.symbol.includes(q) || (item.display || '').toUpperCase().replace('/', '').includes(q)) : rows
    return list.slice(0, 60)
  }, [rows, query])

  // Emir o anki seçimlerle basışta oluşturulur; art arda basışlar sıraya girer ve sunucuya tek tek gider.
  const buildOrder = (side: Side): ManualOrder | null => {
    const draft = side === 'LONG' ? draftLong : draftShort
    if (!draft) return null
    return {
      symbol, direction: side, order_type: orderType, margin_usdt: marginValue, leverage: leverageValue, limit_price: orderType === 'LIMIT' ? sig(entry) : null,
      stop_loss: draft.stop, ...(draft.stop === null ? {no_stop: true as const} : {}),
      ...(draft.targets === null ? {no_targets: true as const} : {tp1: draft.targets[0], tp2: draft.targets[1], tp3: draft.targets[2]}), tp_split: '60-20-20',
      limit_expiry_minutes: orderType === 'LIMIT' ? expiry : null,
      intent_id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      ...(orderType === 'MARKET' ? {seen_price: sig(seenPrice(side, quote?.bid ?? null, quote?.ask ?? null, price)), max_slippage_pct: slippage} : {}),
    }
  }
  const drain = async () => {
    if (draining.current) return
    draining.current = true
    try {
      while (queue.current.length) {
        setSending(queue.current.length)
        const job = queue.current.shift() as {order: ManualOrder; confirmed: boolean}
        const label = `${coin(job.order.symbol)} ${sideWord(job.order.direction)}`
        try {
          const result = await onOrder(job.order, job.confirmed)
          if (job.order.order_type === 'MARKET') chimeRef.current()
          const filled = job.order.order_type === 'MARKET' ? fillNote(result.fill) : null
          setNote({tone: 'ok', text: job.order.order_type === 'LIMIT' ? `${coin(job.order.symbol)} ${job.order.direction === 'LONG' ? (currentLang() === 'en' ? 'Buy' : 'Al') : (currentLang() === 'en' ? 'Sell' : 'Sat')} limit emri gönderildi. Fiyata gelince dolacak.`
            : `${result.added ? `${label}: yeni işlem eklendi.` : `${label} işlemi açıldı.`}${filled ? ` ${filled}` : ''}`})
        } catch (failure) {
          const skipped = queue.current.length
          queue.current = []   // bir emir reddedildiyse sıradakiler gönderilmez (çoğu aynı sebeple reddedilirdi)
          setNote({tone: 'bad', text: `${label}: ${errorText(failure)}${skipped ? ` Sıradaki ${skipped} emir gönderilmedi.` : ''}`})
        }
      }
    } finally { draining.current = false; setSending(0) }
  }
  const enqueue = (order: ManualOrder, confirmed: boolean) => { queue.current.push({order, confirmed}); setSending(queue.current.length + (draining.current ? 1 : 0)); void drain() }

  const closeOne = useCallback(async (item: OpenPosition, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try { await onClose(item.symbol, item.side, confirmed); setNote({tone: 'ok', text: `${coin(item.symbol)} kapatma emri gönderildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onClose])

  const applyLevel = useCallback(async (handle: Handle, value: number, confirmed: boolean) => {
    const change: ProtectionChange = handle.kind === 'stop' ? {stop_loss: value} : {[handle.kind]: value}   // limit tutamacı buraya gelmez (act ile)
    setBusy(true); setNote(null)
    try { await onProtection(handle.planId, change, confirmed); setNote({tone: 'ok', text: `${coin(handle.symbol)} ${KIND_NAME[handle.kind].toLowerCase()} ${formatPx(value)} olarak güncellendi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false); setDrag(null) }
  }, [onProtection])

  const closeTicketNow = useCallback(async (group: Group, ticket: Ticket, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try {
      if (group.tickets.length <= 1 || !group.planId) await onClose(group.position.symbol, group.position.side, confirmed)
      else await onCloseTicket(group.planId, ticket.id, confirmed)
      setNote({tone: 'ok', text: `${coin(group.position.symbol)} #${ticket.id.slice(1)} kapatıldı.`})
    } catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onClose, onCloseTicket])

  const closeAllNow = useCallback(async (confirmed: boolean) => {
    setBusy(true); setNote(null)
    const failed: string[] = []
    for (const item of open) {
      try { await onClose(item.symbol, item.side, confirmed) } catch (failure) { failed.push(`${coin(item.symbol)}: ${errorText(failure)}`) }
    }
    setBusy(false)
    setNote(failed.length ? {tone: 'bad', text: `Kapatılamayanlar — ${failed.join(' · ')}`} : {tone: 'ok', text: 'Tüm işlemler için kapatma emri gönderildi.'})
  }, [open, onClose])

  const cancelOne = useCallback(async (id: string, cancelSymbol: string, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try { await onCancelPending(id, confirmed); setNote({tone: 'ok', text: `${coin(cancelSymbol)} bekleyen emir iptal edildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onCancelPending])

  // Dolum bildirimi: kısa ses + titreşim (kapatılabilir). Ses bağlamı ilk dokunuşta açılır (tarayıcı kuralı).
  const unlockAudio = () => {
    if (!sound || audio.current) return
    try { const Context = window.AudioContext || (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext; if (Context) audio.current = new Context() } catch { audio.current = null }
  }
  const chime = () => {
    if (!sound) return
    try { navigator.vibrate?.(35) } catch { /* titreşim desteklenmiyor */ }
    const context = audio.current
    if (!context) return
    try {
      void context.resume()
      const oscillator = context.createOscillator(), gain = context.createGain()
      oscillator.type = 'sine'; oscillator.frequency.value = 880
      gain.gain.setValueAtTime(0.0001, context.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.18)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(); oscillator.stop(context.currentTime + 0.2)
    } catch { /* ses çalınamadı: işlem etkilenmez */ }
  }
  chimeRef.current = chime

  // Onay gerektiren tek adımlık işlemler (kısmi kapat, başa baş, iz süren stop, limit fiyatı): tek tıkla açıksa doğrudan.
  const runAction = async (run: (confirmed: boolean) => Promise<void>, confirmed: boolean, okText: string) => {
    setBusy(true); setNote(null)
    try { await run(confirmed); setNote({tone: 'ok', text: okText}) } catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false); setDrag(null) }
  }
  const act = (text: string, button: string, okText: string, run: (confirmed: boolean) => Promise<void>) => {
    if (busy) { setDrag(null); return }
    if (oneClick) void runAction(run, false, okText); else { setRemember(false); setAsk({kind: 'action', text, button, okText, run}) }
  }
  const today = new Date().toISOString().slice(0, 10)   // sunucu da UTC gününü kullanır
  // Ekrana her gün ilk girişte bir kez sorulur (Al/Sat'ı beklemez). "Şimdi değil" denirse o gün bu cihazda tekrar sorulmaz;
  // seçim yapılmazsa genel risk limiti geçerli kalır. Seçim her zaman "Günlük zarar sınırı" satırından değiştirilebilir.
  const markDailyAsked = () => { try { window.localStorage.setItem('mmt-daily-asked', today) } catch { /* depolama kapalı */ } }
  const dailyAskedToday = () => { try { return window.localStorage.getItem('mmt-daily-asked') === today } catch { return false } }
  useEffect(() => {
    if (!dailyLimit || dailyLimit.set_today || ask || dailyAskedToday()) return
    markDailyAsked()
    openDaily()
  }, [dailyLimit?.set_today, dailyLimit === null])  // eslint-disable-line react-hooks/exhaustive-deps
  const openDaily = () => {
    setDailyMode(dailyLimit?.mode ?? 'fixed')
    setDailyText(dailyLimit?.mode === 'fixed' && dailyLimit.usdt ? String(dailyLimit.usdt) : '50')
    setAsk({kind: 'daily'})
  }
  const saveDaily = async () => {
    const amount = Number(dailyText.replace(',', '.'))
    if (dailyMode === 'fixed' && !(amount >= 5)) { setNote({tone: 'bad', text: 'Günlük sınır en az 5 USDT olmalı.'}); return }
    setAsk(null); setBusy(true)
    try {
      await onDailyLimit(dailyMode, dailyMode === 'fixed' ? amount : null)
      markDailyAsked()
      setNote({tone: 'ok', text: dailyMode === 'none' ? 'Bugün için günlük zarar sınırı yok.' : dailyMode === 'auto' ? `Bugün günlük zarar sınırı otomatik (bakiyenin %${dailyLimit?.auto_pct ?? 5}'i).` : `Bugün günlük zarar sınırı ${amount} USDT.`})
    } catch (failure) { setNote({tone: 'bad', text: `Günlük sınır kaydedilemedi. ${errorText(failure)}`}); return } finally { setBusy(false) }
  }

  const focusCoin = (target: string) => {
    setSymbol(target); setFlash(true)
    window.setTimeout(() => setFlash(false), 1600)
    window.requestAnimationFrame(() => {
      box.current?.parentElement?.scrollIntoView({behavior: 'smooth', block: 'start'})
      chart.current?.timeScale().scrollToRealTime()
    })
  }
  const press = (side: Side) => {
    if (!ready) { setNote({tone: 'bad', text: blocker || 'Canlı işlem şu an hazır değil.'}); return }   // sebep hem üstteki uyarıda hem burada görünür
    unlockAudio()
    const outcome = pressOutcome(side, orderType, mine, pendingOnCoin, foreignOrders)
    if (outcome.kind === 'blocked') { setNote({tone: 'bad', text: outcome.text}); return }
    if (!check.ok) { setNote({tone: 'bad', text: check.reason}); return }
    const crossing = orderType === 'LIMIT' ? limitProblem(side, limitValue, price) : null
    if (crossing?.block) { setNote({tone: 'bad', text: crossing.text}); return }
    if (orderType === 'MARKET' && freshness === 'stale') { setNote({tone: 'bad', text: 'Fiyat yenileniyor, canlı fiyat gelince tekrar dene. Emir gönderilmedi.'}); return }
    const order = buildOrder(side)
    if (!order) { setNote({tone: 'bad', text: 'Fiyat henüz gelmedi. Birkaç saniye sonra tekrar dene.'}); return }
    // Tek tıkla açıksa, çakışma yoksa ve limit ters tarafta değilse doğrudan sıraya girer; aksi halde önce sorar.
    if (oneClick && !conflict && !crossing) enqueue(order, false); else { setRemember(false); setAsk({kind: 'order', order, add: outcome.kind === 'add'}) }
  }
  const pressTicket = (group: Group, ticket: Ticket) => { if (busy) return; if (oneClick) void closeTicketNow(group, ticket, false); else { setRemember(false); setAsk({kind: 'ticket', group, ticket}) } }
  const pressCloseAll = () => { if (busy || !open.length) return; if (oneClick) void closeAllNow(false); else { setRemember(false); setAsk({kind: 'closeAll'}) } }
  const pressClose = (item: OpenPosition) => { if (busy) return; if (oneClick) void closeOne(item, false); else { setRemember(false); setAsk({kind: 'close', position: item}) } }
  const pressCancel = (id: string, cancelSymbol: string) => { if (busy) return; if (oneClick) void cancelOne(id, cancelSymbol, false); else { setRemember(false); setAsk({kind: 'cancel', id, symbol: cancelSymbol}) } }
  const confirmAsk = async () => {
    const current = ask
    if (!current) return
    setAsk(null)
    if (remember && !oneClick) { try { await onOneClick(true) } catch (failure) { setNote({tone: 'bad', text: `Tek tıkla ayarı kaydedilemedi. ${errorText(failure)}`}) } }
    if (current.kind === 'order') enqueue(current.order, true)
    else if (current.kind === 'close') await closeOne(current.position, true)
    else if (current.kind === 'ticket') await closeTicketNow(current.group, current.ticket, true)
    else if (current.kind === 'closeAll') await closeAllNow(true)
    else if (current.kind === 'action') await runAction(current.run, true, current.okText)
    else if (current.kind === 'daily') return
    else if (current.kind === 'level') await applyLevel(current.handle, current.price, true)
    else await cancelOne(current.id, current.symbol, true)
  }
  const cancelAsk = () => { setAsk(null); setDrag(null) }

  // Bekleyen limit emir dolunca (listeden düşüp aynı coinde pozisyon belirince) bildir.
  const lastPending = useRef<Map<string, string>>(new Map())
  useEffect(() => {
    const now = new Map(pending.map(item => [item.id, item.symbol]))
    for (const [id, pendingSymbol] of lastPending.current) {
      if (!now.has(id) && open.some(item => item.symbol === pendingSymbol)) {
        chimeRef.current()
        setNote({tone: 'ok', text: `${coin(pendingSymbol)} limit emri doldu.`})
      }
    }
    lastPending.current = now
  }, [pending, open])

  // Klavye (masaüstü): B = Al, S = Sat, Esc = pencereyi kapat. Yazı alanındayken çalışmaz.
  useEffect(() => {
    if (!pickerOpen) return
    const close = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && rootRef.current && !(target instanceof Element && target.closest('.mmtBar'))) { setPickerOpen(false); setQuery('') }
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [pickerOpen])

  useEffect(() => {
    if (!full) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const wrap = box.current?.parentElement ?? null
    const sync = () => { if (wrap && box.current) wrap.style.setProperty('--mmt-top', `${box.current.offsetTop}px`) }
    sync()
    const frame = requestAnimationFrame(sync)
    window.addEventListener('resize', sync)
    return () => { document.body.style.overflow = previous; cancelAnimationFrame(frame); window.removeEventListener('resize', sync); wrap?.style.removeProperty('--mmt-top') }
  }, [full])

  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
    if (event.key === 'Escape') { if (ask) cancelAsk(); else if (pickerOpen) setPickerOpen(false); else if (full) setFull(false); return }
    if (ask || pickerOpen) return
    const key = event.key.toLowerCase()
    if (key === 'b') { event.preventDefault(); press('LONG') }
    else if (key === 's') { event.preventDefault(); press('SHORT') }
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // ---- Tutamaç sürükleme ----
  const plotHeight = () => {
    const total = box.current?.clientHeight ?? 0
    let axis = 28
    try { axis = chart.current?.timeScale().height() ?? 28 } catch { axis = 28 }
    return Math.max(40, total - axis)
  }
  const markFor = (handle: Handle) => { const position = mine.find(item => item.side === handle.side); return position && Number.isFinite(position.mark) ? position.mark : price }
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>, handle: Handle) => {
    if (busy || ask) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragging.current = handle.key
    setDrag({key: handle.key, price: handle.price})
  }
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>, handle: Handle) => {
    if (dragging.current !== handle.key || !box.current || !series.current) return
    const top = box.current.getBoundingClientRect().top
    // Grafik alanının içinde kal: tutamaç dışarı çekilse de ekranda kalır, sürükleme yarıda kesilmez.
    const y = Math.min(Math.max(event.clientY - top, 10), plotHeight() - 10)
    const value = series.current.coordinateToPrice(y)
    if (value !== null && Number.isFinite(value) && value > 0) setDrag({key: handle.key, price: sig(value)})
  }
  const endDrag = (handle: Handle, cancelled: boolean) => {
    if (dragging.current !== handle.key) return
    dragging.current = null
    const value = drag && drag.key === handle.key ? drag.price : handle.price
    if (cancelled || Math.abs(value - handle.price) / handle.price < 0.0002) { setDrag(null); return }   // dokunuş ya da çok küçük kayma: değişiklik yok
    if (handle.kind === 'limit') {
      const record = plans.find(item => String(item.id ?? '') === handle.planId)
      const view = record ? readPlan(record) : null
      const issue = repriceProblem(handle.side, value, view?.stop ?? null, view?.targets[0] ?? null)
      if (issue) { setDrag(null); setNote({tone: 'bad', text: issue}); return }
      act(`${coin(handle.symbol)} limit emri ${formatPx(handle.price)} yerine ${formatPx(value)} olacak.`, 'Onayla ve değiştir', `${coin(handle.symbol)} limit fiyatı ${formatPx(value)} oldu.`,
        confirmed => onReprice(handle.planId, sig(value), confirmed))
      return
    }
    const problem = handleProblem(handle.kind, handle.side, markFor(handle), value)
    if (problem) { setDrag(null); setNote({tone: 'bad', text: problem}); return }
    if (oneClick) void applyLevel(handle, value, false); else { setRemember(false); setAsk({kind: 'level', handle, price: value}) }
  }

  void layoutTick  // tutamaç konumları her turda yeniden hesaplanır
  const positioned: Array<{handle: Handle; y: number; edge?: 'up' | 'down'}> = []
  let edgeUp = 0, edgeDown = 0
  const height = plotHeight()
  for (const handle of handles) {
    const y = series.current?.priceToCoordinate(shown(handle))
    if (y === null || y === undefined || !Number.isFinite(Number(y))) continue
    const active = drag?.key === handle.key
    // Sürüklenen tutamaç her zaman görünür kalır. Görünür alanın dışındaki (uzak) seviye grafiğin kenarında ok ile durur; üst üste binmez.
    if (active) positioned.push({handle, y: Math.min(Math.max(Number(y), 10), height - 10)})
    else if (Number(y) < 8) { positioned.push({handle, y: 62 + edgeUp * 24, edge: 'up'}); edgeUp += 1 }
    else if (Number(y) > height - 8) { positioned.push({handle, y: height - 14 - edgeDown * 24, edge: 'down'}); edgeDown += 1 }
    else positioned.push({handle, y: Number(y)})
  }
  // Kenara sabitlenen etiketler gerçek seviyelerin etiketlerinin üstüne binmesin: boş yere kadar kaydırılır.
  const taken = positioned.filter(item => !item.edge).map(item => item.y)
  for (const item of positioned) {
    if (!item.edge) continue
    const step = item.edge === 'up' ? 24 : -24
    for (let guard = 0; guard < 12 && taken.some(other => Math.abs(other - item.y) < 24); guard += 1) item.y += step
    taken.push(item.y)
  }
  const english = currentLang() === 'en'
  const money = (value: number) => Number.isFinite(value) ? value.toLocaleString(english ? 'en-US' : 'tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : '—'
  const sellWord = english ? 'SELL' : 'SAT'
  const buyWord = english ? 'BUY' : 'AL'
  const limitWord = english ? 'LIMIT' : 'LİMİT'
  const sendingWord = english ? 'sending' : 'gönderiliyor'
  const lastBar = live.candles.length ? live.candles[live.candles.length - 1] : null
  const legend = hoverBar ?? (lastBar ? {open: lastBar.open, high: lastBar.high, low: lastBar.low, close: lastBar.close} : null)
  const limitIssue = orderType === 'LIMIT' ? limitProblem('LONG', limitValue, price) : null
  const limitBlock = limitIssue && limitIssue.block ? limitIssue : null

  return <section className="mmt" data-full={full || undefined} lang={currentLang()} aria-label="Manuel işlem" ref={rootRef}>
    <header className="mmtBar">
      <button type="button" className="mmtCoin" aria-haspopup="listbox" aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}>
        <b>{coin(symbol)}<small>/USDT</small></b>
        <span className="mmtPrice">{formatPx(price)}</span>
        <i className="mmtLiveDot" data-state={freshness} role="img" aria-label={freshness === 'live' ? 'Fiyat canlı' : freshness === 'quiet' ? 'Fiyat sessiz' : 'Fiyat yenileniyor'} title={freshness === 'live' ? 'Fiyat canlı akıyor' : freshness === 'quiet' ? 'Birkaç saniyedir yeni fiyat gelmedi' : 'Canlı fiyat yok, yenileniyor'}/>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toFixed(2)}%</em>}
        <ChevronDown aria-hidden="true"/>
      </button>
      <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
        {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
      </div>
      {pickerOpen && <div className="mmtPicker" role="listbox" aria-label="Coin seç">
        <label className="mmtSearch"><Search aria-hidden="true"/><input autoFocus value={query} enterKeyHint="go" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') { event.currentTarget.blur(); setPickerOpen(false); setQuery('') }
          else if (event.key === 'Enter' && matches.length) { event.preventDefault(); event.currentTarget.blur(); setSymbol(matches[0].symbol); setPickerOpen(false); setQuery('') }
        }} placeholder="BTC, ETH, SOL…" aria-label="Coin ara"/></label>
        <ul>{matches.map(item => <li key={item.symbol}><button type="button" role="option" aria-selected={item.symbol === symbol} onClick={() => { setSymbol(item.symbol); setPickerOpen(false); setQuery('') }}>
          <b>{coin(item.symbol)}</b><span>{formatPx(livePrice(item.symbol) ?? item.price)}</span>
          <em data-tone={item.change >= 0 ? 'up' : 'down'}>{item.change >= 0 ? '+' : ''}{Number(item.change).toFixed(2)}%</em>
        </button></li>)}{matches.length === 0 && <li className="mmtEmpty">Eşleşen coin yok.</li>}</ul>
      </div>}
    </header>

    {!ready && <p className="mmtWarn" role="status">{blocker || 'Canlı işlem şu an hazır değil.'}</p>}

    <div className="mmtChartWrap" data-full={full || undefined} data-flash={flash || undefined}>
      {full && <div className="mmtFullBar">
        <b>{coin(symbol)}</b><span className="mmtPrice">{formatPx(price)}</span>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toFixed(2)}%</em>}
        <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
          {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
        </div>
        <button type="button" className="mmtFullExit" onClick={() => setFull(false)} aria-label="Tam ekrandan çık" title="Tam ekrandan çık"><X aria-hidden="true"/></button>
      </div>}
      <div ref={box} className="mmtChart" aria-label={`${symbol} mum grafiği`}/>
      {base?.error && <p className="mmtChartNote">Grafik verisi alınamadı.</p>}
      <div className="mmtLegend" aria-hidden={legend ? undefined : true}>
        <div className="mmtPills" role="group" aria-label="Göstergeler ve ses">
          <button type="button" aria-pressed={showMa} title="20 ve 50 mumluk ortalama" onClick={() => { setShowMa(!showMa); writeFlag('mmt-ma', !showMa) }}>MA</button>
          <button type="button" aria-pressed={showVol} title="Hacim" onClick={() => { setShowVol(!showVol); writeFlag('mmt-vol', !showVol) }}>Hacim</button>
          <button type="button" aria-pressed={sound} title="Dolunca ses ve titreşim" onClick={() => { setSound(!sound); writeFlag('mmt-sound', !sound) }}>Ses</button>
        </div>
        {legend && <div className="mmtOhlc" data-dir={legend.close >= legend.open ? 'up' : 'down'}>
          <span><i>O</i>{legendPx(legend.open)}</span><span><i>H</i>{legendPx(legend.high)}</span><span><i>L</i>{legendPx(legend.low)}</span><span><i>C</i>{legendPx(legend.close)}</span>
        </div>}
      </div>
      <div className="mmtChartBtns">
        {awayFromLatest && <button type="button" className="mmtJump" onClick={() => chart.current?.timeScale().scrollToRealTime()} aria-label="Son muma dön" title="Son muma dön"><ChevronsRight aria-hidden="true"/><span>Güncel</span></button>}
        <button type="button" className="mmtSizeBtn" onClick={() => setFull(value => !value)} aria-label={full ? 'Tam ekrandan çık' : 'Tam ekran'} aria-pressed={full} title={full ? 'Tam ekrandan çık' : 'Tam ekran'}>{full ? <Minimize2 aria-hidden="true"/> : <Maximize2 aria-hidden="true"/>}</button>
      </div>

      {positioned.map(({handle, y, edge}) => <div key={handle.key} className="mmtHandle" data-edge={edge} data-kind={handle.kind} data-ghost={handle.ghost || undefined} data-active={drag?.key === handle.key || undefined}
        style={{top: Math.max(0, y - 10)}} role="slider" tabIndex={0} aria-label={`${KIND_NAME[handle.kind]} seviyesi, sürükle`} aria-valuenow={shown(handle)}
        onPointerDown={event => startDrag(event, handle)} onPointerMove={event => moveDrag(event, handle)}
        onPointerUp={() => endDrag(handle, false)} onPointerCancel={() => endDrag(handle, true)}>
        <GripHorizontal aria-hidden="true"/><span>{edge ? (edge === 'up' ? '▲ ' : '▼ ') : ''}{handle.ghost ? 'Stop ekle' : handle.kind === 'limit' ? (english ? `${handle.side === 'LONG' ? 'Buy' : 'Sell'} limit` : `Limit ${handle.side === 'LONG' ? 'Al' : 'Sat'}`) : KIND_NAME[handle.kind]}</span><b>{formatPx(shown(handle))}</b>
      </div>)}
      {full && <div className="mmtFullTrade" data-i18n-skip data-blocked={!ready || undefined} data-fresh={freshness}>
        <button type="button" className="sell" onClick={() => press('SHORT')} aria-label={orderType === 'LIMIT' ? `${sellWord} ${limitWord}` : sellWord}><span>{orderType === 'LIMIT' ? sellWord + ' ' + limitWord : sellWord}</span><b>{formatPx(orderType === 'LIMIT' ? entry : sellPx)}</b></button>
        <div className="mmtSize"><b>{Number.isFinite(marginValue) ? marginValue : '–'}</b><small>USDT · {leverageValue}x</small></div>
        <button type="button" className="buy" onClick={() => press('LONG')} aria-label={orderType === 'LIMIT' ? `${buyWord} ${limitWord}` : buyWord}><span>{orderType === 'LIMIT' ? buyWord + ' ' + limitWord : buyWord}</span><b>{formatPx(orderType === 'LIMIT' ? entry : buyPx)}</b></button>
      </div>}
      {full && note && <p className="mmtNote mmtFullNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
    </div>
    <div className="mmtTradeWrap">
    <div className="mmtTrade" role="group" aria-label={`${buyWord} / ${sellWord}`} data-blocked={!ready || undefined} data-fresh={freshness} ref={tradeRef} data-i18n-skip>
      <button type="button" className="sell" onClick={() => press('SHORT')} aria-label={orderType === 'LIMIT' ? `${sellWord} ${limitWord}` : sellWord}>
        <span className="mmtTradeWord"><TrendingDown aria-hidden="true"/>{orderType === 'LIMIT' ? sellWord + ' ' + limitWord : sellWord}</span><b>{formatPx(orderType === 'LIMIT' ? entry : sellPx)}</b>
      </button>
      <div className="mmtSize">{sending > 0 ? <><b>{sending}</b><small>{sendingWord}</small></> : <><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>USDT · {adding && mine[0].leverage ? mine[0].leverage : Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></>}</div>
      <button type="button" className="buy" onClick={() => press('LONG')} aria-label={orderType === 'LIMIT' ? `${buyWord} ${limitWord}` : buyWord}>
        <span className="mmtTradeWord"><TrendingUp aria-hidden="true"/>{orderType === 'LIMIT' ? buyWord + ' ' + limitWord : buyWord}</span><b>{formatPx(orderType === 'LIMIT' ? entry : buyPx)}</b>
      </button>
    </div>
    {note && <p className="mmtNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
    </div>

    <aside className="mmtSide">
    <div className="mmtTicket">
      <div className="mmtRow"><span>Emir</span><div className="mmtChips" style={cols(4)}>
        <button type="button" aria-pressed={orderType === 'MARKET'} onClick={() => switchType('MARKET')}>Piyasa</button>
        <button type="button" aria-pressed={orderType === 'LIMIT'} onClick={() => switchType('LIMIT')}>Limit</button>
      </div></div>
      {orderType === 'LIMIT' && <>
        <div className="mmtRow"><span>Fiyat %</span><div className="mmtChips" style={cols(6)}>
          {LIMIT_STEPS.map(step => <button type="button" key={step} onClick={() => Number.isFinite(price) && setLimitText(String(limitFromPct(price, step)))}>{step > 0 ? '+' : '−'}{String(Math.abs(step)).replace('.', ',')}</button>)}
          <input className="mmtWide" inputMode="decimal" value={limitText} onChange={event => setLimitText(event.target.value.replace(',', '.'))} aria-label="Limit fiyatı"/>
        </div></div>
        <div className="mmtRow"><span>Süre</span><div className="mmtChips" style={cols(4)}>
          {EXPIRY_CHOICES.map(([value, label]) => <button type="button" key={label} aria-pressed={expiry === value} onClick={() => setExpiry(value)}>{label}</button>)}
        </div></div>
        {limitBlock ? <p className="mmtWarn" role="status">{limitBlock.text}</p> : <p className="mmtHint">Al limiti piyasanın altında, Sat limiti üstünde beklenir; ters tarafta emir hemen dolar.</p>}
      </>}
      {orderType === 'MARKET' && <div className="mmtRow"><span>Kayma</span><div className="mmtChips" style={cols(4)} title="Gönderim anında fiyat bu kadardan fazla aleyhine kaymışsa emir gitmez">
        {SLIPPAGE_CHOICES.map(value => <button type="button" key={value} aria-pressed={slippage === value} onClick={() => setSlippage(value)}>%{String(value).replace('.', ',')}</button>)}
      </div></div>}
      <div className="mmtRow"><span>Marjin</span><div className="mmtChips" style={cols(5)}>
        {MARGINS.map(value => <button type="button" key={value} aria-pressed={margin === String(value)} onClick={() => setMargin(String(value))}>{value}</button>)}
        <input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value.replace(',', '.'))} aria-label="Marjin (USDT)"/>
      </div></div>
      <div className="mmtRow" data-off={adding || undefined}><span>Kaldıraç</span><div className="mmtChips" style={cols(6)}>
        {LEVERAGES.map(value => <button type="button" key={value} aria-pressed={leverage === String(value)} onClick={() => setLeverage(String(value))}>{value}x</button>)}
        <input inputMode="numeric" value={leverage} onChange={event => setLeverage(event.target.value.replace(/\D/g, ''))} aria-label="Kaldıraç"/>
      </div></div>
      <div className="mmtRow" data-off={adding || undefined}><span>Stop</span><div className="mmtChips" style={cols(5)}>
        {STOP_CHOICES.map(value => <button type="button" key={value} aria-pressed={stopPct === value} onClick={() => setStopPct(value)}>{value === 0 ? 'Yok' : `%${value}`}</button>)}
      </div></div>
      <div className="mmtRow" data-off={adding || undefined}><span>Hedef</span><div className="mmtChips" style={cols(4)}>
        {TARGET_CHOICES.map((set, index) => <button type="button" key={set.join('-')} aria-pressed={targetSet === index} onClick={() => setTargetSet(index)}>{set.join('-')}%</button>)}
        <button type="button" aria-pressed={noTargets} onClick={() => setTargetSet(TARGET_CHOICES.length)}>Yok</button>
      </div></div>
      {Number.isFinite(marginValue) && Number.isFinite(leverageValue) && <dl className="mmtSummary" aria-label="Emir özeti">
        <div><dt>Kullanılabilir</dt><dd data-i18n-skip data-low={available !== null && Number.isFinite(available) && marginValue > available || undefined}>{available !== null && Number.isFinite(available) ? `${money(available)} USDT` : '–'}</dd></div>
        <div><dt>Teminat</dt><dd data-i18n-skip>{money(marginValue)} USDT</dd></div>
        <div><dt>Pozisyon</dt><dd data-i18n-skip>{money(marginValue * leverageValue)} USDT</dd></div>
        <div><dt>Risk</dt><dd data-i18n-skip>{loss !== null ? `−${money(loss)} USDT` : (english ? 'No stop' : 'Stop yok')}</dd></div>
      </dl>}
      {!adding && <p className="mmtHint">{loss !== null ? `Stopta yaklaşık ${formatUsd(loss)} USDT kaybedersin.` : 'Stop yok: zarar sınırı olmaz. İstersen stop seç.'}{noTargets ? ' Hedef yok: kâr emri konmaz, pozisyonu sen kapatırsın.' : ''}</p>}
      {!adding && noTargets && stopPct === 0 && <p className="mmtWarn" role="status">Stop da hedef de yok: pozisyon kendiliğinden kapanmaz, yalnız sen kapatırsın.</p>}
      {adding && <p className="mmtInfo" role="status">{`${coin(symbol)}: ${sideWord(mine[0].side)} işlemler açık. Aynı yöne her basış yeni bir işlem açar (${margin} USDT, kaldıraç ${mine[0].leverage ?? '—'}x). Stop ve hedef bu coindeki tüm işlemler için ortak; grafikte sürükleyerek değiştir.`}</p>}
      {!adding && pendingOnCoin && <p className="mmtWarn" role="status">{coin(symbol)} için bekleyen limit emir var; dolmasını bekle ya da iptal et.</p>}
      {conflict && <p className="mmtWarn" role="status">{conflict}</p>}
      <button type="button" role="switch" aria-checked={oneClick} className="mmtSwitchRow" onClick={() => { void onOneClick(!oneClick).catch(failure => setNote({tone: 'bad', text: errorText(failure)})) }}>
        <Zap aria-hidden="true"/><span>Tek tıkla işlem</span><i className="mmtSwitch" aria-hidden="true"/>
      </button>
      {dailyLimit && <button type="button" className="mmtDaily" onClick={() => openDaily()}>
        <span>Günlük zarar sınırı</span>
        <b>{!dailyLimit.set_today ? `Seçilmedi${dailyLimit.fallback_usdt ? ` (genel ${formatUsd(Number(dailyLimit.fallback_usdt), 0)} USDT)` : ''}` : dailyLimit.mode === 'none' ? 'Bugün yok' : `${formatUsd(Number(dailyLimit.usdt), 0)} USDT${dailyLimit.mode === 'auto' ? ' · otomatik' : ''}`}</b>
        <em>Değiştir</em>
      </button>}
    </div>

    <div className="mmtPositions">
      <div className="mmtPosHead">
        <button type="button" className="mmtListToggle" aria-expanded={listOpen} onClick={() => { const next = !listOpen; setListOpen(next); writeFlag('mmt-list-open', next) }}>
          <ChevronDown aria-hidden="true" data-open={listOpen || undefined}/><h3>Açık işlemler</h3>{ticketCount > 0 && <em className="mmtCount">{ticketCount}</em>}{pending.length > 0 && <em className="mmtCount" data-pending>{pending.length} bekleyen</em>}
        </button>
      </div>
      {open.length > 0 && <div className="mmtTotal">
        <span>Toplam</span>
        <strong data-tone={totalPnl >= 0 ? 'up' : 'down'}>{totalPnl >= 0 ? '+' : ''}{formatUsd(totalPnl)} USDT</strong>
        <button type="button" className="mmtCloseAll" onClick={pressCloseAll} disabled={busy}>Hepsini kapat</button>
      </div>}
      {open.length === 0 ? <p className="mmtEmpty">Açık işlem yok.</p> : listOpen && groups.map(group => {
        const item = group.position
        const many = group.tickets.length > 1
        const hasDetail = many || (item.symbol === symbol && group.planId !== null)
        const expanded = hasDetail && (groupOpen[item.planKey] ?? (item.symbol === symbol || groups.length === 1))
        return <div className="mmtGroup" key={item.planKey}>
          <div className="mmtGroupRow">
            <button type="button" className="mmtPosMain" onClick={() => focusCoin(item.symbol)}>
              <b>{coin(item.symbol)}</b><i data-side={item.side}>{sideWord(item.side)}{item.leverage ? ` ${item.leverage}x` : ''}</i>
              {many && <em>{group.tickets.length} işlem</em>}
              <small>{many ? (EN() ? 'avg. ' : 'ort. ') : ''}{formatPx(item.entry)} → {formatPx(item.mark)}{liquidationGap(item) !== null ? <> · <span className="mmtLiq" data-near={(liquidationGap(item) as number) < 5 || undefined}>{EN() ? 'liq.' : 'lik.'} {formatPx(item.liquidation)} (%{(liquidationGap(item) as number).toFixed(1).replace('.', ',')})</span></> : null}</small>
            </button>
            <strong data-tone={item.pnl >= 0 ? 'up' : 'down'}>{item.pnl >= 0 ? '+' : ''}{formatUsd(item.pnl)}</strong>
            {many
              ? <button type="button" className="mmtX mmtXText" aria-label={`${coin(item.symbol)} tüm işlemleri kapat`} onClick={() => pressClose(item)} disabled={busy}>Tümü</button>
              : <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} pozisyonunu kapat`} onClick={() => pressClose(item)} disabled={busy}><X aria-hidden="true"/></button>}
          </div>
          {hasDetail && <button type="button" className="mmtMore" aria-expanded={expanded} onClick={() => setGroupOpen(current => ({...current, [item.planKey]: !expanded}))}>
            <ChevronDown aria-hidden="true" data-open={expanded || undefined}/>{expanded ? 'Detayı gizle' : many ? `${group.tickets.length} işlem ve araçlar` : 'Pozisyon araçları'}
          </button>}
          {expanded && item.symbol === symbol && group.planId && (() => {
            const planId = group.planId
            const record = plans.find(entry => String(entry.id ?? '') === planId)
            const view = record ? readPlan(record) : null
            const label = coin(item.symbol)
            return <div className="mmtTools" role="group" aria-label={`${label} pozisyon araçları`}>
              <div className="mmtToolRow"><span>Kısmi kapat</span><div className="mmtChips" style={cols(3)}>
                {([25, 50, 75] as const).map(percent => <button type="button" key={percent} disabled={busy}
                  onClick={() => act(`${label} pozisyonunun %${percent}'i kapatılacak.`, 'Onayla ve kapat', `${label} pozisyonunun %${percent}'i kapatıldı.`, confirmed => onReduce(planId, percent, confirmed))}>%{percent}</button>)}
              </div></div>
              <div className="mmtToolRow"><span>Stop</span><div className="mmtChips" style={cols(1)}>
                <button type="button" disabled={busy || !breakevenReady(item, view?.stop ?? null)} title="Pozisyon kârdayken stopu giriş fiyatına taşır"
                  onClick={() => act(`${label} stopu giriş fiyatına (${formatPx(item.entry)}) taşınacak.`, 'Onayla ve taşı', `${label} stopu girişe taşındı.`, confirmed => onProtection(planId, {stop_loss: sig(item.entry)}, confirmed))}>Başa baş (girişe çek)</button>
              </div></div>
              <div className="mmtToolRow"><span>İz süren</span><div className="mmtChips" style={cols(4)}>
                <button type="button" aria-pressed={view?.trailPct === null} disabled={busy}
                  onClick={() => view?.trailPct !== null && act(`${label} iz süren stop kapatılacak.`, 'Onayla', `${label} iz süren stop kapandı.`, confirmed => onTrail(planId, null, confirmed))}>Kapalı</button>
                {TRAIL_CHOICES.map(pct => <button type="button" key={pct} aria-pressed={view?.trailPct === pct} disabled={busy || view?.stop === null}
                  onClick={() => view?.trailPct !== pct && act(`${label} stopu fiyatı %${String(pct).replace('.', ',')} geriden takip edecek (yalnız kâr yönünde).`, 'Onayla', `${label} iz süren stop %${String(pct).replace('.', ',')} açıldı.`, confirmed => onTrail(planId, pct, confirmed))}>%{String(pct).replace('.', ',')}</button>)}
              </div></div>
              {view?.stop === null && <p className="mmtHint">İz süren stop için önce grafikten stop ekle.</p>}
            </div>
          })()}
          {expanded && many && <ul className="mmtTickets">{group.tickets.map(ticket => <li key={ticket.id}>
            <span className="mmtTicketId">#{ticket.id.slice(1)}</span>
            <span className="mmtTicketBody"><b>{formatQty(ticket.quantity)}</b><small>{formatPx(ticket.entry)}{ticket.unmatched ? ' · eşleşmeyen' : ''}</small></span>
            <strong data-tone={ticket.pnl >= 0 ? 'up' : 'down'}>{ticket.pnl >= 0 ? '+' : ''}{formatUsd(ticket.pnl)}</strong>
            <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} işlem ${ticket.id.slice(1)} kapat`} onClick={() => pressTicket(group, ticket)} disabled={busy}><X aria-hidden="true"/></button>
          </li>)}</ul>}
        </div>
      })}
      {listOpen && pending.length > 0 && <>
        <div className="mmtPosHead mmtSub"><h3>Bekleyen emirler</h3></div>
        <ul>{pending.map(item => <li key={item.id}>
          <button type="button" className="mmtPosMain" onClick={() => focusCoin(item.symbol)}>
            <b>{coin(item.symbol)}</b><i data-side={item.side}>{english ? (item.side === 'LONG' ? 'Buy limit' : 'Sell limit') : (item.side === 'LONG' ? 'Al limit' : 'Sat limit')}</i>
            <small>{formatPx(item.price)}{item.margin !== null ? ` · ${item.margin} USDT` : ''}</small>
          </button>
          <span aria-hidden="true"/>
          <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} bekleyen emri iptal et`} onClick={() => pressCancel(item.id, item.symbol)} disabled={busy}><X aria-hidden="true"/></button>
        </li>)}</ul>
      </>}
    </div>

    </aside>

    {ask && ask.kind === 'daily' && <div className="mmtAsk" role="dialog" aria-modal="true" aria-labelledby="mmt-daily-title">
      <div className="mmtAskCard">
        <h3 id="mmt-daily-title">Bugün için zarar sınırı</h3>
        <p>Bugünkü toplam zararın bu tutara ulaşırsa yeni manuel işlem açılmaz. Zorunlu değil; seçmezsen genel risk limitin geçerli olur. Yarın tekrar sorulur.</p>
        <div className="mmtDailyOptions" role="radiogroup" aria-label="Günlük zarar sınırı">
          <button type="button" role="radio" aria-checked={dailyMode === 'fixed'} onClick={() => setDailyMode('fixed')}><b>Tutar seç</b><small>USDT olarak</small></button>
          <button type="button" role="radio" aria-checked={dailyMode === 'auto'} onClick={() => setDailyMode('auto')}><b>Otomatik</b><small>bakiyenin %{dailyLimit?.auto_pct ?? 5}'i</small></button>
          <button type="button" role="radio" aria-checked={dailyMode === 'none'} onClick={() => setDailyMode('none')}><b>Bugün yok</b><small>sınır koyma</small></button>
        </div>
        {dailyMode === 'fixed' && <div className="mmtChips" style={cols(4)}>
          {DAILY_CHOICES.map(value => <button type="button" key={value} aria-pressed={dailyText === String(value)} onClick={() => setDailyText(String(value))}>{value}</button>)}
          <input inputMode="decimal" value={dailyText} onChange={event => setDailyText(event.target.value.replace(',', '.'))} aria-label="Günlük zarar sınırı (USDT)"/>
        </div>}
        {dailyMode === 'none' && <p className="mmtWarn">Bugün manuel işlemlerde günlük zarar durdurması olmaz.</p>}
        <div className="mmtAskBtns"><button type="button" onClick={cancelAsk}>Şimdi değil</button><button type="button" className="go" onClick={() => void saveDaily()}>Kaydet</button></div>
      </div>
    </div>}
    {ask && ask.kind !== 'daily' && <div className="mmtAsk" role="dialog" aria-modal="true" aria-labelledby="mmt-ask-title">
      <div className="mmtAskCard">
        <h3 id="mmt-ask-title">Emin misin?</h3>
        {ask.kind === 'order' && (ask.add
          ? <p>{coin(ask.order.symbol)} · {sideWord(ask.order.direction)} · yeni işlem · {ask.order.margin_usdt} USDT · stop ve hedef mevcut işlemlerle ortak</p>
          : <p>{coin(ask.order.symbol)} · {sideWord(ask.order.direction)} · {ask.order.order_type === 'LIMIT' ? `limit ${formatPx(ask.order.limit_price ?? NaN)}` : 'piyasa'} · {ask.order.margin_usdt} USDT · {ask.order.leverage}x · {ask.order.stop_loss !== null ? `stop ${formatPx(ask.order.stop_loss)}` : 'stop yok'} · {ask.order.no_targets ? 'hedef yok' : 'hedefli'}</p>)}
        {ask.kind === 'ticket' && <p>{coin(ask.group.position.symbol)} #{ask.ticket.id.slice(1)} ({formatQty(ask.ticket.quantity)}) kapatılacak; diğer işlemler açık kalır.</p>}
        {ask.kind === 'closeAll' && <p>Tüm coinlerdeki açık işlemler ({ticketCount}) piyasa fiyatından kapatılacak.</p>}
        {ask.kind === 'close' && <p>{coin(ask.position.symbol)} {sideWord(ask.position.side)} pozisyonu kapatılacak.</p>}
        {ask.kind === 'level' && <p>{coin(ask.handle.symbol)} {sideWord(ask.handle.side)}: {KIND_NAME[ask.handle.kind].toLowerCase()} {ask.handle.ghost ? 'eklenecek:' : `${formatPx(ask.handle.price)} yerine`} {formatPx(ask.price)} olacak.</p>}
        {ask.kind === 'cancel' && <p>{coin(ask.symbol)} bekleyen emri iptal edilecek.</p>}
        {ask.kind === 'action' && <p>{ask.text}</p>}
        {conflict && ask.kind === 'order' && <p className="mmtWarn">{conflict}</p>}
        {ask.kind === 'order' && ask.order.order_type === 'LIMIT' && limitProblem(ask.order.direction, ask.order.limit_price ?? NaN, price)?.text && <p className="mmtWarn">{limitProblem(ask.order.direction, ask.order.limit_price ?? NaN, price)?.text}</p>}
        {ask.kind === 'order' && <p className="mmtReal">Gerçek para kullanılır.</p>}
        {!oneClick && <label className="mmtRemember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/> Bundan sonra sorma, tek tıkla yap</label>}
        <div className="mmtAskBtns"><button type="button" onClick={cancelAsk}>Vazgeç</button><button type="button" className="go" onClick={() => void confirmAsk()}>{ask.kind === 'order' ? 'Onayla ve aç' : ask.kind === 'close' || ask.kind === 'ticket' || ask.kind === 'closeAll' ? 'Onayla ve kapat' : ask.kind === 'cancel' ? 'Onayla ve iptal et' : ask.kind === 'action' ? ask.button : 'Onayla ve değiştir'}</button></div>
      </div>
    </div>}

    {rootInView && !tradeInView && !ask && !pickerOpen && !full && (dockHidden
      ? <button type="button" className="mmtDockMini" onClick={() => { setDockHidden(false); writeFlag('mmt-dock-hidden', false) }} aria-label="Al/Sat çubuğunu göster" data-blocked={!ready || undefined}>
          <ChevronUp aria-hidden="true"/><span data-i18n-skip>{buyWord} / {sellWord}</span>
        </button>
      : <div className="mmtDock" role="group" aria-label="Hızlı Al ve Sat" data-blocked={!ready || undefined}>
          <button type="button" className="sell" onClick={() => press('SHORT')} data-i18n-skip aria-label={orderType === 'LIMIT' ? `${sellWord} ${limitWord}` : sellWord}><span>{orderType === 'LIMIT' ? sellWord + ' ' + limitWord : sellWord}</span><small>{formatPx(orderType === 'LIMIT' ? entry : sellPx)}</small></button>
          <div className="mmtDockSize">{sending > 0 ? <><b>{sending}</b><small>{sendingWord}</small></> : <><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>USDT · {adding && mine[0].leverage ? mine[0].leverage : Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></>}</div>
          <button type="button" className="buy" onClick={() => press('LONG')} data-i18n-skip aria-label={orderType === 'LIMIT' ? `${buyWord} ${limitWord}` : buyWord}><span>{orderType === 'LIMIT' ? buyWord + ' ' + limitWord : buyWord}</span><small>{formatPx(orderType === 'LIMIT' ? entry : buyPx)}</small></button>
          <button type="button" className="mmtDockHide" onClick={() => { setDockHidden(true); writeFlag('mmt-dock-hidden', true) }} aria-label="Al/Sat çubuğunu küçült"><ChevronDown aria-hidden="true"/></button>
        </div>)}
  </section>
}
