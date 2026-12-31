import {isGuest, requireLogin} from '../../guest-mode'
import {useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode} from 'react'
import {CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi} from 'lightweight-charts'
import {ChartToolbar, useChartTools} from './ChartTools'
import {AlertTriangle, ChevronDown, ChevronRight, ChevronUp, ChevronsRight, Clock, GripHorizontal, Info, Maximize2, Minimize2, Minus, Pencil, Plus, ShieldCheck, SlidersHorizontal, X, Zap} from 'lucide-react'
import {API_BASE} from './api'
import {fetchWithTimeout} from '../../master-trade-request'
import {useLiveCandles} from '../../useLiveCandles'
import {useBookTicker} from '../../useBookTicker'
import {closeEstimate} from './live-quote'
import {useLiveQuotes} from './useLiveQuotes'
import {currentLang} from '../../i18n'
import TicketRows, {type TicketOrders} from './TicketRows'
import {CloseQueue} from '../../close-queue'
import {activePlan} from '../../positions-live'
import {droppedByClose, orderStamp, settleAllOrders} from '../../order-flight'
import {
  EXPIRY_CHOICES, SLIPPAGE_CHOICES, DEFAULT_SLIPPAGE, priceFreshness, seenPrice, fillNote, TARGET_CHOICES, TRAIL_CHOICES, breakevenReady, buildDraft, liquidationGap, movingAverage, repriceProblem, checkTicket, conflictNote, formatPx, chartPriceFormat, formatUsd, handleProblem, limitFromPct, limitProblem,
  lossAtStop, parsePrice, fillTargets, levelProblem, pressOutcome, readPending, readPlan, readPositions, readTickets, localPreview, DEFAULT_FEE_RATE, stepMargin, MARGIN_MIN, type Preview, type PreviewRequest, type PreviewBlocker, type Expiry, type Ticket, type HandleKind, type OpenPosition, type PlanView, type Side,
} from './master-manual-math'
import {ChartMenu, CoinList, PositionMenu, SizeSheet, type MenuAction} from './FullScreenPro'
import './master-manual-terminal.css'
import './order-form.css'

// Master > Canlı İşlem > Manuel: tek ekranda coin listesi, grafik, Al/Sat (piyasa ve limit), açık pozisyonlar,
// bekleyen emirler ve grafikte sürüklenen stop/hedef çizgileri.
// Bu bileşen sunucuya kendisi gitmez; emri, kapatmayı, koruma değişikliğini ve iptali üst bileşen (LiveTradingPanel) iletir.
// Sunucu kuralları (risk, limit, sıra, aynı coinde tek işlem) aynen geçerlidir; ekran yalnız bariz hataları önceden yakalar.

export type CoinRow = {symbol: string; display: string; price: number; change: number; volume: number}
export type ManualOrder = {
  symbol: string; direction: Side; order_type: 'MARKET' | 'LIMIT'; margin_usdt: number; leverage: number; limit_price: number | null
  stop_loss: number | null; no_stop?: true; no_targets?: true; single_target?: number; tp1?: number; tp2?: number; tp3?: number; tp_split: '60-20-20'; limit_expiry_minutes: 60 | 240 | 1440 | null; intent_id: string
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
  onOrder: (order: ManualOrder, confirmed: boolean) => Promise<{added: boolean; fill?: unknown; targetProblem?: string; serverMs?: number}>
  onClose: (symbol: string, side: Side, confirmed: boolean) => Promise<void>
  onProtection: (planId: string, change: ProtectionChange, confirmed: boolean) => Promise<void>
  onCancelPending: (planId: string, confirmed: boolean) => Promise<void>
  // Aynı coindeki işlemlerden yalnız birini kapatır (sunucu: /ticket/close).
  onCloseTicket: (planId: string, ticketId: string, confirmed: boolean) => Promise<void>
  onTicketProtection?: (planId: string, ticketId: string, stop: number | null, target: number | null, confirmed: boolean) => Promise<void>
  // Bugünkü günlük zarar sınırı (sunucudan). null: bilgi yok, ekran sormaz.
  dailyLimit: DailyLimit | null
  onDailyLimit: (mode: 'fixed' | 'auto' | 'none', usdt: number | null) => Promise<void>
  // Tek seferlik bilgilendirme kartı (sunucuda saklanır). Onaylandıysa uzun açıklamalar kısa satırlara iner.
  intro?: {version: number; acknowledged: boolean} | null
  onIntroAck?: (version: number) => Promise<void>
  onReduce: (planId: string, percent: 25 | 50 | 75, confirmed: boolean) => Promise<void>
  onTrail: (planId: string, pct: number | null, confirmed: boolean) => Promise<void>
  onReprice: (planId: string, price: number, confirmed: boolean) => Promise<void>
  // Emir ön hesabı (sunucu /ticket/preview). Emir göndermez. Yoksa ya da cevap vermezse ekran aynı formüllerle yerel tahmin gösterir (≈).
  onPreview?: (request: PreviewRequest, signal: AbortSignal) => Promise<Preview>
  demo?: boolean
  // Başka borsa (cüzdan): mum ve alış/satış fiyatı Binance yayını yerine buradan okunur.
  feed?: {klines: (symbol: string, interval: string) => Promise<unknown>; book: (symbol: string) => Promise<{bid: number; ask: number} | null>}
  // Hedge (canlı ve sanal Demo): ayarı yok, sunucu hesap boşken ilk emirde kendiliğinden açar. Açıksa aynı coinde Al ve Sat ayrı tutulur.
  hedge?: {available: boolean; enabled: boolean} | null
  // Tam ekrandaki "Pozisyonlar" tuşu doğrudan Pozisyonlar ekranına gider. Verilmezse küçük liste açılır.
  onShowPositions?: () => void
}
export type DailyLimit = {set_today: boolean; mode: 'fixed' | 'auto' | 'none' | null; usdt: number | null; auto_pct: number; fallback_usdt: number | null
  // Sunucunun emir yolundaki günlük kontrolle aynı sonuç: bugün geçerli tutar, bugünkü net kâr/zarar, açık kâr/zarar, kalan, dolu mu, sıfırlanma anı (UTC gece yarısı).
  effective_usdt?: number | null; realized_today?: number | null; open_pnl?: number | null; remaining_usdt?: number | null
  blocked?: boolean; reason?: string | null; resets_at?: string
}

const INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const
const MARGINS = [10, 25, 50, 75, 100, 150, 200, 250, 300]
const LEVERAGES = [1, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]
const LEVERAGE_MAX = 50          // sunucudaki manuel emir sınırıyla aynı
const STOP_CHIPS = [0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]
// Seçenek şeridi açıldığında seçili olan görünsün (sabit fonksiyon: yalnız ilk açılışta çalışır, parmakla kaydırmayı bozmaz).
const showChosen = (row: HTMLDivElement | null) => {
  const chosen = row?.querySelector<HTMLElement>('[aria-pressed=true]')
  if (row && chosen) row.scrollLeft = chosen.offsetLeft - row.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2
}
type FieldKey = 'margin' | 'leverage' | 'stop' | 'target'
const FIELD_TABS: Array<[FieldKey, string]> = [['margin', 'Marjin'], ['leverage', 'Kaldıraç'], ['stop', 'Stop'], ['target', 'Hedef']]
const TAB_EN: Record<FieldKey, [string, string]> = {margin: ['Margin', 'Margin'], leverage: ['Leverage', 'Lev.'], stop: ['Stop Loss', 'SL'], target: ['Take Profit', 'TP']}
const LIMIT_STEPS = [-2, -1, -0.5, 0.5, 1, 2]
const TERMINAL_PLAN = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL']
const sig = (value: number) => Number(value.toPrecision(7))
const parse = (rows: unknown): Candle[] => (Array.isArray(rows) ? rows : []).map(row => {
  const item = row as Record<string, unknown>
  return {time: Number(item.time), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close), volume: Number(item.volume ?? 0)}
}).filter(candle => [candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite))
const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message.trim().replace(/^LIVE HTTP \d+:\s*/, '') : ''
  if (!raw) return 'İşlem tamamlanamadı. Tekrar dene.'
  const text = raw.toLowerCase()
  if (/insufficient|yetersiz|not enough|-2019|-2018/.test(text) && /margin|marj|teminat|balance|bakiye/.test(text)) return `Yetersiz teminat: kullanılabilir bakiye bu işlem için yetmiyor. Marjini azalt ya da bakiye ekle. (${raw})`
  if (/min.?notional|minimum|en az|-4164|-1111|lot size|step size/.test(text)) return `Emir büyüklüğü borsanın alt sınırının altında. Marjini ya da kaldıracı artır. (${raw})`
  if (/failed to fetch|network|timeout|zaman aşım|bağlan|502|503|504|econn/.test(text)) return 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene. Emir gönderilmedi.'
  if (/reject|reddet|-2010|-2022|-4061/.test(text)) return `Borsa emri reddetti. (${raw})`
  if (/invalid|geçersiz|-1102|-1013|-4003|-4028/.test(text)) return `Emir bilgileri geçersiz. (${raw})`
  return raw
}
// Sayılar ekranın diliyle yazılır (i18n dili bildirir); bildirilmemişse eski varsayılan korunur.
const numberLocale = (fallback: string) => { const lang = (globalThis as {ktLang?: string}).ktLang; return lang === 'en' ? 'en-US' : lang === 'tr' ? 'tr-TR' : fallback }
const legendPx = (value: number) => value >= 1000 ? value.toLocaleString(numberLocale('tr-TR'), {maximumFractionDigits: 1}) : formatPx(value)
const coin = (symbol: string) => symbol.replace('USDT', '')
const formatQty = (value: number) => Number.isFinite(value) ? value.toLocaleString(numberLocale('tr-TR'), {maximumFractionDigits: 6}) : '—'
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
type OrderPrefs = {margin: string; leverage: string; stopPct: number; slippage: number}
const readPrefs = (storageKey: string): OrderPrefs => {
  const fallback: OrderPrefs = {margin: '25', leverage: '5', stopPct: 0, slippage: DEFAULT_SLIPPAGE}
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey) || 'null') as Partial<OrderPrefs> | null
    if (!raw || typeof raw !== 'object') return fallback
    const margin = typeof raw.margin === 'string' && /^\d+(\.\d+)?$/.test(raw.margin) && Number(raw.margin) >= 5 && Number(raw.margin) <= 100000 ? raw.margin : fallback.margin
    const leverage = typeof raw.leverage === 'string' && /^\d+$/.test(raw.leverage) && Number(raw.leverage) >= 1 && Number(raw.leverage) <= 50 ? raw.leverage : fallback.leverage
    const stopPct = typeof raw.stopPct === 'number' && (raw.stopPct === 0 || (raw.stopPct >= 0.1 && raw.stopPct <= 50)) ? raw.stopPct : fallback.stopPct
    const slippage = (SLIPPAGE_CHOICES as readonly number[]).includes(Number(raw.slippage)) ? Number(raw.slippage) : fallback.slippage
    return {margin, leverage, stopPct, slippage}
  } catch { return fallback }
}

/** "49,425.42" → ["49,425.", "42"]: son iki hane büyük yazılır (arada ayraç varsa onunla birlikte). */
const splitPrice = (text: string): [string, string] => { const at = text.search(/\d[^\d]?\d$/); return at < 1 ? [text, ''] : [text.slice(0, at), text.slice(at)] }
type Bar = {time: number; open: number; high: number; low: number; close: number; volume: number}
const STEP: Record<string, number> = {m: 60, h: 3600, d: 86400}
/** Son mumun kapanışını taze satış fiyatına getirir. Mumun süresi dolduysa ya da fiyat bayatsa dokunmaz. */
export const withQuote = <T extends Bar>(candles: T[], book: {bid: number; at: number} | null, interval: string, now: number): T[] => {
  const last = candles[candles.length - 1], span = (parseInt(interval, 10) || 0) * (STEP[interval.slice(-1)] ?? 0)
  if (!last || !book || now - book.at > 3000 || !(book.bid > 0) || now / 1000 >= last.time + span) return candles
  return [...candles.slice(0, -1), {...last, close: book.bid, high: Math.max(last.high, book.bid), low: Math.min(last.low, book.bid)}]
}
const decimalMark = () => currentLang() === 'en' ? '.' : ','
const decimalsOf = (text: string) => { const at = text.lastIndexOf(decimalMark()); return at < 0 ? 0 : text.length - at - 1 }
/** Sondaki sıfırlar düşmesin: fiyat akarken yazının boyu oynamaz. */
const padDecimals = (text: string, count: number) => !/\d$/.test(text) || decimalsOf(text) >= count ? text : (decimalsOf(text) ? text : text + decimalMark()) + '0'.repeat(count - decimalsOf(text))
const useUpright = () => {
  const query = '(orientation: portrait), (min-width: 1000px)'
  const [value, setValue] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia?.(query)
    if (!media) return
    const change = () => setValue(media.matches)
    change(); media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  return value
}
type Handle = {key: string; kind: LevelKind; price: number; side: Side; planId: string; symbol: string; ghost: boolean}
type Group = {position: OpenPosition; planId: string | null; tickets: Ticket[]}
type Ask = {kind: 'order'; order: ManualOrder; add: boolean} | {kind: 'close'; position: OpenPosition} | {kind: 'ticket'; group: Group; ticket: Ticket} | {kind: 'closeAll'} | {kind: 'level'; handle: Handle; price: number} | {kind: 'cancel'; id: string; symbol: string}
  | {kind: 'action'; text: string; button: string; okText: string; run: (confirmed: boolean) => Promise<void>} | {kind: 'daily'}

// Yayını olmayan borsada fiyat ve mumlar 2 saniyede bir okunur.
function useFeedQuote(feed: Props['feed'], symbol: string, interval: string, key: string, setBase: (value: {key: string; candles: Candle[]; error: boolean}) => void) {
  const [book, setBook] = useState<{symbol: string; bid: number; ask: number; at: number} | null>(null)
  useEffect(() => {
    if (!feed) return
    let live = true
    setBook(null)
    const poll = () => {
      void feed.book(symbol).then(next => { if (live && next) setBook({symbol, ...next, at: Date.now()}) }).catch(() => undefined)
      void feed.klines(symbol, interval).then(rows => { const candles = parse(rows); if (live && candles.length > 1) setBase({key, candles, error: false}) }).catch(() => undefined)
    }
    poll()
    const timer = window.setInterval(poll, 2000)
    return () => { live = false; window.clearInterval(timer) }
  }, [feed, symbol, interval])  // eslint-disable-line react-hooks/exhaustive-deps
  return {book: book?.symbol === symbol ? book : null, open: book?.symbol === symbol}
}

export default function MasterManualTerminal({rows, initialSymbol, livePrice, positions, plans, orders, available, ready, blocker, autoRunning, oneClick, onOneClick, onOrder, onClose, onProtection, onCancelPending, onCloseTicket, dailyLimit, onDailyLimit, onReduce, onTrail, onReprice, onPreview, intro, onIntroAck, demo, hedge, onShowPositions, onTicketProtection, feed}: Props) {
  // Demo'da tutar/kaldıraç hatırlaması canlıdan ayrı tutulur: demo ayarı gerçek hesaba taşınmaz.
  const prefsKey = demo ? 'mmt-demo-order-prefs' : PREFS_KEY
  const notReadyText = demo ? 'Demo işlem şu an hazır değil.' : 'Canlı işlem şu an hazır değil.'
  const [symbol, setSymbol] = useState(initialSymbol || 'BTCUSDT')
  const [interval, setIntervalValue] = useState<(typeof INTERVALS)[number]>('15m')
  const [prefs] = useState(() => readPrefs(prefsKey))
  const [margin, setMargin] = useState(prefs.margin)
  const [leverage, setLeverage] = useState(prefs.leverage)
  const [stopPct, setStopPct] = useState<number>(prefs.stopPct)
  const [slippage, setSlippage] = useState<number>(prefs.slippage)   // piyasa emrinde izin verilen en kötü kayma, %
  const [targetSet, setTargetSet] = useState<number>(TARGET_CHOICES.length)   // TARGET_CHOICES sırası; .length = hedefsiz. Kullanıcı açmadıkça hedef konmaz, seçim de hatırlanmaz.
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET')
  const [limitText, setLimitText] = useState('')
  const [expiry, setExpiry] = useState<Expiry>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [ask, setAsk] = useState<Ask | null>(null)
  const [remember, setRemember] = useState(false)
  const [fieldTab, setFieldTab] = useState<FieldKey>('margin')        // vurgulanan sekme
  const [openField, setOpenField] = useState<FieldKey | null>(null)   // hazır değerleri açık olan alan
  const [infoOpen, setInfoOpen] = useState(false)
  const [openSet, setOpenSet] = useState<'margin' | 'leverage' | 'stop' | 'target' | null>(null)   // emir kartında açık satır
  const lastStop = useRef<number>(2)
  // Stop yüzdesi elle de yazılır (0,1–50). Yazarken metin ayrı tutulur; geçersizse son geçerli değer kalır, çıkınca metin değere döner.
  const [stopText, setStopText] = useState<string>(prefs.stopPct > 0 ? String(prefs.stopPct) : '')
  const stopEditing = useRef(false)
  useEffect(() => { if (!stopEditing.current) setStopText(stopPct > 0 ? String(stopPct) : '') }, [stopPct])
  const typeStop = (raw: string) => {
    const text = raw.replace(',', '.').replace(/[^\d.]/g, '').replace(/^(\d*\.?\d{0,2}).*$/, '$1')
    const value = Number(text)
    if (text !== '' && Number.isFinite(value) && value > 50) { setStopText('50'); setStopPct(50); return }
    setStopText(text)
    if (text !== '' && Number.isFinite(value) && value >= 0.1) setStopPct(Math.round(value * 100) / 100)
  }
  const stepStop = (direction: 1 | -1) => {
    const step = stopPct >= 10 ? 1 : 0.5
    const next = Math.round((stopPct + direction * step) * 100) / 100
    setStopPct(Math.min(50, Math.max(0.1, next)))
  }
  const lastTarget = useRef<number>(0)
  // Stop/hedef yüzdeyle ya da doğrudan fiyatla girilir. Fiyatlar coine özeldir: saklanmaz, coin değişince silinir.
  const [stopByPrice, setStopByPrice] = useState(false)
  const [targetByPrice, setTargetByPrice] = useState(false)
  const [stopPriceText, setStopPriceText] = useState('')
  const [targetTexts, setTargetTexts] = useState<[string, string, string]>(['', '', ''])
  const [editing, setEditing] = useState<'margin' | 'leverage' | null>(null)   // özel değer kutusu açık
  const [advOpen, setAdvOpen] = useState(() => readFlag('mmt-adv-open', false))
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(0)   // sıradaki emir sayısı (art arda basışlar)
  const queue = useRef<Array<{order: ManualOrder; confirmed: boolean; stamp: number; ghost: number}>>([])
  // Basar basmaz grafikte görünen geçici çizgi; gerçek pozisyon gelince ya da emir reddedilince kalkar.
  const [ghosts, setGhosts] = useState<Array<{id: number; symbol: string; side: Side; price: number; sent?: boolean}>>([])
  const sentGhost = (id: number) => setGhosts(current => current.map(item => item.id === id ? {...item, sent: true} : item))
  const dropGhost = (id: number) => setGhosts(current => current.filter(item => item.id !== id))
  const chimeRef = useRef<() => void>(() => undefined)
  const draining = useRef(false)
  const [note, setNote] = useState<{tone: 'ok' | 'bad'; text: string} | null>(null)
  useEffect(() => { if (note?.tone !== 'ok') return; const timer = window.setTimeout(() => setNote(null), 2000); return () => window.clearTimeout(timer) }, [note])   // başarı yazısı kendiliğinden kaybolur
  const [base, setBase] = useState<{key: string; candles: Candle[]; error: boolean} | null>(null)
  const [drag, setDrag] = useState<{key: string; price: number} | null>(null)
  const [layoutTick, setLayoutTick] = useState(0)
  // Çizgi adları (AL 0,008 gibi) grafiğe çizdirilmez: kütüphanenin yazısı telefonda bulanık çıkıyor. Keskin HTML etiketi basılır.
  const [tags, setTags] = useState<Array<{price: number; color: string; title: string; qty?: number; waiting?: boolean}>>([])
  const [showMa, setShowMa] = useState(() => readFlag('mmt-ma', false))
  const [showVol, setShowVol] = useState(() => readFlag('mmt-vol', true))
  const [sound, setSound] = useState(() => readFlag('mmt-sound', true))
  useEffect(() => {
    try { window.localStorage.setItem(prefsKey, JSON.stringify({margin, leverage, stopPct, slippage})) } catch { /* depolama kapalı */ }
  }, [margin, leverage, stopPct, slippage])
  // Sabit Al/Sat çubuğu: yüzen Al/Sat paneli ekrandan çıkınca (aşağı kaydırınca) görünür; istenirse küçültülür.
  const rootRef = useRef<HTMLElement | null>(null)
  const tradeRef = useRef<HTMLDivElement | null>(null)
  const positionsRef = useRef<HTMLDivElement | null>(null)
  const [rootInView, setRootInView] = useState(true)
  const [tradeInView, setTradeInView] = useState(true)
  const [dockHidden, setDockHidden] = useState(() => readFlag('mmt-dock-hidden', false))
  const [listOpen, setListOpen] = useState(() => readFlag('mmt-list-open', true))
  const [full, setFull] = useState(false)   // tam ekran grafik
  const [sheet, setSheet] = useState<'size' | 'coin' | 'positions' | null>(null)   // tam ekranda açık olan pencere
  const [menuPrice, setMenuPrice] = useState<number | null>(null)   // basılı tutulan fiyat
  const hold = useRef<{timer: number; x: number; y: number} | null>(null)
  const [flash, setFlash] = useState(false)   // listeden seçilen pozisyonun seviyeleri kısa süre vurgulanır
  const [lineCard, setLineCard] = useState<{side: Side; y: number} | null>(null)   // giriş çizgisine dokununca açılan kart
  const [placing, setPlacing] = useState<{planId: string; kind: 'stop' | 'tp1'} | null>(null)   // karttan "Stop/Hedef koy" denince çıkan taslak tutamaç
  const lastTap = useRef<{x: number; y: number; at: number} | null>(null)
  const tap = useRef<{x: number; y: number; at: number} | null>(null)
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

  // Açık işlemlerin fiyatı ve kâr/zararı anlık yayından akar; yayın yoksa sunucunun son değeri kalır.
  const served = useMemo(() => readPositions(positions), [positions])
  const {quotes: liveQuotes, now: quoteNow} = useLiveQuotes(feed ? [] : served.map(item => item.symbol), !feed && served.length > 0)
  const open = useMemo(() => served.map(item => {
    const now = closeEstimate({long: item.side === 'LONG', entry: item.entry, quantity: item.quantity, quote: liveQuotes[item.symbol], nowMs: quoteNow})
    return now ? {...item, mark: now.exitPrice, pnl: now.pnl} : item
  }), [served, liveQuotes, quoteNow])
  const pending = useMemo(() => readPending(plans), [plans])
  const mine = open.filter(item => item.symbol === symbol)
  const minePending = pending.filter(item => item.symbol === symbol)
  const row = rows.find(item => item.symbol === symbol)
  const marginValue = Number(margin)
  const leverageValue = Number(leverage)
  // Bakiye burada değil, ön hesapta (komisyon dahil gereken tutarla) denetlenir; çift ve farklı mesaj olmasın.
  const check = checkTicket(marginValue, leverageValue, null)
  const conflict = conflictNote(symbol, open, autoRunning)
  const pendingOnCoin = minePending.length > 0
  const foreignOrders = orders.some(item => String(item.symbol ?? '').toUpperCase() === symbol)
  // Boş hesapta sunucu ilk emirle Hedge'i açar; ekran da art arda Al/Sat basışını engellemez.
  const hedged = Boolean(hedge?.enabled || (hedge?.available && !autoRunning && open.length === 0 && pending.length === 0))
  // Bu coinde açık işlem var: yeni basış ayrı işlem olarak eklenir. Hedge'de iki taraf da açıksa; tek taraf açıkken öbür yön yeni işlemdir.
  const adding = hedged ? mine.some(item => item.side === 'LONG') && mine.some(item => item.side === 'SHORT') : mine.length > 0

  useEffect(() => { if (initialSymbol && rows.some(item => item.symbol === initialSymbol)) setSymbol(initialSymbol) }, [initialSymbol])  // eslint-disable-line react-hooks/exhaustive-deps

  // Geçmiş mumlar (REST) + canlı akan son mum.
  useEffect(() => {
    const controller = new AbortController()
    setBase(null)
    const read = feed ? feed.klines(symbol, interval) : fetchWithTimeout(`${API_BASE}/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=500`, {cache: 'no-store', signal: controller.signal}).then(response => {
      if (!response.ok) throw new Error('klines')
      return response.json()
    })
    void read.then(rows => {
      const candles = parse(rows)
      if (candles.length < 2) throw new Error('empty')
      if (!controller.signal.aborted) setBase({key, candles, error: false})
    }).catch(failure => { if (failure?.name !== 'AbortError' && !controller.signal.aborted) setBase({key, candles: [], error: true}) })
    return () => controller.abort()
  }, [symbol, interval])  // eslint-disable-line react-hooks/exhaustive-deps
  const binanceStream = useLiveCandles(feed ? '' : symbol, interval, base && base.key === key ? base.candles : [])
  const binanceBook = useBookTicker(feed ? '' : symbol)
  const polled = useFeedQuote(feed, symbol, interval, key, setBase)
  const stream = feed ? {candles: base && base.key === key ? base.candles : [], updatedAt: polled.book?.at ?? 0, connected: polled.open} : binanceStream
  const {book, open: bookOpen} = feed ? polled : binanceBook
  // Son mum, SELL fiyatıyla aynı anda oynar (MetaTrader grafiği de satış fiyatını çizer); grafik ile düğmede iki ayrı fiyat görünmez.
  const candles = useMemo(() => withQuote(stream.candles, book?.symbol === symbol ? book : null, interval, Date.now()), [stream.candles, book, interval, symbol])
  const live = {...stream, candles}
  // Fiyat: canlı akan son mum; yoksa panelin canlı fiyatı; o da yoksa liste fiyatı.
  const lastClose = live.candles.length ? live.candles[live.candles.length - 1].close : NaN
  const price = Number.isFinite(lastClose) ? lastClose : livePrice(symbol) ?? (row && Number.isFinite(row.price) ? row.price : NaN)
  // Canlılık: kline ve alış/satış (bookTicker) yayınlarından en yenisi. 5 sn sessizlik "sessiz", 15 sn veya bağlantı yoksa "bayat" (Al/Sat kilitlenir).
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const freshness = priceFreshness(Math.max(live.updatedAt, book?.at ?? 0), clock, live.connected || bookOpen)
  const quote = freshness === 'stale' ? null : book
  const buyPx = quote ? quote.ask : price
  const sellPx = quote ? quote.bid : price
  const [tick, setTick] = useState<'up' | 'down'>('up')   // MetaTrader gibi: fiyat çıktıysa mavi, indiyse kırmızı
  const lastSell = useRef(Number.NaN)
  const decimalsSeen = useRef({symbol: '', count: 0})   // coinin fiyat hane sayısı
  useEffect(() => {
    if (Number.isFinite(sellPx) && Number.isFinite(lastSell.current) && sellPx !== lastSell.current) setTick(sellPx > lastSell.current ? 'up' : 'down')
    lastSell.current = sellPx
  }, [sellPx])
  const limitValue = Number(limitText.replace(',', '.'))
  const entry = orderType === 'LIMIT' && Number.isFinite(limitValue) && limitValue > 0 ? limitValue : price
  const noTargets = targetSet >= TARGET_CHOICES.length
  const targetPct = noTargets ? null : TARGET_CHOICES[targetSet]
  // Aynı coine ek işlemde stop/hedef ortaktır; yazılan fiyatlar yalnız yeni pozisyonda kullanılır.
  const typedStop = stopByPrice && !adding, typedTargets = targetByPrice && !adding
  const stopPrice = parsePrice(stopPriceText)
  const [tp1Price, tp2Price, tp3Price] = targetTexts.map(parsePrice)
  const distance = (value: number) => entry > 0 && value > 0 ? Math.round(Math.abs(value - entry) / entry * 1e6) / 1e4 : 0
  const typedPrices = Number.isFinite(tp1Price) && entry > 0 ? fillTargets(entry, tp1Price, tp2Price, tp3Price) : null
  const effStopPct = typedStop ? Math.min(50, distance(stopPrice)) : stopPct
  const effTargetPct: readonly [number, number, number] | null = typedTargets ? (typedPrices ? [distance(typedPrices[0]), distance(typedPrices[1]), distance(typedPrices[2])] : null) : targetPct
  const draftFor = (side: Side) => {
    const draft = buildDraft(entry, side, stopPct, targetPct)
    if (!draft) return null
    return {stop: typedStop ? (Number.isFinite(stopPrice) ? sig(stopPrice) : null) : draft.stop, targets: typedTargets ? typedPrices : draft.targets}
  }
  // Demo piyasa emrinde yalnız 1. hedef yazıldıysa tek hedef gider; 2 ve 3 uydurulmaz.
  const singleTarget = demo && orderType === 'MARKET' && typedTargets && Number.isFinite(tp1Price) && !targetTexts[1].trim() && !targetTexts[2].trim() ? sig(tp1Price) : null
  const draftLong = draftFor('LONG')
  const draftShort = draftFor('SHORT')
  const loss = lossAtStop(marginValue, leverageValue, effStopPct)

  // ---- Emir ön hesabı: sunucu asıl kaynak; ayar değişince, fiyat %0,2'den fazla oynayınca ya da 15 sn'de bir yenilenir ----
  const effectiveLeverage = adding ? (mine[0]?.leverage ?? leverageValue) : leverageValue
  const previewRequest: PreviewRequest | null = Number.isFinite(entry) && entry > 0 && marginValue > 0 && Number.isFinite(effectiveLeverage) && effectiveLeverage >= 1 ? {
    symbol, order_type: adding ? 'MARKET' : orderType, margin_usdt: marginValue, leverage: effectiveLeverage, reference_price: entry,
    limit_price: !adding && orderType === 'LIMIT' ? entry : null, stop_pct: adding ? 0 : effStopPct,
    tp_pcts: adding || effTargetPct === null || singleTarget !== null ? [] : [...effTargetPct], tp_split: '60-20-20', max_slippage_pct: slippage,
  } : null
  const previewKey = previewRequest ? JSON.stringify({...previewRequest, reference_price: 0, limit_price: previewRequest.limit_price,
    // Fiyatla girişte yüzde her tikte oynar; anahtar yazılan metne bağlanır, yoksa ön hesap sürekli yenilenir.
    ...(typedStop ? {stop_pct: `p${stopPriceText}`} : {}), ...(typedTargets ? {tp_pcts: targetTexts} : {})}) : ''
  const [server, setServer] = useState<{key: string; ref: number; at: number; data: Preview} | null>(null)
  const [serverFailed, setServerFailed] = useState(false)
  const needFetch = Boolean(previewRequest && onPreview) && (!server || server.key !== previewKey || Math.abs(entry - server.ref) / server.ref > 0.002 || clock - server.at > 15000)
  const retryTick = serverFailed ? Math.floor(clock / 15000) : 0
  useEffect(() => {
    if (!needFetch || !previewRequest || !onPreview) return
    const request = previewRequest, key = previewKey
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      onPreview(request, controller.signal)
        .then(data => { if (!controller.signal.aborted) { setServer({key, ref: request.reference_price, at: Date.now(), data}); setServerFailed(false) } })
        .catch(failure => { if (failure?.name !== 'AbortError' && !controller.signal.aborted) setServerFailed(true) })
    }, 350)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [needFetch, previewKey, retryTick])  // eslint-disable-line react-hooks/exhaustive-deps
  const serverPreview = server && server.key === previewKey ? server.data : null
  const localEstimate = previewRequest ? localPreview(previewRequest, quote?.bid ?? null, quote?.ask ?? null, available, serverPreview?.fee_rate ?? DEFAULT_FEE_RATE) : null
  const summaryPreview = serverPreview ?? localEstimate
  const approx = !serverPreview

  // Coin değişince limit fiyatı eskimesin.
  useEffect(() => { setLimitText(''); setStopPriceText(''); setTargetTexts(['', '', '']); setDrag(null); dragging.current = null }, [symbol])
  const switchType = (next: 'MARKET' | 'LIMIT') => {
    setOrderType(next)
    if (next === 'LIMIT' && !limitText && Number.isFinite(price)) setLimitText(String(limitFromPct(price, -0.5)))
  }

  // Grafik bir kez kurulur; veri, çizgiler ve tutamaçlar aşağıda güncellenir.
  // Fiyat ekseninin genişliği (coin fiyatına göre değişir); tam ekran düğmesi ve göstergeler eksenin üstüne binmesin diye CSS değişkenine yazılır.

  useEffect(() => {
    if (!box.current) return
    const container = box.current
    const instance = createChart(container, {
      autoSize: true,
      // Fiyat ekseni ve çizgi etiketleri de ekranın diliyle yazılır (96.498,87).
      localization: {priceFormatter: (value: number) => { const digits = chartPriceFormat(value).precision; return value.toLocaleString(numberLocale('tr-TR'), {minimumFractionDigits: digits, maximumFractionDigits: digits}) }},
      layout: {background: {type: ColorType.Solid, color: '#000000'}, textColor: '#c9ccd1', fontSize: 11, attributionLogo: false},
      grid: {vertLines: {color: '#262626', style: LineStyle.Dashed}, horzLines: {color: '#262626', style: LineStyle.Dashed}},
      rightPriceScale: {borderColor: '#3a3a3a', scaleMargins: {top: 0.22, bottom: 0.1}}, timeScale: {borderColor: '#3a3a3a', timeVisible: true, rightOffset: 0, fixRightEdge: true, barSpacing: 6.5, fixLeftEdge: true, lockVisibleTimeRangeOnResize: true, minBarSpacing: 2},
      // Telefonda dikey kaydırma sayfayı kaydırsın: dikey parmak sürüklemesi grafiği kaydırıp otomatik ölçeği kapatıyordu
      // (mumlar ekranın bir köşesine kayıyordu). Fiyat ekseninden ölçek değiştirme yalnız tam ekranda ve farede açıktır (aşağıda).
      handleScroll: {mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false},
      handleScale: {axisDoubleClickReset: {time: true, price: true}, axisPressedMouseMove: {time: true, price: false}, mouseWheel: true, pinch: true},
      crosshair: {mode: 0, horzLine: {color: '#8a8a8a', labelBackgroundColor: '#3a3a3a'}, vertLine: {color: '#8a8a8a', labelBackgroundColor: '#3a3a3a'}},
    })
    series.current = instance.addSeries(CandlestickSeries, {upColor: '#4fa59b', downColor: '#e05c55', wickUpColor: '#4fa59b', wickDownColor: '#e05c55', borderVisible: false, priceLineVisible: false, lastValueVisible: false,
      autoscaleInfoProvider: (original: () => {priceRange: {minValue: number; maxValue: number} | null; margins?: {above: number; below: number}} | null) => {
        const base = original(); const extra = levelRange.current
        if (!base || !base.priceRange || !extra) return base
        // Giriş, emir, stop ve hedefler en yakından başlayarak, mumlar grafiğin yarısından az kalmayacaksa ölçeğe girer; girmeyenler grafiğin kenarında ok işaretiyle durur (aşağıda), mumlar ezilmez.
        let low = base.priceRange.minValue, high = base.priceRange.maxValue
        const mid = (base.priceRange.minValue + base.priceRange.maxValue) / 2
        const allowed = Math.max((base.priceRange.maxValue - base.priceRange.minValue) * 1.7, high - low)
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
      try {
        const offset = instance.timeScale().scrollPosition(), manual = !instance.priceScale('right').options().autoScale
        setAwayFromLatest(offset < -1.5 || manual)
        const pane = instance.panes()[0]?.getHeight() ?? container.clientHeight
        container.parentElement?.style.setProperty('--chart-top', `${container.offsetTop}px`)
        container.parentElement?.style.setProperty('--chart-end', `${container.offsetTop + pane}px`)
      } catch { /* grafik kapanıyor */ }
    }
    instance.timeScale().subscribeVisibleLogicalRangeChange(bump)
    instance.subscribeCrosshairMove(param => {
      const bar = series.current ? param.seriesData.get(series.current) as {open?: number; high?: number; low?: number; close?: number} | undefined : undefined
      setHoverBar(bar && Number.isFinite(bar.open) && Number.isFinite(bar.close) ? {open: bar.open as number, high: bar.high as number, low: bar.low as number, close: bar.close as number} : null)
    })
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(bump) : null
    observer?.observe(container)
    const timer = window.setInterval(bump, 500)   // dikey ölçek değişimi için olay yok; tutamaçlar buradan yerini bulur
    return () => { window.clearInterval(timer); observer?.disconnect(); instance.remove(); nowLine.current = null; drawn.current = []; chart.current = null; series.current = null; lines.current = []; maSeries.current = []; volSeries.current = null }
  }, [])
  useEffect(() => {
    // Fiyat ekseni ilk açılışta veriden sonra genişler; zaman ekseninin boyu değişince yeniden ölçülür.
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const width = chart.current?.priceScale('right').width()
        const wrap = box.current?.parentElement
        if (wrap && width && width > 0) wrap.style.setProperty('--axis', `${Math.ceil(width)}px`)
      })
    }
    const scale = chart.current?.timeScale()
    scale?.subscribeSizeChange(measure)
    measure()
    const late = window.setTimeout(measure, 600)
    return () => { cancelAnimationFrame(frame); window.clearTimeout(late); scale?.unsubscribeSizeChange(measure) }
  }, [live.candles, full, showMa, showVol])
  const drawn = useRef<typeof live.candles>([])
  const nowLine = useRef<IPriceLine | null>(null)
  useEffect(() => {
    if (!series.current || !live.candles.length) return
    const before = drawn.current, size = live.candles.length
    drawn.current = live.candles
    const priceFormat = chartPriceFormat(live.candles[live.candles.length - 1]?.close ?? 0)
    series.current.applyOptions({priceFormat})
    maSeries.current.forEach(line => line.applyOptions({priceFormat}))
    const bar = (item: typeof live.candles[number]) => ({time: item.time as never, open: item.open, high: item.high, low: item.low, close: item.close})
    // Yalnız son mum değiştiyse tek mum güncellenir: kaydırırken grafik takılmaz.
    if (size > 1 && before.length === size && before[0] === live.candles[0] && before[size - 2] === live.candles[size - 2] && before[size - 1].time === live.candles[size - 1].time) series.current.update(bar(live.candles[size - 1]))
    else series.current.setData(live.candles.map(bar))
    // Fiyat çizgisi ve etiketi hep şu anki fiyattır; geçmişe kaydırınca eski mumun fiyatına dönmez.
    const now = live.candles[size - 1].close
    if (nowLine.current) nowLine.current.applyOptions({price: now})
    else nowLine.current = series.current.createPriceLine({price: now, color: '#4fa59b', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: ''})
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
      color: item.close >= item.open ? 'rgba(79,165,155,.22)' : 'rgba(224,92,85,.22)'})) : [])
  }, [live.candles, showMa, showVol])
  const tools = useChartTools({chart, series, candles: live.candles, symbol, interval, onBar: setHoverBar})
  // Coin ya da zaman dilimi değişince kullanıcının yakınlığı korunur, görüntü son muma ve otomatik ölçeğe döner.
  const resetView = (zoom: boolean) => {
    const time = chart.current?.timeScale()
    chart.current?.priceScale('right').applyOptions({autoScale: true})
    if (zoom) time?.applyOptions({barSpacing: 6.5})
    time?.scrollToPosition(0, false)
  }
  useEffect(() => {
    const mouse = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches === true
    // Fiyat ölçeği otomatikken dikey sürükleme mumları kaydırmaz; eksenden elle ölçeklenince grafik her yöne taşınır.
    chart.current?.applyOptions({handleScroll: {vertTouchDrag: full && !tools.cross}, handleScale: {axisPressedMouseMove: {time: true, price: full || mouse}}})
    if (!full && !mouse) chart.current?.priceScale('right').applyOptions({autoScale: true})   // elle ölçek yalnız tam ekranda kalır
  }, [full, tools.cross])
  const firstFit = useRef('')
  useEffect(() => { if (base && base.key === key && base.candles.length && firstFit.current !== key) { firstFit.current = key; resetView(false) } }, [base, key])

  // Sürüklenebilir seviyeler: yalnız bu coindeki MANUEL planların stop ve hedefleri. Stopsuz pozisyonda soluk "Stop ekle" tutamacı.
  const planRecordFor = useCallback((position: OpenPosition): Record<string, unknown> | null =>
    activePlan(plans.filter(item => readPlan(item) !== null), position.symbol, position.side), [plans])
  const groups = useMemo<Group[]>(() => open.map(position => {
    const record = planRecordFor(position)
    const view = record ? readPlan(record) : null
    return {position, planId: view && view.manual ? view.id : null, tickets: readTickets(view && view.manual ? record : null, position)}
  }), [open, planRecordFor])
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const groupsNow = useRef(groups)
  groupsNow.current = groups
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
      const draft = placing?.planId === plan.id ? placing.kind : null
      const from = Number.isFinite(position.mark) && position.mark > 0 ? position.mark : position.entry
      const near = (up: boolean) => sig(from * (up ? 1.01 : 0.99))
      if (plan.stop === null && draft === 'stop' && from > 0) add('stop', near(plan.side === 'SHORT'), true)
      if (plan.targets[0] === null && draft === 'tp1' && from > 0) add('tp1', near(plan.side === 'LONG'), true)
      add('tp1', plan.targets[0]); add('tp2', plan.targets[1]); add('tp3', plan.targets[2])
    }
    // Bekleyen limit emir: çizgisi sürüklenerek fiyatı değiştirilir.
    for (const item of minePending) result.push({key: `${item.id}:limit`, kind: 'limit', price: item.price, side: item.side, planId: item.id, symbol: item.symbol, ghost: false})
    return result
  }, [mine.map(item => item.planKey).join(','), minePending.map(item => item.id + item.price).join(','), planRecordFor, symbol, placing])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const good = (value: number) => Number.isFinite(value) && value > 0
    const core = [...mine.map(item => item.entry), ...minePending.map(item => item.price), ...handles.filter(item => item.kind === 'limit').map(item => item.price)].filter(good)
    const far = handles.filter(item => item.kind !== 'limit').map(item => item.price).filter(good)
    const all = [...core, ...far]
    const next = all.length ? {min: Math.min(...all), max: Math.max(...all), far: all} : null
    levelRange.current = next
    chart.current?.priceScale('right').applyOptions({autoScale: true})
    setLayoutTick(value => value + 1)
  }, [handles, symbol])  // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (handle: Handle) => drag && drag.key === handle.key ? drag.price : handle.price

  // Çizgiler: açık pozisyonun girişi, stop/hedefler (sürüklerken önizleme), bekleyen limit emirleri ve taslak limit fiyatı.
  const ticketLines = groups.filter(group => group.position.symbol === symbol).flatMap(group => {
    const orders = (planRecordFor(group.position)?.ticket_orders ?? {}) as TicketOrders
    return Object.entries(orders).flatMap(([id, entry]) => [{title: `SL #${id.slice(1)}`, price: Number(entry.stop?.price), color: '#ef5350'}, {title: `TP #${id.slice(1)}`, price: Number(entry.tp?.price), color: '#4aa3ff'}])
  })
  const lineSignature = [ticketLines.map(item => item.title + item.price).join(','), typedStop ? stopPriceText : '', typedTargets ? targetTexts[0] : '', mine.map(item => item.planKey + item.entry + item.liquidation + item.quantity).join(','), mineTickets.map(item => item.id + item.entry + item.quantity).join(','), currentLang(), ghosts.map(item => `${item.id}${item.sent ? 's' : ''}`).join(','), symbol, handles.map(item => `${item.key}${shown(item)}`).join(','), minePending.map(item => item.id + item.price).join(','), orderType === 'LIMIT' ? entry : ''].join('|')
  useEffect(() => {
    const target = series.current
    if (!target) return
    lines.current.forEach(line => target.removePriceLine(line))
    lines.current = []
    const named: Array<{price: number; color: string; title: string; qty?: number; waiting?: boolean}> = []
    const add = (value: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Dashed, label = true) => {
      if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return
      lines.current.push(target.createPriceLine({price: value, color, lineWidth: 1, lineStyle: style, axisLabelVisible: label, title: ''}))
      if (title) named.push({price: value, color, title})
    }
    // MetaTrader gibi: her işlem kendi giriş çizgisiyle görünür. Üst üste gelen etiketler çizimde birleştirilir.
    mine.forEach(item => {
      const color = item.side === 'LONG' ? '#2f8bff' : '#ff6b63'
      const word = item.side === 'LONG' ? (EN() ? 'BUY' : 'AL') : (EN() ? 'SELL' : 'SAT')
      const tickets = groups.find(group => group.position.symbol === symbol && group.position.side === item.side)?.tickets ?? []
      const parts = tickets.length > 1 ? tickets : [item]
      parts.forEach(part => {
        add(part.entry, color, '', LineStyle.Dashed, parts.length === 1)
        if (part.entry > 0) named.push({price: part.entry, color, title: word, qty: part.quantity})
      })
    })
    // Basılan an görünür: yoldaki her emir soluk çizgi; yön başına tek "gönderiliyor" etiketi (üst üste binmesin).
    ;(['LONG', 'SHORT'] as const).forEach(side => {
      const flight = ghosts.filter(item => item.symbol === symbol && item.side === side)
      const color = side === 'LONG' ? '#2f8bff' : '#ff6b63'
      flight.forEach(item => add(item.price, color, '', LineStyle.Dotted, false))
      const waiting = flight.filter(item => !item.sent)
      const word = side === 'LONG' ? (EN() ? 'BUY' : 'AL') : (EN() ? 'SELL' : 'SAT')
      if (waiting.length) named.push({price: waiting[waiting.length - 1].price, color, title: `${word} ${EN() ? 'sending' : 'gönderiliyor'}${waiting.length > 1 ? ` ×${waiting.length}` : ''}`, waiting: true})
    })
    ticketLines.slice(0, 20).forEach(item => add(item.price, item.color, item.title, LineStyle.Dotted))
    mine.forEach(item => { if (item.liquidation > 0) add(item.liquidation, '#ff8a3d', EN() ? 'LIQ' : 'TASFİYE', LineStyle.SparseDotted) })
    handles.forEach(item => { if (!item.ghost || (drag && drag.key === item.key)) add(shown(item), item.kind === 'stop' ? '#ef5350' : item.kind === 'limit' ? '#f0b429' : '#4aa3ff', '') })   // adı tutamaçta yazıyor
    if (orderType === 'LIMIT' && Number.isFinite(entry)) add(entry, '#f0b429', EN() ? 'Limit (draft)' : 'Limit (taslak)')
    if (typedStop && Number.isFinite(stopPrice)) add(stopPrice, '#ef5350', EN() ? 'Stop (draft)' : 'Stop (taslak)')
    if (typedTargets && typedPrices) add(typedPrices[0], '#4aa3ff', EN() ? 'Target (draft)' : 'Hedef (taslak)')
    setTags(named)
  }, [lineSignature])  // eslint-disable-line react-hooks/exhaustive-deps


  // Emir o anki seçimlerle basışta oluşturulur; art arda basışlar sıraya girer ve sunucuya tek tek gider.
  const buildOrder = (side: Side): ManualOrder | null => {
    const draft = side === 'LONG' ? draftLong : draftShort
    if (!draft) return null
    return {
      symbol, direction: side, order_type: orderType, margin_usdt: marginValue, leverage: leverageValue, limit_price: orderType === 'LIMIT' ? sig(entry) : null,
      stop_loss: draft.stop, ...(draft.stop === null ? {no_stop: true as const} : {}),
      ...(draft.targets === null ? {no_targets: true as const} : singleTarget !== null ? {no_targets: true as const, single_target: singleTarget} : {tp1: draft.targets[0], tp2: draft.targets[1], tp3: draft.targets[2]}), tp_split: '60-20-20',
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
        const job = queue.current.shift() as {order: ManualOrder; confirmed: boolean; stamp: number; ghost: number}
        if (droppedByClose(job.order.symbol, job.order.direction, job.stamp)) { dropGhost(job.ghost); continue }
        const label = `${coin(job.order.symbol)} ${sideWord(job.order.direction)}`
        const started = performance.now()
        try {
          const result = await onOrder(job.order, job.confirmed)
          sentGhost(job.ghost); window.setTimeout(() => dropGhost(job.ghost), 4000)
          if (job.order.order_type === 'MARKET') chimeRef.current()
          // İlk işlem açıldı: aynı coinde aynı yöndeki sıradakiler artık ek işlemdir, birbirini beklemeden gider.
          if (job.order.order_type === 'MARKET') {
            const joins = (next: {order: ManualOrder}) => next.order.order_type === 'MARKET' && next.order.symbol === job.order.symbol && next.order.direction === job.order.direction
            const rest = queue.current.filter(joins)
            queue.current = queue.current.filter(next => !joins(next))
            rest.forEach(next => { if (droppedByClose(next.order.symbol, next.order.direction, next.stamp)) dropGhost(next.ghost); else void fire(next.order, next.confirmed, next.ghost) })
          }
          const filled = job.order.order_type === 'MARKET' ? fillNote(result.fill) : null
          if (result.targetProblem) setNote({tone: 'bad', text: `${label} işlemi açıldı ama hedef konamadı. ${result.targetProblem}`})
          else setNote({tone: 'ok', text: job.order.order_type === 'LIMIT' ? `${coin(job.order.symbol)} ${job.order.direction === 'LONG' ? (currentLang() === 'en' ? 'Buy' : 'Al') : (currentLang() === 'en' ? 'Sell' : 'Sat')} limit emri gönderildi. Fiyata gelince dolacak.`
            : `${result.added ? `${label}: yeni işlem eklendi.` : `${label} işlemi açıldı.`}${filled ? ` ${filled}` : ''} · ${tookText(started, result.serverMs)}`})
        } catch (failure) {
          dropGhost(job.ghost)
          const skipped = queue.current.length
          queue.current.forEach(next => dropGhost(next.ghost))
          queue.current = []   // bir emir reddedildiyse sıradakiler gönderilmez (çoğu aynı sebeple reddedilirdi)
          setNote({tone: 'bad', text: `${label}: ${errorText(failure)}${skipped ? ` Sıradaki ${skipped} emir gönderilmedi.` : ''}`})
        }
      }
    } finally { draining.current = false; setSending(0) }
  }
  // Emirler beklemeden, aynı anda yola çıkar; sırayı ve çakışmayı sunucu düzenler (coin başına kilit).
  // Gerçek hesapta yalnız coindeki İLK emir tek başına gider: pozisyon oluşmadan gelen ikinci emri borsa akışı reddeder.
  const flying = useRef(0)
  const tookText = (started: number, serverMs?: number) => {
    const sec = (ms: number) => (ms / 1000).toLocaleString(EN() ? 'en-US' : 'tr-TR', {maximumFractionDigits: 1, minimumFractionDigits: 1})
    return `${sec(performance.now() - started)} ${EN() ? 's' : 'sn'}${serverMs === undefined ? '' : ` (${EN() ? 'server' : 'sunucu'} ${sec(serverMs)})`}`
  }
  const fire = async (order: ManualOrder, confirmed: boolean, ghost: number) => {
    const label = `${coin(order.symbol)} ${sideWord(order.direction)}`
    flying.current += 1
    const started = performance.now()
    try {
      const result = await onOrder(order, confirmed)
      sentGhost(ghost); window.setTimeout(() => dropGhost(ghost), 4000)
      if (order.order_type === 'MARKET') chimeRef.current()
      if (result.targetProblem) setNote({tone: 'bad', text: `${label} işlemi açıldı ama hedef konamadı. ${result.targetProblem}`})
      else setNote({tone: 'ok', text: `${label} · ${tookText(started, result.serverMs)}`})
    } catch (failure) { dropGhost(ghost); setNote({tone: 'bad', text: `${label}: ${errorText(failure)}`}) }
    finally { flying.current -= 1 }
  }
  const enqueue = (order: ManualOrder, confirmed: boolean) => {
    const joins = order.order_type === 'MARKET' && !draining.current && mine.some(item => item.symbol === order.symbol && item.side === order.direction)
    if ((demo || joins) && flying.current >= 10) return
    const ghost = orderStamp()
    if (order.order_type === 'MARKET' && Number.isFinite(price) && (price as number) > 0) setGhosts(current => [...current, {id: ghost, symbol: order.symbol, side: order.direction as Side, price: price as number}])
    if (demo || joins) { void fire(order, confirmed, ghost); return }
    queue.current.push({order, confirmed, stamp: orderStamp(), ghost}); setSending(queue.current.length + (draining.current ? 1 : 0)); void drain() }

  // Seri kapatma: aynı coindeki kapatmalar kendi sırasına girer, farklı coinler birbirini beklemez; hiçbir dokunuş kaybolmaz, aynısı iki kez gitmez.
  const closers = useRef(new CloseQueue())
  const closerKeys = useRef(new Set<string>())
  const closedTickets = useRef(new Set<string>())
  const inLine = (coinSymbol: string, key: string, work: () => Promise<void>, alongside: () => boolean = () => false) => {
    if (closerKeys.current.has(key)) return
    closerKeys.current.add(key)
void closers.current.add(coinSymbol, alongside(), work).finally(() => { closerKeys.current.delete(key) })
  }

  const closeOne = useCallback(async (item: OpenPosition, confirmed: boolean) => {
    setNote({tone: 'ok', text: EN() ? `Closing ${coin(item.symbol)}…` : `${coin(item.symbol)} kapatılıyor…`})
    try { await onClose(item.symbol, item.side, confirmed); setNote({tone: 'ok', text: `${coin(item.symbol)} kapatma emri gönderildi.`}) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) }
  }, [onClose])

  const applyLevel = useCallback(async (handle: Handle, value: number, confirmed: boolean) => {
    const change: ProtectionChange = handle.kind === 'stop' ? {stop_loss: value} : {[handle.kind]: value}   // limit tutamacı buraya gelmez (act ile)
    setBusy(true); setNote(null)
    try { await onProtection(handle.planId, change, confirmed); setNote({tone: 'ok', text: `${coin(handle.symbol)} ${KIND_NAME[handle.kind].toLowerCase()} ${formatPx(value)} olarak güncellendi.`}); setPlacing(null) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) } finally { setBusy(false); setDrag(null) }
  }, [onProtection])

  const closeTicketNow = useCallback(async (group: Group, ticket: Ticket, confirmed: boolean) => {
    setNote(null)
    const {symbol: closeSymbol, side} = group.position
    const id = (ticketId: string) => `${group.planId}/${ticketId}`
    if (closedTickets.current.has(id(ticket.id))) return   // zaten kapandı; liste birazdan yenilenir
    setNote({tone: 'ok', text: EN() ? `Closing ${coin(closeSymbol)} #${ticket.id.slice(1)}…` : `${coin(closeSymbol)} #${ticket.id.slice(1)} kapatılıyor…`})
    try {
      // Sıra gelene kadar öncekiler kapanmış olabilir: geriye tek işlem kaldıysa pozisyonun tamamı kapatılır.
      const now = groupsNow.current.find(entry => entry.position.symbol === closeSymbol && entry.position.side === side) ?? group
      const left = now.tickets.filter(entry => !closedTickets.current.has(id(entry.id)))
      if (left.length <= 1 || !group.planId) await onClose(closeSymbol, side, confirmed)
      else await onCloseTicket(group.planId, ticket.id, confirmed)
      closedTickets.current.add(id(ticket.id))
      setNote({tone: 'ok', text: `${coin(closeSymbol)} #${ticket.id.slice(1)} kapatıldı.`})
    } catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) }
  }, [onClose, onCloseTicket])

  const closeAllNow = useCallback(async (confirmed: boolean) => {
    setBusy(true); setNote({tone: 'ok', text: EN() ? 'Closing all positions…' : 'Tüm işlemler kapatılıyor…'})
    const failed: string[] = []
    const closeItem = (item: {symbol: string; side: Side}) => closeRef.current(item.symbol, item.side, confirmed).then(() => undefined, failure => { failed.push(`${coin(item.symbol)}: ${errorText(failure)}`) })
    const known = new Set(open.map(item => `${item.symbol}/${item.side}`))
    const late = settleAllOrders()
    await Promise.all(open.map(closeItem))
    // Henüz görünmeyen bir coindeki yoldaki emir sonradan açıldıysa o da kapatılır.
    if (await late) {
      await new Promise(resolve => window.setTimeout(resolve, 1500))
      await Promise.all(groupsNow.current.map(group => group.position).filter(item => !known.has(`${item.symbol}/${item.side}`)).map(closeItem))
    }
    setBusy(false)
    setNote(failed.length ? {tone: 'bad', text: `Kapatılamayanlar — ${failed.join(' · ')}`} : {tone: 'ok', text: 'Tüm işlemler için kapatma emri gönderildi.'})
  }, [open])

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
  // Günlük zarar sınırı kendiliğinden sorulmaz; "Günlük zarar sınırı" satırından konur. Seçilmezse genel risk limiti geçerlidir.
  // Bilgilendirme kartı: yalnız gerçek hesapta, sunucu "okunmadı" diyorsa bir kez açılır.
  const [introOpen, setIntroOpen] = useState(false)
  // Kart/onay penceresi açıkken uygulamanın alt menüsü gizlenir; pencerenin düğmelerinin üstüne binmesin.
  useEffect(() => {
    document.body.classList.toggle('mmt-sheet-open', introOpen || Boolean(ask))
    return () => document.body.classList.remove('mmt-sheet-open')
  }, [introOpen, ask])
  const [introBusy, setIntroBusy] = useState(false)
  const [introLocal, setIntroLocal] = useState(false)   // onay gönderildi, sunucu yenilenmeyi beklemeden kart kapansın
  const compact = Boolean(intro?.acknowledged || introLocal)
  const introPending = Boolean(!demo && intro && !intro.acknowledged && !introLocal)
  useEffect(() => { if (introPending) setIntroOpen(true) }, [introPending])
  const ackIntro = async () => {
    if (!intro || !onIntroAck) { setIntroOpen(false); return }
    setIntroBusy(true)
    try { await onIntroAck(intro.version); setIntroLocal(true); setIntroOpen(false) }
    catch (failure) { setNote({tone: 'bad', text: errorText(failure)}) }
    finally { setIntroBusy(false) }
  }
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
    if (isGuest()) { requireLogin(); return }
    if (!ready) { setNote({tone: 'bad', text: blocker || notReadyText}); return }   // sebep hem üstteki uyarıda hem burada görünür
    unlockAudio()
    const outcome = pressOutcome(side, orderType, hedged ? mine.filter(item => item.side === side) : mine, pendingOnCoin, foreignOrders && !(hedged && mine.length > 0))
    if (outcome.kind === 'blocked') {
      // Ters yön: Hedge kapalıysa nasıl açılacağı da söylenir (açık işlem varken anahtar değiştirilemez).
      const opposite = !hedged && Boolean(hedge?.available) && mine.some(item => item.side !== side)
      setNote({tone: 'bad', text: opposite ? tx('Ters yön için önce açık işlemleri kapat; sonraki emirde Al ve Sat birlikte açılabilir.', 'Close the open trades first; from the next order Buy and Sell can be held together.') : outcome.text}); return
    }
    if (!check.ok) { setNote({tone: 'bad', text: check.reason}); return }
    const sideStop = side === 'LONG' ? longStop : shortStop
    if (sideStop) { setNote({tone: 'bad', text: sideStop}); return }   // düğme zaten pasif; klavye kısayolu da aynı kurala uyar
    const crossing = orderType === 'LIMIT' ? limitProblem(side, limitValue, price) : null
    if (crossing?.block) { setNote({tone: 'bad', text: crossing.text}); return }
    if (orderType === 'MARKET' && freshness === 'stale') { setNote({tone: 'bad', text: 'Fiyat yenileniyor, canlı fiyat gelince tekrar dene. Emir gönderilmedi.'}); return }
    const order = buildOrder(side)
    if (!order) { setNote({tone: 'bad', text: 'Fiyat henüz gelmedi. Birkaç saniye sonra tekrar dene.'}); return }
    // Tek dokunuş açıksa sormadan gider (demo ve canlı aynı); kapalıysa her emirde onay istenir.
    if (oneClick) enqueue(order, false)
    else { setRemember(false); setAsk({kind: 'order', order, add: outcome.kind === 'add'}) }
  }
  const pressTicket = (group: Group, ticket: Ticket) => { if (oneClick) inLine(group.position.symbol, `${group.planId}/${ticket.id}`, () => closeTicketNow(group, ticket, false),
    () => group.planId !== null && group.tickets.some(entry => !closerKeys.current.has(`${group.planId}/${entry.id}`) && !closedTickets.current.has(`${group.planId}/${entry.id}`))); else { setRemember(false); setAsk({kind: 'ticket', group, ticket}) } }
  const pressCloseAll = () => { if (busy || !open.length) return; if (oneClick) void closeAllNow(false); else { setRemember(false); setAsk({kind: 'closeAll'}) } }
  const pressClose = (item: OpenPosition) => { if (oneClick) inLine(item.symbol, `${item.symbol}/${item.side}`, () => closeOne(item, false)); else { setRemember(false); setAsk({kind: 'close', position: item}) } }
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

  useEffect(() => { if (!full) { setSheet(null); setMenuPrice(null) } }, [full])
  useEffect(() => { setMenuPrice(null) }, [symbol])
  const pendingCard = useRef<{side: Side; y: number} | null>(null)   // listeden başka coine geçince açılacak kart
  useEffect(() => { setLineCard(pendingCard.current); pendingCard.current = null; setPlacing(null) }, [symbol, interval, full])

  useEffect(() => {
    if (!full) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.body.classList.add('mmt-full-open')
    const wrap = box.current?.parentElement ?? null
    const sync = () => { if (wrap && box.current) wrap.style.setProperty('--mmt-top', `${box.current.offsetTop}px`) }
    sync()
    const frame = requestAnimationFrame(sync)
    window.addEventListener('resize', sync)
    return () => { document.body.style.overflow = previous; document.body.classList.remove('mmt-full-open'); cancelAnimationFrame(frame); window.removeEventListener('resize', sync); wrap?.style.removeProperty('--mmt-top') }
  }, [full])

  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
    if (introOpen) { if (event.key === 'Escape' && compact) setIntroOpen(false); return }   // kart açıkken kısayol yok
    if (event.key === 'Escape') { if (ask) cancelAsk(); else if (menuPrice !== null) setMenuPrice(null); else if (sheet) setSheet(null); else if (pickerOpen) setPickerOpen(false); else if (full) setFull(false); return }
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
    // Alt göstergeler (RSI, MACD) açıkken fiyat alanı yalnız üst bölmedir.
    try { const panes = chart.current?.panes(); if (panes && panes.length > 1) return Math.max(40, panes[0].getHeight()) } catch { /* grafik kapanıyor */ }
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
    if (cancelled || !handle.ghost && Math.abs(value - handle.price) / handle.price < 0.0002) { setDrag(null); return }   // dokunuş ya da çok küçük kayma: değişiklik yok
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

  // ---- Tam ekran: grafiğe basılı tutunca fiyat menüsü ----
  const holdEnd = () => { if (hold.current) window.clearTimeout(hold.current.timer); hold.current = null }
  const openMenuAt = (clientY: number) => {
    if (!box.current || !series.current) return
    const value = series.current.coordinateToPrice(clientY - box.current.getBoundingClientRect().top)
    if (value !== null && Number.isFinite(value) && value > 0) { setSheet(null); setMenuPrice(sig(value)) }
  }
  // MT5 gibi: giriş çizgisine (±16 px) kısa dokunuş pozisyon kartını açar; sürükleme ve basılı tutma sayılmaz.
  const tapStart = (event: ReactPointerEvent<HTMLDivElement>) => { tap.current = event.button === 0 && event.isPrimary ? {x: event.clientX, y: event.clientY, at: Date.now()} : null }
  const tapEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' && !tools.cross) window.setTimeout(() => { try { chart.current?.clearCrosshairPosition() } catch { /* grafik kapandı */ } }, 80)   // dokunuş ekranda artı işareti bırakmasın
    const start = tap.current
    tap.current = null
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 || Date.now() - start.at > 450) return
    const box = event.currentTarget.getBoundingClientRect()
    const y = event.clientY - box.top
    if (tools.draw) { if (y < plotHeight()) tools.place(event.clientX - box.left, y); return }
    if (tools.cross) return
    const last = lastTap.current
    lastTap.current = {x: event.clientX, y: event.clientY, at: Date.now()}
    if (last && Date.now() - last.at < 320 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 24) { lastTap.current = null; setLineCard(null); resetView(true); return }   // çift dokunuş: ilk görünüme dön
    let best: {side: Side; y: number; gap: number} | null = null
    for (const item of mine) {
      // Dokunuş, bu yönün herhangi bir işlem çizgisine yakınsa kart açılır.
      const tickets = groups.find(group => group.position.symbol === symbol && group.position.side === item.side)?.tickets ?? []
      const at = (tickets.length > 1 ? tickets.map(ticket => ticket.entry) : [item.entry])
        .map(entry => series.current?.priceToCoordinate(entry)).filter(value => value !== null && value !== undefined)
        .sort((left, right) => Math.abs(Number(left) - y) - Math.abs(Number(right) - y))[0]
      if (at === null || at === undefined) continue
      const gap = Math.abs(Number(at) - y)
      if (gap <= 16 && (!best || gap < best.gap)) best = {side: item.side, y: Number(at), gap}
    }
    setLineCard(best ? {side: best.side, y: best.y} : null)
    if (!best) setPlacing(null)
  }
  const holdStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    holdEnd()
    tapStart(event)
    if (tools.cross) { event.currentTarget.setPointerCapture(event.pointerId); aimAt(event); return }
    if (tools.draw || !full || event.button !== 0 || !event.isPrimary) return
    if (event.clientX - event.currentTarget.getBoundingClientRect().left > event.currentTarget.clientWidth - (chart.current?.priceScale('right').width() ?? 0)) return   // fiyat ekseni ölçek içindir
    const {clientX: x, clientY: y} = event
    hold.current = {x, y, timer: window.setTimeout(() => { hold.current = null; openMenuAt(y) }, 500)}
  }
  const aimAt = (event: ReactPointerEvent<HTMLDivElement>) => { const box = event.currentTarget.getBoundingClientRect(); tools.aim(event.clientX - box.left, event.clientY - box.top) }
  const holdMove = (event: ReactPointerEvent<HTMLDivElement>) => { if (tools.cross && (event.pointerType === 'mouse' || event.buttons)) aimAt(event); if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) holdEnd() }
  const placeLevel = (position: OpenPosition, planId: string, kind: 'stop' | 'tp1', value: number) => {
    const current = handles.find(item => item.planId === planId && item.kind === kind)
    const handle: Handle = current ?? {key: `${planId}:${kind}`, kind, price: value, side: position.side, planId, symbol: position.symbol, ghost: false}
    const problem = handleProblem(kind, position.side, markFor(handle), value)
    if (problem) { setNote({tone: 'bad', text: problem}); return }
    if (busy) return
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
    else if (Number(y) < 8) { positioned.push({handle, y: 70 + edgeUp * 24, edge: 'up'}); edgeUp += 1 }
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
  const levelMode = (byPrice: boolean, change: (value: boolean) => void, name: string) => <div className="mmtLevelMode" role="group" aria-label={`${name} giriş şekli`} data-i18n-skip>
    <button type="button" aria-pressed={!byPrice} onClick={() => change(false)}>%</button>
    <button type="button" aria-pressed={byPrice} onClick={() => change(true)}>{english ? 'Price' : 'Fiyat'}</button>
  </div>
  const money = (value: number) => Number.isFinite(value) ? value.toLocaleString(english ? 'en-US' : 'tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : '—'
  // Engeller: bakiye her an güncel bakiyeyle yerelde, diğerleri (en küçük tutar, kaldıraç kademesi, stop/tasfiye) sunucudan.
  const sideBlockers = (key: 'long' | 'short'): PreviewBlocker[] => {
    const side = summaryPreview?.[key]
    const list = (side?.blockers ?? []).filter(item => item.code !== 'balance').map(item => item.code === 'min_notional' && item.need_notional_usdt !== undefined && item.need_margin_usdt !== undefined
      ? {...item, text: `Emir çok küçük: bu coinde en az ${money(item.need_notional_usdt)} USDT pozisyon gerekir (bu kaldıraçla en az ${money(item.need_margin_usdt)} USDT marjin).`}
      : item)
    const need = side?.required_usdt
    if (available !== null && Number.isFinite(available) && need !== null && need !== undefined && available < need) {
      list.unshift({code: 'balance', text: `Bakiye yetmiyor: ${money(need)} USDT gerekiyor, kullanılabilir ${money(available)} USDT.`})
    }
    return list
  }
  const longBlockers = sideBlockers('long'), shortBlockers = sideBlockers('short')
  const ticketProblem = !check.ok ? check.reason : dailyLimit?.blocked && dailyLimit.reason ? dailyLimit.reason : null
  const typedProblem = (side: Side, draft: typeof draftLong) => (typedStop || typedTargets) && draft ? levelProblem(entry, side, draft, {stop: typedStop, targets: typedTargets}) : null
  const longStop = ticketProblem ?? typedProblem('LONG', draftLong) ?? longBlockers[0]?.text ?? null
  const shortStop = ticketProblem ?? typedProblem('SHORT', draftShort) ?? shortBlockers[0]?.text ?? null
  const whoBuy = english ? 'Buy' : 'Al', whoSell = english ? 'Sell' : 'Sat'
  const whyLines: Array<{who: string | null; text: string}> = longStop && shortStop
    ? (longStop === shortStop ? [{who: null, text: longStop}] : [{who: whoBuy, text: longStop}, {who: whoSell, text: shortStop}])
    : longStop ? [{who: whoBuy, text: longStop}] : shortStop ? [{who: whoSell, text: shortStop}] : []
  const buyOff = Boolean(longStop), sellOff = Boolean(shortStop)
  // Günlük sınır satırı: "−12 / 50 USDT" (bugünkü net zarar / sınır) ve sıfırlanma saati (kullanıcının saatiyle).
  const dailyLossToday = dailyLimit?.realized_today !== null && dailyLimit?.realized_today !== undefined ? Math.max(0, -dailyLimit.realized_today) : null
  const dailyCap = dailyLimit?.effective_usdt ?? null
  const dailyUsedPct = dailyCap && dailyCap > 0 && dailyLossToday !== null && dailyLimit?.mode !== 'none' ? Math.min(100, Math.round(dailyLossToday / dailyCap * 100)) : null
  const resetClock = (() => {
    const at = dailyLimit?.resets_at ? new Date(dailyLimit.resets_at) : null
    return at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString(english ? 'en-GB' : 'tr-TR', {hour: '2-digit', minute: '2-digit'}) : null
  })()
  const dailyValue = !dailyLimit ? '' : dailyLimit.mode === 'none' && dailyLimit.set_today ? (english ? 'None today' : 'Bugün yok')
    : dailyCap !== null && dailyLossToday !== null ? `${dailyLossToday >= 0.5 ? '−' : ''}${formatUsd(dailyLossToday, 0)} / ${formatUsd(dailyCap, 0)} USDT`
    : !dailyLimit.set_today ? (english ? 'Not set' : 'Seçilmedi') : `${formatUsd(Number(dailyLimit.usdt), 0)} USDT`
  useEffect(() => { if (adding && fieldTab !== 'margin') setFieldTab('margin') }, [adding, fieldTab])
  const tabValue = (key: FieldKey): string => key === 'margin' ? (Number.isFinite(marginValue) ? formatUsd(marginValue, marginValue % 1 ? 2 : 0) : '—')
    : key === 'leverage' ? `${adding ? (mine[0]?.leverage ?? leverageValue) : leverageValue}x`
    : key === 'stop' ? (typedStop ? formatPx(stopPrice) : adding || stopPct === 0 ? (english ? 'None' : 'Yok') : `%${stopPct}`)
    : adding || noTargets || !targetPct ? (english ? 'None' : 'Yok') : targetPct.join('/') + '%'
  const noDailyLimit = Boolean(dailyLimit && (!dailyLimit.set_today || dailyLimit.mode === 'none'))
  const dockShown = rootInView && !tradeInView && !ask && !pickerOpen && !full && (open.length > 0 || pending.length > 0)   // boşken sayfa kısa; Sat/Al hemen yukarıda
  const marginPreset = MARGINS.some(value => String(value) === margin)
  // Borsa miktarı adım adım satar (BTC 0,001): seçilen marjin aşağı yuvarlanır. Gerçekte kullanılacak teminat gösterilir.
  // Sunucudaki sınırla aynı (execution_core.manual_stop_cap_pct): stop tasfiyeden önce çalışmalı.
  const stopLimit = Math.floor(Math.min(50, 90 / Math.max(leverageValue || 1, 1)) * 10) / 10
  // Açık satırda ayar düğmeleri başlığın ortasına gelir (ayrı bir satır kaplamaz); değer zaten düğmelerde göründüğü için tekrar yazılmaz.
  const setRow = (key: 'margin' | 'leverage' | 'stop' | 'target', label: string, value: string, extra?: string, tools?: ReactNode) => {
    const open = openSet === key
    const toggle = () => setOpenSet(current => current === key ? null : key)
    return <div className="mmtSetTop" data-open={open || undefined}>
      <button type="button" className="mmtSetRow" aria-expanded={open} onClick={toggle} data-i18n-skip>
        {open ? <span>{label}{extra && <small>{extra}</small>}</span>
          : <><span>{label}</span><span className="mmtSetValue"><b>{value}</b>{extra && <small>{extra}</small>}</span><ChevronDown aria-hidden="true"/></>}
      </button>
      {open && <><div className="mmtSetHead">{tools}</div>
        <button type="button" className="mmtSetClose" onClick={toggle} aria-label={english ? 'Close' : 'Kapat'} data-i18n-skip><ChevronDown aria-hidden="true"/></button></>}
    </div>
  }
  const usedMargin = summaryPreview && summaryPreview.long.quantity > 0 ? summaryPreview.long.margin_usdt : null
  const rounded = usedMargin !== null && Number.isFinite(marginValue) && marginValue > 0 && Math.abs(usedMargin - marginValue) / marginValue > 0.01
  const nextStep = summaryPreview?.long.next_step_margin_usdt ?? null
  const stepText = summaryPreview?.qty_step ? summaryPreview.qty_step.toLocaleString(english ? 'en-US' : 'tr-TR', {maximumFractionDigits: 8}) : null
  const leveragePreset = LEVERAGES.some(value => String(value) === leverage)
  const advSummary = [orderType === 'LIMIT' ? 'Limit' : english ? 'Market' : 'Piyasa',
    orderType === 'MARKET' ? english ? `slippage ${slippage}%` : `kayma %${String(slippage).replace('.', ',')}` : null,
  ].filter(Boolean).join(', ')
  const sellWord = english ? 'SELL' : 'SAT'
  const buyWord = english ? 'BUY' : 'AL'
  const limitWord = english ? 'LIMIT' : 'LİMİT'
  const sendingWord = english ? 'sending' : 'gönderiliyor'
  const lastBar = live.candles.length ? live.candles[live.candles.length - 1] : null
  const legend = hoverBar ?? (lastBar ? {open: lastBar.open, high: lastBar.high, low: lastBar.low, close: lastBar.close} : null)
  const limitIssue = orderType === 'LIMIT' ? limitProblem('LONG', limitValue, price) : null
  const limitBlock = limitIssue && limitIssue.block ? limitIssue : null

  const tx = (tr: string, en: string) => english ? en : tr
  const minMargins = [...longBlockers, ...shortBlockers].map(item => item.code === 'min_notional' ? item.need_margin_usdt : undefined).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const minMargin = minMargins.length ? Math.ceil(Math.max(...minMargins) * 100) / 100 : null
  const menuActions: MenuAction[] = []
  if (menuPrice !== null) {
    const at = formatPx(menuPrice)
    if (adding) {
      for (const position of mine) {
        const record = planRecordFor(position), view = record ? readPlan(record) : null
        if (!view?.manual) continue
        const who = mine.length > 1 ? `${position.side === 'LONG' ? tx('Al', 'Buy') : tx('Sat', 'Sell')}: ` : ''
        // Yalnız bu fiyatta geçerli olan sunulur (Long için stop aşağıda, hedef yukarıda).
        const fits = (kind: 'stop' | 'tp1') => !handleProblem(kind, position.side, markFor({key: `${view.id}:${kind}`, kind, price: menuPrice, side: position.side, planId: view.id, symbol: position.symbol, ghost: false}), menuPrice)
        if (fits('stop')) menuActions.push({key: `s${view.id}`, tone: 'stop', label: who + tx('Stopu buraya koy', 'Set stop here'), run: () => placeLevel(position, view.id, 'stop', menuPrice)})
        if (fits('tp1') && (demo || record?.no_targets !== true)) menuActions.push({key: `t${view.id}`, tone: 'target', label: who + tx('Hedefi buraya koy', 'Set target here'), run: () => placeLevel(position, view.id, 'tp1', menuPrice)})
      }
    } else {
      const buy = menuPrice < price
      menuActions.push({key: 'limit', tone: buy ? 'buy' : 'sell', label: buy ? tx('Al limit emri hazırla', 'Prepare buy limit') : tx('Sat limit emri hazırla', 'Prepare sell limit'),
        run: () => { setOrderType('LIMIT'); setLimitText(String(menuPrice)); setNote({tone: 'ok', text: tx(`Limit ${at} hazır. Göndermek için ${buy ? 'AL' : 'SAT'} düğmesine bas.`, `Limit ${at} is ready. Press ${buy ? 'BUY' : 'SELL'} to send it.`)}) }})
      menuActions.push({key: 'stop', tone: 'stop', label: tx('Stop fiyatı yap', 'Use as stop price'), run: () => { setStopByPrice(true); setStopPriceText(String(menuPrice)) }})
      menuActions.push({key: 'target', tone: 'target', label: tx('Hedef fiyatı yap', 'Use as target price'), run: () => { setTargetByPrice(true); setTargetTexts([String(menuPrice), '', '']) }})
    }
  }
  const draftParts = adding ? [] : [orderType === 'LIMIT' && Number.isFinite(entry) ? `Limit ${formatPx(entry)}` : '', typedStop && Number.isFinite(stopPrice) ? `Stop ${formatPx(stopPrice)}` : '',
    typedTargets && typedPrices ? `${tx('Hedef', 'Target')} ${formatPx(typedPrices[0])}` : ''].filter(Boolean)
  const clearDraft = () => { setOrderType('MARKET'); setStopByPrice(false); setStopPriceText(''); setTargetByPrice(false); setTargetTexts(['', '', '']); setNote(null) }
  const pickCoin = (target: string) => { setSymbol(target); setPickerOpen(false); setSheet(null); setQuery('') }
  const coinList = (close: () => void) => <CoinList rows={rows} symbol={symbol} query={query} onQuery={setQuery} onPick={pickCoin} onClose={close}
    name={coin} priceText={item => formatPx(livePrice(item.symbol) ?? item.price)} tx={tx}/>

  const upright = useUpright()
  const digits = decimalsSeen.current
  if (digits.symbol !== symbol) { digits.symbol = symbol; digits.count = 0 }
  const pxDecimals = digits.count = Math.max(digits.count, decimalsOf(formatPx(sellPx)), decimalsOf(formatPx(buyPx)))
  const tradeKey = (side: Side) => {
    const sell = side === 'SHORT', limit = orderType === 'LIMIT', word = `${sell ? sellWord : buyWord}${limit ? ` ${limitWord}` : ''}`
    const [head, tail] = splitPrice(padDecimals(formatPx(limit ? entry : sell ? sellPx : buyPx), pxDecimals))
    return <button type="button" className={`mt5Key ${sell ? 'sell' : 'buy'}`} data-tick={tick} disabled={!isGuest() && (sell ? sellOff : buyOff)} onClick={() => press(side)} aria-label={word}><small>{word}</small><b>{head}<em>{tail}</em></b></button>
  }
  const fullBar = <div className="mt5Bar" data-in-full data-i18n-skip data-blocked={!ready || undefined} data-fresh={freshness}>
    {tradeKey('SHORT')}
    <div className="mt5Size" data-single><button type="button" aria-haspopup="dialog" aria-expanded={sheet === 'size'} aria-label={english ? 'Change amount and leverage' : 'Tutar ve kaldıracı değiştir'} onClick={() => { setMenuPrice(null); setSheet(value => value === 'size' ? null : 'size') }}>
      <b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>{adding && mine[0].leverage ? mine[0].leverage : leverageValue}x</small></button></div>
    {tradeKey('LONG')}
  </div>
  return <section className="mmt" data-full={full || undefined} data-dock={dockShown ? (dockHidden ? 'mini' : 'bar') : undefined} lang={currentLang()} aria-label="Manuel işlem" ref={rootRef}>
    <header className="mmtBar">
      <button type="button" className="mmtCoin" aria-haspopup="listbox" aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}>
        <b>{coin(symbol)}<small>/USDT</small></b>
        <span className="mmtPrice">{formatPx(price)}</span>
        <i className="mmtLiveDot" data-state={freshness} role="img" aria-label={freshness === 'live' ? 'Fiyat canlı' : freshness === 'quiet' ? 'Fiyat sessiz' : 'Fiyat yenileniyor'} title={freshness === 'live' ? 'Fiyat canlı akıyor' : freshness === 'quiet' ? 'Birkaç saniyedir yeni fiyat gelmedi' : 'Canlı fiyat yok, yenileniyor'}/>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toLocaleString(numberLocale('tr-TR'), {minimumFractionDigits: 2, maximumFractionDigits: 2})}%</em>}
        <ChevronDown aria-hidden="true"/>
      </button>
      <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
        {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
      </div>
      {pickerOpen && !full && <div className="mmtPicker" role="listbox" aria-label="Coin seç">{coinList(() => { setPickerOpen(false); setQuery('') })}</div>}
    </header>

    {!ready && !whyLines.length && <p className="mmtWarn" role="status">{blocker || notReadyText}</p>}

    <div className="mmtTradeWrap">
    <div className="mt5Bar" role="group" aria-label={`${buyWord} / ${sellWord}`} data-blocked={!ready || undefined} data-fresh={freshness} ref={tradeRef} data-i18n-skip>
      {tradeKey('SHORT')}
      <div className="mt5Size">
        <button type="button" onClick={() => setMargin(String(stepMargin(marginValue, -1)))} aria-label={english ? 'Decrease amount' : 'Tutarı azalt'} disabled={!(marginValue > MARGIN_MIN)}><ChevronDown aria-hidden="true"/></button>
        <span><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>{adding && mine[0].leverage ? mine[0].leverage : Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></span>
        <button type="button" onClick={() => setMargin(String(stepMargin(marginValue, 1)))} aria-label={english ? 'Increase amount' : 'Tutarı artır'}><ChevronUp aria-hidden="true"/></button>
      </div>
      {tradeKey('LONG')}
    </div>
    {whyLines.map(line => <p key={`${line.who}-${line.text}`} className="mmtWhy" role="status">{line.who && <b data-i18n-skip>{line.who}</b>}<span>{line.text}</span></p>)}
    {note && <p className="mmtNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
    </div>
    <div className="mmtChartWrap" data-full={full || undefined} data-flash={flash || undefined}>
      {full && <div className="mmtFullBar">
        <button type="button" className="fsCoinBtn" aria-haspopup="listbox" aria-expanded={sheet === 'coin'} onClick={() => { setMenuPrice(null); setQuery(''); setSheet(value => value === 'coin' ? null : 'coin') }}><span data-i18n-skip>{coin(symbol)}</span><ChevronDown aria-hidden="true"/></button>
        <span className="mmtPrice">{formatPx(price)}</span>
        {row && Number.isFinite(row.change) && <em data-tone={row.change >= 0 ? 'up' : 'down'}>{row.change >= 0 ? '+' : ''}{row.change.toLocaleString(numberLocale('tr-TR'), {minimumFractionDigits: 2, maximumFractionDigits: 2})}%</em>}
        <div className="mmtFrames" role="group" aria-label="Zaman dilimi">
          {INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}
        </div>
        {open.length > 0 && <button type="button" className="fsPosBtn" aria-haspopup="menu" aria-expanded={sheet === 'positions'} data-i18n-skip
          onClick={() => { setMenuPrice(null); setLineCard(null); if (onShowPositions) { setFull(false); onShowPositions() } else setSheet(value => value === 'positions' ? null : 'positions') }}>
          <span>{tx('Pozisyonlar', 'Positions')}</span><i>{open.length}</i>
        </button>}
        <button type="button" className="mmtFullExit" onClick={() => setFull(false)} aria-label="Tam ekrandan çık" title="Tam ekrandan çık"><X aria-hidden="true"/></button>
      </div>}
      {full && upright && fullBar}
      <div ref={box} className="mmtChart" data-tool={tools.cross || tools.draw ? true : undefined} aria-label={`${symbol} mum grafiği`} onPointerDown={holdStart} onPointerMove={holdMove} onPointerUp={event => { holdEnd(); tapEnd(event) }} onPointerCancel={() => { holdEnd(); tap.current = null }} onPointerLeave={holdEnd}
        onContextMenu={event => { if (!full) return; event.preventDefault(); holdEnd(); openMenuAt(event.clientY) }}/>
      {(() => {
        const group = lineCard && groups.find(entry => entry.position.symbol === symbol && entry.position.side === lineCard.side)
        if (!lineCard || !group) return null
        const item = group.position, planId = group.planId, label = coin(item.symbol)
        const record = planRecordFor(item), view = record ? readPlan(record) : null
        return <div className="mmtLineCard" role="dialog" aria-label={`${label} ${tx('pozisyonu', 'position')}`} data-i18n-skip>
          <div className="mmtLineGroup">
          <div className="mmtLineHead">
            <b>{label}</b><i data-side={item.side}>{item.side === 'LONG' ? tx('al', 'buy') : tx('sat', 'sell')} {formatQty(item.quantity)}</i>
            <strong data-tone={item.pnl >= 0 ? 'up' : 'down'}>{item.pnl >= 0 ? '+' : ''}{formatUsd(item.pnl)}</strong>
            <small>{formatPx(item.entry)} → {formatPx(price)}{item.leverage ? ` · ${item.leverage}x` : ''}</small>
          </div>
          <button type="button" className="go" disabled={busy} onClick={() => { setLineCard(null); pressClose(item) }}>{tx('Pozisyonu kapat', 'Close position')}</button>
          {planId && <div className="mmtLineActions">
            <button type="button" disabled={busy} onClick={() => { setLineCard(null); act(tx(`${label} pozisyonunun yarısı kapatılacak.`, `Half of the ${label} position will be closed.`), tx('Onayla ve kapat', 'Confirm and close'), tx(`${label} pozisyonunun yarısı kapatıldı.`, `Half of the ${label} position was closed.`), confirmed => onReduce(planId, 50, confirmed)) }}>{tx('Yarısını kapat', 'Close half')}</button>
            <button type="button" disabled={busy || !breakevenReady(item, view?.stop ?? null)} onClick={() => { setLineCard(null); act(tx(`${label} stopu giriş fiyatına (${formatPx(item.entry)}) taşınacak.`, `The ${label} stop will move to the entry price (${formatPx(item.entry)}).`), tx('Onayla ve taşı', 'Confirm and move'), tx(`${label} stopu girişe taşındı.`, `${label} stop moved to entry.`), confirmed => onProtection(planId, {stop_loss: sig(item.entry)}, confirmed)) }}>{tx('Stop = giriş', 'Stop to entry')}</button>
            {planId && view?.stop === null && <button type="button" disabled={busy} onClick={() => { setLineCard(null); setPlacing({planId, kind: 'stop'}) }}>{tx('Stop koy', 'Set stop')}</button>}
            {planId && view?.targets.every(value => value === null) && (demo || record?.no_targets !== true) && <button type="button" disabled={busy} onClick={() => { setLineCard(null); setPlacing({planId, kind: 'tp1'}) }}>{tx('Hedef koy', 'Set target')}</button>}
          </div>}
          {onTicketProtection && planId && group.tickets.length > 1 && <TicketRows key={`${planId}:${item.side}`} tickets={group.tickets} price={price} side={item.side} formatUsd={formatUsd} orders={(record?.ticket_orders ?? {}) as TicketOrders} busy={busy} tx={tx} formatQty={formatQty} formatPx={formatPx}
            onClose={ticket => { setLineCard(null); pressTicket(group, ticket) }}
            onSave={(ticketId, stop, target) => { setLineCard(null); act(tx(`${label} #${ticketId.slice(1)} işleminin Stop/Hedefi güncellenecek.`, `Stop/target of ${label} #${ticketId.slice(1)} will be updated.`), tx('Onayla', 'Confirm'), tx(`${label} #${ticketId.slice(1)} Stop/Hedef güncellendi.`, `${label} #${ticketId.slice(1)} stop/target updated.`), confirmed => onTicketProtection(planId, ticketId, stop, target, confirmed)) }}/>}
          </div>
          <button type="button" className="mmtLineCancel" onClick={() => setLineCard(null)}>{tx('Vazgeç', 'Cancel')}</button>
        </div>
      })()}
      {base?.error && <p className="mmtChartNote">Grafik verisi alınamadı.</p>}
      <div className="mmtLegend">
        <ChartToolbar tools={tools} tx={tx} ma={showMa} vol={showVol} sound={sound}
          onMa={() => { setShowMa(!showMa); writeFlag('mmt-ma', !showMa) }} onVol={() => { setShowVol(!showVol); writeFlag('mmt-vol', !showVol) }} onSound={() => { setSound(!sound); writeFlag('mmt-sound', !sound) }}/>
        {legend && <div className="mmtOhlc" data-dir={legend.close >= legend.open ? 'up' : 'down'}>
          <span><i>O</i>{legendPx(legend.open)}</span><span><i>H</i>{legendPx(legend.high)}</span><span><i>L</i>{legendPx(legend.low)}</span><span><i>C</i>{legendPx(legend.close)}</span>
        </div>}
      </div>
      <div className="mmtChartBtns">
        {awayFromLatest && <button type="button" className="mmtJump" onClick={() => resetView(false)} aria-label="Son muma dön" title="Son muma dön"><ChevronsRight aria-hidden="true"/><span>Güncel</span></button>}
        <button type="button" className="mmtSizeBtn" onClick={() => setFull(value => !value)} aria-label={full ? 'Tam ekrandan çık' : 'Tam ekran'} aria-pressed={full} title={full ? 'Tam ekrandan çık' : 'Tam ekran'}>{full ? <Minimize2 aria-hidden="true"/> : <Maximize2 aria-hidden="true"/>}</button>
      </div>

      {(() => {
        const placed: Array<{at: number; color: string; title: string; qty?: number; waiting?: boolean; count: number}> = []
        const seen = tags.flatMap(tag => { const at = series.current?.priceToCoordinate(tag.price); return at === null || at === undefined ? [] : [{...tag, at: Number(at)}] })
        for (const tag of seen.sort((left, right) => left.at - right.at)) {
          const near = tag.qty === undefined ? undefined : placed.find(item => item.qty !== undefined && item.color === tag.color && Math.abs(item.at - tag.at) < 16)
          if (near) { near.qty = (near.qty ?? 0) + (tag.qty ?? 0); near.count += 1 } else placed.push({...tag, count: 1})
        }
        return placed.filter(tag => tag.at >= 8 && tag.at <= height - 8).map((tag, index) => <span key={`${tag.title}:${index}`} className="mmtTag" data-i18n-skip style={{top: tag.at - 9, background: tag.color, ...(tag.waiting ? {transform: 'translateX(-115%)', opacity: .8} : {})}}>
          {tag.title}{tag.qty === undefined ? '' : ` ${formatQty(tag.qty)}`}{tag.count > 1 ? ` ×${tag.count}` : ''}
        </span>)
      })()}
      {positioned.map(({handle, y, edge}) => <div key={handle.key} className="mmtHandle" data-edge={edge} data-kind={handle.kind} data-ghost={handle.ghost || undefined} data-active={drag?.key === handle.key || undefined}
        style={{top: Math.max(0, y - 10)}} role="slider" tabIndex={0} aria-label={`${KIND_NAME[handle.kind]} seviyesi, sürükle`} aria-valuenow={shown(handle)}
        onPointerDown={event => startDrag(event, handle)} onPointerMove={event => moveDrag(event, handle)}
        onPointerUp={() => endDrag(handle, false)} onPointerCancel={() => endDrag(handle, true)}>
        {handle.ghost && <GripHorizontal aria-hidden="true"/>}<span data-i18n-skip>{edge ? (edge === 'up' ? '▲ ' : '▼ ') : ''}{handle.ghost ? (handle.kind === 'stop' ? tx('Stop: sürükle', 'Stop: drag') : tx('Hedef: sürükle', 'Target: drag')) : handle.kind === 'limit' ? (handle.side === 'LONG' ? 'BUY LIMIT' : 'SELL LIMIT') : handle.kind === 'stop' ? 'SL' : handles.some(item => item.planId === handle.planId && (item.kind === 'tp2' || item.kind === 'tp3')) ? handle.kind.toUpperCase() : 'TP'}</span>{(edge || handle.ghost || drag?.key === handle.key) && <b>{formatPx(shown(handle))}</b>}
      </div>)}
      {full && <div className="fsDock">
        {!note && whyLines[0] && <p className="mmtNote mmtFullNote" data-tone="warn" role="status">{whyLines[0].text}</p>}
        {note && <p className="mmtNote mmtFullNote" data-tone={note.tone} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}
        {minMargin !== null && <button type="button" className="fsFix" data-i18n-skip onClick={() => { setMargin(String(minMargin)); setNote(null) }}>{tx(`En az tutarı yap: ${minMargin} USDT`, `Use the minimum: ${minMargin} USDT`)}</button>}
        {draftParts.length > 0 && <div className="fsDraft" data-i18n-skip><span>{draftParts.join(' · ')}</span><button type="button" className="fsClose" aria-label={tx('Taslağı temizle', 'Clear draft')} onClick={clearDraft}><X aria-hidden="true"/></button></div>}
        {!upright && fullBar}
      </div>}
      {full && sheet === 'size' && <SizeSheet margin={margin} leverage={leverage} margins={MARGINS} leverages={LEVERAGES} maxLeverage={LEVERAGE_MAX} lockLeverage={adding ? (mine[0]?.leverage ?? leverageValue) : null}
        limit={orderType === 'LIMIT'} limitText={limitText} minMargin={minMargin} tx={tx} onMargin={setMargin} onLeverage={setLeverage} onStep={direction => setMargin(String(stepMargin(marginValue, direction)))}
        onMarket={() => switchType('MARKET')} onLimit={() => switchType('LIMIT')} onLimitText={setLimitText} onClose={() => setSheet(null)}/>}
      {full && sheet === 'positions' && <PositionMenu current={symbol} money={money} tx={tx} onClose={() => setSheet(null)}
        items={open.map(item => ({key: `${item.symbol}:${item.side}`, symbol: item.symbol, name: coin(item.symbol), side: item.side, leverage: item.leverage || null, pnl: item.pnl}))}
        onPick={item => {
          const card = {side: item.side, y: 80}
          if (item.symbol === symbol) { setSheet(null); setLineCard(card) } else { pendingCard.current = card; pickCoin(item.symbol) }
        }}/>}
      {full && sheet === 'coin' && <div className="mmtPicker fsCoinSheet" role="listbox" aria-label="Coin seç">{coinList(() => setSheet(null))}</div>}
      {full && menuPrice !== null && <ChartMenu price={formatPx(menuPrice)} actions={menuActions} tx={tx} onClose={() => setMenuPrice(null)}
        empty={mine.some(item => { const record = planRecordFor(item); return record ? readPlan(record)?.manual : false }) ? tx('Bu fiyata stop veya hedef konamaz. Biraz uzağa basılı tut.', 'No stop or target fits this price. Press a bit further away.') : tx('Bu pozisyon burada açılmadığı için stop ve hedef eklenemiyor.', 'This position was not opened here, so stop and target cannot be added.')}/>}
    </div>
    <aside className="mmtSide">
    <div className="mmtTicket mmtForm">
      {/* Emir ayarları: dört ayar tek kartta, her biri bir kez. Kapalı stop/hedefte seçenekler gizli. */}
      <div className="mmtCard mmtSettings" role="group" aria-label="Emir ayarları">
        <div className="mmtSet">
          {setRow('margin', english ? 'Margin' : 'Marjin', margin ? `${margin} USDT` : (english ? 'Select' : 'Seç'), !adding && rounded && usedMargin !== null ? `${english ? 'used' : 'kullanılan'} ${money(usedMargin)}` : undefined, <>
            <div className="mmtStepper">
              <input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value.replace(',', '.'))} aria-label={english ? 'Margin (USDT)' : 'Marjin (USDT)'} data-i18n-skip/>
              <span className="mmtUnit" data-i18n-skip>USDT</span>
              <button type="button" onClick={() => setMargin(String(stepMargin(marginValue, -1)))} aria-label="Marjini azalt" disabled={!(marginValue > MARGIN_MIN)}><Minus aria-hidden="true"/></button>
              <button type="button" onClick={() => setMargin(String(stepMargin(marginValue, 1)))} aria-label="Marjini artır"><Plus aria-hidden="true"/></button>
            </div>
          </>)}
          {openSet === 'margin' && <div className="mmtSetBody">
          <div className="mmtCardChips mmtScrollChips" ref={showChosen}>{MARGINS.map(value => <button type="button" key={value} aria-pressed={margin === String(value)} onClick={() => setMargin(String(value))}>{value}</button>)}</div>
        </div>}
        </div>
        {!adding && <div className="mmtSet">
          {setRow('leverage', english ? 'Leverage' : 'Kaldıraç', `${leverage || '—'}x`, undefined, <>
            <div className="mmtStepper">
              <input inputMode="numeric" value={`${leverage}x`} onChange={event => setLeverage(event.target.value.replace(/\D/g, '').slice(0, 2))} aria-label={english ? 'Leverage' : 'Kaldıraç'} data-i18n-skip/>
              <button type="button" disabled={!(leverageValue > 1)} onClick={() => setLeverage(String(Math.max(1, Math.round(leverageValue) - 1)))} aria-label="Kaldıracı azalt"><Minus aria-hidden="true"/></button>
              <button type="button" disabled={!(leverageValue < LEVERAGE_MAX)} onClick={() => setLeverage(String(Math.min(LEVERAGE_MAX, Math.round(leverageValue || 0) + 1)))} aria-label="Kaldıracı artır"><Plus aria-hidden="true"/></button>
            </div>
          </>)}
          {openSet === 'leverage' && <div className="mmtSetBody">
          <div className="mmtCardChips mmtScrollChips" ref={showChosen}>{LEVERAGES.map(value => <button type="button" key={value} aria-pressed={leverage === String(value)} onClick={() => setLeverage(String(value))}>{value}x</button>)}</div>
        </div>}
        </div>}
        {!adding && <div className="mmtSet" data-off={(!typedStop && stopPct === 0) || undefined}>
          {setRow('stop', english ? 'Stop loss' : 'Stop', stopByPrice ? (stopPriceText || (english ? 'Enter price' : 'Fiyat gir')) : stopPct > 0 ? (english ? `${stopPct}%` : `%${String(stopPct).replace('.', ',')}`) : (english ? 'Off' : 'Kapalı'), !stopByPrice && stopPct > stopLimit ? (english ? `too far, max ${stopLimit}%` : `uzak, en fazla %${String(stopLimit).replace('.', ',')}`) : undefined, <>
            {levelMode(stopByPrice, setStopByPrice, 'Stop')}
            {!stopByPrice && stopPct > 0 && <div className="mmtStepper mmtStepperSm">
              <input inputMode="decimal" value={stopText} onChange={event => typeStop(event.target.value)} onFocus={() => { stopEditing.current = true }} onBlur={() => { stopEditing.current = false; setStopText(stopPct > 0 ? String(stopPct) : '') }} aria-label={english ? 'Stop (%)' : 'Stop (%)'} data-i18n-skip/>
              <span className="mmtUnit" data-i18n-skip>%</span>
              <button type="button" onClick={() => stepStop(-1)} aria-label="Stopu azalt" disabled={!(stopPct > 0.1)}><Minus aria-hidden="true"/></button>
              <button type="button" onClick={() => stepStop(1)} aria-label="Stopu artır" disabled={!(stopPct < 50)}><Plus aria-hidden="true"/></button>
            </div>}
            {!stopByPrice && <button type="button" role="switch" aria-checked={stopPct > 0} className="mmtToggle" aria-label="Stop"
              onClick={() => { if (stopPct > 0) { lastStop.current = stopPct; setStopPct(0) } else setStopPct(lastStop.current || 2) }}><i aria-hidden="true"/></button>}
          </>)}
          {openSet === 'stop' && <div className="mmtSetBody">
          {stopByPrice && <input className="mmtPriceInput" inputMode="decimal" value={stopPriceText} onChange={event => setStopPriceText(event.target.value)} placeholder={english ? 'Stop price' : 'Stop fiyatı'} aria-label={english ? 'Stop price' : 'Stop fiyatı'} data-i18n-skip/>}
          {!stopByPrice && <div className="mmtCardChips mmtScrollChips" ref={showChosen}>{STOP_CHIPS.filter(value => value <= stopLimit).map(value => <button type="button" key={value} aria-pressed={stopPct === value} onClick={() => setStopPct(value)}>{english ? `${value}%` : `%${String(value).replace('.', ',')}`}</button>)}</div>}
          {!stopByPrice && stopLimit < 50 && <p className="mmtSetHint" data-i18n-skip>{english ? `At ${leverageValue}x the stop can be at most ${stopLimit}%` : `${leverageValue}x kaldıraçta stop en fazla %${String(stopLimit).replace('.', ',')} olabilir`}</p>}
        </div>}
        </div>}
        {!adding && <div className="mmtSet" data-off={(!targetByPrice && noTargets) || undefined}>
          {setRow('target', english ? 'Take profit' : 'Kâr al', targetByPrice ? (targetTexts.filter(Boolean).join(' / ') || (english ? 'Enter price' : 'Fiyat gir')) : noTargets ? (english ? 'Off' : 'Kapalı') : TARGET_CHOICES[targetSet].map(value => english ? `${value}%` : `%${value}`).join(' / '), undefined, <>
            {levelMode(targetByPrice, setTargetByPrice, 'Hedef')}
            {!targetByPrice && <button type="button" role="switch" aria-checked={!noTargets} className="mmtToggle" aria-label="Hedef"
              onClick={() => { if (noTargets) { setTargetSet(lastTarget.current) } else { lastTarget.current = targetSet; setTargetSet(TARGET_CHOICES.length) } }}><i aria-hidden="true"/></button>}
          </>)}
          {openSet === 'target' && <div className="mmtSetBody">
          {targetByPrice && <div className="mmtPriceInputs">{[0, 1, 2].map(index => <input key={index} className="mmtPriceInput" inputMode="decimal" value={targetTexts[index]}
            onChange={event => setTargetTexts(current => { const next: [string, string, string] = [...current]; next[index] = event.target.value; return next })}
            placeholder={index > 0 && typedPrices ? formatPx(typedPrices[index]) : `${english ? 'Target' : 'Hedef'} ${index + 1}`} aria-label={`${english ? 'Target price' : 'Hedef fiyatı'} ${index + 1}`} data-i18n-skip/>)}</div>}
          {!targetByPrice && !noTargets && <div className="mmtCardChips">{TARGET_CHOICES.map((set, index) => <button type="button" key={set.join('-')} aria-pressed={targetSet === index} onClick={() => setTargetSet(index)} data-i18n-skip>{set.map(value => english ? `${value}%` : `%${value}`).join(' / ')}</button>)}</div>}
          </div>}
        </div>}
      </div>

      {orderType === 'LIMIT' && !adding && <>
        <div className="mmtRow"><span>Fiyat %</span><div className="mmtChips" style={cols(6)}>
          {LIMIT_STEPS.map(step => <button type="button" key={step} onClick={() => Number.isFinite(price) && setLimitText(String(limitFromPct(price, step)))}>{step > 0 ? '+' : '−'}{String(Math.abs(step)).replace('.', ',')}</button>)}
          <input className="mmtWide" inputMode="decimal" value={limitText} onChange={event => setLimitText(event.target.value.replace(',', '.'))} aria-label="Limit fiyatı"/>
        </div></div>
        <div className="mmtRow"><span>Süre</span><div className="mmtChips" style={cols(4)}>
          {EXPIRY_CHOICES.map(([value, label]) => <button type="button" key={label} aria-pressed={expiry === value} onClick={() => setExpiry(value)}>{label}</button>)}
        </div></div>
        {limitBlock ? <p className="mmtWarn" role="status">{limitBlock.text}</p> : !compact && <p className="mmtHint">Al limiti piyasanın altında, Sat limiti üstünde beklenir; ters tarafta emir hemen dolar.</p>}
      </>}

      {summaryPreview && (() => {
        const L = summaryPreview.long, S = summaryPreview.short
        const mark = ''
        const noStop = !adding && !typedStop && stopPct === 0
        const lossBoth = [L.loss_at_stop_usdt, S.loss_at_stop_usdt].filter((value): value is number => value !== null)
        const worst = Math.max(L.max_loss_usdt ?? 0, S.max_loss_usdt ?? 0)
        const maxLoss = noStop ? worst : lossBoth.length ? Math.max(...lossBoth) : null
        const profits = [L.profit_at_targets_usdt, S.profit_at_targets_usdt].filter((value): value is number => value !== null)
        const profit = profits.length ? Math.min(...profits) : null
        const ratio = profit !== null && maxLoss !== null && maxLoss > 0 && profit > 0 ? profit / maxLoss : null
        const buyWordShort = english ? 'Buy' : 'Al', sellWordShort = english ? 'Sell' : 'Sat'
        const funding = L.funding_8h_usdt !== null && L.funding_8h_usdt !== undefined && S.funding_8h_usdt !== null && S.funding_8h_usdt !== undefined
          ? `${buyWordShort} ${L.funding_8h_usdt >= 0 ? '+' : '−'}${money(Math.abs(L.funding_8h_usdt))} · ${sellWordShort} ${S.funding_8h_usdt >= 0 ? '+' : '−'}${money(Math.abs(S.funding_8h_usdt))}` : null
        return <div className="mmtSum mmtSum2" data-approx={approx || undefined} aria-label="Emir özeti">
          {!adding && <div className="mmtTiles" data-i18n-skip>
            <p><span>{english ? 'Max loss' : 'En fazla kayıp'}</span><b data-tone="down">{maxLoss !== null ? `${money(maxLoss)} USDT` : '—'}</b></p>
            <p><span>{english ? 'Target profit' : 'Hedef kârı'}</span><b data-tone={profit !== null ? 'up' : undefined}>{profit !== null ? `${profit < 0 ? '−' : ''}${money(Math.abs(profit))} USDT` : '—'}</b></p>
          </div>}
          <button type="button" className="mmtDetailBtn" aria-expanded={infoOpen} onClick={() => setInfoOpen(value => !value)} data-i18n-skip>
            <span>{english ? 'Details' : 'Detaylar'}</span><ChevronDown aria-hidden="true"/>
          </button>
          {infoOpen && <dl className="mmtSumList" data-i18n-skip>
            <div><dt>{english ? 'Position size' : 'Pozisyon büyüklüğü'}</dt><dd>{mark}{money(L.notional_usdt)} USDT</dd></div>
            {!adding && <div><dt>{english ? 'Liquidation (Buy / Sell)' : 'Tasfiye (Al / Sat)'}</dt><dd>{L.liquidation_price !== null && S.liquidation_price !== null
              ? `${formatPx(L.liquidation_price)} / ${formatPx(S.liquidation_price)}` : approx && onPreview && !serverFailed ? '…' : '—'}</dd></div>}
            {!adding && <div><dt>{english ? 'Risk / Reward' : 'Risk / Ödül'}</dt><dd>{ratio !== null ? `1 : ${ratio.toLocaleString(english ? 'en-US' : 'tr-TR', {maximumFractionDigits: 2})}` : '—'}</dd></div>}
            <div><dt>{english ? 'Trading fees' : 'İşlem ücreti'}</dt><dd>{L.fees_usdt !== null ? `${mark}${money(L.fees_usdt)} USDT` : '—'}</dd></div>
            <div><dt>{english ? 'Margin used' : 'Kullanılan teminat'}</dt><dd>{mark}{money(L.margin_usdt)} USDT, Isolated</dd></div>
          </dl>}
          {infoOpen && <div className="mmtInfoBody" data-i18n-skip>
            {!adding && rounded && usedMargin !== null && <p>{english
              ? `${coin(symbol)} trades in steps of ${stepText ?? '—'}, so your ${money(marginValue)} USDT becomes ${money(usedMargin)} USDT margin; the other ${money(Math.max(0, marginValue - usedMargin))} USDT stays in your balance.`
              : `${coin(symbol)} ${stepText ?? '—'} adımlarla işlem görür; seçtiğin ${money(marginValue)} USDT, ${money(usedMargin)} USDT teminata yuvarlanır, kalan ${money(Math.max(0, marginValue - usedMargin))} USDT bakiyende kalır.`}
              {nextStep !== null && nextStep > marginValue && <button type="button" className="mmtLink" onClick={() => setMargin(String(nextStep))}>{english ? `Use ${money(nextStep)}` : `${money(nextStep)} yap`}</button>}</p>}
            <dl>
              <div><dt>{english ? 'Available' : 'Kullanılabilir'}</dt><dd>{available !== null && Number.isFinite(available) ? `${money(available)} USDT` : '—'}</dd></div>
              {funding && <div><dt>{english ? 'Funding / 8 h' : 'Fonlama / 8 sa'}</dt><dd>{funding}</dd></div>}
            </dl>
            <p className="mmtMuted">{english
              ? 'Isolated: each trade uses its own margin; at worst you lose that margin, the rest of your balance is not touched. Profit and loss include fees and a slippage allowance.'
              : 'Isolated: her işlem kendi teminatını kullanır; en kötü durumda o teminat gider, bakiyenin geri kalanı etkilenmez. Kâr ve kayıp komisyon ve kayma payı düşülerek hesaplanır.'}
              {' '}<button type="button" className="mmtLink" onClick={() => setIntroOpen(true)}>{english ? 'More' : 'Daha fazla'}</button></p>
          </div>}
          {infoOpen && noStop && !compact && <p className="mmtSumNote" data-tone="warn" data-i18n-skip>{english
            ? `No stop: the position is isolated. If it is liquidated you lose this trade's margin plus the entry fee (${money(worst)} USDT); Binance's liquidation fee is taken from the same margin, so the loss does not go beyond it. Funding paid while the trade is open also comes out of this margin. The rest of your balance is not touched.`
            : `Stop yok: pozisyon ayrı teminatlı (isolated). Tasfiye olursa bu işlemin teminatı ve giriş komisyonu gider (${money(worst)} USDT); Binance'in tasfiye ücreti de aynı teminattan kesildiği için kayıp bunu aşmaz. İşlem açıkken ödenen fonlama da bu teminattan düşer. Bakiyenin geri kalanı etkilenmez.`}</p>}
          {infoOpen && !adding && !noStop && !compact && lossBoth.length > 0 && <p className="mmtSumNote" data-i18n-skip>{english
            ? 'The loss at stop includes fees and a slippage allowance. The stop closes at market; in a very fast move it can fill at a worse price, so the real loss can be slightly higher.'
            : 'Stopta kayıp, komisyon ve kayma payı dahildir. Stop piyasa emriyle kapanır; çok hızlı bir harekette daha kötü fiyattan dolabilir, gerçek kayıp biraz artabilir.'}</p>}
          {approx && onPreview && <p className="mmtSumNote">{serverFailed ? 'Sunucu hesabı alınamadı; rakamlar tahmini, tasfiye gösterilemiyor.' : 'Rakamlar güncelleniyor…'}</p>}
        </div>
      })()}
      {(infoOpen || !summaryPreview) && <details className="mmtAdv mmtAdv2" open={advOpen} onToggle={event => { const next = event.currentTarget.open; if (next !== advOpen) { setAdvOpen(next); writeFlag('mmt-adv-open', next) } }}>
        <summary><SlidersHorizontal aria-hidden="true"/><span>Gelişmiş</span><em data-i18n-skip>{advSummary}</em><ChevronRight aria-hidden="true"/></summary>
        <div className="mmtAdvBody">
          <div className="mmtRow" data-off={adding || undefined}><span>Emir</span><div className="mmtChips" style={cols(4)}>
            <button type="button" aria-pressed={orderType === 'MARKET'} onClick={() => switchType('MARKET')}>Piyasa</button>
            <button type="button" aria-pressed={orderType === 'LIMIT'} onClick={() => switchType('LIMIT')}>Limit</button>
          </div></div>
          {orderType === 'MARKET' && <div className="mmtRow"><span>Kayma</span><div className="mmtChips" style={cols(4)} title="Gönderim anında fiyat bu kadardan fazla aleyhine kaymışsa emir gitmez">
            {SLIPPAGE_CHOICES.map(value => <button type="button" key={value} aria-pressed={slippage === value} onClick={() => setSlippage(value)}>{english ? `${value}%` : `%${String(value).replace('.', ',')}`}</button>)}
          </div></div>}
        </div>
      </details>}
      {!adding && pendingOnCoin && <p className="mmtWarn" role="status">{coin(symbol)} için bekleyen limit emir var; dolmasını bekle ya da iptal et.</p>}
      {conflict && <p className="mmtWarn" role="status">{conflict}</p>}
      {hedged && mine.length > 0 && !adding && <p className="mmtWarn" role="status" data-i18n-skip>{tx(
        `Açık ${mine[0].side === 'LONG' ? 'Al' : 'Sat'} işlemine ekleme, onun stop ve hedefini kullanır. Aşağıdaki stop/hedef yalnız yeni ${mine[0].side === 'LONG' ? 'Sat' : 'Al'} için.`,
        `Adding to the open ${mine[0].side === 'LONG' ? 'Buy' : 'Sell'} uses its stop and targets. The stop/targets here apply only to a new ${mine[0].side === 'LONG' ? 'Sell' : 'Buy'}.`)}</p>}

      <div className="mmtSafety2" role="group" aria-label="Güvenlik" data-warn={noDailyLimit || undefined}>
        <button type="button" role="switch" aria-checked={oneClick} className="mmtSafeTap" onClick={() => { void onOneClick(!oneClick).catch(failure => setNote({tone: 'bad', text: errorText(failure)})) }}>
          <Zap aria-hidden="true"/><span>Tek tık</span><i className="mmtToggleVis" aria-hidden="true"/>
        </button>
        {dailyLimit && <button type="button" className="mmtSafeDaily" data-state={dailyLimit.blocked ? 'full' : dailyUsedPct !== null && dailyUsedPct >= 75 ? 'near' : undefined} onClick={() => openDaily()} aria-label="Günlük zarar sınırını değiştir">
          {noDailyLimit ? <AlertTriangle aria-hidden="true"/> : <ShieldCheck aria-hidden="true"/>}
          <span className="mmtSafeText" data-i18n-skip>
            <small>{noDailyLimit ? (english ? 'No limit today' : 'Bugün sınır yok'): english ? `Daily limit · resets ${resetClock ?? '—'}` : `Günlük sınır · ${resetClock ?? '—'}'de sıfırlanır`}</small>
            <b>{noDailyLimit ? (english ? 'Set limit' : 'Sınır koy') : dailyLimit.blocked ? (english ? `Reached · ${dailyValue}` : `Doldu · ${dailyValue}`) : dailyValue}</b>
          </span>
          <ChevronRight aria-hidden="true"/>
        </button>}
      </div>
    </div>

    {/* Açık pozisyonlar Pozisyonlar sekmesinde. Burada yalnız dolmamış limit emri kalır: iptali başka yerde yok. */}
    {pending.length > 0 && <div className="mmtPositions">
        <div className="mmtPosHead mmtSub"><h3>Bekleyen emirler</h3></div>
        <ul>{pending.map(item => <li key={item.id}>
          <button type="button" className="mmtPosMain" onClick={() => focusCoin(item.symbol)}>
            <b>{coin(item.symbol)}</b><i data-side={item.side}>{english ? (item.side === 'LONG' ? 'Buy limit' : 'Sell limit') : (item.side === 'LONG' ? 'Al limit' : 'Sat limit')}</i>
            <small>{formatPx(item.price)}{item.margin !== null ? ` · ${item.margin} USDT` : ''}</small>
          </button>
          <span aria-hidden="true"/>
          <button type="button" className="mmtX" aria-label={`${coin(item.symbol)} bekleyen emri iptal et`} onClick={() => pressCancel(item.id, item.symbol)} disabled={busy}><X aria-hidden="true"/></button>
        </li>)}</ul>
    </div>}

    </aside>

    {introOpen && <div className="mmtAsk mmtIntro" role="dialog" aria-modal="true" aria-labelledby="mmt-intro-title">
      <div className="mmtAskCard">
        <h3 id="mmt-intro-title">Bu ekranda bilmen gerekenler</h3>
        <ol className="mmtIntroList">
          <li><b>Ayrı teminat (isolated).</b> Her işlem kendi teminatıyla açılır. Stop yoksa en kötü durumda yalnız o işlemin teminatı ve komisyonu gider; tasfiye ücreti ve açıkken ödenen fonlama da bu teminattan düşer. Bakiyenin geri kalanı etkilenmez.</li>
          <li><b>Stop piyasa emriyle kapanır.</b> Gösterilen kayıp komisyon ve kayma payı dahildir; çok hızlı bir harekette stop daha kötü fiyattan dolabilir.</li>
          <li><b>Miktar adım adım alınır.</b> Borsa her coini belli adımlarla satar (BTC 0,001). Seçtiğin teminat aşağı yuvarlanabilir; kalan bakiyende kalır.</li>
          <li><b>Günlük sınır her gece sıfırlanır.</b> Sıfırlanma 00:00 UTC'dedir. Kapanan işlemler komisyon ve fonlamayla, açık zarar da sınıra sayılır; sınır dolunca yeni işlem açılmaz.</li>
          <li><b>Tek tık açıkken emir sorulmadan gider.</b> Bakiyenin dörtte birinden büyük emirlerde yine de sorulur.</li>
        </ol>
        <p className="mmtIntroFoot">Bu kartı özetin yanındaki <Info aria-hidden="true"/> düğmesinden tekrar açabilirsin.</p>
        <div className="mmtAskBtns">
          {compact && <button type="button" onClick={() => setIntroOpen(false)}>Kapat</button>}
          <button type="button" className="go" disabled={introBusy} onClick={() => { if (compact) setIntroOpen(false); else void ackIntro() }}>{compact ? 'Tamam' : introBusy ? 'Kaydediliyor…' : 'Okudum, anladım'}</button>
        </div>
      </div>
    </div>}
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
          ? <p data-i18n-skip>{[coin(ask.order.symbol), sideWord(ask.order.direction), english ? 'new trade' : 'yeni işlem', `${ask.order.margin_usdt} USDT`, english ? 'stop and targets shared with open trades' : 'stop ve hedef mevcut işlemlerle ortak'].join(' · ')}</p>
          : <p data-i18n-skip>{[coin(ask.order.symbol), sideWord(ask.order.direction),
              ask.order.order_type === 'LIMIT' ? `limit ${formatPx(ask.order.limit_price ?? NaN)}` : english ? 'market' : 'piyasa',
              `${ask.order.margin_usdt} USDT`, `${ask.order.leverage}x`,
              ask.order.stop_loss !== null ? `stop ${formatPx(ask.order.stop_loss)}` : english ? 'no stop' : 'stop yok',
              ask.order.no_targets ? (english ? 'no targets' : 'hedef yok') : (english ? 'with targets' : 'hedefli')].join(' · ')}</p>)}
        {ask.kind === 'ticket' && <p>{coin(ask.group.position.symbol)} #{ask.ticket.id.slice(1)} ({formatQty(ask.ticket.quantity)}) kapatılacak; diğer işlemler açık kalır.</p>}
        {ask.kind === 'closeAll' && <p>Tüm coinlerdeki açık işlemler ({ticketCount}) piyasa fiyatından kapatılacak.</p>}
        {ask.kind === 'close' && <p data-i18n-skip>{tx(`${coin(ask.position.symbol)} ${sideWord(ask.position.side)} pozisyonu kapatılacak.`, `The ${coin(ask.position.symbol)} ${sideWord(ask.position.side)} position will be closed.`)}</p>}
        {ask.kind === 'level' && <p>{coin(ask.handle.symbol)} {sideWord(ask.handle.side)}: {KIND_NAME[ask.handle.kind].toLowerCase()} {ask.handle.ghost ? 'eklenecek:' : `${formatPx(ask.handle.price)} yerine`} {formatPx(ask.price)} olacak.</p>}
        {ask.kind === 'cancel' && <p>{coin(ask.symbol)} bekleyen emri iptal edilecek.</p>}
        {ask.kind === 'action' && <p>{ask.text}</p>}
        {ask.kind === 'order' && !ask.add && (() => {
          const side = summaryPreview?.[ask.order.direction === 'LONG' ? 'long' : 'short']
          if (!side) return null
          const parts = [`${english ? 'Position' : 'Pozisyon'} ${money(side.notional_usdt)} USDT`]
          if (side.liquidation_price !== null) parts.push(`${english ? 'liquidation' : 'tasfiye'} ${formatPx(side.liquidation_price)}`)
          parts.push(side.loss_at_stop_usdt !== null ? `${english ? 'loss at stop' : 'stopta kayıp'} −${money(side.loss_at_stop_usdt)} USDT`
            : `${english ? 'worst case' : 'en kötü durum'} −${money(side.max_loss_usdt ?? NaN)} USDT`)
          return <p className="mmtAskSum" data-i18n-skip>{parts.join(' · ')}</p>
        })()}
        {conflict && ask.kind === 'order' && <p className="mmtWarn">{conflict}</p>}
        {ask.kind === 'order' && ask.order.order_type === 'LIMIT' && limitProblem(ask.order.direction, ask.order.limit_price ?? NaN, price)?.text && <p className="mmtWarn">{limitProblem(ask.order.direction, ask.order.limit_price ?? NaN, price)?.text}</p>}
        {ask.kind === 'order' && <p className="mmtReal">{demo ? 'Demo hesap: gerçek para kullanılmaz.' : 'Gerçek para kullanılır.'}</p>}
        {!oneClick && <label className="mmtRemember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/> Bundan sonra sorma, tek tıkla yap</label>}
        <div className="mmtAskBtns"><button type="button" onClick={cancelAsk}>Vazgeç</button><button type="button" className="go" onClick={() => void confirmAsk()}>{ask.kind === 'order' ? 'Onayla ve aç' : ask.kind === 'close' || ask.kind === 'ticket' || ask.kind === 'closeAll' ? 'Onayla ve kapat' : ask.kind === 'cancel' ? 'Onayla ve iptal et' : ask.kind === 'action' ? ask.button : 'Onayla ve değiştir'}</button></div>
      </div>
    </div>}

    {dockShown && (dockHidden
      ? <button type="button" className="mmtDockMini" onClick={() => { setDockHidden(false); writeFlag('mmt-dock-hidden', false) }} aria-label="Al/Sat çubuğunu göster" data-blocked={!ready || undefined}>
          <ChevronUp aria-hidden="true"/><span data-i18n-skip>{buyWord} / {sellWord}</span>
        </button>
      : <div className="mmtDock" role="group" aria-label="Hızlı Al ve Sat" data-blocked={!ready || undefined}>
          {tradeKey('SHORT')}
          <div className="mmtDockSize">{sending > 0 ? <><b>{sending}</b><small>{sendingWord}</small></> : <><b>{Number.isFinite(marginValue) ? marginValue : '—'}</b><small>USDT · {adding && mine[0].leverage ? mine[0].leverage : Number.isFinite(leverageValue) ? leverageValue : '—'}x</small></>}</div>
          {tradeKey('LONG')}
          <button type="button" className="mmtDockHide" onClick={() => { setDockHidden(true); writeFlag('mmt-dock-hidden', true) }} aria-label="Al/Sat çubuğunu küçült"><ChevronDown aria-hidden="true"/></button>
        </div>)}
  </section>
}
