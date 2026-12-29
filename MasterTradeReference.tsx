import SmartAlerts from './SmartAlerts'
import {takeHandoff} from './plan-handoff'
import TradePlanPanel from './TradePlanPanel'
import MultiWatch from './MultiWatch'
import {defaultPlan, type Plan} from './trade-plan'
import {extractLevels} from './ai-levels'
import {useFavorites} from './use-favorites'
import InfoTip from './InfoTip'
import {currentLang} from './i18n'
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefCallback, type ReactNode} from 'react'
import {readAiNote, subscribeAiNote} from './studio-insights'
import {Activity, Zap, BarChart3, Cable, Camera, Check, ChevronDown, Crosshair, Eraser, LockKeyhole, Minimize2, Minus, PanelRight, Trash2, TrendingUp, Bell, Power, RefreshCw, Settings2, SlidersHorizontal, Wallet, X, ZoomIn, ZoomOut, RotateCcw, TriangleAlert, WifiOff, Grid3X3} from 'lucide-react'
import {type DecisionAnalysis, type TradeDecision, type TriggerMonitor} from './masterTradeDecision'
import {MasterTradeMetricTile, MasterTradeMetricVisual} from './MasterTradeLayout'
import {PremiumBoundary, useMemberAccess} from './premium-access'
import {trLabel} from './master-trade-labels'
import {MasterTradeContextStrip} from './MasterTradeContextStrip'
import {analysisChartLabels, analysisChartRange, analysisPrice, analysisValue, autoTradePresentation, triggerPresentation, MASTER_MTF_INTERVALS} from './master-trade-presentation'
import {liveBlockerMessage, type SharedLiveStatus} from './frontend/src/LiveTradingPanel'
import {CoinIcon} from './src/components/CoinIcon'
import {MasterTradeAccordions} from './MasterTradeAccordions'
import {MasterTradeMarketWatch} from './MasterTradeMarketWatch'
import {MasterTradeCoinPicker} from './MasterTradeCoinPicker'
import {OPEN_STUDIO_EVENT, consumeStudioRequest, takeStudioReturn, requestManualTrade} from './trade-intent'
import type {MarketScore} from './master-market-data'
import type {MasterMarketFeed} from './useMasterMarketQuotes'
import {TRADING_TIMEFRAMES} from './account-settings-api'
import {captureChart} from './chart-ai-client'
import {useLiveCandles} from './useLiveCandles'
import {useFuturesBook} from './useFuturesBook'
import {AnalysisDrawer, RotateOverlay, useExitTransition, useIsolatedFocus, useLandscapeFullscreen} from './MasterTradeFullscreen'
import StudioHomeScreenTip from './StudioHomeScreenTip'
import {DrawingRail} from './MasterTradeDrawingRail'
import StudioQuickTrade, {StudioPositionTabs} from './StudioQuickTrade'
import type {ChartTools, GridChartLine} from './studio-grid'
import {fetchPrefsRemote, mergePrefs, pushPrefsRemote, readPrefsStamp, writePrefsStamp} from './studio-prefs-sync'
import {drawingId, readDrawings, sanitizeDrawings, saveDrawings, type ChartPoint, type DrawMode, type Drawing} from './chart-drawings'
import {fetchRemote, mergeDrawings, pushRemote, readStamp, writeStamp, type SyncRecord} from './studio-drawing-sync'
import {ReplayBar, ReplayToggle, SplitPicker, useKlines} from './StudioSplitReplay'
import {canReplay, clampReplay, replaySlice, replayStart, sanitizeSpeed, speedMs, stepReplay, type ReplayState} from './studio-replay'
import {CHART_TYPES, convertCandles, sanitizeChartType, type ChartType} from './studio-chart-types'
import {alarmDiff, applyServerState, createServerAlarm, deleteServerAlarm, fetchServerState} from './studio-alarm-sync'
import {computeIndicators, overlayExtent, sanitizeIndicators, MAX_ACTIVE_INDICATORS, type IndicatorId} from './studio-indicators'
import StudioLab from './StudioLab'
import {detectPatterns} from './studio-patterns'
import {extentOf, mergeExtents, rebaseCompare, returnCorrelation, type CompareCandle} from './studio-compare'
import {StudioQuickBar, ChartTypePicker, ClosePath, CompareLine, IndicatorLegend, IndicatorPicker, LabToggles, PatternMarkers, VolumeProfileLayer, PriceOverlays, SubPanes} from './StudioIndicatorLayers'
import {ChannelIcon, FibIcon, isProDrawing, MeasureIcon, ProShapes, RectIcon, TextIcon, TextPrompt, type ProDrawing} from './StudioDrawingShapes'
import {advanceDraft, draftPreview} from './studio-draw-geometry'
import './master-trade-reference.css'
import './master-tabs-match.css'
// Sonra yüklenmeli: yatay tam ekran kuralları mobil kuralların üstüne yazar.
import './master-trade-fullscreen.css'
import './studio-pro.css'
import './studio-lux.css'
import BrandLogo from './BrandLogo'
import {isGuest, requireLogin} from './guest-mode'

type Candle = {time: number; open: number; high: number; low: number; close: number; volume: number}
type Props = {
  assistantSlotRef?: RefCallback<HTMLDivElement>;
  chartAiControl?: ReactNode;
  symbol: string; interval: string; query: string; onQuery: (value: string) => void;
  scores: readonly MarketScore[];
  marketFeed: MasterMarketFeed;
  onMarket: (symbol: string) => void; onInterval: (value: string) => void;
  onNavigate: (tab: 'analiz' | 'canli' | 'pozisyonlar' | 'baglanti') => void;
  onAutoTrade: () => void; onRefresh: () => void; refreshing: boolean;
  candles: Candle[]; analysis: DecisionAnalysis | null; decision: TradeDecision; trigger: TriggerMonitor;
  live: SharedLiveStatus | null; price: number | null; change?: number | null; volume?: number | null;
  levelsVisible: boolean; volumeVisible: boolean; onLevels: () => void; onVolume: () => void;
  timeline: Array<{time: string; message: string}>; error: string; dataIssue: string;
  analysisUpdatedAt?: string | null;
  positions?: readonly LivePosition[]; accountCheckedAt?: string | null;
  // Demo İşlem masasının Analiz ekranı: aynı görünüm, ama yalnız demo hesabı. Canlı durum/izin burada kullanılmaz.
  demo?: boolean; demoConnected?: boolean | null;
}
type LivePosition = {symbol: string; position_side?: string; direction?: string; quantity?: number; entry_price?: number; mark_price?: number; unrealized_pnl?: number; leverage?: number | null; stop_loss?: number; tp1?: number; tp2?: number; tp3?: number}
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
const positionSide = (position: LivePosition): 'LONG' | 'SHORT' => position.direction === 'SHORT' || position.position_side === 'SHORT' || Number(position.quantity) < 0 ? 'SHORT' : 'LONG'
// Sayılar ekranın diliyle yazılır (i18n dili bildirir); bildirilmemişse eski varsayılan korunur.
const numberLocale = (fallback: string) => { const lang = (globalThis as {ktLang?: string}).ktLang; return lang === 'en' ? 'en-US' : lang === 'tr' ? 'tr-TR' : fallback }
const fmtSigned = (value: number, digits = 2) => `${value >= 0 ? '+' : '-'}${Math.abs(value).toLocaleString(numberLocale('tr-TR'), {minimumFractionDigits: digits, maximumFractionDigits: digits})}`
// Açık pozisyon kartı: yalnız gösterir. Kâr/zarar canlı mum fiyatıyla hesaplanır; hesap verisi ~15 sn'de bir doğrulanır.
function PositionLiveCard({position, price}: {position: LivePosition; price: number | null}) {
  const side = positionSide(position)
  const sign = side === 'LONG' ? 1 : -1
  const qty = Math.abs(Number(position.quantity) || 0)
  const entry = finite(position.entry_price)
  const now = finite(price) ?? finite(position.mark_price)
  const pnl = entry && now && qty > 0 ? (now - entry) * qty * sign : typeof position.unrealized_pnl === 'number' && Number.isFinite(position.unrealized_pnl) ? position.unrealized_pnl : null
  const lev = finite(position.leverage ?? undefined)
  const margin = entry && qty > 0 && lev ? entry * qty / lev : null
  const pct = pnl !== null && margin ? pnl / margin * 100 : null
  const stop = finite(position.stop_loss), tp1 = finite(position.tp1)
  const away = (target: number | null) => target && now ? Math.abs(target - now) / now * 100 : null
  const lo = side === 'LONG' ? stop : tp1, hi = side === 'LONG' ? tp1 : stop
  const bar = lo && hi && now && hi > lo ? Math.min(100, Math.max(0, (now - lo) / (hi - lo) * 100)) : null
  return <aside className="refPosCard" data-tone={pnl === null ? undefined : pnl >= 0 ? 'up' : 'down'} aria-label="Açık pozisyon">
    <header><i aria-hidden="true"/><b>AÇIK POZİSYON · CANLI</b><span data-side={side}>{side}{lev ? ` ${lev}x` : ''}</span></header>
    <strong>{pnl === null ? '—' : `${fmtSigned(pnl, Math.abs(pnl) < 1 ? 4 : 2)} USDT`}{pct !== null && <small>{fmtSigned(pct)}%</small>}</strong>
    {bar !== null && <><div className="refPosBar" data-side={side}><i style={{left: `${bar}%`}}/></div><div className="refPosEnds"><span>{side === 'LONG' ? 'Stop' : 'TP1'} {analysisPrice(lo)}</span><span>{side === 'LONG' ? 'TP1' : 'Stop'} {analysisPrice(hi)}</span></div></>}
    <dl>
      {entry && <div><dt>Giriş</dt><dd>{analysisPrice(entry)}</dd></div>}
      {now && <div><dt>Anlık</dt><dd>{analysisPrice(now)}</dd></div>}
      {away(stop) !== null && <div><dt>Stopa</dt><dd>%{away(stop)!.toFixed(2)}</dd></div>}
      {away(tp1) !== null && <div><dt>TP1'e</dt><dd>%{away(tp1)!.toFixed(2)}</dd></div>}
    </dl>
    <p>Sadece gösterir · kapatma ve değiştirme Pozisyonlar sekmesinden</p>
  </aside>
}

const numeric = (value: number | null | undefined, suffix = '', decimals = 0) => typeof value === 'number' && Number.isFinite(value)
  ? `${value.toLocaleString(numberLocale('en-US'), {minimumFractionDigits: decimals, maximumFractionDigits: 2})}${suffix}` : '—'
const directionTone = (direction: string) => direction === 'LONG' ? 'positive' : direction === 'SHORT' ? 'negative' : 'neutral'
const candleTime = (time: number) => new Date(time < 1e12 ? time * 1000 : time).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'})

const DRAW_HINTS: Partial<Record<DrawMode, string>> = {
  alarm: 'Alarm kurmak istediğin fiyata tıkla.', hline: 'Çizgiyi koymak istediğin fiyata tıkla.', trend: 'Başlangıç ve bitiş noktasına tıkla.',
  fib: 'Hareketin başlangıcına, sonra ucuna tıkla.', rect: 'İki köşeye tıkla.', measure: 'Ölçmek için iki noktaya tıkla.',
  channel: 'Önce iki nokta (ana çizgi), sonra paralel çizginin geçeceği üçüncü noktaya tıkla.', text: 'Notu koymak istediğin noktaya tıkla.',
}
type ChartPrefs = {grid: boolean; axis: boolean; crosshair: boolean; indicators: IndicatorId[]; chartType: ChartType; split: boolean; splitInterval: string; profile: boolean; patterns: boolean; compare: string}
const CHART_PREFS_KEY = 'kaistrade-chart-prefs'
function parseChartPrefs(saved: unknown): ChartPrefs {
  const value = typeof saved === 'object' && saved !== null ? saved as Record<string, unknown> : {}
  return {grid: value.grid !== false, axis: value.axis !== false, crosshair: value.crosshair === true, indicators: sanitizeIndicators(value.indicators).slice(0, MAX_ACTIVE_INDICATORS), chartType: sanitizeChartType(value.chartType), split: value.split === true, profile: value.profile === true, patterns: value.patterns === true, compare: typeof value.compare === 'string' && /^[A-Z0-9]{2,30}$/.test(value.compare) ? value.compare : '', splitInterval: typeof value.splitInterval === 'string' && (TRADING_TIMEFRAMES as readonly string[]).includes(value.splitInterval) ? value.splitInterval : '1h'}
}
function readChartPrefs(): ChartPrefs {
  try { return parseChartPrefs(JSON.parse(localStorage.getItem(CHART_PREFS_KEY) ?? '{}')) } catch {
    return {grid: true, axis: true, crosshair: false, indicators: [], chartType: 'candles', split: false, splitInterval: '1h', profile: false, patterns: false, compare: ''}
  }
}
function saveChartPrefs(prefs: ChartPrefs) {
  try { localStorage.setItem(CHART_PREFS_KEY, JSON.stringify(prefs)) } catch { /* tarayıcı kaydı kapalı olabilir */ }
}
// Kullanıcı bir ayarı değiştirince damga yenilenir ve (kısa beklemeyle) hesaba yazılır.
let prefsTimer = 0
let prefsOff = false
function syncPrefsSoon(prefs: ChartPrefs, immediate = false) {
  if (prefsOff) return
  const stamp = Math.max(Date.now(), readPrefsStamp() + 1)
  writePrefsStamp(stamp)
  window.clearTimeout(prefsTimer)
  const send = () => { void pushPrefsRemote({prefs: prefs as unknown as Record<string, unknown>, updatedAt: stamp}, immediate) }
  if (immediate) send(); else prefsTimer = window.setTimeout(send, 900)
}

// Analiz değerleri sunucudan 30 sn'de bir gelir; ne kadar önce güncellendiğini saniye saniye gösterir.
function UpdatedAgo({at}: {at: string | null | undefined}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const time = at ? new Date(at).getTime() : NaN
  if (!Number.isFinite(time)) return null
  const seconds = Math.max(0, Math.round((now - time) / 1000))
  return <span className="refUpdatedAgo" title="Analiz değerleri 30 saniyede bir yenilenir" aria-label={`Analiz ${seconds < 60 ? `${seconds} saniye` : `${Math.floor(seconds / 60)} dakika`} önce güncellendi`}><i/>{seconds < 60 ? `${seconds} sn önce` : `${Math.floor(seconds / 60)} dk önce`}</span>
}

// Mum kapanışına kalan süre: son mumun açılış zamanı + zaman dilimi uzunluğu. Saat, bilgisayarın saatine göre hesaplanır.
// Grafik zaman dilimleri: işlem ayarlarındaki listeye ek olarak aylık mum (1M) görüntülenebilir; emir motoru yine TRADING_TIMEFRAMES kullanır.
const CHART_TIMEFRAMES = [...TRADING_TIMEFRAMES, '1M'] as const
const INTERVAL_SECONDS: Record<string, number> = {'1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '8h': 28800, '12h': 43200, '1d': 86400, '1w': 604800, '1M': 2592000}
function CandleTimer({time, interval}: {time: number | undefined; interval: string}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const length = INTERVAL_SECONDS[interval]
  if (typeof time !== 'number' || !Number.isFinite(time) || !length) return null
  const closeAt = (time < 1e12 ? time * 1000 : time) + length * 1000
  const left = Math.max(0, Math.ceil((closeAt - now) / 1000))
  const pad = (value: number) => String(value).padStart(2, '0')
  const days = Math.floor(left / 86400), hours = Math.floor(left % 86400 / 3600), minutes = Math.floor(left % 3600 / 60), seconds = left % 60
  const text = `${days > 0 ? `${days}g ` : ''}${days > 0 || hours > 0 ? `${pad(hours)}:` : ''}${pad(minutes)}:${pad(seconds)}`
  return <span className="refCandleTimer" role="timer" data-urgent={left <= 10} title="Bu mumun kapanışına kalan süre"><i/>Mum {text}</span>
}

function ReferenceBars({candles, neutral = false}: {candles: Candle[]; neutral?: boolean}) {
  if (!candles.length) return <span>—</span>
  const changes = candles.slice(-12).map(candle => Math.abs(candle.close - candle.open))
  const maximum = Math.max(...changes, Number.EPSILON)
  return <svg className="refMetricBars" data-neutral={neutral} viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">{changes.map((change, index) => {
    const height = change / maximum * 25
    return <rect key={index} x={index * 8.3} y={28 - height} width="5.8" height={height}/>
  })}</svg>
}

/** Hata metnini "Başlık · açıklama" olarak iki satıra ayırır; bağlantı kopmasında wifi ikonu gösterir. */
function RefErrorNotice({message}: {message: string}) {
  const split = message.indexOf(' · ')
  const title = split > 0 ? message.slice(0, split) : message
  const detail = split > 0 ? message.slice(split + 3) : ''
  const offline = /^Bağlantı kesildi/.test(title)
  return <div className={`refError${offline ? ' refErrorOffline' : ''}`} role="alert">
    <span className="refErrorIcon" aria-hidden="true">{offline ? <WifiOff/> : <TriangleAlert/>}</span>
    <span className="refErrorText"><strong>{title}</strong>{detail && <small>{detail.split(/(?<=\.)\s+/).map((sentence, index) => <span key={index}>{index ? ' ' : ''}{sentence}</span>)}</small>}</span>
  </div>
}

const SHORT_LEVELS: Record<string, string> = {'DİRENÇ': 'DİR', 'DESTEK': 'DST', 'RESISTANCE': 'DİR', 'SUPPORT': 'DST', 'GİRİŞ': 'GİR', 'ENTRY': 'GİR', 'TRIGGER': 'TETİK'}
const SHORT_LEVELS_EN: Record<string, string> = {'DİRENÇ': 'RES', 'DESTEK': 'SUP', 'RESISTANCE': 'RES', 'SUPPORT': 'SUP', 'GİRİŞ': 'ENT', 'ENTRY': 'ENT', 'TRIGGER': 'TRIG'}
// Küçük etiketlerde 1000 üstü fiyatlar kuruşsuz gösterilir (59.470); okunurluk için.
const compactPrice = (value: number, full: (value: number) => string) => Math.abs(value) >= 1000 ? Math.round(value).toLocaleString(numberLocale('tr-TR')) : full(value)
function ReferenceChart({candles: sourceCandles, symbol, interval, analysis, trigger, price, levelsVisible, volumeVisible, dataIssue, refreshing, premium, prefs, live, drawings, drawMode, onDraw, onErase, onDrawDone, recoverSymbol, onRecover, position, ohlcExtra, gridLines = [], tools, compare}: Pick<Props, 'candles' | 'symbol' | 'interval' | 'analysis' | 'trigger' | 'price' | 'levelsVisible' | 'volumeVisible' | 'dataIssue' | 'refreshing'> & {premium: boolean; prefs: ChartPrefs; live: boolean; drawings: Drawing[]; drawMode: DrawMode; onDraw: (drawing: Drawing) => void; onErase: (id: string) => void; onDrawDone: () => void; recoverSymbol?: string | null; onRecover?: () => void; position?: LivePosition | null; ohlcExtra?: ReactNode; gridLines?: GridChartLine[]; tools?: ChartTools; compare?: {symbol: string; candles: readonly CompareCandle[]} | null}) {
  const candles = useMemo(() => convertCandles(sourceCandles, prefs.chartType), [sourceCandles, prefs.chartType])
  const [hover, setHover] = useState<number | null>(null)
  const pendingHover = useRef<{y: number; index: number} | null>(null)
  const hoverFrame = useRef<number | null>(null)
  useEffect(() => () => { if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current) }, [])
  const [lineDrag, setLineDrag] = useState<{id: string; price: number} | null>(null)
  const [hoverY, setHoverY] = useState<number | null>(null)
  const [anchors, setAnchors] = useState<ChartPoint[]>([])
  const [textAt, setTextAt] = useState<ChartPoint | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{x: number; shift: number; moved: boolean} | null>(null)
  // Dokunmatik ekran: tek parmak sürükleyince kayar, iki parmakla açıp kapayınca yakınlaşır/uzaklaşır.
  const pointers = useRef(new Map<number, {x: number; y: number}>())
  const pinch = useRef<{distance: number; count: number} | null>(null)
  const zoomState = useRef({count: 80, maxCount: 80, shift: 0, length: 0, plotWidth: 1})
  useEffect(() => { setZoom(null); setOffset(0) }, [symbol, interval])
  useEffect(() => {
    // Fare tekerleği grafiği yakınlaştırır/uzaklaştırır; sayfa kaymaz.
    const element = canvas.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('svg[data-chart-ai-capture]')) return
      event.preventDefault()
      const {count, maxCount} = zoomState.current
      const next = Math.round(count * (event.deltaY < 0 ? .85 : 1.18))
      setZoom(Math.max(10, Math.min(maxCount, next === count ? count + (event.deltaY < 0 ? -1 : 1) : next)))
    }
    element.addEventListener('wheel', onWheel, {passive: false})
    return () => element.removeEventListener('wheel', onWheel)
  }, [])
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => { setAnchors([]); setTextAt(null) }, [drawMode, symbol])
  const [size, setSize] = useState({width: 900, height: 360})
  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return
    const measure = () => {
      const {width, height} = element.getBoundingClientRect()
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : {width, height})
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // Telefonda sağdaki fiyat sütunu daha dar; grafik alanı genişler.
  const narrow = size.width < 560
  // Yatay telefon (alçak ve geniş grafik): fiyat sütunu ve etiketler küçülür, mumlara yer açılır.
  const compact = size.width > size.height * 1.4 && size.height < 440
  const plotWidth = Math.max(30, size.width - (narrow ? 120 : compact ? 104 : 176))
  const axisPrice = (value: number) => analysisPrice(value)
  const plotHeight = Math.max(1, size.height - 26)
  const priceHeight = plotHeight * .79
  // Yakınlaştırma: zoom = görünen mum sayısı (null = varsayılan), offset = sağdan kaç mum geride durulduğu (0 = en son mum).
  const fit = Math.min(80, Math.max(1, Math.floor((plotWidth - 20) / 7)))
  const maxCount = Math.max(1, Math.min(candles.length, Math.floor((plotWidth - 20) / 2)))
  const count = Math.max(Math.min(10, candles.length), Math.min(maxCount, zoom ?? fit))
  const shift = Math.max(0, Math.min(offset, candles.length - count))
  const visible = candles.slice(Math.max(0, candles.length - shift - count), candles.length - shift)
  const zoomed = zoom !== null || shift > 0
  const resetView = () => { setZoom(null); setOffset(0) }
  zoomState.current = {count, maxCount, shift, length: candles.length, plotWidth}
  // Açık pozisyon varsa grafikte analizin değil, gerçek pozisyonun giriş/stop/hedef çizgileri gösterilir.
  const levels = ((position ? [
    {label: 'TP3', value: position.tp3, tone: 'tp'}, {label: 'TP2', value: position.tp2, tone: 'tp'}, {label: 'TP1', value: position.tp1, tone: 'tp'},
    {label: 'ENTRY', value: position.entry_price, tone: 'entry'}, {label: 'SL', value: position.stop_loss, tone: 'stop'},
  ] : [
    {label: 'TP3', value: analysis?.tp3, tone: 'tp'}, {label: 'TP2', value: analysis?.tp2, tone: 'tp'},
    {label: 'TP1', value: analysis?.tp1, tone: 'tp'}, {label: 'RESISTANCE', value: analysis?.resistance, tone: 'resistance'},
    {label: 'TRIGGER', value: trigger.triggerPrice, tone: 'trigger'}, {label: 'ENTRY', value: analysis?.entry, tone: 'entry'},
    {label: 'SUPPORT', value: analysis?.support, tone: 'support'}, {label: 'SL', value: analysis?.stop_loss, tone: 'stop'},
  ]) as Array<{label: string; value: unknown; tone: string}>).filter((line): line is {label: string; value: number; tone: string} => typeof line.value === 'number' && Number.isFinite(line.value))
  // Göstergeler tüm geçmiş mumlar üzerinden hesaplanır (ısınma doğru olsun); yalnız görünen pencere çizilir.
  const windowStart = Math.max(0, candles.length - shift - count)
  const indicatorSet = useMemo(() => computeIndicators(candles, prefs.indicators), [candles, prefs.indicators])
  const compareValues = compare && prefs.chartType !== 'renko' ? rebaseCompare(visible, compare.candles) : null
  const overlay = mergeExtents(overlayExtent(indicatorSet, windowStart, windowStart + visible.length), compareValues ? extentOf(compareValues) : null)
  const correlation = compare && prefs.chartType !== 'renko' ? returnCorrelation(candles, compare.candles) : null
  const patternHits = useMemo(() => prefs.patterns && prefs.chartType !== 'renko' ? detectPatterns(candles, windowStart, windowStart + visible.length) : [], [candles, prefs.patterns, prefs.chartType, windowStart, visible.length])
  const candleRange = analysisChartRange(visible)
  // Eksen, fiyat üstündeki göstergeleri (EMA, Bollinger, VWAP) de kapsar; çizgiler kırpılmaz.
  const baseRange = candleRange && overlay ? (() => { const low = Math.min(candleRange.low, overlay.low), high = Math.max(candleRange.high, overlay.high), pad = (high - low) * .02; return {low: low - pad, high: high + pad} })() : candleRange
  // Grid çizgileri varken eksen, çizgilerin tamamını içine alacak kadar genişler (stoplar ve sınırlar görünür kalır).
  const gridPrices = gridLines.filter(line => !line.noRange).map(line => line.price).filter(price => Number.isFinite(price) && price > 0)
  const range = baseRange && gridPrices.length
    ? (() => { const low = Math.min(baseRange.low, ...gridPrices), high = Math.max(baseRange.high, ...gridPrices), pad = (high - low) * .03; return {low: low - pad, high: high + pad} })()
    : baseRange
  const labels = range ? analysisChartLabels([
    ...(premium && (levelsVisible || position) ? levels : []),
    ...(typeof price === 'number' && Number.isFinite(price) ? [{label: '', value: price, tone: 'current'}] : []),
  ], range, plotHeight, priceHeight) : []
  const y = (value: number) => range ? (range.high - value) / (range.high - range.low) * priceHeight : 0
  const x = (index: number) => 10 + (index + .5) / visible.length * (plotWidth - 20)
  const bodyWidth = Math.max(1, Math.min(14, (plotWidth - 20) / visible.length * .7))
  const maximumVolume = Math.max(...visible.map(candle => candle.volume), 1)
  const volumeShare = compact ? .09 : .15
  const lineLike = prefs.chartType === 'line' || prefs.chartType === 'area'
  // Çizimler fiyat+zaman olarak saklanır; ekranda mum aralığına göre yerleştirilir.
  const step = visible.length > 1 ? visible[visible.length - 1].time - visible[visible.length - 2].time || 60 : 60
  const timeX = (time: number) => visible.length ? x((time - visible[0].time) / step) : 0
  const pointAt = (viewX: number, viewY: number): ChartPoint | null => {
    if (prefs.chartType === 'renko' || !range || !visible.length || viewY < 0 || viewY > priceHeight || viewX < 0 || viewX > plotWidth) return null
    const index = (viewX - 10) / (plotWidth - 20) * visible.length - .5
    return {time: visible[0].time + index * step, price: range.high - viewY / priceHeight * (range.high - range.low)}
  }
  const hoverPoint = hover !== null && hoverY !== null && anchors.length > 0 ? pointAt(x(hover), hoverY) : null
  const draftShape = draftPreview(drawMode, anchors, hoverPoint)
  const shapeCtx = {plotWidth, priceHeight, y, tx: timeX, price: analysisPrice, step, erasing: drawMode === 'erase', onErase}
  const selected = hover === null ? visible[visible.length - 1] : visible[Math.min(hover, visible.length - 1)]
  return <>
    <div className="refOhlc"><b>{symbol} · {interval}</b>{live && <span className="refLiveBadge" title="Son mum canlı güncelleniyor"><i/>CANLI</span>}{selected ? <><span>O {analysisPrice(selected.open)}</span><span>H {analysisPrice(selected.high)}</span><span>L {analysisPrice(selected.low)}</span><span>C {analysisPrice(selected.close)}</span></> : <span>—</span>}{ohlcExtra}{compare && compareValues && <span className="refCompareLegend" title="Karşılaştırılan sembol, pencere başında ana fiyata eşitlenir; korelasyon son mumların getirilerindendir">vs {compare.symbol}{correlation !== null ? ` · korelasyon ${correlation.toFixed(2)}` : ''}</span>}<IndicatorLegend set={indicatorSet} enabled={prefs.indicators} index={windowStart + (hover === null ? visible.length - 1 : Math.min(hover, visible.length - 1))}/></div>
    <div className="refChartCanvas" ref={canvas}>
      {!range || dataIssue ? <div className="refChartEmpty" role="status"><div><BarChart3 aria-hidden="true"/><strong>{refreshing ? 'Veriler yükleniyor...' : 'Analiz yok'}</strong><p>{dataIssue || (refreshing ? `${symbol} mumları ve analizi alınıyor.` : 'Bu sembol için yeterli veri yok')}</p>{dataIssue && recoverSymbol && onRecover && <button type="button" className="refChartRecover" onClick={onRecover}>Önceki sembole dön · {recoverSymbol}</button>}</div></div> : <>
        <svg data-chart-ai-capture="reference" viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" data-axis-low={range.low} data-axis-high={range.high} data-price-height={priceHeight} data-plot-height={plotHeight} aria-label={`${symbol} ${interval} candlestick chart`} data-draw-mode={tools?.pick ? 'hline' : drawMode} data-dragging={dragging} onClick={event => {
          if (tools?.pick) {
            const box = event.currentTarget.getBoundingClientRect()
            const point = pointAt((event.clientX - box.left) / box.width * size.width, (event.clientY - box.top) / box.height * size.height)
            if (point) tools.pick.onPick(point.price)
            return
          }
          if (drawMode === 'none' || drawMode === 'erase') return
          const box = event.currentTarget.getBoundingClientRect()
          const point = pointAt((event.clientX - box.left) / box.width * size.width, (event.clientY - box.top) / box.height * size.height)
          if (!point) return
          if (drawMode === 'alarm') {
            if (typeof price !== 'number' || !Number.isFinite(price)) return
            onDraw({id: drawingId(), type: 'hline', price: point.price, alarm: {side: point.price > price ? 'above' : 'below'}}); onDrawDone()
          } else if (drawMode === 'hline') { onDraw({id: drawingId(), type: 'hline', price: point.price}); onDrawDone() }
          else {
            const step = advanceDraft(drawMode, anchors, point, drawingId)
            if (step.askText) { setTextAt(step.askText); return }
            setAnchors(step.anchors)
            if (step.drawing) { onDraw(step.drawing); onDrawDone() }
          }
        }} onDoubleClick={() => { if (drawMode === 'none') resetView() }}
        onPointerDown={event => {
          // Sol tuşla ya da parmakla sürükleyince grafik geçmişe/ileriye kayar (çizim modunda değilken).
          // Çizim modunda da iki parmakla yakınlaştırma çalışır; tek parmak yalnız çizim modu kapalıyken kaydırır.
          const drawing = drawMode !== 'none' || !!tools?.pick
          if (event.pointerType === 'mouse' && (drawing || event.button !== 0)) return
          if (drawing && event.pointerType !== 'touch') return
          pointers.current.set(event.pointerId, {x: event.clientX, y: event.clientY})
          if (!drawing || pointers.current.size === 2) event.currentTarget.setPointerCapture(event.pointerId)
          if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()]
            pinch.current = {distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), count: zoomState.current.count}
            drag.current = null
          } else if (pointers.current.size === 1 && !drawing) {
            drag.current = {x: event.clientX, shift: zoomState.current.shift, moved: false}
          }
        }}
        onPointerMove={event => {
          if (!pointers.current.has(event.pointerId)) return
          pointers.current.set(event.pointerId, {x: event.clientX, y: event.clientY})
          if (pinch.current && pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()]
            const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
            setDragging(true)
            setZoom(Math.max(10, Math.min(zoomState.current.maxCount, Math.round(pinch.current.count * pinch.current.distance / distance))))
            return
          }
          if (!drag.current) return
          const box = event.currentTarget.getBoundingClientRect()
          const {count, length, plotWidth: width} = zoomState.current
          const candlesMoved = Math.round((event.clientX - drag.current.x) / box.width * size.width / ((width - 20) / count))
          if (candlesMoved !== 0) { drag.current.moved = true; setDragging(true) }
          setOffset(Math.max(0, Math.min(length - count, drag.current.shift + candlesMoved)))
        }}
        onPointerUp={event => {
          pointers.current.delete(event.pointerId); pinch.current = null; drag.current = null
          if (pointers.current.size === 0) setDragging(false)
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={event => { pointers.current.delete(event.pointerId); pinch.current = null; drag.current = null; if (pointers.current.size === 0) setDragging(false) }}
        onMouseLeave={() => {pendingHover.current = null; setHover(null); setHoverY(null)}} onMouseMove={event => {
          // Her piksel hareketinde tüm grafiği yeniden çizmek telefonda donmaya yol açıyordu: kare başına en çok bir güncelleme.
          const box = event.currentTarget.getBoundingClientRect()
          const nextY = (event.clientY - box.top) / box.height * size.height
          const index = Math.max(0, Math.min(visible.length - 1, Math.floor((event.clientX - box.left - 10) / (plotWidth - 20) * visible.length)))
          pendingHover.current = {y: nextY, index}
          if (hoverFrame.current !== null) return
          hoverFrame.current = requestAnimationFrame(() => {
            hoverFrame.current = null
            const next = pendingHover.current
            if (!next) return
            setHoverY(next.y); setHover(next.index)
          })
        }}>
          <g className="refChartGrid" data-grid={prefs.grid}>{Array.from({length: 7}, (_, index) => {
            const tickY = 11 + index / 6 * (priceHeight - 22)
            return <g key={index}>{prefs.grid && <line x1="0" x2={plotWidth} y1={tickY} y2={tickY}/>}{prefs.axis && !labels.some(label => Math.abs(label.y - tickY) <= 21) && <text className="refPriceTick" data-price-y={tickY} x={plotWidth + 10} y={tickY} dominantBaseline="middle">{axisPrice(range.high - tickY / priceHeight * (range.high - range.low))}</text>}</g>
          })}{prefs.grid && Array.from({length: 6}, (_, index) => <line key={`v${index}`} x1={index * plotWidth / 5} x2={index * plotWidth / 5} y1="0" y2={plotHeight}/>)}</g>
          {(prefs.chartType === 'line' || prefs.chartType === 'area') && <ClosePath visible={visible} xOf={x} yOf={y} fill={prefs.chartType === 'area'} baseline={priceHeight}/>}
          {visible.map((candle, index) => <g key={candle.time} className={`refCandle ${candle.close >= candle.open ? 'up' : 'down'}${lineLike ? ' refCandle--flat' : ''}`}>{!lineLike && <><line x1={x(index)} x2={x(index)} y1={y(candle.high)} y2={y(candle.low)} vectorEffect="non-scaling-stroke"/><rect x={x(index) - bodyWidth / 2} y={y(Math.max(candle.open, candle.close))} width={bodyWidth} height={Math.max(1, Math.abs(y(candle.open) - y(candle.close)))}/></>}{volumeVisible && <rect className="refVolume" x={x(index) - bodyWidth / 2} y={plotHeight - candle.volume / maximumVolume * plotHeight * volumeShare} width={bodyWidth} height={candle.volume / maximumVolume * plotHeight * volumeShare}/>}</g>)}
          {prefs.indicators.length > 0 && <PriceOverlays set={indicatorSet} from={windowStart} count={visible.length} xOf={x} yOf={y} plotWidth={plotWidth} priceHeight={priceHeight}/>}
          {compareValues && compare && <CompareLine values={compareValues} xOf={x} yOf={y} label={compare.symbol}/>}
          {patternHits.length > 0 && <PatternMarkers hits={patternHits} from={windowStart} xOf={x} yOf={y} candles={candles}/>}
          {prefs.profile && !lineLike && prefs.chartType !== 'renko' && <VolumeProfileLayer visible={visible} yOf={y} plotWidth={plotWidth}/>}
          <g className="masterTradeChartLabels">{([] as typeof labels).map(label => <g key={`${label.label}-${label.value}`} data-level={label.label} className={`chartLevel level-${label.tone}`}><line x1="0" x2={plotWidth} y1={label.priceY} y2={label.priceY}/>{Math.abs(label.y - label.priceY) > 1 && <path d={`M ${plotWidth + 2} ${label.priceY} L ${plotWidth + 8} ${label.y}`} className="masterTradeLabelLeader"/>}</g>)}</g>
          <g className="refTimeAxis">{Array.from({length: narrow ? 4 : 6}, (_, index) => {const last = narrow ? 3 : 5; const candle = visible[Math.round(index / last * (visible.length - 1))]; return <text key={index} x={10 + index / last * (plotWidth - 20)} y={size.height - 6} textAnchor={index === 0 ? 'start' : index === last ? 'end' : 'middle'}>{candleTime(candle.time)}</text>})}</g>
          {gridLines.length > 0 && <g className="refGridOverlay" aria-hidden="true">{gridLines.filter(line => line.price >= range.low && line.price <= range.high && !(lineDrag && line.id === lineDrag.id)).map((line, index) => <g key={`${line.kind}-${line.price}-${index}`} data-kind={line.kind}>
            <line x1="0" x2={plotWidth} y1={y(line.price)} y2={y(line.price)} vectorEffect="non-scaling-stroke"/>{line.label && <text x={plotWidth - 4} y={Math.max(11, y(line.price) - 3)} textAnchor="end">{line.label}</text>}</g>)}</g>}
          {tools?.onLineDrop && <g className="refGridDrag">{gridLines.filter(line => line.draggable && line.id && line.price >= range.low && line.price <= range.high).map(line => {
            const shown = lineDrag && lineDrag.id === line.id ? lineDrag.price : line.price
            const priceFrom = (event: {clientY: number; currentTarget: SVGLineElement}) => {
              const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
              if (!box) return null
              const viewY = (event.clientY - box.top) / box.height * size.height
              return Math.max(range.low, Math.min(range.high, range.high - Math.max(0, Math.min(priceHeight, viewY)) / priceHeight * (range.high - range.low)))
            }
            return <g key={line.id} data-kind={line.kind} data-dragging={lineDrag?.id === line.id || undefined}>
              {lineDrag?.id === line.id && <><line className="refGridGhost" x1="0" x2={plotWidth} y1={y(shown)} y2={y(shown)} vectorEffect="non-scaling-stroke"/><text className="refGridGhostTag" x={plotWidth - 4} y={y(shown) - 4} textAnchor="end">{analysisPrice(shown)}</text></>}
              <line className="refGridHit" x1="0" x2={plotWidth} y1={y(line.price)} y2={y(line.price)} role="slider" aria-label={`${line.label ?? line.kind} — sürükle`}
                onPointerDown={event => { event.stopPropagation(); event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setLineDrag({id: line.id!, price: line.price}) }}
                onPointerMove={event => { if (!lineDrag || lineDrag.id !== line.id) return; const next = priceFrom(event); if (next !== null) setLineDrag({id: line.id!, price: next}) }}
                onPointerUp={event => { const next = lineDrag && lineDrag.id === line.id ? priceFrom(event) ?? lineDrag.price : null; setLineDrag(null); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); if (next !== null && Math.abs(next - line.price) / line.price > .0002) tools?.onLineDrop?.(line.id!, next) }}
                onPointerCancel={() => setLineDrag(null)}/>
            </g>
          })}</g>}
          {tools?.pick && hoverY !== null && hoverY >= 0 && hoverY <= priceHeight && <g className="refPickGuide" aria-hidden="true">
            <line x1="0" x2={plotWidth} y1={hoverY} y2={hoverY} vectorEffect="non-scaling-stroke"/>
            <text x={plotWidth - 6} y={hoverY - 6} textAnchor="end">{analysisPrice(range.high - hoverY / priceHeight * (range.high - range.low))}</text></g>}
          <g className="refDrawings" data-erasing={drawMode === 'erase'}>{drawings.filter(item => !isProDrawing(item)).map(drawing => {
            if (drawing.type !== 'hline' && drawing.type !== 'trend') return null
            const line = drawing.type === 'hline'
              ? {x1: 0, x2: plotWidth, y1: y(drawing.price), y2: y(drawing.price)}
              : {x1: timeX(drawing.a.time), x2: timeX(drawing.b.time), y1: y(drawing.a.price), y2: y(drawing.b.price)}
            const alarm = drawing.type === 'hline' ? drawing.alarm : undefined
            return <g key={drawing.id} className={`refDrawing refDrawing--${drawing.type}${alarm ? ' refDrawing--alarm' : ''}${alarm?.fired ? ' refDrawing--fired' : ''}`}>
              <line {...line}/>
              {drawing.type === 'hline' && <text x={plotWidth - 6} y={line.y1 - 5} textAnchor="end">{alarm ? (alarm.fired ? 'ALARM ÇALDI · ' : 'ALARM · ') : ''}{analysisPrice(drawing.price)}</text>}
              {/* Sağ tık her zaman siler; sol tık yalnız silgi seçiliyken siler. */}
              <line {...line} className="refDrawingHit" aria-label="Çizimi sil (sağ tık)" onContextMenu={event => {event.preventDefault(); event.stopPropagation(); if ((event.nativeEvent as PointerEvent).pointerType !== 'touch') onErase(drawing.id)}}
                onClick={event => {if (drawMode !== 'erase') return; event.stopPropagation(); onErase(drawing.id)}}><title>Silmek için sağ tıkla</title></line>
            </g>
          })}</g>
          <ProShapes drawings={drawings.filter(isProDrawing) as ProDrawing[]} ctx={shapeCtx} draft={draftShape && isProDrawing(draftShape) ? draftShape : null}/>
          {anchors.length > 0 && <g className="refDrawing refDrawing--draft refAnchors" aria-hidden="true">
            {draftShape?.type === 'trend' && <line x1={timeX(draftShape.a.time)} y1={y(draftShape.a.price)} x2={timeX(draftShape.b.time)} y2={y(draftShape.b.price)}/>}
            {anchors.map((point, index) => <circle key={index} cx={timeX(point.time)} cy={y(point.price)} r="3.5"/>)}
          </g>}
          {hover !== null && <line className="refCrosshair" x1={x(Math.min(hover, visible.length - 1))} x2={x(Math.min(hover, visible.length - 1))} y1="0" y2={plotHeight}/>}
          {prefs.crosshair && hover !== null && hoverY !== null && hoverY >= 0 && hoverY <= priceHeight && <g className="refCrosshairFull" aria-hidden="true">
            <line x1="0" x2={plotWidth} y1={hoverY} y2={hoverY}/>
            <rect className="refCrosshairTag" x={plotWidth + 4} y={hoverY - 10} width="96" height="20" rx="4"/>
            <text x={plotWidth + 10} y={hoverY} dominantBaseline="middle">{analysisPrice(range.high - hoverY / priceHeight * (range.high - range.low))}</text>
            <rect className="refCrosshairTag" x={Math.max(0, x(Math.min(hover, visible.length - 1)) - 26)} y={size.height - 20} width="52" height="18" rx="4"/>
            <text x={x(Math.min(hover, visible.length - 1))} y={size.height - 7} textAnchor="middle">{candleTime(visible[Math.min(hover, visible.length - 1)].time)}</text>
          </g>}
        </svg>
        {textAt && <TextPrompt left={Math.min(Math.max(8, timeX(textAt.time)), Math.max(8, size.width - 300))} top={Math.max(24, Math.min(priceHeight - 12, y(textAt.price)))}
          onCancel={() => { setTextAt(null); onDrawDone() }}
          onSubmit={text => { onDraw({id: drawingId(), type: 'text', p: textAt, text}); setTextAt(null); onDrawDone() }}/>}
        <div className="refZoomTools" role="group" aria-label="Grafik yakınlaştırma">
          <button type="button" aria-label="Uzaklaştır" title="Uzaklaştır (fare tekerleği)" disabled={count >= maxCount} onClick={() => setZoom(Math.min(maxCount, Math.round(count * 1.3)))}><ZoomOut/></button>
          <button type="button" aria-label="Yakınlaştır" title="Yakınlaştır (fare tekerleği)" disabled={count <= 10} onClick={() => setZoom(Math.max(10, Math.round(count / 1.3)))}><ZoomIn/></button>
          {zoomed && <button type="button" className="refZoomReset" aria-label="Son mumlara dön" title="Varsayılan görünüme ve son mumlara dön (çift tık)" onClick={resetView}><RotateCcw/><span className="refZoomResetLabel">Son mumlar</span></button>}
        </div>
        {/* Performans: etiketler fiyata göre değil sabit sırayla ve sabit anahtarla çizilir. Konumları zaten
            mutlak (top) olduğu için görünüm aynıdır; ama canlı fiyat her tikte etiketleri söküp yeniden takmaz.
            Sökme/takma, sayfadaki :has() kuralları yüzünden tüm sayfanın stilini yeniden hesaplatıyordu. */}
        <div className="masterTradeChartPills" data-compact={compact || undefined}>{[...labels].sort((left, right) => `${left.tone}-${left.label}`.localeCompare(`${right.tone}-${right.label}`)).map(label => <span key={`${label.tone}-${label.label}`} className={`level-${label.tone}`} data-edge={label.edge} data-price-y={label.priceY} data-label-y={label.y} style={{top: label.y - 11}} title={`${label.label} ${analysisPrice(label.value)}`}>{label.edge === 'above' ? '↑ ' : label.edge === 'below' ? '↓ ' : ''}{compact ? ((currentLang() === 'en' ? SHORT_LEVELS_EN : SHORT_LEVELS)[label.label] ?? label.label) : label.label}{label.label ? ' ' : ''}{compact ? compactPrice(label.value, axisPrice) : axisPrice(label.value)}</span>)}</div>
      </>}
    </div>
    {range && !dataIssue && <SubPanes set={indicatorSet} enabled={prefs.indicators} from={windowStart} count={visible.length} xOf={x} width={size.width} plotWidth={plotWidth} hover={hover}/>}
  </>
}

// Göstergeler tek yerde: hem alttaki ızgara hem yatay tam ekrandaki analiz paneli bu değerleri kullanır (yeniden hesaplama yok).
function IndicatorTiles({analysis, decision, candles, opportunity = true}: {analysis: DecisionAnalysis | null; decision: TradeDecision; candles: Candle[]; opportunity?: boolean}) {
  return <>
    <MasterTradeMetricTile label="TREND" value={trLabel(analysis?.trend)} tone={directionTone(decision.direction)}><ReferenceBars candles={candles}/></MasterTradeMetricTile>
    <MasterTradeMetricTile label="MOMENTUM" value={trLabel(analysis?.momentum)} tone={analysis?.momentum === 'POSITIVE' ? 'positive' : analysis?.momentum === 'NEGATIVE' ? 'negative' : 'neutral'}><ReferenceBars candles={candles} neutral/></MasterTradeMetricTile>
    <MasterTradeMetricTile label="RSI" value={numeric(analysis?.rsi, '', 2)}><MasterTradeMetricVisual kind="rsi" value={analysis?.rsi}/></MasterTradeMetricTile>
    <MasterTradeMetricTile label="MACD" value={analysisValue(analysis?.macd)} tone={typeof analysis?.macd === 'number' ? analysis.macd >= 0 ? 'positive' : 'negative' : 'neutral'}><MasterTradeMetricVisual kind="macd" value={analysis?.macd}/></MasterTradeMetricTile>
    <MasterTradeMetricTile label="HACİM" value={numeric(analysis?.volume_ratio, 'x')}><MasterTradeMetricVisual kind="volume" volumes={candles.slice(-14).map(candle => candle.volume)}/></MasterTradeMetricTile>
    <MasterTradeMetricTile label="TEKNİK SKOR" value={numeric(decision.confidenceScore, '%')} tone={decision.confidenceScore === null ? 'neutral' : 'positive'}><MasterTradeMetricVisual kind="confidence" value={decision.confidenceScore}/></MasterTradeMetricTile>
    {opportunity && <MasterTradeMetricTile label="FIRSAT" value={numeric(decision.opportunityScore)}><MasterTradeMetricVisual kind="confidence" value={decision.opportunityScore}/></MasterTradeMetricTile>}
  </>
}


const COIN_PICKER_HISTORY = 'kaisCoinPicker'

/** Göstergeler menüsünü görünür alana sığdırır: sağdan taşarsa tetikleyicinin sağına hizalar, alttan taşarsa yukarı açar. */
function placeIndicatorMenu(details: HTMLDetailsElement) {
  delete details.dataset.align
  delete details.dataset.side
  if (!details.open) return
  const menu = details.querySelector<HTMLElement>(':scope > div')
  if (!menu) return
  const margin = 8
  let rect = menu.getBoundingClientRect()
  if (rect.right > window.innerWidth - margin) details.dataset.align = 'end'
  rect = menu.getBoundingClientRect()
  if (rect.bottom > window.innerHeight - margin && details.getBoundingClientRect().top - rect.height - margin > 0) details.dataset.side = 'top'
}

// Yan yana ikinci grafik: aynı sembol, farklı zaman dilimi. Çizim ve emir araçları yok; yalnız okunur görünüm.
function SecondChart({base, prefs, premium}: {base: Props; prefs: ChartPrefs; premium: boolean}) {
  const data = useKlines(base.symbol, prefs.splitInterval, true)
  return <ReferenceChart candles={data.candles} symbol={base.symbol} interval={prefs.splitInterval} analysis={null} trigger={base.trigger} price={data.candles[data.candles.length - 1]?.close ?? null} levelsVisible={false} volumeVisible={base.volumeVisible}
    dataIssue={data.error} refreshing={!data.candles.length && !data.error} premium={premium} prefs={prefs} live={false} drawings={[]} drawMode="none" onDraw={() => undefined} onErase={() => undefined} onDrawDone={() => undefined}/>
}

export default function MasterTradeReference(props: Props) {
  const {premium, ready, userId, openUpgrade} = useMemberAccess()
  const demo = props.demo === true
  const [notice, setNotice] = useState('')
  const [prefs, setPrefs] = useState<ChartPrefs>(readChartPrefs)
  const [downloading, setDownloading] = useState(false)
  const liveChart = useLiveCandles(props.symbol, props.interval, props.candles)
  // Bar replay: geçmişi mum mum aç. Yalnız ekrandaki mum listesini keser; veri, analiz ve emirlere dokunmaz.
  const [replay, setReplay] = useState<ReplayState | null>(null)
  const [labOpen, setLabOpen] = useState(false)
  const compareOptions = useMemo(() => props.marketFeed.rows.filter(row => !row.test && row.symbol !== props.symbol).slice().sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).map(row => row.symbol).slice(0, 40), [props.marketFeed.rows, props.symbol])
  const compareOn = prefs.compare !== '' && prefs.compare !== props.symbol && prefs.chartType !== 'renko'
  const compareData = useKlines(prefs.compare || props.symbol, props.interval, compareOn, 160, 60000)
  useEffect(() => { setReplay(null) }, [props.symbol, props.interval])
  const replayActive = replay !== null && canReplay(liveChart.candles.length)
  const shownCandles = replayActive && replay ? replaySlice(liveChart.candles, replay.index) : liveChart.candles
  const shownPrice = replayActive ? shownCandles[shownCandles.length - 1]?.close : undefined
  const playing = replay?.playing === true
  const replaySpeed = replay?.speed ?? 1
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setReplay(current => current ? stepReplay(current, 1, liveChart.candles.length) : current), speedMs(replaySpeed))
    return () => window.clearInterval(timer)
  }, [playing, replaySpeed, liveChart.candles.length])
  // Gerçek hesapta açık işlem varken kapanış fiyatı (en iyi alış/satış) anlık izlenir; demo hesap ayrı bir piyasa olduğu için kullanılmaz.
  const liveBook = useFuturesBook(props.symbol, !demo && (props.positions ?? []).some(item => item.symbol === props.symbol && Math.abs(Number(item.quantity) || 0) > 0))
  const [drawMode, setDrawMode] = useState<DrawMode>('none')
  const [gridLines, setGridLines] = useState<GridChartLine[]>([])
  const [chartTools, setChartTools] = useState<ChartTools>({})
  const {favorites: watchFavorites} = useFavorites(userId)
  const [plan, setPlan] = useState<Plan | null>(null)
  // Analiz ekranından "planı Master Trade'e taşı" ile gelindiyse giriş/stop/hedef çizgileriyle plan önizlemesi açılır (emir göndermez).
  useEffect(() => {
    const handoff = takeHandoff(props.symbol)
    if (handoff) setPlan({side: handoff.side, entry: handoff.entry, stop: handoff.stop, target: handoff.target, riskUsdt: 10})
  }, [props.symbol])
  const [aiLevelsOn, setAiLevelsOn] = useState(false)
  const [aiTick, setAiTick] = useState(0)
  useEffect(() => subscribeAiNote(() => setAiTick(value => value + 1)), [])
  useEffect(() => { setPlan(null); setAiLevelsOn(false) }, [props.symbol])
  const livePrice = liveChart.price ?? props.price
  const aiLevels = useMemo(() => {
    const note = readAiNote(`${props.symbol}:${props.interval}`)
    return note && typeof livePrice === 'number' ? extractLevels(note.text, livePrice) : []
  }, [props.symbol, props.interval, livePrice, aiTick])
  const planLines = useMemo<GridChartLine[]>(() => plan ? [
    {price: plan.entry, kind: 'entry', label: 'PLAN GİRİŞ', id: 'plan-entry', draggable: true},
    {price: plan.stop, kind: 'stop', label: 'PLAN STOP', id: 'plan-stop', draggable: true},
    {price: plan.target, kind: 'target', label: 'PLAN HEDEF', id: 'plan-target', draggable: true},
  ] : [], [plan])
  const aiLines = useMemo<GridChartLine[]>(() => aiLevelsOn ? aiLevels.map(level => ({price: level.price, kind: 'bound', label: `AI ${level.kind === 'support' ? 'destek' : 'direnç'}`})) : [], [aiLevelsOn, aiLevels])
  const chartLines = useMemo(() => [...gridLines, ...planLines, ...aiLines], [gridLines, planLines, aiLines])
  const planDrop = useCallback((id: string, value: number) => setPlan(current => current && id.startsWith('plan-') ? {...current, [id.slice(5)]: value} as Plan : current), [])
  const chartToolsAll = useMemo<ChartTools>(() => plan ? {...chartTools, onLineDrop: (id, value) => id.startsWith('plan-') ? planDrop(id, value) : chartTools.onLineDrop?.(id, value)} : chartTools, [chartTools, plan, planDrop])
  const [drawings, setDrawings] = useState<{symbol: string; list: Drawing[]}>(() => ({symbol: props.symbol, list: readDrawings(props.symbol)}))
  const symbolDrawings = drawings.symbol === props.symbol ? drawings.list : readDrawings(props.symbol)
  // Geri al / yinele: yalnız çizim listesinin tarayıcıdaki anlık görüntüleri; emir veya veri akışıyla ilgisi yok.
  const [history, setHistory] = useState<{symbol: string; past: Drawing[][]; future: Drawing[][]}>({symbol: props.symbol, past: [], future: []})
  const ownHistory = history.symbol === props.symbol ? history : {symbol: props.symbol, past: [] as Drawing[][], future: [] as Drawing[][]}
  // Çizimler sunucuyla eşitlenir (telefon ↔ bilgisayar): her değişiklik damgalanır ve kısa bir gecikmeyle gönderilir.
  // Sunucu yoksa/oturum yoksa yerel kayıt aynen çalışır; hata ekranı çıkmaz.
  const syncPending = useRef(new Map<string, SyncRecord>())
  const syncTimer = useRef<number | undefined>(undefined)
  const syncOff = useRef(isGuest())
  const flushSync = (keepalive = false) => {
    window.clearTimeout(syncTimer.current)
    const jobs = [...syncPending.current.entries()]
    syncPending.current.clear()
    for (const [symbol, record] of jobs) void pushRemote(symbol, record, keepalive)
  }
  const queueSync = (symbol: string, record: SyncRecord) => {
    if (syncOff.current) return
    syncPending.current.set(symbol, record)
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => flushSync(), 900)
  }
  const writeList = (symbol: string, next: Drawing[]) => {
    setDrawings(current => current.symbol === symbol || symbol === props.symbol ? {symbol, list: next} : current); saveDrawings(symbol, next)
    const stamp = Math.max(Date.now(), readStamp(symbol) + 1)
    writeStamp(symbol, stamp)
    queueSync(symbol, {drawings: next, updatedAt: stamp})
  }
  // Sunucu alarmı: çizgiye kurulan alarm sunucuda da açılır (sayfa kapalıyken izler, telefona bildirim yollar). Sunucu yoksa yerel alarm çalışmaya devam eder.
  const alarmOff = useRef(isGuest())
  const openServerAlarms = (symbol: string, lines: ReturnType<typeof alarmDiff>['create']) => {
    for (const line of lines) {
      void createServerAlarm(symbol, line.price).then(serverId => {
        if (serverId === null) return
        const current = readDrawings(symbol)
        const target = current.find(item => item.id === line.id)
        if (!target || target.type !== 'hline' || !target.alarm || target.alarm.fired || target.alarm.serverId) { void deleteServerAlarm(serverId); return }
        writeList(symbol, current.map(item => item.id === line.id && item.type === 'hline' && item.alarm ? {...item, alarm: {...item.alarm, serverId}} : item))
      })
    }
  }
  const storeDrawings = (next: Drawing[]) => {
    const {create, remove} = alarmDiff(symbolDrawings, next)
    writeList(props.symbol, next)
    if (!alarmOff.current) { for (const id of remove) void deleteServerAlarm(id); openServerAlarms(props.symbol, create) }
  }
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flushSync(true) }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); flushSync(true) }
  }, [])
  useEffect(() => {
    if (syncOff.current) return
    const symbol = props.symbol
    let cancelled = false
    void fetchRemote(symbol, sanitizeDrawings).then(remote => {
      if (cancelled) return
      if (remote === 'denied') { syncOff.current = true; return }
      if (remote === 'unavailable') return
      const merged = mergeDrawings({drawings: readDrawings(symbol), updatedAt: readStamp(symbol)}, remote)
      if (merged.changedLocal) {
        saveDrawings(symbol, merged.record.drawings); writeStamp(symbol, merged.record.updatedAt)
        setDrawings({symbol, list: merged.record.drawings})
      }
      if (merged.push) {
        const stamp = merged.record.updatedAt > 0 ? merged.record.updatedAt : Date.now()
        if (stamp !== merged.record.updatedAt) writeStamp(symbol, stamp)
        queueSync(symbol, {drawings: merged.record.drawings, updatedAt: stamp})
      }
    })
    return () => { cancelled = true }
  }, [props.symbol])
  // `record=false`: alarm "çaldı" işareti gibi otomatik güncellemeler geri alma geçmişine girmez.
  const changeDrawings = (next: Drawing[], record = true) => {
    if (record) setHistory({symbol: props.symbol, past: [...ownHistory.past, symbolDrawings].slice(-30), future: []})
    storeDrawings(next)
  }
  const undoDrawing = () => {
    const previous = ownHistory.past[ownHistory.past.length - 1]
    if (!previous) return
    setHistory({symbol: props.symbol, past: ownHistory.past.slice(0, -1), future: [symbolDrawings, ...ownHistory.future]})
    storeDrawings(previous)
  }
  const redoDrawing = () => {
    const next = ownHistory.future[0]
    if (!next) return
    setHistory({symbol: props.symbol, past: [...ownHistory.past, symbolDrawings].slice(-30), future: ownHistory.future.slice(1)})
    storeDrawings(next)
  }
  const [drawingsHidden, setDrawingsHidden] = useState(false)
  const clearDrawings = () => { if (window.confirm(`${props.symbol} grafiğindeki tüm çizimler silinsin mi?`)) { changeDrawings([]); setDrawMode('none') } }
  // Yeni çizim aracı seçilince gizli çizimler tekrar görünür; kullanıcı çizdiğini görsün.
  const pickTool = (mode: DrawMode) => { if (mode === 'alarm' && isGuest()) { requireLogin(); return } if (prefs.chartType === 'renko') return; setDrawingsHidden(false); setDrawMode(current => current === mode ? 'none' : mode) }
  // --- Yatay tam ekran: yalnız görünüm. Emir, TP/SL veya pozisyon durumuna dokunmaz. ---
  const [drawerOpen, setDrawerOpen] = useState(false)
  const fullscreen = useLandscapeFullscreen(() => drawMode !== 'none' || document.querySelector('.masterReferenceAnalysis :is(.refChartSettings, .refIndicators)[open], .masterReferenceAnalysis .kfsCoinPicker, .masterReferenceAnalysis .kfsRail[data-menu-open="true"], .masterReferenceAnalysis .kfsDrawer[data-open="true"], .masterReferenceAnalysis :is(.sqtSheet, .sqtPop, .sqtTray, .sqgPanel, .sqtPickHint)') !== null)
  const terminal = fullscreen.state.open && fullscreen.state.landscape
  const rotating = fullscreen.state.open && !fullscreen.state.landscape
  // Yatay terminaldeki SAT / AL düğmelerinin canlı alış-satış fiyatı (MT5 gibi). Coinde pozisyon varken düğmeler gizlidir.
  const quote = useFuturesBook(props.symbol, terminal && !(props.positions ?? []).some(item => item.symbol === props.symbol && Math.abs(Number(item.quantity) || 0) > 0))
  useIsolatedFocus(terminal ? '.refChart[data-fs="on"]' : rotating ? '.kfsOverlay' : null)
  useEffect(() => { if (!terminal) setDrawingsHidden(false) }, [terminal])
  const studioButton = useRef<HTMLButtonElement>(null)
  const exitButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  // Analysis Studio: aynı tek denetleyici ve aynı yatay terminal. Dikeyde döndürme uyarısı, gerçek yatay algılanınca terminal
  // ve Analysis paneli otomatik açılır. Panel yalnız ilk yatay geçişte istenir; kullanıcı kapatırsa kendiliğinden geri açılmaz.
  // Tek giriş noktası Analysis Studio düğmesidir (ayrı tam ekran düğmesi aynı deneyimi açtığı için kaldırıldı).
  const [studioPending, setStudioPending] = useState(false)
  // Coin seçici (yalnız Analysis Studio başlığında). Seçim mevcut sembol akışından geçer (props.onMarket); emir/pozisyona dokunmaz.
  const [coinPicker, setCoinPicker] = useState(false)
  const [previousSymbol, setPreviousSymbol] = useState<string | null>(null)
  const symbolButton = useRef<HTMLButtonElement>(null)
  const [overlaySession, setOverlaySession] = useState(0) // her açılışta uyarı yeniden kurulur: animasyon dik konumdan başlar
  const openStudio = (button: HTMLButtonElement | null) => {
    opener.current = button
    setStudioPending(true)
    setOverlaySession(value => value + 1)
    fullscreen.open()
  }
  // "Grafikte canlı takip et": Analysis Studio bu coinle kendiliğinden açılır (mount'ta bekleyen istek ya da açıkken olay).
  const openStudioRef = useRef(openStudio)
  openStudioRef.current = openStudio
  useEffect(() => {
    const onOpen = () => { if (consumeStudioRequest()) openStudioRef.current(studioButton.current) }
    // Ekran kurulurken bir kez yeniden kurulabiliyor; hemen açılırsa kapanış geri tuşu yeni stüdyoyu da kapatıyor.
    const timer = window.setTimeout(onOpen, 200)
    window.addEventListener(OPEN_STUDIO_EVENT, onOpen)
    return () => { window.clearTimeout(timer); window.removeEventListener(OPEN_STUDIO_EVENT, onOpen) }
  }, [])
  const studioSeen = useRef(false)
  useEffect(() => {
    if (fullscreen.state.open) { studioSeen.current = true; return }
    if (!studioSeen.current) return
    studioSeen.current = false
    const back = takeStudioReturn()
    if (!back) return
    window.setTimeout(() => {
      if (back === 'analyst') { window.dispatchEvent(new CustomEvent('protrebot-navigate', {detail: 'analyst'})); return }
      const url = new URL(window.location.href)
      url.searchParams.set('tab', 'canli')
      window.history.pushState(window.history.state, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, 80)
  }, [fullscreen.state.open])
  const rotateOverlay = useExitTransition(rotating)
  // Mobil geri: seçici açılırken kendi geçmiş kaydı eklenir (tam ekran işareti korunur); geri yalnız seçiciyi kapatır.
  const openCoinPicker = () => {
    try { window.history.pushState({...(window.history.state ?? {}), [COIN_PICKER_HISTORY]: true}, '') } catch { /* geçmiş yoksa yalnız Esc/dış tıklama */ }
    setCoinPicker(true)
  }
  const closeCoinPicker = () => {
    setCoinPicker(false)
    try { if (window.history.state?.[COIN_PICKER_HISTORY]) window.history.back() } catch { /* yok say */ }
  }
  useEffect(() => {
    if (!coinPicker) return
    const onPop = () => { if (!window.history.state?.[COIN_PICKER_HISTORY]) setCoinPicker(false) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [coinPicker])
  useEffect(() => { if (!terminal) setCoinPicker(false) }, [terminal])
  const pickCoin = (next: string) => {
    closeCoinPicker()
    if (next === props.symbol) return
    // Veri yüklenemezse geri dönülebilecek son geçerli sembol.
    if (liveChart.candles.length && !props.dataIssue) setPreviousSymbol(props.symbol)
    props.onMarket(next)
  }
  useEffect(() => { if (terminal && studioPending) { setDrawerOpen(true); setStudioPending(false) } }, [terminal, studioPending])
  useEffect(() => { if (!fullscreen.state.open) { setDrawerOpen(false); setStudioPending(false) } }, [fullscreen.state.open])
  useEffect(() => {
    // Klavye/ekran okuyucu odağı: açılınca Çıkış'a, kapanınca açan düğmeye.
    if (terminal) exitButton.current?.focus()
    else if (wasOpen.current && !fullscreen.state.open) (opener.current ?? studioButton.current)?.focus()
    wasOpen.current = fullscreen.state.open
  }, [terminal, fullscreen.state.open])
  // --- Fiyat alarmı: yalnız bu sayfa açıkken ve canlı fiyat akarken çalışır; tarayıcıda saklanır. ---
  const audio = useRef<AudioContext | null>(null)
  const [alarmToast, setAlarmToast] = useState('')
  const primeAlarm = () => {
    try {
      audio.current ??= new AudioContext()
      void audio.current.resume()
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()
    } catch { /* ses veya bildirim kapalı olabilir; ekrandaki uyarı yine çıkar */ }
  }
  const beep = () => {
    try {
      const ctx = audio.current
      if (!ctx) return
      void ctx.resume();
      [0, .3, .6].forEach(delay => {
        const osc = ctx.createOscillator(), gain = ctx.createGain()
        osc.frequency.value = 880; gain.gain.value = .15
        osc.connect(gain); gain.connect(ctx.destination)
        osc.start(ctx.currentTime + delay); osc.stop(ctx.currentTime + delay + .18)
      })
    } catch { /* ses çalınamadı */ }
  }
  useEffect(() => {
    // Sayfa yenilenince tarayıcı sesi engeller; ilk tıklamada ses izni alınır.
    const arm = () => primeAlarm()
    document.addEventListener('pointerdown', arm, {once: true})
    return () => document.removeEventListener('pointerdown', arm)
  }, [])
  const alarmPrice = liveChart.price
  useEffect(() => {
    if (typeof alarmPrice !== 'number' || !Number.isFinite(alarmPrice)) return
    const hit = symbolDrawings.filter(item => item.type === 'hline' && item.alarm && !item.alarm.fired
      && (item.alarm.side === 'above' ? alarmPrice >= item.price : alarmPrice <= item.price))
    if (!hit.length) return
    changeDrawings(symbolDrawings.map(item => hit.includes(item) && item.type === 'hline' && item.alarm ? {...item, alarm: {...item.alarm, fired: true}} : item), false)
    const message = hit.map(item => item.type === 'hline' ? `${props.symbol} fiyatı ${analysisPrice(item.price)} seviyesine ulaştı` : '').join(' · ')
    setAlarmToast(message); beep()
    try { if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('KaisTrade fiyat alarmı', {body: message}) } catch { /* bildirim gösterilemedi */ }
  }, [alarmPrice])
  useEffect(() => {
    // Sunucuda çalan alarmları işle (sayfa kapalıyken çalmış olabilir). Sekme tekrar görününce ve dakikada bir yoklar.
    const symbol = props.symbol
    let cancelled = false
    const check = () => {
      if (alarmOff.current || document.hidden) return
      void fetchServerState().then(state => {
        if (cancelled || state === null) return
        if (state === 'denied') { alarmOff.current = true; return }
        const result = applyServerState(readDrawings(symbol), state)
        if (!result.changed) return
        writeList(symbol, result.list)
        if (result.firedLevels.length) { setAlarmToast(result.firedLevels.map(level => `${symbol} fiyatı ${analysisPrice(level)} seviyesine ulaştı`).join(' · ')); beep() }
      })
    }
    check()
    const timer = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [props.symbol])
  useEffect(() => { setDrawMode('none') }, [props.symbol])
  useEffect(() => {
    if (drawMode === 'none') return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setDrawMode('none') }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawMode])
  useEffect(() => {
    // Açık grafik menüleri (Göstergeler, Grafik ayarları) dışarı tıklanınca veya Esc ile kapanır.
    const menus = () => document.querySelectorAll<HTMLDetailsElement>('.masterReferenceAnalysis :is(.refChartSettings, .refIndicators)[open]')
    const onPointer = (event: PointerEvent) => {
      menus().forEach(menu => { if (!(event.target instanceof Node && menu.contains(event.target))) menu.open = false })
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') menus().forEach(menu => { menu.open = false }) }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey) }
  }, [])
  // Açılışta hesaptaki ayarlarla karşılaştır: daha yeni olan kazanır (telefon ↔ bilgisayar).
  useEffect(() => {
    if (prefsOff) return
    let cancelled = false
    void fetchPrefsRemote().then(remote => {
      if (cancelled) return
      if (remote === 'denied') { prefsOff = true; return }
      if (remote === 'unavailable') return
      const verdict = mergePrefs(readPrefsStamp(), remote)
      if (verdict === 'adopt' && remote) {
        const next = parseChartPrefs(remote.prefs)
        saveChartPrefs(next); writePrefsStamp(remote.updatedAt); setPrefs(next)
      } else if (verdict === 'push') {
        void pushPrefsRemote({prefs: readChartPrefs() as unknown as Record<string, unknown>, updatedAt: readPrefsStamp()})
      }
    })
    return () => { cancelled = true }
  }, [])
  const updatePrefs = (change: Partial<ChartPrefs>) => setPrefs(current => {const next = {...current, ...change}; saveChartPrefs(next); syncPrefsSoon(next); return next})
  const toggleIndicator = (id: IndicatorId) => setPrefs(current => {
    const has = current.indicators.includes(id)
    const next = {...current, indicators: sanitizeIndicators(has ? current.indicators.filter(item => item !== id) : [...current.indicators, id]).slice(0, MAX_ACTIVE_INDICATORS)}
    saveChartPrefs(next)
    syncPrefsSoon(next)
    return next
  })
  const downloadChart = async () => {
    setDownloading(true)
    try {
      const svg = document.querySelector<SVGSVGElement>('.masterReferenceAnalysis svg[data-chart-ai-capture="reference"]')
      const blob = await captureChart(svg)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${props.symbol}-${props.interval}-${new Date().toISOString().slice(0, 16).replace(':', '-')}.png`
      document.body.appendChild(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure: unknown) {
      setNotice(failure instanceof Error ? failure.message : 'Grafik görüntüsü alınamadı.')
    } finally {
      setDownloading(false)
    }
  }
  const {decision, trigger, analysis, live} = props
  // Fiyat kartı canlı yayından beslenir; 24 saatlik değişim, son bilinen değişimden türetilen açılış fiyatına göre hesaplanır.
  const cardPrice = liveChart.price ?? props.price
  const dayOpen = typeof props.price === 'number' && typeof props.change === 'number' && props.change > -100 ? props.price / (1 + props.change / 100) : null
  const cardChange = liveChart.price !== null && dayOpen ? (liveChart.price / dayOpen - 1) * 100 : props.change
  const available = Boolean(analysis && props.candles.length >= 2)
  const locked = live?.real_trading_locked !== false
  const recovery = Boolean(live?.emergency?.active || live?.reconciliation_required || live?.recovery_error || live?.execution_state === 'UNKNOWN')
  const gatesReady = Boolean(premium && live?.connected && !locked && live.armed && live.authorization?.valid === true && live.consent?.active === true && live.policy_acknowledged === true && live.readiness?.ready === true && live.recovery_ready === true && !recovery && live.readiness.gates?.length && live.readiness.gates.every(gate => gate.passed === true))
  const enabled = live?.live_auto_trade === true && gatesReady
  const blocker = !premium ? 'Auto Trade için Premium üyelik gerekli.' : liveBlockerMessage(live, Boolean(live?.armed && !locked))
  const autoText = !live ? '—' : live.live_auto_trade && !enabled ? locked ? 'SCANNING ONLY · LOCKED' : 'ON · GATES BLOCKED' : autoTradePresentation('LIVE', live.live_auto_trade).label
  const autoStatus = live && !gatesReady && !live.live_auto_trade ? `${autoText} · Kilitli` : autoText
  const triggerStatus = triggerPresentation(trigger.lifecycle, trigger.available)
  const explainLock = () => {if (!premium) openUpgrade('Auto Trade'); else setNotice(blocker === 'Engel yok.' ? 'Mevcut Canlı İşlem güvenlik ve onay akışını tamamlayın.' : blocker)}
  // LİMİT/PİYASA burada emir göndermez; kullanıcıyı emirlerin verildiği Canlı İşlem sekmesine götürür.
  const orderTab = () => {if (!demo && !premium) openUpgrade('Manuel emir'); else props.onNavigate('canli')}
  // "İşlem aç": emir göndermez; Canlı İşlem'deki aynı Manuel işlem panelini bu coinle açar.
  const launchManual = (options?: {mode?: 'grid'; pct?: number}) => {
    if (!demo && !premium) { openUpgrade('Manuel emir'); return }
    const symbolNow = props.symbol
    const direction = options?.mode === 'grid' ? (decision.direction === 'SHORT' ? 'SHORT' : 'LONG') : decision.direction
    // Canlı hesapta "İşlem aç" eski manuel panele değil, doğrudan Canlı İşlem sekmesine gider (coin zaten seçili). Demo ve Grid eskisi gibi.
    const go = () => { if (demo || options) requestManualTrade(symbolNow, direction, options); props.onNavigate('canli'); window.scrollTo(0, 0) }
    // Tam ekrandan çıkış geçmişte bir adım geri gider; sekme geçişi bunu bekler, yoksa geri adım sekmeyi eski haline döndürür.
    if (terminal) { fullscreen.close(); window.setTimeout(go, 350) } else go()
  }
  const openTrade = () => launchManual()
  // Açık işlem sekmesi / listesi: yalnız grafiği o coine geçirir (emir veya pozisyona dokunmaz).
  const selectOpenPosition = (next: string) => { if (next !== props.symbol) props.onMarket(next) }
  const gridSide: 'LONG' | 'SHORT' = decision.direction === 'SHORT' ? 'SHORT' : 'LONG'
  const gridPrice = Number(liveChart.price ?? props.price)
  const gridSpan = gridPrice > 0 ? (() => { const sgn = gridSide === 'LONG' ? -1 : 1; const a = gridPrice * (1 + sgn * 0.005), b = gridPrice * (1 + sgn * 0.05); const f = (v: number) => String(Number(v.toPrecision(6))); return `${f(Math.min(a, b))} – ${f(Math.max(a, b))}` })() : null
  const livePosition = (props.positions ?? []).find(item => item.symbol === props.symbol && Math.abs(Number(item.quantity) || 0) > 0) ?? null
  const reasons = available ? [...new Set([...decision.reasons, ...(decision.direction === 'LONG' ? decision.longCase : decision.direction === 'SHORT' ? decision.shortCase : [])])].slice(0, 4) : []
  const action = !available ? 'Analiz yok' : ['WAIT', 'WATCH', 'NO TRADE'].includes(decision.status) ? decision.status === 'NO TRADE' ? 'BEKLE / NO TRADE' : 'BEKLE' : decision.direction === 'LONG' ? (currentLang() === 'en' ? 'BUY' : 'AL') : decision.direction === 'SHORT' ? (currentLang() === 'en' ? 'SELL' : 'SAT') : 'BEKLE'
  const tabs = [{id: 'canli', label: demo ? 'Demo İşlem' : 'Canlı İşlem', Icon: Activity}, {id: 'pozisyonlar', label: 'Pozisyonlar', Icon: Wallet}, {id: 'baglanti', label: 'Bağlantı', Icon: Cable}] as const
  return <section className="masterReferenceAnalysis" data-layout-tab="analiz" data-slim="true">
    <header className="refHeader masterTradeTerminalHeader">
      <a className="refBrand" href="/" aria-label="Kaistrade ana sayfa"><BrandLogo height={31}/></a>
      {!isGuest() && <nav role="tablist" aria-label="Master Trade sections">{tabs.map(({id, label, Icon}) => <button key={id} id={`masterTradeTab-${id}`} type="button" role="tab" aria-selected={false} aria-controls={`masterTradePanel-${id}`} onClick={() => props.onNavigate(id)}><Icon/>{label}</button>)}</nav>}
      {demo
        ? <span className="refConnection" data-connected={props.demoConnected === true}><i/>{props.demoConnected === null || props.demoConnected === undefined ? 'DEMO OKUNUYOR' : props.demoConnected ? 'DEMO BAĞLI' : 'DEMO BAĞLANTI YOK'}</span>
        : <span className="refConnection" data-connected={live?.connected === true}><i/>{live?.connected ? 'BAĞLI' : 'BAĞLANTI YOK'}{locked && <><LockKeyhole/> KİLİTLİ</>}</span>}
      <div className="masterTradeProfileSlot" aria-label="Profil menüsü">{isGuest() && <button type="button" className="guestLogin" data-i18n-skip onClick={requireLogin}>{currentLang() === 'en' ? 'Sign in' : 'Giriş yap'}</button>}</div>{props.assistantSlotRef && !isGuest() && <div className="assistantMasterSlot" ref={props.assistantSlotRef}/>}
    </header>
    <main className="refWorkspace masterAnalysis" role="tabpanel" aria-labelledby="masterTradeTab-analiz" id="masterTradePanel-analiz">
      <MasterTradeMarketWatch symbol={props.symbol} query={props.query} onQuery={props.onQuery} onMarket={props.onMarket} scores={props.scores} feed={props.marketFeed}/>
      <section className="refMetrics" aria-label="Primary trade decision">
        <article className="refCard"><small>PİYASA FİYATI</small><CandleTimer time={liveChart.candles[liveChart.candles.length - 1]?.time} interval={props.interval}/><strong>{analysisPrice(cardPrice)} <em data-tone={typeof cardChange === 'number' && cardChange < 0 ? 'negative' : 'positive'}>{typeof cardChange === 'number' ? `${cardChange >= 0 ? '+' : ''}${numeric(cardChange, '%', 2)}` : '—'}</em></strong><span>{props.symbol} · <span aria-label="24 saat hacim" title={`${numeric(props.volume, ' USDT', 2)} · 24h`}>{typeof props.volume === 'number' ? `${props.volume.toLocaleString('en-US', {notation: 'compact', maximumFractionDigits: 2})} USDT` : '—'}</span></span></article>
        <article className="refCard"><small>SİNYAL / DURUM</small><UpdatedAgo at={props.analysisUpdatedAt}/><strong className="refSignal" data-tone={directionTone(decision.direction)}>{available ? trLabel(decision.status) : 'Analiz yok'}</strong><span>{trLabel(analysis?.trend)}</span></article>
        <article className="refCard"><small>MTF / YÖN</small><strong><b className="refPill" data-tone={directionTone(decision.direction)}>{available ? decision.direction : '—'}</b></strong><span>{decision.mtfScore === null ? '—' : `${decision.mtfConfirmed} / ${decision.mtfTotal} teyit`}</span></article>
        <article className="refCard"><small>TEKNİK SKOR<InfoTip label="TEKNİK SKOR"/></small><strong><b className="refPill">{numeric(decision.confidenceScore, '%')}</b></strong><span>{trLabel(decision.signalStrength)}</span></article>
        <article className="refCard"><small>RİSK / ÖDÜL</small><strong>{decision.riskReward === null ? '—' : `1 : ${numeric(decision.riskReward, '', 2)}`}</strong><span>{trLabel(decision.entryQuality)}{demo ? ' · Hedef R/Ö; işlem demo hesapta açılır.' : " · Hedef R/Ö; canlıda TP1'de %60, kalanı TP3'te."}</span></article>
      </section>
      <section className="refCenter">
        <section className="refCard refChart" data-fs={terminal ? 'on' : undefined}>
          <button type="button" ref={studioButton} className="kfsStudioBtn" aria-label="Analysis Studio" aria-haspopup="dialog" onClick={() => openStudio(studioButton.current)}><img className="kfsStudioLogo" src="/kais-studio-logo.png" alt="" width={38} height={38} decoding="async" draggable={false}/><span className="kfsStudioText"><b>Analysis Studio</b><small>Tam ekran grafik · çizim araçları · analiz paneli</small></span><em className="kfsStudioTag">Tek tıkla</em><i className="kfsStudioGo" aria-hidden="true">⤢</i></button>
          <div className="refToolbar" aria-label="Market chart controls">
            {terminal && <div className="kfsIdent" aria-busy={props.refreshing && !liveChart.candles.length || undefined}><button type="button" ref={symbolButton} className="kfsSymbolBtn" aria-haspopup="dialog" aria-expanded={coinPicker} aria-label={`${props.symbol} · Piyasa seç`} onClick={() => { if (coinPicker) closeCoinPicker(); else openCoinPicker() }}><b>{props.symbol}</b><ChevronDown aria-hidden="true"/></button><span className="kfsQuote"><strong>{analysisPrice(cardPrice)}</strong><span className="kfsQuoteMeta">{typeof cardChange === 'number' && <em data-tone={cardChange < 0 ? 'negative' : 'positive'}>{cardChange >= 0 ? '+' : ''}{numeric(cardChange, '%', 2)}</em>}{liveChart.live && <span className="refLiveBadge" title="Son mum canlı güncelleniyor"><i/>CANLI</span>}</span></span></div>}
            {terminal && coinPicker && <MasterTradeCoinPicker symbol={props.symbol} rows={props.marketFeed.rows} scores={props.scores} userId={userId} error={props.marketFeed.error} anchor={symbolButton.current} onSelect={pickCoin} onClose={closeCoinPicker}/>}
            <span className="refChartType" title={`Grafik türü: ${CHART_TYPES.find(item => item.id === prefs.chartType)?.label ?? 'Mum'}`}><BarChart3/><ChevronDown/></span><select aria-label="Zaman dilimi" value={props.interval} onChange={event => props.onInterval(event.target.value)}>{CHART_TIMEFRAMES.map(range => <option key={range}>{range}</option>)}</select>
            <details className="refIndicators" onToggle={event => placeIndicatorMenu(event.currentTarget)}><summary aria-label="Göstergeler"><SlidersHorizontal/> <span className="refIndicatorsLabel">Göstergeler</span> <ChevronDown/></summary><div><button type="button" aria-pressed={props.levelsVisible} onClick={props.onLevels}>SEVİYELER</button><button type="button" aria-pressed={props.volumeVisible} onClick={props.onVolume}>HACİM</button><ChartTypePicker value={prefs.chartType} onPick={chartType => updatePrefs({chartType})}/><SplitPicker on={prefs.split} interval={prefs.splitInterval} intervals={TRADING_TIMEFRAMES} onToggle={() => updatePrefs({split: !prefs.split})} onInterval={splitInterval => updatePrefs({splitInterval})}/><LabToggles profile={prefs.profile} onProfile={() => updatePrefs({profile: !prefs.profile})} patterns={prefs.patterns} onPatterns={() => updatePrefs({patterns: !prefs.patterns})} compare={prefs.compare} compareOptions={compareOptions} onCompare={symbol => updatePrefs({compare: symbol})} onLab={() => setLabOpen(true)}/><ReplayToggle length={liveChart.candles.length} active={replayActive} onToggle={() => setReplay(current => current ? null : {index: replayStart(liveChart.candles.length), playing: false, speed: 1})}/><IndicatorPicker enabled={prefs.indicators} onToggle={toggleIndicator}/></div></details>
            {props.chartAiControl}
            <div className="refDrawingTools">
              <button type="button" className="refDrawTool" aria-label="Artı imleci" title="Artı imleci: fiyat ve saati göster" aria-pressed={prefs.crosshair} onClick={() => updatePrefs({crosshair: !prefs.crosshair})}><Crosshair/></button>
              <span className="refToolDivider" aria-hidden="true"/>
              <button type="button" className="refDrawTool" aria-label="Yatay çizgi çiz" title="Yatay çizgi: grafikte bir fiyata tıkla" aria-pressed={drawMode === 'hline'} onClick={() => pickTool('hline')}><Minus/></button>
              <button type="button" className="refDrawTool" aria-label="Trend çizgisi çiz" title="Trend çizgisi: iki noktaya tıkla" aria-pressed={drawMode === 'trend'} onClick={() => pickTool('trend')}><TrendingUp/></button>
              <button type="button" className="refDrawTool" aria-label="Fibonacci geri çekilme çiz" title="Fibonacci: iki noktaya tıkla (başlangıç ve uç)" aria-pressed={drawMode === 'fib'} onClick={() => pickTool('fib')}><FibIcon/></button>
              <button type="button" className="refDrawTool" aria-label="Dikdörtgen çiz" title="Dikdörtgen: iki köşeye tıkla" aria-pressed={drawMode === 'rect'} onClick={() => pickTool('rect')}><RectIcon/></button>
              <button type="button" className="refDrawTool" aria-label="Paralel kanal çiz" title="Kanal: iki nokta ana çizgiyi, üçüncü nokta paralel çizgiyi belirler" aria-pressed={drawMode === 'channel'} onClick={() => pickTool('channel')}><ChannelIcon/></button>
              <button type="button" className="refDrawTool" aria-label="Ölçüm aracı" title="Ölçüm: iki noktaya tıkla; fark, yüzde, mum sayısı ve süre görünür" aria-pressed={drawMode === 'measure'} onClick={() => pickTool('measure')}><MeasureIcon/></button>
              <button type="button" className="refDrawTool" aria-label="Metin notu ekle" title="Metin: bir noktaya tıkla ve notunu yaz" aria-pressed={drawMode === 'text'} onClick={() => pickTool('text')}><TextIcon/></button>
              <button type="button" className="refDrawTool" aria-label="Fiyat alarmı kur" title="Alarm: bir fiyata tıkla; fiyat oraya gelince uyarır (sayfa açıkken)" aria-pressed={drawMode === 'alarm'} onClick={() => {pickTool('alarm'); if (!isGuest()) primeAlarm()}}><Bell/></button>
              <button type="button" className="refDrawTool" aria-label="Çizim sil" title="Silgi: silmek istediğin çizgiye tıkla (ya da çizgiye sağ tıkla)" aria-pressed={drawMode === 'erase'} disabled={!symbolDrawings.length} onClick={() => pickTool('erase')}><Eraser/></button>
              <button type="button" className="refDrawTool" aria-label="Tüm çizimleri sil" title="Bu coindeki tüm çizimleri sil" disabled={!symbolDrawings.length} onClick={clearDrawings}><Trash2/></button>
              <span className="refToolDivider" aria-hidden="true"/>
              <details className="refChartSettings">
                <summary aria-label="Grafik ayarları" title="Grafik ayarları"><Settings2/></summary>
                <div role="group" aria-label="Grafik ayarları">
                  <label><input type="checkbox" checked={prefs.grid} onChange={() => updatePrefs({grid: !prefs.grid})}/>Izgara çizgileri</label>
                  <label><input type="checkbox" checked={props.volumeVisible} onChange={props.onVolume}/>Hacim çubukları</label>
                  <label><input type="checkbox" checked={props.levelsVisible} onChange={props.onLevels}/>Seviye etiketleri</label>
                  <label><input type="checkbox" checked={prefs.axis} onChange={() => updatePrefs({axis: !prefs.axis})}/>Fiyat ekseni yazıları</label>
                  {terminal && <button type="button" className="kfsSettingsShot" disabled={downloading} onClick={() => void downloadChart()}><Camera/>Görüntüyü indir</button>}
                </div>
              </details>
              <button type="button" className="kfsShotBtn" aria-label="Grafik görüntüsünü indir" title="Grafik görüntüsünü indir" disabled={downloading} onClick={() => void downloadChart()}><Camera/></button>
            </div>
            <div className="refOrderTools">{['LİMİT', 'PİYASA'].map(label => <button type="button" key={label} title="Emirler Canlı İşlem sekmesinden verilir" onClick={orderTab}>{label}</button>)}<button type="button" disabled={props.refreshing} onClick={props.onRefresh}><RefreshCw/>YENİLE</button></div>
            {terminal && <div className="kfsActions">
              <button type="button" className="kfsAnalysisBtn" aria-expanded={drawerOpen} aria-controls="kfsAnalysisDrawer" onClick={() => setDrawerOpen(open => !open)} aria-label="Analysis"><PanelRight aria-hidden="true"/><span className="kfsActionLabel">Analysis</span></button>
              <button type="button" ref={exitButton} className="kfsExitBtn" aria-label="Exit fullscreen" title="Exit fullscreen" onClick={fullscreen.close}><Minimize2 aria-hidden="true"/></button>
            </div>}
          </div>
          {props.error && <RefErrorNotice message={props.error}/>}
          <div className="kfsStage">
            {terminal && <DrawingRail drawMode={drawMode} onPick={pickTool} crosshair={prefs.crosshair} onCrosshair={() => updatePrefs({crosshair: !prefs.crosshair})}
              hasDrawings={symbolDrawings.length > 0} hidden={drawingsHidden} onToggleHidden={() => setDrawingsHidden(value => !value)}
              canUndo={ownHistory.past.length > 0} canRedo={ownHistory.future.length > 0} onUndo={undoDrawing} onRedo={redoDrawing} onClear={clearDrawings}/>}
            <div className="refSplit" data-on={prefs.split && !replayActive ? 'true' : 'false'}>
            <ReferenceChart {...props} compare={compareOn && compareData.candles.length ? {symbol: prefs.compare, candles: compareData.candles} : null} gridLines={chartLines} tools={chartToolsAll} position={livePosition} ohlcExtra={terminal ? <><StudioQuickBar chartType={prefs.chartType} onChartType={chartType => updatePrefs({chartType})} indicators={prefs.indicators} onRemove={toggleIndicator} onAdd={() => { const menu = document.querySelector<HTMLDetailsElement>('.masterReferenceAnalysis .refIndicators'); if (menu) { menu.open = true } }} replayActive={replayActive} replayEnabled={canReplay(liveChart.candles.length)} onReplay={() => setReplay(current => current ? null : {index: replayStart(liveChart.candles.length), playing: false, speed: 1})}/><StudioPositionTabs positions={props.positions ?? []} symbol={props.symbol} price={liveChart.price ?? props.price} book={liveBook} onSelect={selectOpenPosition}/></> : undefined} candles={shownCandles} price={shownPrice ?? liveChart.price ?? props.price} live={liveChart.live && !replayActive} premium={premium} prefs={prefs}
              drawings={drawingsHidden || prefs.chartType === 'renko' ? [] : symbolDrawings} drawMode={drawMode} onDraw={drawing => changeDrawings([...symbolDrawings, drawing])}
              recoverSymbol={previousSymbol !== props.symbol ? previousSymbol : null} onRecover={() => { if (previousSymbol) props.onMarket(previousSymbol) }}
              onErase={id => { const next = symbolDrawings.filter(item => item.id !== id); changeDrawings(next); if (!next.length) setDrawMode('none') }}
              onDrawDone={() => setDrawMode('none')}/>
              {prefs.split && !replayActive && <SecondChart base={props} prefs={prefs} premium={premium}/>}
              {replayActive && replay && <ReplayBar state={replay} length={liveChart.candles.length}
                onPlay={() => setReplay(current => current ? (current.index >= liveChart.candles.length - 1 ? {...current, index: replayStart(liveChart.candles.length), playing: true} : {...current, playing: !current.playing}) : current)}
                onStep={delta => setReplay(current => current ? stepReplay({...current, playing: false}, delta, liveChart.candles.length) : current)}
                onSeek={index => setReplay(current => current ? {...current, index: clampReplay(index, liveChart.candles.length), playing: false} : current)}
                onSpeed={speed => setReplay(current => current ? {...current, speed: sanitizeSpeed(speed)} : current)} onExit={() => setReplay(null)}/>}
            </div>
            {terminal && <AnalysisDrawer id="kfsAnalysisDrawer" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
              <div className="kfsTiles"><IndicatorTiles analysis={analysis} decision={decision} candles={liveChart.candles} opportunity={false}/></div>
            </AnalysisDrawer>}
            {terminal && <StudioQuickTrade symbol={props.symbol} price={liveChart.price ?? props.price} book={liveBook} quote={quote} demo={demo} premium={premium} onUpgrade={() => openUpgrade('Manuel emir')} live={live}
              analysis={analysis} decision={{direction: decision.direction, confidenceScore: decision.confidenceScore, mtfScore: decision.mtfScore, mtfConfirmed: decision.mtfConfirmed ?? 0, mtfTotal: decision.mtfTotal, status: decision.status, riskReward: decision.riskReward}} interval={props.interval}
              positions={props.positions ?? []} onSelect={selectOpenPosition} drawerOpen={drawerOpen} candles={liveChart.candles} onGridLines={setGridLines} onChartTools={setChartTools} dataReady={available && liveChart.candles.length >= 2 && !props.dataIssue && !props.refreshing}/>}
          </div>
          {livePosition && !terminal && <PositionLiveCard position={livePosition} price={liveChart.price ?? props.price}/>}
          <div className="refPlanBar">
            <button type="button" className="refPlanBtn" aria-pressed={plan !== null} onClick={() => setPlan(current => current ? null : defaultPlan(livePrice ?? Number.NaN, decision.direction === 'SHORT' ? 'SHORT' : 'LONG'))} disabled={!(typeof livePrice === 'number' && livePrice > 0)}>Plan önizleme</button>
            {aiLevels.length > 0 && <button type="button" className="refPlanBtn" aria-pressed={aiLevelsOn} onClick={() => setAiLevelsOn(value => !value)}>{aiLevelsOn ? 'AI seviyelerini gizle' : `AI seviyelerini çiz (${aiLevels.length})`}</button>}
          </div>
          <SmartAlerts symbol={props.symbol}/>
          {aiLevelsOn && aiLevels.length > 0 && <p className="refPlanHint" role="status">AI notundaki seviyeler yalnız bilgi amaçlı çizildi; doğrulanmış destek/direnç değildir.</p>}
          {plan && <TradePlanPanel symbol={props.symbol} plan={plan} onChange={setPlan} onClose={() => setPlan(null)}/>}
          <button type="button" className="refTradeCta" onClick={openTrade}><Zap aria-hidden="true"/> {props.symbol} ile işlem aç</button>
          {available && <div className="refGridCard"><i className="refGridIc" aria-hidden="true"><Grid3X3/></i><span><b>Grid planı önerisi</b><small>{gridSide} · aralık %5 · 5 kademe{gridSpan ? ` · ${gridSpan}` : ''}</small></span><button type="button" className="refGridBtn" onClick={() => launchManual({mode: 'grid', pct: 5})}>Grid ile aç →</button></div>}
          {labOpen && <StudioLab symbol={props.symbol} interval={props.interval} symbols={props.marketFeed.rows.filter(row => !row.test).slice().sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).map(row => row.symbol).slice(0, 40)} onPick={symbol => props.onMarket(symbol)} onClose={() => setLabOpen(false)} onTrade={() => {setLabOpen(false); orderTab()}}/>}
          {alarmToast && <p className="refAlarmToast" role="alert"><Bell/>{alarmToast}<button type="button" aria-label="Alarm uyarısını kapat" onClick={() => setAlarmToast('')}><X/></button></p>}
          {drawMode !== 'none' && <p className="refDrawHint" role="status">{DRAW_HINTS[drawMode] ?? 'Silmek istediğin çizgiye tıkla.'} <span>Vazgeçmek için Esc.</span></p>}
        </section>
        <div className="refIndicatorGrid" aria-label="Market indicators">
          <IndicatorTiles analysis={analysis} decision={decision} candles={liveChart.candles}/>
        </div>
        <MultiWatch favorites={watchFavorites} volumeRank={props.marketFeed.rows.filter(row => !row.test).slice().sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).map(row => row.symbol)} current={props.symbol} onOpen={symbol => props.onMarket(symbol)}/>
        <div className="refMtfStrip"><span>MTF TEYİDİ {decision.mtfScore === null ? '—' : `${decision.mtfConfirmed} / ${decision.mtfTotal}`}</span><div className="refMtfPills">{MASTER_MTF_INTERVALS.map(timeframe => {const row = decision.mtfRows.find(row => row.timeframe === timeframe); return <span key={timeframe} data-tone={directionTone(row?.direction ?? 'NEUTRAL')}>{timeframe} <b>{row?.available ? row.direction : '—'}</b></span>})}</div></div>
        <MasterTradeContextStrip symbol={props.symbol} rows={decision.mtfRows} analysis={analysis}/>
      </section>
      <aside className="refRight" aria-label="Analysis decision panel">
        <section className="refCard refReport" aria-label="Trade decision analysis">
          <h2>AI ANALİZ RAPORU <small>{props.symbol}</small></h2>
          <div className="refReportSymbol"><CoinIcon symbol={props.symbol} size={40}/><div><strong>{props.symbol}</strong><span>{numeric(decision.confidenceScore, '%')} teknik skor</span></div><b className="refDecisionBadge" data-tone={action === 'AL' || action === 'BUY' ? 'positive' : action === 'SAT' || action === 'SELL' ? 'negative' : 'neutral'}>{action}</b></div>
          <p className="refDecisionSummary">{available ? `${trLabel(decision.status)} · ${trLabel(decision.marketRegime)}` : '—'}</p>
          <PremiumBoundary label="Why this decision" compact><ul className="refReasons">{reasons.length ? reasons.map(reason => <li key={reason}>{/not |unavailable|missing|failed/i.test(reason) ? <X className="negative"/> : <Check className="positive"/>}<span>{trLabel(reason)}</span></li>) : <li>—</li>}</ul></PremiumBoundary>
          <div className="refTargets" data-locked={!premium}><h3>OLASI HEDEFLER</h3>{[['TP1', analysis?.tp1], ['TP2', analysis?.tp2], ['TP3', analysis?.tp3], ['Stop Loss', analysis?.stop_loss]].map(([label, value]) => <div key={label} className={label === 'Stop Loss' ? 'refStop' : ''}><span>{label}</span><strong aria-hidden={!premium}>{premium && typeof value === 'number' ? analysisPrice(value) : '—'}</strong></div>)}{!premium && <button type="button" disabled={!ready || !userId} onClick={() => openUpgrade('Giriş / SL / TP seviyeleri')} aria-label="Olası hedefler · Premium"><LockKeyhole/></button>}</div>
        </section>
        {!isGuest() && (demo
          ? <section className="refCard refAutoTrade" data-enabled="false" data-demo="true"><header><Power/><h2>DEMO İŞLEM</h2><button type="button" className="refAutoSettings" aria-label="Demo İşlem sekmesine git" onClick={props.onAutoTrade}><Settings2/></button></header><p>Demo hesap · gerçek para yok</p><small>Emirler yalnız demo hesaba gider</small><button type="button" className="refAutoLink" onClick={props.onAutoTrade}>Demo İşlem'e git</button></section>
          : <section className="refCard refAutoTrade" data-enabled={enabled}><header><Power/><h2>AUTO TRADE</h2><button type="button" role="switch" aria-label="Auto Trade" aria-checked={enabled} disabled={!gatesReady} className="refToggle" onClick={props.onAutoTrade}><span/></button>{!gatesReady && <button type="button" className="refLockInfo" aria-label="Auto Trade neden kilitli?" onClick={explainLock}><LockKeyhole/></button>}<button type="button" className="refAutoSettings" aria-label="Auto Trade ayarlarına git" onClick={props.onAutoTrade}><Settings2/></button></header><p>{autoStatus}</p><small>Ayrı güvenlik kapıları gerekir</small><button type="button" className="refAutoLink" onClick={props.onAutoTrade}>{autoTradePresentation('LIVE', live?.live_auto_trade).action}</button></section>)}
        {notice && <div className="refNotice" role="status">{notice}<button type="button" aria-label="Bilgiyi kapat" onClick={() => setNotice('')}><X/></button></div>}
        <section className="refCard refTrigger" aria-label="Trigger monitor">
          <h2>TETİK İZLEYİCİ <span className="refSnapshotChip">{trigger.available ? 'CANLI GÖRÜNÜM' : '—'}</span></h2>
          <span className="refTriggerStatus" data-tone={triggerStatus.tone}>{trLabel(triggerStatus.label)}</span>
          <div className="refTriggerGrid">
            <div><small>GÜNCEL</small><strong>{analysisPrice(trigger.currentPrice)}</strong></div>
            <div><small>{trigger.direction === 'SHORT' ? 'SHORT TETİĞİ (ALTINDA)' : 'LONG TETİĞİ (ÜSTÜNDE)'}</small><strong>{analysisPrice(trigger.triggerPrice)}</strong></div>
            <div><small>MESAFE (%)</small><strong>{numeric(trigger.distancePct, '%', 2)}</strong></div>
            <div><small>DURUM</small><strong>{trigger.available ? trLabel(trigger.lifecycle) : '—'}</strong></div>
          </div>
          <div className="refTriggerEvents"><span data-active={trigger.available && ['TRIGGERED', 'CONFIRMED'].includes(trigger.lifecycle)}>Triggered <b>{trigger.available && ['TRIGGERED', 'CONFIRMED'].includes(trigger.lifecycle) ? trigger.lifecycle : '—'}</b></span><span data-active={trigger.available && trigger.lifecycle === 'EXPIRED'}>Expired <b>{trigger.available && trigger.lifecycle === 'EXPIRED' ? 'EXPIRED' : '—'}</b></span></div>
          <PremiumBoundary label="Trigger monitor" compact>
            <MasterTradeAccordions decision={decision} trigger={trigger} analysis={analysis} timeline={props.timeline}/>
          </PremiumBoundary>
          <p className="refSafety">Nihai karar emir göndermez ve Auto Trade izni vermez; yalnız bir gösterim puanıdır.</p>
        </section>
      </aside>
    </main>
    {fullscreen.state.open && <StudioHomeScreenTip/>}
    {rotateOverlay.mounted && <RotateOverlay key={overlaySession} leaving={rotateOverlay.leaving} studio onCancel={fullscreen.close} canAutoRotate={fullscreen.state.lock === 'none' || fullscreen.state.lock === 'locked'}/>}
  </section>
}
