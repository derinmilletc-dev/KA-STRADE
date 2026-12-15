import {useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent} from 'react'
import {CandlestickSeries, ColorType, createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {ChevronDown, GripHorizontal, Search, X} from 'lucide-react'
import {API_BASE} from './api'
import {fetchWithTimeout} from '../../master-trade-request'
import {useLiveCandles} from '../../useLiveCandles'
import {
  EXPIRY_CHOICES, STOP_CHOICES, TARGET_CHOICES, buildDraft, checkTicket, conflictNote, formatPx, formatUsd, handleProblem, limitFromPct, limitProblem,
  lossAtStop, readPending, readPlan, readPositions, type Expiry, type HandleKind, type OpenPosition, type PlanView, type Side,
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
}
export type ProtectionChange = {stop_loss?: number; tp1?: number; tp2?: number; tp3?: number}
type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}
type Props = {
  rows: CoinRow[]; initialSymbol: string; livePrice: (symbol: string) => number | null
  positions: Array<Record<string, unknown>>; plans: Array<Record<string, unknown>>; orders: Array<Record<string, unknown>>; available: number | null
  ready: boolean; blocker: string; autoRunning: boolean
  oneClick: boolean; onOneClick: (value: boolean) => Promise<void>
  // confirmed=true: kullanıcı az önce onay kutusunda onayladı. false: "tek tıkla" ayarına güvenilir (sunucu ayarı doğrular).
  onOrder: (order: ManualOrder, confirmed: boolean) => Promise<void>
  onClose: (symbol: string, side: Side, confirmed: boolean) => Promise<void>
  onProtection: (planId: string, change: ProtectionChange, confirmed: boolean) => Promise<void>
  onCancelPending: (planId: string, confirmed: boolean) => Promise<void>
}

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
const errorText = (error: unknown) => error instanceof Error && error.message ? error.message : 'İşlem tamamlanamadı. Tekrar dene.'
const coin = (symbol: string) => symbol.replace('USDT', '')
const sideWord = (side: Side) => side === 'LONG' ? 'Long' : 'Short'
const cols = (count: number) => ({'--n': count} as CSSProperties)
const KIND_NAME: Record<HandleKind, string> = {stop: 'Stop', tp1: 'Hedef 1', tp2: 'Hedef 2', tp3: 'Hedef 3'}

type Handle = {key: string; kind: HandleKind; price: number; side: Side; planId: string; symbol: string; ghost: boolean}
type Ask = {kind: 'order'; side: Side} | {kind: 'close'; position: OpenPosition} | {kind: 'level'; handle: Handle; price: number} | {kind: 'cancel'; id: string; symbol: string}

export default function MasterManualTerminal({rows, initialSymbol, livePrice, positions, plans, orders, available, ready, blocker, autoRunning, oneClick, onOneClick, onOrder, onClose, onProtection, onCancelPending}: Props) {
  const [symbol, setSymbol] = useState(initialSymbol || 'BTCUSDT')
  const [interval, setIntervalValue] = useState<(typeof INTERVALS)[number]>('15m')
  const [margin, setMargin] = useState('25')
  const [leverage, setLeverage] = useState('5')
  const [stopPct, setStopPct] = useState<number>(0)
  const [targetSet, setTargetSet] = useState(0)   // TARGET_CHOICES sırası; TARGET_CHOICES.length = hedefsiz
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET')
  const [limitText, setLimitText] = useState('')
  const [expiry, setExpiry] = useState<Expiry>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [ask, setAsk] = useState<Ask | null>(null)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)
  const [base, setBase] = useState<{key: string; candles: Candle[]; error: boolean} | null>(null)
  const [drag, setDrag] = useState<{key: string; price: number} | null>(null)
  const [layoutTick, setLayoutTick] = useState(0)
  const box = useRef<HTMLDivElement | null>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<IPriceLine[]>([])
  const dragging = useRef<string | null>(null)
  const levelRange = useRef<{min: number; max: number} | null>(null)   // stop/hedefler ölçeğe dahil: görünür aralığın dışında kalmasınlar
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
  // Sunucu aynı coinde tek işleme izin verir: açık pozisyon, bekleyen emir ya da koşullu emir varsa yeni emir reddedilir.
  const occupied = mine.length > 0 || minePending.length > 0 || orders.some(item => String(item.symbol ?? '').toUpperCase() === symbol)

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
      rightPriceScale: {borderColor: '#1c2530', scaleMargins: {top: 0.22, bottom: 0.1}}, timeScale: {borderColor: '#1c2530', timeVisible: true, rightOffset: 6},
      crosshair: {mode: 0, horzLine: {color: '#4b5a6c', labelBackgroundColor: '#2a3646'}, vertLine: {color: '#4b5a6c', labelBackgroundColor: '#2a3646'}},
    })
    series.current = instance.addSeries(CandlestickSeries, {upColor: '#26a69a', downColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350', borderVisible: false, priceLineColor: '#6b7a8c',
      autoscaleInfoProvider: (original: () => {priceRange: {minValue: number; maxValue: number} | null; margins?: {above: number; below: number}} | null) => {
        const base = original(); const extra = levelRange.current
        if (!base || !base.priceRange || !extra) return base
        return {...base, priceRange: {minValue: Math.min(base.priceRange.minValue, extra.min), maxValue: Math.max(base.priceRange.maxValue, extra.max)}}
      }})
    chart.current = instance
    const bump = () => setLayoutTick(value => value + 1)
    instance.timeScale().subscribeVisibleLogicalRangeChange(bump)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(bump) : null
    observer?.observe(container)
    const timer = window.setInterval(bump, 500)   // dikey ölçek değişimi için olay yok; tutamaçlar buradan yerini bulur
    return () => { window.clearInterval(timer); observer?.disconnect(); instance.remove(); chart.current = null; series.current = null; lines.current = [] }
  }, [])
  useEffect(() => {
    if (!series.current || !live.candles.length) return
    series.current.setData(live.candles.map(item => ({time: item.time as never, open: item.open, high: item.high, low: item.low, close: item.close})))
    setLayoutTick(value => value + 1)
  }, [live.candles])
  const firstFit = useRef('')
  useEffect(() => { if (base && base.key === key && base.candles.length && firstFit.current !== key) { firstFit.current = key; chart.current?.timeScale().fitContent() } }, [base, key])

  // Sürüklenebilir seviyeler: yalnız bu coindeki MANUEL planların stop ve hedefleri. Stopsuz pozisyonda soluk "Stop ekle" tutamacı.
  const handles = useMemo<Handle[]>(() => {
    const result: Handle[] = []
    for (const position of mine) {
      const plan: PlanView | null = plans.map(item => ({item, view: readPlan(item)})).filter(entry => entry.view && String(entry.item.symbol ?? '').toUpperCase() === position.symbol
        && entry.view.side === position.side && !TERMINAL_PLAN.includes(String(entry.item.status ?? '').toUpperCase()))
        .map(entry => entry.view as PlanView)[0] ?? null
      if (!plan || !plan.manual) continue
      const add = (kind: HandleKind, value: number | null, ghost = false) => { if (value !== null) result.push({key: `${plan.id}:${kind}`, kind, price: value, side: plan.side, planId: plan.id, symbol: position.symbol, ghost}) }
      if (plan.stop !== null) add('stop', plan.stop)
      else if (Number.isFinite(position.entry)) add('stop', sig(position.entry * (plan.side === 'LONG' ? 0.98 : 1.02)), true)
      add('tp1', plan.targets[0]); add('tp2', plan.targets[1]); add('tp3', plan.targets[2])
    }
    return result
  }, [mine.map(item => item.planKey).join(','), plans, symbol])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const values = [...handles.map(item => item.price), ...mine.map(item => item.entry), ...minePending.map(item => item.price)].filter(value => Number.isFinite(value) && value > 0)
    const next = values.length ? {min: Math.min(...values), max: Math.max(...values)} : null
    const before = levelRange.current
    if (before?.min === next?.min && before?.max === next?.max) return
    levelRange.current = next
    chart.current?.priceScale('right').applyOptions({autoScale: true})
    setLayoutTick(value => value + 1)
  }, [handles, symbol])  // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (handle: Handle) => drag && drag.key === handle.key ? drag.price : handle.price

  // Çizgiler: açık pozisyonun girişi, stop/hedefler (sürüklerken önizleme), bekleyen limit emirleri ve taslak limit fiyatı.
  const lineSignature = [mine.map(item => item.planKey + item.entry).join(','), handles.map(item => `${item.key}${shown(item)}`).join(','), minePending.map(item => item.id + item.price).join(','), orderType === 'LIMIT' ? entry : ''].join('|')
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    lines.current = []
    const add = (value: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Dashed) => {
      if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return
      lines.current.push(target.createPriceLine({price: value, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title}))
    }
    mine.forEach(item => add(item.entry, '#cbd5e1', `${sideWord(item.side)} giriş`, LineStyle.Solid))
    handles.forEach(item => { if (!item.ghost || (drag && drag.key === item.key)) add(shown(item), item.kind === 'stop' ? '#ef5350' : '#4aa3ff', KIND_NAME[item.kind]) })
    minePending.forEach(item => add(item.price, '#f0b429', `Limit ${item.side === 'LONG' ? 'Al' : 'Sat'}`))
    if (orderType === 'LIMIT' && Number.isFinite(entry)) add(entry, '#f0b429', 'Limit (taslak)')
  }, [lineSignature])  // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase().replace('/', '')
    const list = q ? rows.filter(item => item.symbol.includes(q) || (item.display || '').toUpperCase().replace('/', '').includes(q)) : rows
    return list.slice(0, 60)
  }, [rows, query])

  const send = useCallback(async (side: Side, confirmed: boolean) => {
    const draft = side === 'LONG' ? draftLong : draftShort
    if (!draft) { setNote({tone: 'bad', text: 'Fiyat henüz gelmedi. Birkaç saniye sonra tekrar dene.'}); return }
    const order: ManualOrder = {
      symbol, direction: side, order_type: orderType, margin_usdt: marginValue, leverage: leverageValue, limit_price: orderType === 'LIMIT' ? sig(entry) : null,
      stop_loss: draft.stop, ...(draft.stop === null ? {no_stop: true as const} : {}),
      ...(draft.targets === null ? {no_targets: true as const} : {tp1: draft.targets[0], tp2: draft.targets[1], tp3: draft.targets[2]}), tp_split: '60-20-20',
      limit_expiry_minutes: orderType === 'LIMIT' ? expiry : null,
      intent_id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    }
    setBusy(true); setNote(null)
    try {
      await onOrder(order, confirmed)
      setNote({tone: 'ok', text: orderType === 'LIMIT' ? `${coin(symbol)} ${side === 'LONG' ? 'Al' : 'Sat'} limit emri gönderildi. Fiyata gelince dolacak.` : `${coin(symbol)} ${sideWord(side)} emri gönderildi.`})
    } catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [draftLong, draftShort, symbol, orderType, marginValue, leverageValue, entry, expiry, onOrder])

  const closeOne = useCallback(async (item: OpenPosition, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try { await onClose(item.symbol, item.side, confirmed); setNote({tone: 'ok', text: `${coin(item.symbol)} kapatma emri gönderildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onClose])

  const applyLevel = useCallback(async (handle: Handle, value: number, confirmed: boolean) => {
    const change: ProtectionChange = handle.kind === 'stop' ? {stop_loss: value} : {[handle.kind]: value}
    setBusy(true); setNote(null)
    try { await onProtection(handle.planId, change, confirmed); setNote({tone: 'ok', text: `${coin(handle.symbol)} ${KIND_NAME[handle.kind].toLowerCase()} ${formatPx(value)} olarak güncellendi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false); setDrag(null) }
  }, [onProtection])

  const cancelOne = useCallback(async (id: string, cancelSymbol: string, confirmed: boolean) => {
    setBusy(true); setNote(null)
    try { await onCancelPending(id, confirmed); setNote({tone: 'ok', text: `${coin(cancelSymbol)} bekleyen emir iptal edildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false) }
  }, [onCancelPending])

  const press = (side: Side) => {
    if (busy) return
    if (!ready) return  // sebep ekranın üstündeki uyarıda yazıyor
    if (occupied) { setNote({tone: 'bad', text: `${coin(symbol)} için açık pozisyon ya da bekleyen emir var. Aynı coinde ikinci işlem açılamaz; önce onu kapat ya da iptal et.`}); return }
    if (!check.ok) { setNote({tone: 'bad', text: check.reason}); return }
    const crossing = orderType === 'LIMIT' ? limitProblem(side, limitValue, price) : null
    if (crossing?.block) { setNote({tone: 'bad', text: crossing.text}); return }
    // Tek tıkla açıksa, çakışma yoksa ve limit ters tarafta değilse doğrudan gider; aksi halde önce sorar.
    if (oneClick && !conflict && !crossing) void send(side, false); else { setRemember(false); setAsk({kind: 'order', side}) }
  }
  const pressClose = (item: OpenPosition) => { if (busy) return; if (oneClick) void closeOne(item, false); else { setRemember(false); setAsk({kind: 'close', position: item}) } }
  const pressCancel = (id: string, cancelSymbol: string) => { if (busy) return; if (oneClick) void cancelOne(id, cancelSymbol, false); else { setRemember(false); setAsk({kind: 'cancel', id, symbol: cancelSymbol}) } }
  const confirmAsk = async () => {
    const current = ask
    if (!current) return
    setAsk(null)
    if (remember && !oneClick) { try { await onOneClick(true) } catch (failure) { setNote({tone: 'bad', text: `Tek tıkla ayarı kaydedilemedi. ${errorText(failure)}`}) } }
    if (current.kind === 'order') await send(current.side, true)
    else if (current.kind === 'close') await closeOne(current.position, true)
    else if (current.kind === 'level') await applyLevel(current.handle, current.price, true)
    else await cancelOne(current.id, current.symbol, true)
  }
  const cancelAsk = () => { setAsk(null); setDrag(null) }

  // ---- Tutamaç sürükleme ----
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
    const value = series.current.coordinateToPrice(event.clientY - top)
    if (value !== null && Number.isFinite(value) && value > 0) setDrag({key: handle.key, price: sig(value)})
  }
  const endDrag = (handle: Handle, cancelled: boolean) => {
    if (dragging.current !== handle.key) return
    dragging.current = null
    const value = drag && drag.key === handle.key ? drag.price : handle.price
    if (cancelled || Math.abs(value - handle.price) / handle.price < 0.0002) { setDrag(null); return }   // dokunuş ya da çok küçük kayma: değişiklik yok
    const problem = handleProblem(handle.kind, handle.side, markFor(handle), value)
    if (problem) { setDrag(null); setNote({tone: 'bad', text: problem}); return }
    if (oneClick) void applyLevel(handle, value, false); else { setRemember(false); setAsk({kind: 'level', handle, price: value}) }
  }

  void layoutTick  // tutamaç konumları her turda yeniden hesaplanır
  const positioned: Array<{handle: Handle; y: number}> = []
  for (const handle of handles) {
    const y = series.current?.priceToCoordinate(shown(handle))
    const height = box.current?.clientHeight ?? 0
    if (y !== null && y !== undefined && Number.isFinite(Number(y)) && Number(y) >= 8 && Number(y) <= height - 8) positioned.push({handle, y: Number(y)})
  }
  const limitIssue = orderType === 'LIMIT' ? limitProblem('LONG', limitValue, price) : null
  const limitBlock = limitIssue && limitIssue.block ? limitIssue : null

  return <section className="mmt" aria-label="Manuel işlem">
    <header className="mmtBar">
      <button type="button" className="mmtCoin" aria-haspopup="listbox" aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}>
        <b>{coin(symbol)}<small>/USDT</small></b>
        <span className="mmtPrice">{formatPx(price)}</span>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toFixed(2)}%</em>}
        <ChevronDown aria-hidden="true"/>
      </button>
      <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
        {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
      </div>
      {pickerOpen && <div className="mmtPicker" role="listbox" aria-label="Coin seç">
        <label className="mmtSearch"><Search aria-hidden="true"/><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="BTC, ETH, SOL…" aria-label="Coin ara"/></label>
        <ul>{matches.map(item => <li key={item.symbol}><button type="button" role="option" aria-selected={item.symbol === symbol} onClick={() => { setSymbol(item.symbol); setPickerOpen(false); setQuery('') }}>
          <b>{coin(item.symbol)}</b><span>{formatPx(livePrice(item.symbol) ?? item.price)}</span>
          <em data-tone={item.change >= 0 ? 'up' : 'down'}>{item.change >= 0 ? '+' : ''}{Number(item.change).toFixed(2)}%</em>
        </button></li>)}{matches.length === 0 && <li className="mmtEmpty">Eşleşen coin yok.</li>}</ul>
      </div>}
    </header>

    {!ready && <p className="mmtWarn" role="status">{blocker || 'Canlı işlem şu an hazır değil.'}</p>}

    <div className="mmtChartWrap">
      <div ref={box} className="mmtChart" aria-label={`${symbol} mum grafiği`}/>
      {base?.error && <p className="mmtChartNote">Grafik verisi alınamadı.</p>}
      {positioned.map(({handle, y}) => <div key={handle.key} className="mmtHandle" data-kind={handle.kind} data-ghost={handle.ghost || undefined} data-active={drag?.key === handle.key || undefined}
        style={{top: Math.max(0, y - 10)}} role="slider" tabIndex={0} aria-label={`${KIND_NAME[handle.kind]} seviyesi, sürükle`} aria-valuenow={shown(handle)}
        onPointerDown={event => startDrag(event, handle)} onPointerMove={event => moveDrag(event, handle)}
        onPointerUp={() => endDrag(handle, false)} onPointerCancel={() => endDrag(handle, true)}>
        <GripHorizontal aria-hidden="true"/><span>{handle.ghost ? 'Stop ekle' : KIND_NAME[handle.kind]}</span><b>{formatPx(shown(handle))}</b>
      </div>)}
      <div className="mmtTrade" role="group" aria-label="Al ve sat">
        <button type="button" className="sell" onClick={() => press('SHORT')} disabled={busy}><span>{orderType === 'LIMIT' ? 'Sat limit' : 'Sat'}</span><small>{formatPx(orderType === 'LIMIT' ? entry : price)}</small></button>
        <div className="mmtSize"><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>USDT · {Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></div>
        <button type="button" className="buy" onClick={() => press('LONG')} disabled={busy}><span>{orderType === 'LIMIT' ? 'Al limit' : 'Al'}</span><small>{formatPx(orderType === 'LIMIT' ? entry : price)}</small></button>
      </div>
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
      <div className="mmtRow"><span>Marjin</span><div className="mmtChips" style={cols(5)}>
        {MARGINS.map(value => <button type="button" key={value} aria-pressed={margin === String(value)} onClick={() => setMargin(String(value))}>{value}</button>)}
        <input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value.replace(',', '.'))} aria-label="Marjin (USDT)"/>
      </div></div>
      <div className="mmtRow"><span>Kaldıraç</span><div className="mmtChips" style={cols(6)}>
        {LEVERAGES.map(value => <button type="button" key={value} aria-pressed={leverage === String(value)} onClick={() => setLeverage(String(value))}>{value}x</button>)}
        <input inputMode="numeric" value={leverage} onChange={event => setLeverage(event.target.value.replace(/\D/g, ''))} aria-label="Kaldıraç"/>
      </div></div>
      <div className="mmtRow"><span>Stop</span><div className="mmtChips" style={cols(5)}>
        {STOP_CHOICES.map(value => <button type="button" key={value} aria-pressed={stopPct === value} onClick={() => setStopPct(value)}>{value === 0 ? 'Yok' : `%${value}`}</button>)}
      </div></div>
      <div className="mmtRow"><span>Hedef</span><div className="mmtChips" style={cols(4)}>
        {TARGET_CHOICES.map((set, index) => <button type="button" key={set.join('-')} aria-pressed={targetSet === index} onClick={() => setTargetSet(index)}>{set.join('-')}%</button>)}
        <button type="button" aria-pressed={noTargets} onClick={() => setTargetSet(TARGET_CHOICES.length)}>Yok</button>
      </div></div>
      <p className="mmtHint">{loss !== null ? `Stopta yaklaşık ${formatUsd(loss)} USDT kaybedersin.` : 'Stop yok: zarar sınırı olmaz. İstersen stop seç.'}{noTargets ? ' Hedef yok: kâr emri konmaz, pozisyonu sen kapatırsın.' : ''}</p>
      {noTargets && stopPct === 0 && <p className="mmtWarn" role="status">Stop da hedef de yok: pozisyon kendiliğinden kapanmaz, yalnız sen kapatırsın.</p>}
      {occupied && <p className="mmtWarn" role="status">{coin(symbol)} için açık pozisyon ya da bekleyen emir var; aynı coinde ikinci işlem açılamaz. Stop ve hedefi grafikte sürükleyerek değiştirebilirsin.</p>}
      {conflict && <p className="mmtWarn" role="status">{conflict}</p>}
      {note && <p className="mmtNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
    </div>

    <div className="mmtPositions">
      <div className="mmtPosHead"><h3>Açık pozisyonlar</h3>
        <label className="mmtOneClick"><input type="checkbox" checked={oneClick} onChange={event => { void onOneClick(event.target.checked).catch(failure => setNote({tone: 'bad', text: errorText(failure)})) }}/><span>Tek tıkla</span></label>
      </div>
      {open.length === 0 ? <p className="mmtEmpty">Açık pozisyon yok.</p> : <ul>{open.map(item => <li key={item.planKey}>
        <button type="button" className="mmtPosMain" onClick={() => setSymbol(item.symbol)}>
          <b>{coin(item.symbol)}</b><i data-side={item.side}>{sideWord(item.side)}{item.leverage ? ` ${item.leverage}x` : ''}</i>
          <small>{formatPx(item.entry)} → {formatPx(item.mark)}</small>
        </button>
        <strong data-tone={item.pnl >= 0 ? 'up' : 'down'}>{item.pnl >= 0 ? '+' : ''}{formatUsd(item.pnl)}</strong>
        <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} pozisyonunu kapat`} onClick={() => pressClose(item)} disabled={busy}><X aria-hidden="true"/></button>
      </li>)}</ul>}
      {pending.length > 0 && <>
        <div className="mmtPosHead mmtSub"><h3>Bekleyen emirler</h3></div>
        <ul>{pending.map(item => <li key={item.id}>
          <button type="button" className="mmtPosMain" onClick={() => setSymbol(item.symbol)}>
            <b>{coin(item.symbol)}</b><i data-side={item.side}>{item.side === 'LONG' ? 'Al limit' : 'Sat limit'}</i>
            <small>{formatPx(item.price)}{item.margin !== null ? ` · ${item.margin} USDT` : ''}</small>
          </button>
          <span aria-hidden="true"/>
          <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} bekleyen emri iptal et`} onClick={() => pressCancel(item.id, item.symbol)} disabled={busy}><X aria-hidden="true"/></button>
        </li>)}</ul>
      </>}
    </div>

    </aside>

    {ask && <div className="mmtAsk" role="dialog" aria-modal="true" aria-labelledby="mmt-ask-title">
      <div className="mmtAskCard">
        <h3 id="mmt-ask-title">Emin misin?</h3>
        {ask.kind === 'order' && <p>{coin(symbol)} · {sideWord(ask.side)} · {orderType === 'LIMIT' ? `limit ${formatPx(entry)}` : 'piyasa'} · {margin} USDT · {leverage}x · {stopPct > 0 ? `stop %${stopPct}` : 'stop yok'} · {noTargets ? 'hedef yok' : 'hedefli'}</p>}
        {ask.kind === 'close' && <p>{coin(ask.position.symbol)} {sideWord(ask.position.side)} pozisyonu kapatılacak.</p>}
        {ask.kind === 'level' && <p>{coin(ask.handle.symbol)} {sideWord(ask.handle.side)}: {KIND_NAME[ask.handle.kind].toLowerCase()} {ask.handle.ghost ? 'eklenecek:' : `${formatPx(ask.handle.price)} yerine`} {formatPx(ask.price)} olacak.</p>}
        {ask.kind === 'cancel' && <p>{coin(ask.symbol)} bekleyen emri iptal edilecek.</p>}
        {conflict && ask.kind === 'order' && <p className="mmtWarn">{conflict}</p>}
        {ask.kind === 'order' && orderType === 'LIMIT' && limitProblem(ask.side, limitValue, price)?.text && <p className="mmtWarn">{limitProblem(ask.side, limitValue, price)?.text}</p>}
        {ask.kind === 'order' && <p className="mmtReal">Gerçek para kullanılır.</p>}
        {!oneClick && <label className="mmtRemember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/> Bundan sonra sorma, tek tıkla yap</label>}
        <div className="mmtAskBtns"><button type="button" onClick={cancelAsk}>Vazgeç</button><button type="button" className="go" onClick={() => void confirmAsk()}>{ask.kind === 'order' ? 'Onayla ve aç' : ask.kind === 'close' ? 'Onayla ve kapat' : ask.kind === 'cancel' ? 'Onayla ve iptal et' : 'Onayla ve değiştir'}</button></div>
      </div>
    </div>}
  </section>
}
