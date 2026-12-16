import JournalCard from './JournalCard'
import { useLiveEventNotifications } from './notification-prefs'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefCallback } from 'react'
import {useCoinbaseVisible} from './frontend/src/useCoinbaseVisible'
import CoinbaseExchangeSwitch, {type Exchange} from './frontend/src/CoinbaseExchangeSwitch'
import {readExchange, writeExchange, COINBASE_FROZEN, notifyCoinbaseSoon} from './frontend/src/exchange-pref'
import {usePriceAlertToasts} from './frontend/src/price-alert-toasts'

const CoinbaseManualTerminal = lazy(() => import('./frontend/src/CoinbaseManualTerminal'))
const CoinbaseManualSetup = lazy(() => import('./frontend/src/CoinbaseManualSetup'))
import { Activity, BarChart3, Cable, Check, ChevronDown, Clock3, Crosshair, Gauge, History, ListChecks, LockKeyhole, ShieldX, UnlockKeyhole, Wallet, X, XCircle } from 'lucide-react'
import { API_BASE, userSessionToken } from './api'
import {userIsScrolling, userScrollDirection, watchUserScroll} from './user-scroll'
import LiveTradingPanel, { liveCredentialStatusMatches, type SharedConnectionStatus, type SharedLiveStatus } from './frontend/src/LiveTradingPanel'
import {readLiveStatusResponses} from './frontend/src/live-status-read'
import { buildTradeDecision, buildTriggerMonitor, type MtfAnalysis, type TradeDecision, type TriggerLifecycle, type TriggerMonitor } from './masterTradeDecision'
import { MasterTradeChartLabels, MasterTradeMetricTile, MasterTradeMetricVisual, MasterTradePresentation, MasterTradeValue, masterTradeTone } from './MasterTradeLayout'
import { PremiumWorkspace, useMemberAccess } from './premium-access'
import {useKaisWorkspaceReaction} from './useKaisPageReactions'
import { fetchPublicMarketData, fetchWithTimeout } from './master-trade-request'
import { fetchMtfAnalyses } from './master-trade-mtf'
import { analysisPrice, analysisValue, autoTradePresentation, masterLayoutV2Enabled, MASTER_LAYOUT_DESKTOP_WIDTH, MASTER_MTF_INTERVALS } from './master-trade-presentation'
import './master-trade-analysis-v2.css'
import './live-modern.css'
import './live-terminal.css'
import './live-mobile.css'
import './positions-mobile.css'
import {visibleInterval, clearVisibleInterval} from './visible-interval'
import './master-status-strip.css'
import './frontend/src/master-trade-mt5.css'
import './frontend/src/master-analysis-mt5.css'
import './frontend/src/master-auto-mt5.css'
import MasterTradeReference from './MasterTradeReference'
import {useMasterMarketQuotes} from './useMasterMarketQuotes'
import {useTradingPreferences} from './useTradingPreferences'
import {MarketDataFailure, isNetworkFailure, marketDataFailure, marketDataResponseError} from './master-trade-data-error'
import {parseRequiredMarketQuotes} from './master-market-data'
import ChartAiPanel from './ChartAiPanel'
import {FOLLOW_SYMBOL_EVENT, POSITIONS_REFRESH_EVENT, scrollToPositions, takeStudioSymbol} from './trade-intent'
import {chartSnapshot} from './chart-ai-client'
import {useKaisScreenContext} from './useKaisScreenContext'

type TradeSide = 'LONG' | 'SHORT'
type TradeHistoryRow = {
  id: string
  symbol: string
  side: TradeSide
  entryPrice: number | null
  exitPrice: number | null
  quantity: number | null
  leverage: number | null
  margin: number | null
  stopLoss: number | null
  tp1: number | null
  tp2: number | null
  tp3: number | null
  realizedPnl: number
  pnlPercent: number | null
  fees: number | null
  funding: number | null
  openTime: string
  closeTime: string
  duration: string | null
  closeReason: string | null
  source: string
  analysisScore: number | null
  opportunityScore: number | null
  scanCycle: string | null
  // Yalnız gösterim: sunucudaki işlem kaydından gelir; yoksa null kalır ve ekranda "Kaydedilmedi" yazar.
  orderSubmittedTime?: string | null
  breakevenTime?: string | null
  tp1Done?: boolean
  notional?: number | null
  initialRisk?: number | null
  rMultiple?: number | null
  fundingIncluded?: boolean
}

type MarketRow = { symbol: string; display: string; price: number; change: number; volume: number; status?: string; contractType?: string; quoteAsset?: string; filters?: unknown[] }
type ScannerCandidate = { symbol: string; direction: string; confidence: number; final_decision_score: number; opportunity_score: number; smart_score: number; price?: number; change?: number; volume?: number; display?: string }
type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number }
type Analysis = { direction?: string; confidence?: number; entry?: number; stop_loss?: number; tp1?: number; tp2?: number; tp3?: number; risk_reward?: number; trend?: string; momentum?: string; rsi?: number; macd?: number; adx?: number; atr?: number; support?: number; resistance?: number; radar?: { trap_score?: number; breakout_quality?: number; entry_timing?: string }; volume_ratio?: number; normalized_signal?: string }
type AccountPlan = { symbol?: string; stop_loss?: string; targets?: string[]; margin_usdt?: number; created_at?: string }
type AccountPosition = { symbol: string; position_side?: 'BOTH' | 'LONG' | 'SHORT'; direction?: TradeSide; quantity?: number; entry_price?: number; mark_price?: number; liquidation_price?: number; unrealized_pnl?: number; leverage?: number | null; margin_type?: string | null; stop_loss?: number; tp1?: number; tp2?: number; tp3?: number; age?: string }
type AccountOrder = { symbol?: string; side?: string; type?: string; price?: number; trigger_price?: number; quantity?: number; status?: string; reduce_only?: boolean }
type AccountSnapshot = { wallet_balance?: number; available_balance?: number; margin_balance?: number; unrealized_pnl?: number; positions?: AccountPosition[]; open_orders?: AccountOrder[]; open_algo_orders?: AccountOrder[]; plans?: AccountPlan[]; last_checked?: string | null; connected?: boolean; last_error?: string | null; limits?: { max_open_positions?: number; max_leverage?: number; max_margin_usdt?: number } }
type BackendRiskPreview = { estimated_stop_loss_usdt?: number; stop_distance_pct?: number; notional_usdt?: number; margin_usdt?: number; max_stop_distance_pct?: number; capped?: boolean }
type PerformanceSnapshot = { total_trades: number; wins: number; losses: number; win_rate: number; total_profit: number; total_loss: number; net_profit: number; average_trade: number; best_trade: number; worst_trade: number; profit_factor: number | null; average_win: number | null; average_loss: number | null; losing_streak: number; max_drawdown: number; history_quality: string }
type MasterTradeSnapshot = { symbol: string; timeframe: string; candles: Candle[]; analysis: Analysis | null; mtf: MtfAnalysis[]; mtfError?: string; account: AccountSnapshot | null; currentPrice: number | null; priceUpdatedAt: string | null; marketUpdatedAt: string | null; accountUpdatedAt: string | null; marketError: string; accountError: string }
type AccountSyncState = 'READY' | 'EMPTY' | 'STALE' | 'DISCONNECTED' | 'DATA_UNAVAILABLE'
type TradeHistorySyncState = 'READY' | 'EMPTY' | 'STALE' | 'DISCONNECTED' | 'UNAVAILABLE'
type CloseLifecycleState = 'IDLE' | 'CLOSING' | 'CLOSED' | 'CLOSE_FAILED' | 'HISTORY_SYNC_FAILED' | 'ACCOUNT_SYNC_FAILED' | 'SYNC_FAILED'

// Emir etiketleri: yalnız gösterim (telefonda kullanıcı dostu metin, masaüstünde ham değer). Emir mantığına dokunmaz.
// İşlem detayı yardımcıları (yalnız gösterim). Kayıtta olmayan bilgi uydurulmaz, "Kaydedilmedi" yazılır.
const NOT_RECORDED = 'Kaydedilmedi'
const TRADE_CLOSE_REASON_TEXT: Record<string, string> = {
  MANUAL: 'Manuel kapatıldı', STOP: 'Stop çalıştı', TP1: 'TP1 hedefi', TP2: 'TP2 hedefi', TP3: 'TP3 hedefi',
  EMERGENCY: 'Acil kapatma', SMART_EXIT: 'Akıllı Güven Puanı Çıkışı', SMART_STOP: 'Akıllı Kâr Koruma Stopu', FILL_RISK: 'Dolum riski aşıldı', UNKNOWN: 'Bilinmiyor',
}
const tradeCloseReasonText = (reason: string | null | undefined) => (reason && TRADE_CLOSE_REASON_TEXT[reason]) || reason || NOT_RECORDED
const journalNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null }
  return null
}
const journalText = (value: unknown): string | null => typeof value === 'string' && value.trim() !== '' ? value : null
const validTime = (value: string | null | undefined) => { if (!value) return null; const time = new Date(value).getTime(); return Number.isFinite(time) ? time : null }
const fmtTradeTime = (value: string | null | undefined) => {
  const time = validTime(value)
  return time === null ? NOT_RECORDED : new Date(time).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
const tradeDuration = (openTime: string | null | undefined, closeTime: string | null | undefined): string | null => {
  const start = validTime(openTime), end = validTime(closeTime)
  if (start === null || end === null || end < start) return null
  const minutes = Math.floor((end - start) / 60000)
  if (minutes < 1) return '1 dk altı'
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), rest = minutes % 60
  return [days ? `${days} g` : '', hours ? `${hours} sa` : '', rest ? `${rest} dk` : ''].filter(Boolean).join(' ')
}
const orRecorded = (value: number | null | undefined, format: (value: number) => string) => value === null || value === undefined || !Number.isFinite(value) ? NOT_RECORDED : format(value)
const orderSideLabel = (side: unknown) => side === 'BUY' || side === 'LONG' ? 'Alış' : side === 'SELL' || side === 'SHORT' ? 'Satış' : String(side || '--')
const ORDER_TYPE_LABELS: Record<string, string> = {TAKE_PROFIT_MARKET: 'Kâr al', TAKE_PROFIT: 'Kâr al', STOP_MARKET: 'Zarar durdur', STOP: 'Zarar durdur', MARKET: 'Piyasa', LIMIT: 'Limit'}
const orderTypeLabel = (type: unknown) => ORDER_TYPE_LABELS[String(type || '').toUpperCase()] ?? String(type || '--')

const fmtNum = (value: number | null | undefined, decimals = 2) =>
  value === undefined || value === null ? '—' : value.toLocaleString('tr-TR', { maximumFractionDigits: decimals, minimumFractionDigits: decimals })

const fmtCompact = (value: number | null | undefined) =>
  value === undefined || value === null ? '—' : value.toLocaleString('tr-TR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })

const usdtText = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `${fmtCompact(value)} USDT`
const pctText = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `%${value.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`

const fmtPnl = (value: number | null | undefined) =>
  value === undefined || value === null || !Number.isFinite(value) ? '—' : value.toLocaleString('tr-TR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })

const signedUsdt = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${fmtPnl(value)} USDT`
const signedPct = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `${value < 0 ? '-' : value > 0 ? '+' : ''}%${Math.abs(value).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const fmtDecisionNumber = (value: number | null | undefined, decimals = 0) =>
  value === null || value === undefined || !Number.isFinite(value) ? '--' : value.toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: decimals })

const fmtMarketPrice = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--'
  const decimals = Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 4 : 6
  return value.toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: decimals })
}

const fmtSigned = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--'
  return `${value >= 0 ? '+' : ''}${analysisValue(value)}`
}

const fmtSignalAge = (seconds: number | null) => {
  if (seconds === null) return '--'
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

const MTF_INTERVALS = MASTER_MTF_INTERVALS
const MASTER_TRADE_TABS = [
  {id: 'analiz', label: 'Analiz', icon: BarChart3},
  {id: 'canli', label: 'Canlı İşlem', icon: Activity},
  {id: 'pozisyonlar', label: 'Pozisyonlar', icon: Wallet},
  {id: 'baglanti', label: 'Bağlantı', icon: Cable},
] as const
type MasterTradeTab = typeof MASTER_TRADE_TABS[number]['id']
const subscribeTab = (notify: () => void) => {
  window.addEventListener('popstate', notify)
  return () => window.removeEventListener('popstate', notify)
}
const readTab = (): MasterTradeTab => {
  const requested = new URLSearchParams(window.location.search).get('tab')
  return MASTER_TRADE_TABS.find(tab => tab.id === requested)?.id ?? 'analiz'
}
const subscribePresentation = (notify: () => void) => {
  const media = window.matchMedia(`(min-width: ${MASTER_LAYOUT_DESKTOP_WIDTH}px)`)
  media.addEventListener('change', notify)
  window.addEventListener('popstate', notify)
  return () => {
    media.removeEventListener('change', notify)
    window.removeEventListener('popstate', notify)
  }
}
const readPresentation = () => masterLayoutV2Enabled(window.location.search, window.innerWidth)
// Durum alınamazsa ekranı boşaltmak yerine son bilinen veriyi tutar ama canlı yetkileri kapatır (güvenli taraf); ekran titremez.
const degradeLiveStatus = (current: SharedLiveStatus | null): SharedLiveStatus | null => current
  ? {...current, connected: false, armed: false, real_trading_locked: true, authorization: {...(current.authorization ?? {}), valid: false}, readiness: {...(current.readiness ?? {}), ready: false}} as SharedLiveStatus
  : null
const navigateTab = (tab: MasterTradeTab) => {
  const url = new URL(window.location.href)
  url.searchParams.set('tab', tab)
  window.history.pushState(window.history.state, '', url)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
// embedDemo: Demo İşlem Masası'nın Analiz sekmesinde aynı Analiz ekranı. Yalnız herkese açık piyasa verisi okunur;
// canlı hesap/durum sorguları, canlı risk önizlemesi ve canlı işlem paneli hiç çalışmaz. Pozisyonlar demo hesabından gelir.
export default function MasterTrade({ onBack, assistantSlotRef, embedDemo = false, demoPositions, demoConnected, onDemoTab }: { onBack?: () => void; assistantSlotRef?: RefCallback<HTMLDivElement>; embedDemo?: boolean; demoPositions?: readonly unknown[]; demoConnected?: boolean | null; onDemoTab?: (tab: MasterTradeTab) => void }) {
  const {premium, owner, userId} = useMemberAccess()
  const urlTab = useSyncExternalStore(subscribeTab, readTab, () => 'analiz' as MasterTradeTab)
  const layoutTab: MasterTradeTab = embedDemo ? 'analiz' : urlTab
  const coinbaseVisible = useCoinbaseVisible()
  const [exchange, setExchangeState] = useState<Exchange>(() => { const saved = readExchange(); return COINBASE_FROZEN && saved === 'coinbase' ? 'binance' : saved ?? 'binance' })
  const setExchange = (next: Exchange) => { writeExchange(next); setExchangeState(next) }
  const chooseExchange = (next: Exchange) => { if (next === 'coinbase' && COINBASE_FROZEN) { notifyCoinbaseSoon(); return } setExchange(next) }
  usePriceAlertToasts(exchange)
  const coinbaseOn = !embedDemo && coinbaseVisible && exchange === 'coinbase' && (layoutTab === 'canli' || layoutTab === 'baglanti')
  const goTab = (tab: MasterTradeTab) => { if (embedDemo) onDemoTab?.(tab); else navigateTab(tab) }
  const referenceEnabled = useSyncExternalStore(subscribePresentation, readPresentation, () => false)
  const masterLayoutV2 = referenceEnabled && layoutTab === 'analiz'
  // Canlı İşlem / Pozisyonlar / Bağlantı: sekme menüsü yukarıda sabit; aşağı kaydırınca saklanır, yukarı kaydırınca geri gelir.
  useEffect(() => {
    if (layoutTab === 'analiz') return
    watchUserScroll()
    let last = window.scrollY
    const tabs = () => document.querySelector<HTMLElement>('.masterTradePage .masterTradeTabs')
    const onScroll = (event: Event) => {
      if (event.target !== document) return
      const y = window.scrollY
      const delta = y - last
      if (Math.abs(delta) < 6) return
      if (!userIsScrolling()) { last = y; return }  // sayfa kendi kayarsa (içerik güncellenince) menü oynamasın
      if (userScrollDirection() !== (delta > 0 ? 'down' : 'up')) { last = y; return }  // parmak o yönde kaymıyorsa menü oynamasın
      tabs()?.classList.toggle('navHidden', delta > 0 && y > 120)
      last = y
    }
    document.addEventListener('scroll', onScroll, true)
    return () => { document.removeEventListener('scroll', onScroll, true); tabs()?.classList.remove('navHidden') }
  }, [layoutTab])
  const marketFeed = useMasterMarketQuotes(referenceEnabled)
  const tradingDefaults = useTradingPreferences()
  const defaultsApplied = useRef(false)
  const decisionColumn = useRef<HTMLElement>(null)
  const shortcutPending = useRef(false)
  const reactionArea = useRef<HTMLElement>(null)
  useKaisWorkspaceReaction(layoutTab, reactionArea)
  const [history, setHistory] = useState<TradeHistoryRow[]>([])
  const [perfAdvOpen, setPerfAdvOpen] = useState(false)
  const [historySyncState, setHistorySyncState] = useState<TradeHistorySyncState>('READY')
  const [accountSyncState, setAccountSyncState] = useState<AccountSyncState>('READY')
  const [performanceSnapshot, setPerformanceSnapshot] = useState<PerformanceSnapshot | null>(null)
  const [dailyPerformance, setDailyPerformance] = useState<PerformanceSnapshot | null>(null)
  const [liveStatus, setLiveStatus] = useState<SharedLiveStatus | null>(null)
  const [liveStatusVerified, setLiveStatusVerified] = useState(false)
  const liveStatusOkAt = useRef(0)
  const [liveStatusError, setLiveStatusError] = useState('')
  const [liveStatusLoading, setLiveStatusLoading] = useState(true)
  useLiveEventNotifications((liveStatus as {events?: unknown} | null)?.events)
  const [liveConnections, setLiveConnections] = useState<SharedConnectionStatus | null>(null)
  const [selectedTrade, setSelectedTrade] = useState<TradeHistoryRow | null>(null)
  // Geçmiş filtresi: Hepsi / Manuel (kaynağı MANUAL olanlar) / Otomatik (geri kalan). Liste 5 satırdan sonra kendi içinde kayar.
  const [historyFilter, setHistoryFilter] = useState<'all' | 'manual' | 'auto'>('all')
  const isManualTrade = (trade: TradeHistoryRow) => /MANUAL|MANUEL/i.test(trade.source)
  const shownHistory = historyFilter === 'all' ? history : history.filter(trade => historyFilter === 'manual' ? isManualTrade(trade) : !isManualTrade(trade))
  const historyWrap = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const wrap = historyWrap.current
    if (!wrap) return
    const apply = () => {
      wrap.style.removeProperty('--hist-max')
      const rows = Array.from(wrap.querySelectorAll<HTMLElement>('tbody tr.historyRow'))
      if (rows.length <= 5) return
      const bottom = rows[4].getBoundingClientRect().bottom - wrap.getBoundingClientRect().top + wrap.scrollTop
      wrap.style.setProperty('--hist-max', `${Math.ceil(bottom)}px`)
    }
    apply()
    window.addEventListener('resize', apply)
    return () => window.removeEventListener('resize', apply)
  }, [shownHistory.length, historyFilter, layoutTab])
  const [markets, setMarkets] = useState<MarketRow[]>([])
  const [scannerCandidates, setScannerCandidates] = useState<ScannerCandidate[]>([])
  const [marketQuery, setMarketQuery] = useState('')
  const [marketLoading, setMarketLoading] = useState(true)
  const [marketError, setMarketError] = useState('')
  const [interval, setInterval] = useState('15m')
  const [snapshot, setSnapshot] = useState<MasterTradeSnapshot | null>(null)
  const [marketRefreshNonce, setMarketRefreshNonce] = useState(0)
  const [accountRefreshNonce, setAccountRefreshNonce] = useState(0)
  const accountRef = useRef<AccountSnapshot | null>(null)
  const historyRef = useRef<TradeHistoryRow[]>([])
  const positionActionInFlight = useRef(false)
  const timelineKeysRef = useRef<string[]>([])
  const [decisionTimeline, setDecisionTimeline] = useState<Array<{ time: string; message: string }>>([])
  const triggerLifecycleRef = useRef<TriggerLifecycle | null>(null)
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [chartHoverIndex, setChartHoverIndex] = useState<number | null>(null)
  const [showChartLevels, setShowChartLevels] = useState(true)
  const [showChartVolume, setShowChartVolume] = useState(true)
  const [draft, setDraft] = useState({ market: 'BTCUSDT', leverage: 2, margin: 10, quantity: 0.08, entry: 61350, stopLoss: 60800, tp1: 61850, tp2: 62400, tp3: 63150 })
  const [backendRiskPreview, setBackendRiskPreview] = useState<BackendRiskPreview | null>(null)
  const [backendRiskPreviewError, setBackendRiskPreviewError] = useState('')
  const [positionAction, setPositionAction] = useState<{ mode: 'DETAILS' | 'CLOSE'; position: AccountPosition } | null>(null)
  const [positionActionBusy, setPositionActionBusy] = useState(false)
  const [positionActionError, setPositionActionError] = useState('')
  const [closeLifecycle, setCloseLifecycle] = useState<{ state: CloseLifecycleState; message: string; detail?: string }>({ state: 'IDLE', message: 'READY' })
  const [lastAccountSyncAt, setLastAccountSyncAt] = useState<string | null>(null)
  const [lastHistorySyncAt, setLastHistorySyncAt] = useState<string | null>(null)
  const [lastSuccessfulRefreshAt, setLastSuccessfulRefreshAt] = useState<string | null>(null)
  const accountRefreshInFlight = useRef<{forceLiveSnapshot: boolean; promise: Promise<boolean>} | null>(null)
  const activeSnapshot = snapshot?.symbol === draft.market && snapshot.timeframe === interval ? snapshot : null
  useKaisScreenContext('master-trade', draft.market ? `Master Trade grafiği: ${draft.market} ${interval}` : null)
  const selectedQuote = referenceEnabled ? marketFeed.rows.find(row => row.symbol === draft.market) : undefined
  const currentPrice = selectedQuote?.price ?? activeSnapshot?.currentPrice ?? null
  const candles = activeSnapshot?.candles ?? []
  const analysis = activeSnapshot?.marketError || dataError ? null : activeSnapshot?.analysis ?? null
  const mtfAnalyses = activeSnapshot?.mtf ?? []
  const account = snapshot?.account ?? accountRef.current

  useEffect(() => {
    if (defaultsApplied.current || !tradingDefaults.preferences) return
    defaultsApplied.current = true
    if (!tradingDefaults.untouched()) return
    const preferences = tradingDefaults.preferences
    if (preferences.timeframe) setInterval(preferences.timeframe)
    const symbol = preferences.symbols?.[0]
    if (symbol) setDraft(current => ({...current, market: symbol, entry: 0, stopLoss: 0, tp1: 0, tp2: 0, tp3: 0}))
    if (!embedDemo && preferences.trading_mode === 'AUTO' && !new URLSearchParams(location.search).has('tab')) navigateTab('canli')
  }, [tradingDefaults.preferences, tradingDefaults.untouched])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setMarketLoading(true)
    let inFlight = false
    const refreshMarkets = async () => {
      if (!active || inFlight) return
      inFlight = true
      try {
        const response = await fetchPublicMarketData(`${API_BASE}/markets?limit=50`, { signal: controller.signal })
        if (!response.ok) throw await marketDataResponseError(response,'markets')
        const items = parseRequiredMarketQuotes(await response.json())
        if (!active) return
        setMarkets(items)
        const selected = items.find(item => item.symbol === draft.market)
        if (selected) setSnapshot(current => current?.symbol === draft.market ? { ...current, currentPrice: selected.price, priceUpdatedAt: new Date().toISOString() } : current)
        setMarketError('')
      } catch (error) {
        if (active && !(error instanceof Error && error.name === 'AbortError')) setMarketError(isNetworkFailure(error) ? 'Bağlantı kesildi · Veriler güncellenemiyor. Bağlantı gelince otomatik yenilenir.' : `Piyasa verisi güncellenemedi · ${marketDataFailure(error).message} Birkaç saniye içinde yeniden denenecek.`)
      } finally {
        inFlight = false
        if (active) setMarketLoading(false)
      }
    }
    void refreshMarkets()
    const timer = visibleInterval(() => void refreshMarkets(), 15000)
    return () => { active = false; controller.abort(); clearVisibleInterval(timer) }
  }, [draft.market])

  useEffect(() => {
    if (layoutTab !== 'analiz') return
    const controller = new AbortController()
    let active = true
    let inFlight = false
    setScannerCandidates([])
    const refreshScanner = async () => {
      if (!active || inFlight) return
      inFlight = true
      try {
        const response = await fetchPublicMarketData(`${API_BASE}/analysis-universe?interval=${interval}&limit=40`, { signal: controller.signal }, 15000)
        if (!response.ok) throw new Error('Scanner data unavailable')
        const payload = await response.json() as { results?: ScannerCandidate[] }
        if (active) setScannerCandidates(Array.isArray(payload.results) ? payload.results : [])
      } catch (error) {
        if (active && !(error instanceof Error && error.name === 'AbortError')) {
          setScannerCandidates([])
          setMarketError(current => current || 'Piyasa analizi gecikiyor · Şimdilik ham piyasa verisi gösteriliyor.')
        }
      } finally {
        inFlight = false
      }
    }
    void refreshScanner()
    const timer = visibleInterval(() => void refreshScanner(), 60000)
    return () => { active = false; controller.abort(); clearVisibleInterval(timer) }
  }, [interval, layoutTab])

  useEffect(() => {
    const controller = new AbortController()
    let firstLoad = true
    let active = true
    setSnapshot(current => current?.symbol === draft.market && current.timeframe === interval && !current.marketError ? current : null)
    setDataError('')
    let inFlight = false
    // Tek bir yavaş/başarısız istekte uyarı gösterilmez: 8 sn sonra bir kez daha denenir; uyarı yalnızca art arda ikinci başarısızlıkta çıkar.
    let failures = 0
    let retryTimer = 0
    const refresh = async () => {
      if (inFlight) return
      inFlight = true
      window.clearTimeout(retryTimer)
      let retrying = false
      if (firstLoad) setDataLoading(true)
      try {
        const [candleResponse, analysisResponse, nextMtf] = await Promise.all([
          fetchPublicMarketData(`${API_BASE}/klines/${draft.market}?interval=${interval}&limit=160`, { signal: controller.signal }, 20000),
          fetchPublicMarketData(`${API_BASE}/analysis/${draft.market}?interval=${interval}`, { signal: controller.signal }, 20000),
          fetchMtfAnalyses(draft.market, controller.signal),
        ])
        if (!candleResponse.ok) throw await marketDataResponseError(candleResponse)
        if (!analysisResponse.ok) throw await marketDataResponseError(analysisResponse)
        const nextCandles = await candleResponse.json() as Candle[]
        const nextAnalysis = await analysisResponse.json() as Analysis
        if (!active) return
        if (!Array.isArray(nextCandles) || !nextCandles.length || !nextCandles.every(candle => candle && [candle.time, candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite))) throw new MarketDataFailure('backend', 'Bu sembol için yeterli veri yok (backend geçerli mum verisi döndürmedi).')
        if (!nextAnalysis || typeof nextAnalysis.direction !== 'string' || !Number.isFinite(nextAnalysis.confidence)) throw new MarketDataFailure('backend', 'Bu sembol için yeterli veri yok (backend geçerli analiz verisi döndürmedi).')
        setSnapshot({ symbol: draft.market, timeframe: interval, candles: nextCandles, analysis: nextAnalysis, mtf: nextMtf.analyses, mtfError: nextMtf.error, account: accountRef.current, currentPrice: nextCandles[nextCandles.length - 1]?.close ?? null, priceUpdatedAt: new Date().toISOString(), marketUpdatedAt: new Date().toISOString(), accountUpdatedAt: null, marketError: '', accountError: '' })
        setDataError('')
        failures = 0
      } catch (error) {
        if (active && !controller.signal.aborted) {
          failures += 1
          if (failures === 1) {
            retrying = true
            retryTimer = window.setTimeout(() => void refresh(), 8000)
          } else {
            const failure = marketDataFailure(error)
            setDataError(failure.message)
            setSnapshot(current => current ? {...current, marketError: failure.message} : current)
          }
        }
      } finally {
        inFlight = false
        if (!retrying) {
          firstLoad = false
          if (active) setDataLoading(false)
        }
      }
    }
    void refresh()
    const timer = visibleInterval(() => void refresh(), 30000)
    return () => { active = false; controller.abort(); clearVisibleInterval(timer); window.clearTimeout(retryTimer) }
  }, [draft.market, interval, marketRefreshNonce])

  const refreshAccountData = (forceLiveSnapshot = false): Promise<boolean> => {
    const pending = accountRefreshInFlight.current
    if (pending) {
      if (pending.forceLiveSnapshot === forceLiveSnapshot) return pending.promise
      return pending.promise.then(
        () => refreshAccountData(forceLiveSnapshot),
        () => refreshAccountData(forceLiveSnapshot),
      )
    }
    const promise = (async () => {
      let connectionVerified = false
      setLiveStatusLoading(true)
      try {
        const [accountResponse, connectionResponse] = await readLiveStatusResponses(connections => {
          connectionVerified = true
          setLiveConnections(connections)
        }, forceLiveSnapshot)
        const nextConnections = connectionResponse.ok ? await connectionResponse.json() as SharedConnectionStatus : null
        setLiveConnections(nextConnections)
        connectionVerified = connectionResponse.ok

        if (accountResponse.status === 412) {
          setLiveStatusVerified(false)
          setLiveStatusError('Canlı hesap yapılandırılmamış; bağlantıyı kontrol edin.')
          setLiveStatus(null)
          accountRef.current = null
          setSnapshot(current => current ? {...current, account:null} : current)
          setAccountSyncState('DATA_UNAVAILABLE')
          setHistorySyncState('UNAVAILABLE')
          setSnapshot(current => current ? { ...current, accountError: 'LIVE ACCOUNT NOT CONFIGURED' } : current)
          setLastAccountSyncAt(null)
          setLastHistorySyncAt(null)
          return false
        }

        const accountPayload = await accountResponse.json().catch(() => null) as (SharedLiveStatus & {
          account?:AccountSnapshot; plans?:AccountPlan[]; detail?:unknown;
          journal?:Array<Record<string,unknown>>; performance?:PerformanceSnapshot; daily_performance?:PerformanceSnapshot;
        }) | null
        const credentialMatch = Boolean(accountPayload && liveCredentialStatusMatches(accountPayload, nextConnections))
        if (!accountResponse.ok || !accountPayload || !credentialMatch) {
          setLiveStatusVerified(false)
          if ([401, 403].includes(accountResponse.status) || !credentialMatch) setLiveStatus(null)
          accountRef.current = null
          setSnapshot(current => current ? {...current, account:null} : current)
          const detail = accountResponse.ok && !credentialMatch
            ? 'LIVE durumu ile kayıtlı Binance anahtarı uyuşmuyor; yeni girişler kapalı.'
            : accountPayload && typeof accountPayload.detail === 'string'
            ? accountPayload.detail
            : `Canlı hesap durumu alınamadı (HTTP ${accountResponse.status}).`
          setLiveStatusError(detail)
          setAccountSyncState('DISCONNECTED')
          setSnapshot(current => current ? { ...current, accountError: detail } : current)
          setHistorySyncState('UNAVAILABLE')
          setLastAccountSyncAt(null)
          return false
        }
        setLiveStatus(accountPayload as SharedLiveStatus)
        if (connectionResponse.ok) liveStatusOkAt.current = Date.now()
        setLiveStatusVerified(connectionResponse.ok)
        setLiveStatusError(connectionResponse.ok ? '' : 'Canlı hesap bağlantısının güncel durumu doğrulanamadı.')

        const nextPositions = Array.isArray(accountPayload.account?.positions) ? accountPayload.account.positions : []
        const liveAccount = accountPayload.account ? { ...accountPayload.account, plans: accountPayload.plans } : null
        accountRef.current = liveAccount
        setAccountSyncState(nextPositions.length === 0 ? 'EMPTY' : 'READY')
        setLastAccountSyncAt(new Date().toISOString())
        setLastSuccessfulRefreshAt(new Date().toISOString())
        setSnapshot(current => current ? { ...current, account: liveAccount, accountUpdatedAt: new Date().toISOString(), accountError: '' } : current)

        if (Array.isArray(accountPayload.journal)) {
          const rows = accountPayload.journal.filter(item => item.verified_realized === true && typeof item.realized_pnl === 'number' && Number.isFinite(item.realized_pnl)).map((item, index) => {
            const direction = String(item.direction || item.side || '').toUpperCase()
            const targets = Array.isArray(item.targets) ? item.targets.map(journalNumber) : []
            const realizedPnl = Number(item.realized_pnl)
            const margin = journalNumber(item.margin_usdt)
            const openTime = journalText(item.opened_at)
            const closeTime = String(item.created_at || '')
            return {
              id: String(item.id || `journal-${index}`), symbol: String(item.symbol || '--'), side: direction === 'BUY' || direction === 'LONG' ? 'LONG' : 'SHORT',
              entryPrice: journalNumber(item.planned_entry_price), exitPrice: journalNumber(item.price), quantity: journalNumber(item.quantity),
              leverage: journalNumber(item.leverage), margin, stopLoss: journalNumber(item.stop_loss),
              tp1: targets[0] ?? null, tp2: targets[1] ?? null, tp3: targets[2] ?? null, realizedPnl,
              // ROI: net kâr/zarar ÷ marjin. Marjin kaydı yoksa hesaplanmaz.
              pnlPercent: margin !== null && margin > 0 ? (realizedPnl / margin) * 100 : null,
              fees: journalNumber(item.commission_usdt), funding: null, openTime: openTime ?? '', closeTime, duration: tradeDuration(openTime, closeTime),
              closeReason: typeof item.reason === 'string' ? item.reason : null, source: String(item.source || 'BINANCE LIVE'), analysisScore: null, opportunityScore: null, scanCycle: null,
              orderSubmittedTime: journalText(item.order_submitted_at), breakevenTime: journalText(item.breakeven_at), tp1Done: item.tp1_done === true,
              notional: journalNumber(item.notional_usdt), initialRisk: journalNumber(item.initial_risk_usdt), rMultiple: journalNumber(item.r_multiple),
              fundingIncluded: item.funding_included === true,
            } satisfies TradeHistoryRow
          })
          historyRef.current = rows
          setHistory(rows)
          setHistorySyncState(rows.length === 0 ? 'EMPTY' : 'READY')
          setLastHistorySyncAt(rows.length ? new Date().toISOString() : null)
        } else {
          historyRef.current = []
          setHistory([])
          setHistorySyncState('UNAVAILABLE')
          setLastHistorySyncAt(null)
        }

        setPerformanceSnapshot(accountPayload.performance ?? null)
        setDailyPerformance(accountPayload.daily_performance ?? null)
        return connectionResponse.ok
      } catch (error) {
        // Tek seferlik kısa kopma ekranı "bağlantı koptu"ya çevirmesin: son başarılı okumadan 45 sn geçmediyse mevcut durum korunur.
        // Emirde sunucu tüm kapıları ve hesabı yeniden doğrular; bu yalnızca ekranın titremesini önler.
        if (Date.now() - liveStatusOkAt.current < 45000) throw error
        setLiveStatusVerified(false)
        setLiveStatusError(error instanceof Error ? error.message : 'Canlı durum servisine ulaşılamadı.')
        if (!connectionVerified) setLiveConnections(null)
        accountRef.current = null
        setAccountSyncState('DISCONNECTED')
        setHistorySyncState('UNAVAILABLE')
        setSnapshot(current => current ? {...current, account:null, accountError:error instanceof Error ? error.message : 'ACCOUNT DISCONNECTED'} : current)
        throw error
      } finally {
        setLiveStatusLoading(false)
      }
    })()
    accountRefreshInFlight.current = {forceLiveSnapshot, promise}
    const clear = () => {
      if (accountRefreshInFlight.current?.promise === promise) accountRefreshInFlight.current = null
    }
    void promise.then(clear, clear)
    return promise
  }

  // Stüdyodaki hızlı AL/SAT/kapat işlemleri sonrası hesap (canlı pozisyonlar) hemen yenilenir. Demo'da liste Demo ekranından gelir.
  const refreshAccountRef = useRef(refreshAccountData)
  refreshAccountRef.current = refreshAccountData
  useEffect(() => {
    if (embedDemo) return
    const onRefresh = () => { void refreshAccountRef.current(true).catch(() => undefined) }
    window.addEventListener(POSITIONS_REFRESH_EVENT, onRefresh)
    return () => window.removeEventListener(POSITIONS_REFRESH_EVENT, onRefresh)
  }, [embedDemo])
  useEffect(() => {
    if (embedDemo) return
    const controller = new AbortController()
    const refreshAccount = async () => {
      try {
        const ok = await refreshAccountData()
        if (!ok && !(accountRef.current?.last_error)) {
          setSnapshot(current => current ? { ...current, accountError: 'ACCOUNT DISCONNECTED' } : current)
        }
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') {
          setAccountSyncState('DISCONNECTED')
          setHistorySyncState('UNAVAILABLE')
          setSnapshot(current => current ? { ...current, accountError: 'ACCOUNT DISCONNECTED' } : current)
        }
      }
    }
    void refreshAccount()
    const timer = visibleInterval(() => void refreshAccount(), 15000)
    return () => { controller.abort(); clearVisibleInterval(timer) }
  }, [accountRefreshNonce])

  useEffect(() => {
    if (!premium || embedDemo) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      if (!(draft.entry > 0) || !(draft.stopLoss > 0) || !(draft.margin >= 5) || !(draft.leverage >= 1)) {
        setBackendRiskPreview(null)
        return
      }
      try {
        const response = await fetchWithTimeout(`${API_BASE}/v25/risk/preview`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({entry: draft.entry, stop_loss: draft.stopLoss, margin_usdt: draft.margin, leverage: draft.leverage, atr: analysis?.atr}),
          signal: controller.signal,
        })
        const payload = await response.json().catch(() => ({})) as BackendRiskPreview & {detail?: string}
        if (!response.ok) throw new Error(payload.detail || 'Backend risk preview unavailable')
        setBackendRiskPreview(payload)
        setBackendRiskPreviewError('')
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          setBackendRiskPreview(null)
          setBackendRiskPreviewError(error instanceof Error ? error.message : 'Backend risk preview unavailable')
        }
      }
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [premium, analysis?.atr, draft.entry, draft.stopLoss, draft.margin, draft.leverage])

  const riskPreview = useMemo(() => ({
    riskUsd: backendRiskPreview?.estimated_stop_loss_usdt ?? null,
    riskPercent: backendRiskPreview?.stop_distance_pct ?? 0,
    error: backendRiskPreviewError,
  }), [backendRiskPreview, backendRiskPreviewError])

  const tradeDecision = useMemo<TradeDecision>(() => buildTradeDecision(analysis, candles, mtfAnalyses), [analysis, candles, mtfAnalyses])
  const triggerMonitor = useMemo<TriggerMonitor>(() => buildTriggerMonitor(tradeDecision, analysis, candles, triggerLifecycleRef.current, currentPrice ?? candles[candles.length - 1]?.close), [tradeDecision, analysis, candles, currentPrice])

  useEffect(() => {
    triggerLifecycleRef.current = triggerMonitor.lifecycle
  }, [triggerMonitor.lifecycle])

  useEffect(() => {
    setDecisionTimeline([])
    timelineKeysRef.current = []
  }, [draft.market, interval])

  useEffect(() => {
    if (!snapshot?.marketUpdatedAt || !snapshot.analysis) return
    const key = `${snapshot.symbol}|${snapshot.timeframe}|${tradeDecision.direction}|${triggerMonitor.lifecycle}|${triggerMonitor.remainingConditions}`
    if (timelineKeysRef.current.includes(key)) return
    timelineKeysRef.current = [...timelineKeysRef.current.slice(-11), key]
    const message = triggerMonitor.lifecycle === 'CONFIRMED'
      ? `${tradeDecision.direction} trigger confirmed · no order sent`
      : `${tradeDecision.direction} bias · ${triggerMonitor.lifecycle.toLowerCase()} · ${triggerMonitor.remainingConditions ?? '--'} conditions remaining`
    setDecisionTimeline(current => [{ time: snapshot.marketUpdatedAt as string, message }, ...current].slice(0, 12))
  }, [snapshot?.marketUpdatedAt, snapshot?.symbol, snapshot?.timeframe, tradeDecision.direction, triggerMonitor.lifecycle, triggerMonitor.remainingConditions])

  const submitPositionAction = async () => {
    if (!positionAction || positionAction.mode === 'DETAILS' || positionActionInFlight.current) return
    // Yalnız tam kapatma: sunucuda kısmi kapatma yok. Eski gizli "azalt" ekranı tüm pozisyonu kapatırdı, kaldırıldı.
    if (!((positionAction.position.quantity || 0) > 0)) {
      setPositionActionError('Pozisyon miktarı okunamadı; kapatma gönderilmedi.')
      return
    }

    const targetSymbol = positionAction.position.symbol
    const closeStartedAt = new Date().toISOString()
    positionActionInFlight.current = true
    setPositionActionBusy(true)
    setPositionActionError('')
    setCloseLifecycle({ state: 'CLOSING', message: 'CLOSING POSITION...' })

    try {
      const token = userSessionToken()
      const headers = new Headers({ 'Content-Type': 'application/json' })
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const symbolPlans = (accountRef.current?.plans ?? []).filter(plan => plan.symbol === targetSymbol) as (AccountPlan & { id?: string; direction?: string; status?: string })[]
      const livePlan = symbolPlans.find(plan => plan.direction === positionAction.position.direction && !['KAPANDI', 'İPTAL'].includes(String(plan.status || ''))) ?? symbolPlans[0]
      if (!livePlan?.id) throw new Error('LIVE tracked plan is unavailable for this position.')
      const response = await fetchWithTimeout(`${API_BASE}/v25/position/close`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ plan_id: livePlan?.id, confirmation: 'CANLI POZİSYONU KAPAT' }),
      })
      const payload = await response.json().catch(() => null) as { detail?: unknown; message?: string } | null
      if (!response.ok) {
        const detail = typeof payload?.detail === 'string' ? payload.detail : payload?.message
        throw new Error(detail || `Pozisyon işlemi başarısız (HTTP ${response.status}).`)
      }

      const refreshed = await refreshAccountData()
      const refreshedAccount = accountRef.current
      const positionsAfterClose = Array.isArray(refreshedAccount?.positions) ? refreshedAccount.positions : []
      const positionStillOpen = positionsAfterClose.some(item => item.symbol === targetSymbol && Number(item.quantity || 0) > 0)
      const closedTrade = historyRef.current.find(row => row.id === livePlan?.id && row.symbol === targetSymbol && new Date(row.closeTime).getTime() >= new Date(closeStartedAt).getTime())
      const historyHasClose = Boolean(closedTrade)
      const pnlValue = closedTrade?.realizedPnl ?? null

      if (!refreshed || !positionStillOpen && !historyHasClose) {
        setCloseLifecycle({ state: 'SYNC_FAILED', message: 'POSITION CLOSED · HISTORY SYNC FAILED', detail: 'Backend acknowledged the close request, but position and history verification did not complete.' })
        setPositionActionError('POSITION CLOSED · HISTORY SYNC FAILED')
        setPositionAction(null)
        setAccountRefreshNonce(value => value + 1)
        return
      }

      if (positionStillOpen) {
        setCloseLifecycle({ state: 'CLOSE_FAILED', message: 'POSITION STILL OPEN', detail: 'Backend did not remove the active position after the close request.' })
        setPositionActionError('POSITION STILL OPEN - close request did not remove the position from backend state.')
        setPositionAction(null)
        setAccountRefreshNonce(value => value + 1)
        return
      }

      if (!historyHasClose) {
        setCloseLifecycle({ state: 'HISTORY_SYNC_FAILED', message: 'POSITION CLOSED · HISTORY SYNC FAILED', detail: 'Close was accepted by the backend, but trade history refresh did not confirm the closed record.' })
        setPositionActionError('POSITION CLOSED · HISTORY SYNC FAILED')
        setPositionAction(null)
        setAccountRefreshNonce(value => value + 1)
        return
      }

      const acknowledgedPnl = pnlValue === null ? 'PnL unavailable' : `${pnlValue >= 0 ? '+' : ''}$${pnlValue.toFixed(2)}`
      setCloseLifecycle({ state: 'CLOSED', message: `POSITION CLOSED · ${pnlValue === null ? 'PNL UNAVAILABLE' : `PNL ${acknowledgedPnl}`}`, detail: 'Backend close accepted and state checks passed.' })
      setPositionAction(null)
      setAccountRefreshNonce(value => value + 1)
    } catch (error) {
      setCloseLifecycle({ state: 'CLOSE_FAILED', message: 'CLOSE FAILED', detail: error instanceof Error ? error.message : 'Position close failed.' })
      setPositionActionError(error instanceof Error ? error.message : 'Pozisyon işlemi başarısız.')
    } finally {
      positionActionInFlight.current = false
      setPositionActionBusy(false)
    }
  }

  const watchlistCandidates: ScannerCandidate[] = scannerCandidates.length ? scannerCandidates : markets.map(market => ({
    symbol: market.symbol,
    display: market.display,
    price: market.price,
    change: market.change,
    volume: market.volume,
    direction: 'WATCH',
    confidence: 0,
    final_decision_score: 0,
    opportunity_score: 0,
    smart_score: 0,
  }))
  const rankedWatchlistMarkets = watchlistCandidates
    .map(candidate => {
      const market = markets.find(item => item.symbol === candidate.symbol)
      return {
        symbol: candidate.symbol,
        display: candidate.display || market?.display || candidate.symbol.replace(/USDT$/, '/USDT'),
        price: candidate.price ?? market?.price ?? 0,
        change: candidate.change ?? market?.change ?? 0,
        volume: candidate.volume ?? market?.volume ?? 0,
        direction: candidate.direction,
        confidence: candidate.confidence,
        finalDecisionScore: candidate.final_decision_score,
        smartScore: candidate.smart_score,
      }
    })
    .sort((left, right) => right.finalDecisionScore - left.finalDecisionScore || right.confidence - left.confidence || right.smartScore - left.smartScore)
  const normalizedMarketQuery = marketQuery.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const filteredMarkets = rankedWatchlistMarkets.filter(market => {
    if (!normalizedMarketQuery) return true
    const display = market.display.toUpperCase().replace(/[^A-Z0-9]/g, '')
    return market.symbol.includes(normalizedMarketQuery) || display.includes(normalizedMarketQuery) || market.symbol.replace(/USDT$/, '').includes(normalizedMarketQuery)
  })
  const selectedMarket = selectedQuote ?? markets.find(market => market.symbol === draft.market)
  const selectedChange = selectedMarket?.change ?? null
  const latestCandle = candles[candles.length - 1]
  const chartCandles = candles.slice(-80)
  const chartValues = chartCandles.map(candle => candle.close)
  const chartMin = chartValues.length ? Math.min(...chartValues) : 0
  const chartMax = chartValues.length ? Math.max(...chartValues) : 1
  const chartRange = Math.max(chartMax - chartMin, chartMax * 0.001, 1)
  const chartHigh = chartCandles.length ? Math.max(...chartCandles.map(candle => candle.high), analysis?.resistance || 0, analysis?.tp3 || 0, analysis?.entry || 0) : 1
  const chartLow = chartCandles.length ? Math.min(...chartCandles.map(candle => candle.low), analysis?.support || Number.POSITIVE_INFINITY, analysis?.stop_loss || Number.POSITIVE_INFINITY) : 0
  const chartValueRange = Math.max(chartHigh - chartLow, chartHigh * 0.001, 1)
  const chartX = (index: number) => chartCandles.length > 1 ? 760 * index / (chartCandles.length - 1) : 380
  const chartY = (value: number) => 232 - ((value - chartLow) / chartValueRange) * 190
  const volumeMax = chartCandles.length ? Math.max(...chartCandles.map(candle => candle.volume), 1) : 1
  const levelLines = [
    { label: 'ENTRY', value: analysis?.entry, tone: 'entry' },
    { label: 'SL', value: analysis?.stop_loss, tone: 'stop' },
    { label: 'TP1', value: analysis?.tp1, tone: 'tp' },
    { label: 'TP2', value: analysis?.tp2, tone: 'tp' },
    { label: 'TP3', value: analysis?.tp3, tone: 'tp' },
    { label: 'SUPPORT', value: analysis?.support, tone: 'support' },
    { label: 'RESISTANCE', value: analysis?.resistance, tone: 'resistance' },
    { label: 'TRIGGER', value: triggerMonitor.triggerPrice ?? undefined, tone: 'trigger' },
  ].filter((line): line is { label: string; value: number; tone: string } => typeof line.value === 'number' && Number.isFinite(line.value))
  const positionedLevelLines = [...levelLines].sort((left, right) => chartY(left.value) - chartY(right.value)).reduce<Array<{ label: string; value: number; tone: string; labelY: number }>>((rows, line) => {
    const rawY = chartY(line.value)
    const labelY = rows.length ? Math.max(rawY, rows[rows.length - 1].labelY + 15) : rawY
    rows.push({ ...line, labelY: Math.min(250, labelY) })
    return rows
  }, [])
  const hoveredCandle = chartHoverIndex === null ? null : chartCandles[chartHoverIndex]
  const selectMarket = (symbol: string) => {
    setDraft(current => ({ ...current, market: symbol, entry: 0, stopLoss: 0, tp1: 0, tp2: 0, tp3: 0 }))
    setMarketQuery('')
  }

  const performanceTrend: number[] = []
  const openPositions = embedDemo ? (demoPositions ?? []) as AccountPosition[] : account?.positions ?? []
  // Emir sonrası "Grafikte canlı takip et" / "Pozisyonlarıma git" (Manuel işlem panelinden).
  const selectMarketRef = useRef(selectMarket)
  selectMarketRef.current = selectMarket
  useEffect(() => {
    const onFollow = (event: Event) => {
      const detail = (event as CustomEvent<{symbol?: string | null; tab?: MasterTradeTab; focus?: string | null}>).detail || {}
      if (detail.symbol) selectMarketRef.current(detail.symbol)
      if (embedDemo) return
      navigateTab(detail.tab === 'canli' ? 'canli' : detail.tab === 'pozisyonlar' ? 'pozisyonlar' : 'analiz')
      // Pozisyonlara giderken en üste değil, açık pozisyonun olduğu yere kaydır.
      if (detail.tab === 'canli' || detail.tab === 'pozisyonlar') scrollToPositions(detail.focus)
      else window.scrollTo({top: 0})
    }
    window.addEventListener(FOLLOW_SYMBOL_EVENT, onFollow)
    // Analist'ten "Analiz Stüdyosu" ile gelindiyse o coin seçilir (stüdyoyu Reference bileşeni açar).
    const fromElsewhere = takeStudioSymbol()
    if (fromElsewhere && !embedDemo) { selectMarketRef.current(fromElsewhere); navigateTab('analiz') }
    return () => window.removeEventListener(FOLLOW_SYMBOL_EVENT, onFollow)
  }, [])
  const protectionOrders = [...(account?.open_orders ?? []), ...(account?.open_algo_orders ?? [])]
  const protectionLevel = (order: AccountOrder) => {
    const value = order.trigger_price ?? order.price
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }
  const liveProtectionLevels = (position: AccountPosition) => {
    const expectedSide = position.direction === 'LONG' ? 'SELL' : 'BUY'
    const symbolOrders = protectionOrders.filter(order => order.symbol === position.symbol && String(order.side || '').toUpperCase() === expectedSide)
    const stopOrder = symbolOrders.find(order => String(order.type || '').toUpperCase() === 'STOP_MARKET')
    const targetOrders = symbolOrders
      .filter(order => String(order.type || '').toUpperCase() === 'TAKE_PROFIT_MARKET')
      .map(order => ({ order, level: protectionLevel(order) }))
      .filter((item): item is { order: AccountOrder; level: number } => item.level !== undefined)
      .sort((left, right) => position.direction === 'LONG' ? left.level - right.level : right.level - left.level)
    return { stopLoss: protectionLevel(stopOrder || {}), targets: targetOrders.map(item => item.level) }
  }
  const positionWithProtection = (position: AccountPosition): AccountPosition => {
    const plan = account?.plans?.find(item => item.symbol === position.symbol)
    const liveLevels = liveProtectionLevels(position)
    return {
      ...position,
      stop_loss: position.stop_loss ?? (plan?.stop_loss ? Number(plan.stop_loss) : undefined) ?? liveLevels.stopLoss,
      tp1: position.tp1 ?? (plan?.targets?.[0] ? Number(plan.targets[0]) : undefined) ?? liveLevels.targets[0],
      tp2: position.tp2 ?? (plan?.targets?.[1] ? Number(plan.targets[1]) : undefined) ?? liveLevels.targets[1],
      tp3: position.tp3 ?? (plan?.targets?.[2] ? Number(plan.targets[2]) : undefined) ?? liveLevels.targets[2],
    }
  }
  const openRiskValues = openPositions.map(position => {
    const plan = account?.plans?.find(item => item.symbol === position.symbol)
    const stopLoss = position.stop_loss ?? (plan?.stop_loss ? Number(plan.stop_loss) : undefined)
    return position.entry_price && stopLoss && position.quantity ? Math.abs(position.entry_price - stopLoss) * position.quantity : null
  }).filter((value): value is number => value !== null)
  const openRisk = openRiskValues.length ? openRiskValues.reduce((sum, value) => sum + value, 0) : null
  const usedMargin = account?.wallet_balance !== undefined && account.available_balance !== undefined ? account.wallet_balance - account.available_balance : null
  const latestUpdate = snapshot?.marketUpdatedAt ? new Date(snapshot.marketUpdatedAt).toLocaleTimeString('en-GB') : '--'
  const marketAgeSeconds = snapshot?.marketUpdatedAt ? Math.max(0, (Date.now() - new Date(snapshot.marketUpdatedAt).getTime()) / 1000) : null
  const priceAgeSeconds = snapshot?.priceUpdatedAt ? Math.max(0, (Date.now() - new Date(snapshot.priceUpdatedAt).getTime()) / 1000) : null
  const dataHealth = !snapshot ? 'NO DATA' : snapshot.marketError ? 'ERROR' : priceAgeSeconds !== null && priceAgeSeconds <= 20 ? 'LIVE' : 'STALE'
  const riskMetrics = [
    { label: 'Daily PnL', value: dailyPerformance ? `${dailyPerformance.net_profit >= 0 ? '+' : ''}$${fmtCompact(dailyPerformance.net_profit)}` : '--', tone: 'muted' },
    { label: 'Daily Risk', value: '--', tone: 'muted' },
    { label: 'Limit', value: account?.limits?.max_open_positions === undefined ? '--' : `${account.limits.max_open_positions} positions`, tone: 'muted' },
    { label: 'Open Risk', value: openRisk === null ? '--' : usdtText(openRisk), tone: 'warning' },
    { label: 'Margin Used', value: usedMargin === null ? '--' : usdtText(usedMargin), tone: 'muted' },
    { label: 'Loss Streak', value: dailyPerformance ? String(dailyPerformance.losing_streak) : '--', tone: 'muted' },
  ]
  const masterTradeOffline = !snapshot && !markets.length && !marketLoading
  const autoTrade = autoTradePresentation('LIVE', liveStatus?.live_auto_trade)
  const scoreBreakdown: Array<[string, number]> = tradeDecision.breakdown ? [
    ['Analysis', tradeDecision.breakdown.analysis], ['Liquidity', tradeDecision.breakdown.liquidity],
    ['Volatility', tradeDecision.breakdown.volatility], ['MTF', tradeDecision.breakdown.mtf],
    ['Freshness', tradeDecision.breakdown.freshness], ['Risk/Reward', tradeDecision.breakdown.riskReward],
  ] : []
  const triggerPriceText = (value: number | null | undefined) => masterLayoutV2 ? analysisPrice(value) : value === null || value === undefined ? '--' : `${fmtDecisionNumber(value, 6)}`

  useLayoutEffect(() => {
    if (!masterLayoutV2 || layoutTab !== 'analiz' || !decisionColumn.current) return
    const panel = decisionColumn.current
    const measure = () => panel.style.setProperty('--analysis-panel-top', `${Math.max(124, panel.getBoundingClientRect().top)}px`)
    measure()
    const observer = new ResizeObserver(measure)
    const header = reactionArea.current?.querySelector('.masterTradeSticky')
    if (header) observer.observe(header)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, {passive: true})
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure)
      panel.style.removeProperty('--analysis-panel-top')
    }
  }, [masterLayoutV2, layoutTab])

  useLayoutEffect(() => {
    if (!shortcutPending.current || layoutTab !== 'canli') return
    const target = reactionArea.current?.querySelector<HTMLElement>('#master-trade-auto-trade')
    if (!target) return
    shortcutPending.current = false
    target.scrollIntoView({block: 'center', behavior: 'instant'})
    target.focus({preventScroll: true})
  }, [layoutTab])

  const referenceAnalysis = masterLayoutV2 && layoutTab === 'analiz'
  const chartAiControl = userId && layoutTab === 'analiz' ? <ChartAiPanel key={`${userId}:${owner}`}
    userId={userId} symbol={draft.market} timeframe={interval}
    snapshot={() => chartSnapshot(draft.market, interval, currentPrice, analysis, mtfAnalyses,
      activeSnapshot?.priceUpdatedAt ?? null, activeSnapshot?.marketUpdatedAt ?? null)}
    chart={() => reactionArea.current?.querySelector<SVGSVGElement>(
      referenceAnalysis ? 'svg[data-chart-ai-capture="reference"]' : 'svg[data-chart-ai-capture="legacy"]',
    ) ?? null}/> : null
  const referenceContent = referenceAnalysis ? <MasterTradeReference assistantSlotRef={assistantSlotRef} demo={embedDemo} demoConnected={demoConnected}
      chartAiControl={chartAiControl}
      symbol={draft.market} interval={interval} query={marketQuery} onQuery={setMarketQuery}
      scores={scannerCandidates.map(candidate => ({symbol: candidate.symbol, direction: candidate.direction, score: candidate.final_decision_score, confidence: candidate.confidence}))}
      marketFeed={marketFeed}
      onMarket={selectMarket} onInterval={setInterval} onNavigate={goTab}
      onAutoTrade={() => {shortcutPending.current = !embedDemo; goTab('canli')}}
      onRefresh={() => setMarketRefreshNonce(value => value + 1)} refreshing={dataLoading}
      candles={candles} analysis={analysis} decision={tradeDecision} trigger={triggerMonitor} live={liveStatus}
      price={currentPrice} change={selectedChange} volume={selectedMarket?.volume} analysisUpdatedAt={activeSnapshot?.marketUpdatedAt ?? null}
      levelsVisible={showChartLevels} volumeVisible={showChartVolume} positions={openPositions} accountCheckedAt={account?.last_checked ?? null}
      onLevels={() => setShowChartLevels(value => !value)} onVolume={() => setShowChartVolume(value => !value)}
      timeline={decisionTimeline} dataIssue={dataError} error={dataError || activeSnapshot?.mtfError || marketError}/> : null

  return (
    <MasterTradePresentation restored={masterLayoutV2 && layoutTab === 'analiz'}>
    <PremiumWorkspace>
    <section ref={reactionArea} className="masterTradePresentationHost">
    {tradingDefaults.error && <p className="refError" role="alert">İşlem tercihleri uygulanamadı: {tradingDefaults.error}</p>}
    {referenceContent}
    <section hidden={referenceAnalysis} className={`masterTradePage masterTrade${masterTradeOffline ? ' masterTradeOffline' : ''}${masterLayoutV2 ? ' masterLayoutV2' : ''}`} data-layout-tab={layoutTab}>
      <div className="masterTradeShell">
        {!embedDemo && <header className="masterTradeTerminalHeader">
          <div className="masterTradeTerminalIdentity">
            <span>INSTITUTIONAL EXECUTION DESK</span>
            <strong>MASTER TRADE</strong>
          </div>
          <span className="masterTradeTerminalMode">LIVE OPERATIONS · CONTROLLED</span>
          {assistantSlotRef && !referenceAnalysis && <div className="assistantMasterSlot" ref={assistantSlotRef}/>}
        </header>}
        {!embedDemo && layoutTab !== 'canli' && <div className="terminalStatusStrip" aria-label="Master Trade connection status" hidden={layoutTab !== 'baglanti'}>
          <span className="terminalStatusItem online"><i /> CONNECTED</span>
          <span className="terminalStatusItem"><small>WS</small> --</span>
          <span className="terminalStatusItem"><small>LATENCY</small> --</span>
          <span className="terminalStatusItem"><small>LAST UPDATE</small> {latestUpdate}</span>
          <span className={`terminalStatusItem dataHealth-${dataHealth.toLowerCase().replaceAll(' ', '-')}`}><small>DATA HEALTH</small> {dataHealth}{marketAgeSeconds !== null ? ` · ${Math.floor(marketAgeSeconds)}s ago` : ''}</span>
          <span className="terminalStatusItem online">LIVE ACCOUNT</span>
        </div>}

        <div className="masterTradeSticky">
        <section className={`masterTradeFocusPanel${masterTradeOffline ? ' offline' : ''}`} aria-label="Primary trade decision" hidden={layoutTab !== 'analiz'}>
          <div className="masterTradeFocusIdentity">
            <span className="panelEyebrow">PRIMARY DECISION</span>
            <strong>{draft.market}</strong>
            <span>{interval} · {masterTradeOffline ? 'WAITING FOR MARKET DATA' : 'CONTROLLED EXECUTION'}</span>
          </div>
          <div className="masterTradeFocusPrice">
            <small>MARKET PRICE</small>
            <strong><MasterTradeValue>{currentPrice !== null ? `${fmtMarketPrice(currentPrice)}` : '--'}</MasterTradeValue></strong>
          </div>
          <div className="masterTradeFocusDecision">
            <small>SIGNAL / STATUS</small>
            <strong>{!analysis ? 'Analiz yok' : tradeDecision.status}</strong>
          </div>
          <div className="masterTradeFocusMetric">
            <small>{masterLayoutV2 ? 'Güven' : 'CONFIDENCE'}</small>
            <strong><MasterTradeValue>{tradeDecision.confidenceScore === null ? '--' : `${tradeDecision.confidenceScore}%`}</MasterTradeValue></strong>
          </div>
          <div className="masterTradeFocusMetric">
            <small>RISK / REWARD</small>
            <strong><MasterTradeValue>{tradeDecision.riskReward === null ? '--' : `1 : ${fmtDecisionNumber(tradeDecision.riskReward, 2)}`}</MasterTradeValue></strong>
          </div>
          <div className="masterTradeFocusConnection">
            {masterLayoutV2 ? <span className="masterTradeConnectionBadge" role="status" data-connected={Boolean(liveStatusVerified && liveStatus?.connected)}>
              <i aria-hidden="true"/>{liveStatusVerified && liveStatus?.real_trading_locked === false ? <UnlockKeyhole aria-hidden="true"/> : <LockKeyhole aria-hidden="true"/>}
              {!liveStatusVerified ? liveStatusLoading ? 'DURUM OKUNUYOR' : 'DURUM DOĞRULANAMADI' : liveStatus?.connected ? 'CONNECTED' : 'DISCONNECTED'} · {liveStatusVerified && liveStatus?.real_trading_locked === false ? 'UNLOCKED' : 'LOCKED'}
            </span> : <>
            <span className={liveStatusVerified && liveStatus?.connected ? 'positive' : 'muted'}>{!liveStatusVerified ? liveStatusLoading ? 'DURUM OKUNUYOR' : 'DURUM DOĞRULANAMADI' : liveStatus?.connected ? 'CONNECTED' : 'DISCONNECTED'}</span>
            <strong className={liveStatusVerified && liveStatus?.real_trading_locked === false ? 'positive' : 'warning'}>{liveStatusVerified && liveStatus?.real_trading_locked === false ? <UnlockKeyhole aria-hidden="true"/> : <LockKeyhole aria-hidden="true"/>}{liveStatusVerified && liveStatus?.real_trading_locked === false ? 'UNLOCKED' : 'LOCKED'}</strong>
            </>}
          </div>
          {masterTradeOffline && <p className="masterTradeFocusNotice">Market bağlantısı bekleniyor. İşlem kararı ve canlı metrikler veri gelene kadar pasif tutuluyor.</p>}
        </section>

        {!embedDemo && <nav className="masterTradeTabs" aria-label="Master Trade" role="tablist"><img className="masterTradeBrandLogo" src="/kaistrade-logo-trim.png" alt="KaisTrade" width={896} height={216}/>{MASTER_TRADE_TABS.map(({id,label,icon:Icon}) => <button key={id} type="button" id={`master-tab-${id}`} role="tab" aria-selected={layoutTab === id} aria-controls={`master-panel-${id}`} onClick={() => navigateTab(id)}><Icon aria-hidden="true"/><span>{label}</span></button>)}</nav>}
        </div>

        <div className="masterTradeWorkspace" id="master-panel-analiz" role="tabpanel" aria-labelledby="master-tab-analiz" hidden={layoutTab !== 'analiz'}>
          <div className="masterTradeSafetyBanner" role="status">
            <strong>LIVE TRADING LOCKED</strong>
            <span>LIVE ACCOUNT SNAPSHOT · PERSISTENT HISTORY · RECOVERY CONTROLLED</span>
          </div>
          <aside className="masterTradePanel watchlistPanel">
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">MARKET WATCH</span>
                <h3>Live Markets</h3>
              </div>
              <span className="marketCount">{rankedWatchlistMarkets.length || '--'}</span>
            </div>

            <label className="marketSearch"><span>SEARCH MARKETS</span><input aria-label="Search markets" placeholder="BTC, ETH, SOL..." value={marketQuery} onChange={event => setMarketQuery(event.target.value)} /><button type="button" aria-label="Clear market search" onClick={() => setMarketQuery('')} disabled={!marketQuery}>×</button></label>
            <div className="watchlistList">
              {marketLoading && !watchlistCandidates.length ? <div className="marketEmpty">Loading markets...</div> : filteredMarkets.length === 0 ? marketError ? <div className="marketEmpty error">{marketError}</div> : <div className="marketEmpty"><strong>No markets found</strong><span>Try another symbol or market name.</span></div> : <>
                {marketError && <div className="marketStaleNotice">{marketError}</div>}
                {filteredMarkets.map((item, index) => (
                  <button key={item.symbol} type="button" className={item.symbol === draft.market ? 'watchlistItem active' : 'watchlistItem'} onClick={() => selectMarket(item.symbol)}>
                    <div className="watchlistMeta">
                      <b>#{index + 1} {item.symbol}</b>
                      <span>{scannerCandidates.length ? `FINAL ${fmtDecisionNumber(item.finalDecisionScore)}/100` : 'FINAL DECISION PENDING'}</span>
                    </div>
                    <div className="watchlistStats">
                      <strong>{masterLayoutV2 ? analysisPrice(scannerCandidates.find(candidate => candidate.symbol === item.symbol)?.price ?? markets.find(market => market.symbol === item.symbol)?.price) : `${item.price.toLocaleString('en-US', { maximumFractionDigits: 6 })}`}</strong>
                      <em className={item.direction === 'LONG' ? 'positive' : item.direction === 'SHORT' ? 'negative' : 'muted'}>{item.direction} {scannerCandidates.length ? `${masterLayoutV2 ? 'Skor ' : ''}${fmtDecisionNumber(item.confidence)}%` : 'RAW MARKET'}</em>
                    </div>
                  </button>
                ))}
              </>}
            <details className="masterTradePanel scannerPanel compactPanel masterTradeScannerDetails">
              <summary className="panelHeader">
                <div><span className="panelEyebrow">MARKET SCANNER</span><h3>Top opportunities</h3></div>
                <span className="livePill">LIVE</span>
              </summary>
              <div className="scannerList">{scannerCandidates.length ? scannerCandidates.map((candidate, index) => <button type="button" key={candidate.symbol} onClick={() => selectMarket(candidate.symbol)}><div className="scannerCandidateMeta"><strong>{candidate.symbol}</strong><div><span className="scannerScore">#{index + 1}</span><strong>{fmtDecisionNumber(candidate.final_decision_score)}<small> / 100 FINAL DECISION</small></strong></div></div><div className="scannerCandidateStats"><strong><MasterTradeValue>{candidate.price === undefined ? '--' : `${fmtMarketPrice(candidate.price)}`}</MasterTradeValue></strong><small data-tone={masterTradeTone(candidate.direction)} title={`${candidate.direction} · ${masterLayoutV2 ? 'Skor' : 'Confidence'} ${fmtDecisionNumber(candidate.confidence)}%`}>{candidate.direction} · {masterLayoutV2 ? 'Skor' : 'Confidence'} {fmtDecisionNumber(candidate.confidence)}%</small></div></button>) : <div className="emptyState">NO CURRENT OPPORTUNITY SNAPSHOT</div>}</div>
            </details>
            </div>
          </aside>

          <main className="masterTradePanel chartPanel">
            <div className="masterTradeChartHeader">
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">MARKET</span>
                <h3>{draft.market}</h3>
              </div>
            </div>

            <div className="chartPriceSummary">
              <div>
                <span className="chartSymbol">{draft.market}</span>
                <strong><MasterTradeValue>{currentPrice !== null ? `${fmtMarketPrice(currentPrice)}` : '--'}</MasterTradeValue></strong>
              </div>
              <span className={`delta ${selectedChange === null ? '' : selectedChange >= 0 ? 'positive' : 'negative'}`}>{selectedChange === null ? '--' : signedPct(selectedChange)}</span>
            </div>

            <div className="marketStatsStrip">
              <span><small>24H CHANGE</small><b className={selectedChange === null ? '' : selectedChange < 0 ? 'negative' : 'positive'}>{selectedChange === null ? '--' : signedPct(selectedChange)}</b></span>
              <span><small>VOLUME</small><b><MasterTradeValue>{fmtCompact(selectedMarket?.volume)}</MasterTradeValue></b></span>
              <span><small>HIGH</small><b><MasterTradeValue>{chartCandles.length ? fmtMarketPrice(Math.max(...chartCandles.map(candle => candle.high))) : '--'}</MasterTradeValue></b></span>
              <span><small>LOW</small><b><MasterTradeValue>{chartCandles.length ? fmtMarketPrice(Math.min(...chartCandles.map(candle => candle.low))) : '--'}</MasterTradeValue></b></span>
              <span><small>DATA HEALTH</small><b className={dataHealth === 'LIVE' ? 'positive' : dataHealth === 'STALE' ? 'warning' : 'negative'}>{dataHealth}</b></span>
            </div>
            </div>

            <div className="decisionMtf"><div className="decisionSubheading"><h4>MULTI-TIMEFRAME MATRIX</h4><strong>{tradeDecision.mtfScore === null ? 'MTF BIAS: --' : `MTF CONFIRMATION: ${tradeDecision.mtfConfirmed} / ${tradeDecision.mtfTotal}`}</strong></div><div className="decisionMtfGrid">{MTF_INTERVALS.map(timeframe => { const row = tradeDecision.mtfRows.find(item => item.timeframe === timeframe); return <span key={timeframe} data-tone={masterTradeTone(row?.available ? row.direction : undefined)}><b>{timeframe}</b><em><MasterTradeValue>{row?.available ? row.direction : '--'}</MasterTradeValue></em><small><MasterTradeValue>{row?.trend || '--'}</MasterTradeValue></small></span> })}</div>{!tradeDecision.mtfRows.length && <p>DATA UNAVAILABLE</p>}</div>

            <div className="chartToolbar" aria-label="Market chart controls">
              <div className="chartControls">{Array.from(new Set(['1m','5m','15m','1h','4h','1d',interval])).map((range) => <button key={range} type="button" className={range === interval ? 'active' : ''} onClick={() => setInterval(range)}>{range.toUpperCase()}</button>)}</div>
              <div className="chartViewControls"><button type="button" className={showChartLevels ? 'active' : ''} onClick={() => setShowChartLevels(value => !value)}>LEVELS</button><button type="button" className={showChartVolume ? 'active' : ''} onClick={() => setShowChartVolume(value => !value)}>VOLUME</button>{!referenceAnalysis && chartAiControl}</div>
            </div>
            <span className="chartOhlcLabel">{hoveredCandle ? new Date(hoveredCandle.time * (hoveredCandle.time < 1_000_000_000_000 ? 1000 : 1)).toLocaleString('en-GB') : 'OHLC / REAL MARKET DATA'}</span>

            <div className="chartCanvas marketOhlcChart">
              {dataLoading && !chartCandles.length ? <div className="chartEmpty">LOADING SNAPSHOT</div> : !chartCandles.length ? <div className="chartEmpty">{dataError || 'DATA UNAVAILABLE'}</div> : <svg data-chart-ai-capture="legacy" viewBox="0 0 760 300" preserveAspectRatio="none" aria-label={`${draft.market} ${interval} candlestick chart`} onMouseLeave={() => setChartHoverIndex(null)} onMouseMove={event => { const box = event.currentTarget.getBoundingClientRect(); const index = Math.round(((event.clientX - box.left) / box.width) * (chartCandles.length - 1)); setChartHoverIndex(Math.max(0, Math.min(chartCandles.length - 1, index))) }}>
                <g className="chartGrid">{[...Array(7)].map((_, index) => <line key={`h-${index}`} x1="0" x2="760" y1={22 + index * 35} y2={22 + index * 35} />)}{[...Array(9)].map((_, index) => <line key={`v-${index}`} x1={index * 95} x2={index * 95} y1="0" y2="260" />)}</g>
                {chartCandles.map((candle, index) => { const x = chartX(index); const bodyTop = chartY(Math.max(candle.open, candle.close)); const bodyBottom = chartY(Math.min(candle.open, candle.close)); const bodyHeight = Math.max(2, bodyBottom - bodyTop); const bullish = candle.close >= candle.open; const candleWidth = Math.max(2, Math.min(10, 700 / chartCandles.length)); return <g key={`${candle.time}-${index}`} className={bullish ? 'candle bullish' : 'candle bearish'}><line x1={x} x2={x} y1={chartY(candle.high)} y2={chartY(candle.low)} /><rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} /></g> })}
                {showChartVolume && chartCandles.map((candle, index) => { const x = chartX(index); const height = candle.volume / volumeMax * 28; return <rect key={`vol-${candle.time}`} className={`chartVolume ${candle.close >= candle.open ? 'up' : 'down'}`} x={x - 2} y={273 - height} width="4" height={height} /> })}
                <MasterTradeChartLabels lines={premium && showChartLevels ? positionedLevelLines : []} currentPrice={currentPrice} toY={chartY} format={fmtMarketPrice} hiddenLines={['', 'SL', 'RESISTANCE', 'ENTRY', 'TP1', 'TP2', 'TP3', 'TRIGGER', 'SUPPORT']}/>
                {chartHoverIndex !== null && <g className="chartCrosshair"><line x1={chartX(chartHoverIndex)} x2={chartX(chartHoverIndex)} y1="0" y2="260" /><circle cx={chartX(chartHoverIndex)} cy={chartY(chartCandles[chartHoverIndex].close)} r="3" /></g>}
              </svg>}
              {!!chartCandles.length && <MasterTradeChartLabels lines={premium && showChartLevels ? positionedLevelLines : []} currentPrice={currentPrice} toY={chartY} format={fmtMarketPrice} pills/>}
              <div className="chartBadge">{currentPrice !== null ? `${fmtMarketPrice(currentPrice)}` : '--'}</div>
            </div>

            <div className="indicatorGrid">
              <MasterTradeMetricTile label="TREND" value={analysis?.trend || '--'} tone={masterTradeTone(analysis?.trend)}/>
              <MasterTradeMetricTile label="MOMENTUM" value={analysis?.momentum || '--'} tone={masterTradeTone(analysis?.momentum)}/>
              <MasterTradeMetricTile label="RSI" value={fmtDecisionNumber(analysis?.rsi, 2)} status={analysis?.rsi === undefined ? 'DATA UNAVAILABLE' : analysis.rsi >= 70 ? 'OVERBOUGHT' : analysis.rsi <= 30 ? 'OVERSOLD' : 'HEALTHY RANGE'}><MasterTradeMetricVisual kind="rsi" value={analysis?.rsi}/></MasterTradeMetricTile>
              <MasterTradeMetricTile label="MACD" value={fmtSigned(analysis?.macd)} tone={masterTradeTone(analysis?.macd)} status={analysis?.macd === undefined ? 'DATA UNAVAILABLE' : analysis.macd >= 0 ? 'BULLISH' : 'BEARISH'}><MasterTradeMetricVisual kind="macd" value={analysis?.macd}/></MasterTradeMetricTile>
              <MasterTradeMetricTile label="VOLUME" value={analysis?.volume_ratio ? `${fmtDecisionNumber(analysis.volume_ratio, 2)}x` : '--'}><MasterTradeMetricVisual kind="volume" volumes={chartCandles.slice(-24).map(candle => candle.volume)}/></MasterTradeMetricTile>
              <MasterTradeMetricTile label={masterLayoutV2 ? 'Güven' : 'CONFIDENCE'} value={tradeDecision.confidenceScore === null ? '--' : `${tradeDecision.confidenceScore}%`}><MasterTradeMetricVisual kind="confidence" value={tradeDecision.confidenceScore}/></MasterTradeMetricTile>
              <MasterTradeMetricTile label="OPPORTUNITY" value={fmtDecisionNumber(tradeDecision.opportunityScore)}><MasterTradeMetricVisual kind="confidence" value={tradeDecision.opportunityScore}/></MasterTradeMetricTile>
            </div>
          </main>

          <aside ref={decisionColumn} className="masterTradeDecisionColumn" aria-label="Analysis decision panel">
            <section className={`tradeDecisionPanel decision-${tradeDecision.status.toLowerCase().replaceAll(' ', '-')}`} aria-label="Trade decision analysis">
              <div className="masterTradeFinalCard">
              <header className="tradeDecisionHeader">
                <div><span className="panelEyebrow">FINAL DECISION</span><h3>{analysis ? tradeDecision.status : 'Analiz yok'}</h3><small>{draft.market} · {interval} · {tradeDecision.marketRegime}</small></div>
                <div className="decisionScore"><strong><MasterTradeValue>{fmtDecisionNumber(tradeDecision.opportunityScore)}</MasterTradeValue></strong><span>/ 100<br />OPPORTUNITY</span></div>
              </header>
              <small>Presentation score only — not an order decision.</small>
              <div className="decisionMetricGrid">
                <div><small>{masterLayoutV2 ? 'Güven' : 'CONFIDENCE'}</small><strong><MasterTradeValue>{tradeDecision.confidenceScore === null ? '--' : `${tradeDecision.confidenceScore}%`}</MasterTradeValue></strong></div>
                <div><small>DIRECTION</small><strong><MasterTradeValue>{analysis ? tradeDecision.direction : '--'}</MasterTradeValue></strong></div>
                <div><small>SIGNAL STRENGTH</small><strong><MasterTradeValue>{tradeDecision.signalStrength || '--'}</MasterTradeValue></strong></div>
                <div><small>ENTRY QUALITY</small><strong><MasterTradeValue>{tradeDecision.entryQuality || '--'}</MasterTradeValue></strong></div>
                <div><small>RISK / REWARD</small><strong><MasterTradeValue>{tradeDecision.riskReward === null ? '--' : `1 : ${fmtDecisionNumber(tradeDecision.riskReward, 2)}`}</MasterTradeValue></strong><em>Target R/R; LIVE: TP1 60%, remainder TP3.</em></div>
                <div><small>SIGNAL</small><strong><MasterTradeValue>{tradeDecision.freshness || '--'}</MasterTradeValue></strong><em>Age {fmtSignalAge(tradeDecision.signalAgeSeconds)}</em></div>
              </div>
              </div>

              <div className="decisionSectionGrid">
                <details className="decisionList masterTradeAccordion"><summary><BarChart3 aria-hidden="true"/><h4 title="WHY THIS DECISION">WHY THIS DECISION</h4><span title={tradeDecision.reasons[0]}>{tradeDecision.reasons[0] || 'DATA UNAVAILABLE'}</span><ChevronDown aria-hidden="true"/></summary>{tradeDecision.reasons.length ? <ul>{tradeDecision.reasons.map(reason => <li key={reason}>+ {reason}</li>)}</ul> : <p>DATA UNAVAILABLE</p>}
                  {masterLayoutV2 && ['WAIT', 'WATCH', 'NO TRADE'].includes(tradeDecision.status) && <div className="decisionWaitReasons">
                    <h5>WHY WAIT?</h5><ul>{tradeDecision.whyWait.map(reason => <li key={reason}>{reason}</li>)}</ul>
                    <h5>WHAT WE ARE WAITING FOR</h5><ul>{tradeDecision.waitingFor.map(reason => <li key={reason}>{reason}</li>)}</ul>
                  </div>}
                </details>
                <div className="decisionList"><h4>RISK FLAGS</h4>{tradeDecision.riskFlags.length ? <ul className="riskList">{tradeDecision.riskFlags.map(flag => <li key={flag}>! {flag}</li>)}</ul> : <p className="positive">NO MAJOR RISK FLAGS</p>}</div>
              </div>

              {!masterLayoutV2 && (tradeDecision.status === 'WAIT' || tradeDecision.status === 'WATCH' || tradeDecision.status === 'NO TRADE') && <div className="decisionSectionGrid decisionWaitGrid">
                <details className="decisionList masterTradeAccordion"><summary><Clock3 aria-hidden="true"/><h4>WHY WAIT?</h4><span title={tradeDecision.whyWait[0]}>{tradeDecision.whyWait[0] || 'Confirmation still required'}</span><ChevronDown aria-hidden="true"/></summary><ul>{tradeDecision.whyWait.length ? tradeDecision.whyWait.map(reason => <li key={reason}>- {reason}</li>) : <li>Confirmation still required</li>}</ul></details>
                <div className="decisionList"><h4>WHAT WE ARE WAITING FOR</h4><ul>{tradeDecision.waitingFor.length ? tradeDecision.waitingFor.map(reason => <li key={reason}>✓ {reason}</li>) : <li>Fresh market confirmation</li>}</ul><p>Trigger: --</p></div>
              </div>}

              <div className="decisionSectionGrid masterTradeCases">
                <div className="decisionList"><h4>LONG CASE</h4><ul>{tradeDecision.longCase.map(item => <li key={item}>{item.includes('not ') ? <X aria-hidden="true" className="negative"/> : <Check aria-hidden="true" className="positive"/>}<span>{item}</span></li>)}</ul></div>
                <div className="decisionList"><h4>SHORT CASE</h4><ul>{tradeDecision.shortCase.map(item => <li key={item}>{item.includes('not ') ? <X aria-hidden="true" className="negative"/> : <Check aria-hidden="true" className="positive"/>}<span>{item}</span></li>)}</ul></div>
              </div>

              <div className="decisionBreakdown"><h4>WHY THIS SCORE?</h4>{tradeDecision.breakdown ? <div className="decisionBreakdownGrid">{scoreBreakdown.map(([label, value]) => <span key={label}><small>{label}</small><strong>{fmtDecisionNumber(value)}</strong></span>)}</div> : <p>DATA UNAVAILABLE</p>}</div>

              <div className="decisionAutoTrade"><span>AUTO TRADE</span><strong>SEPARATE SAFETY GATES</strong><small>Final Decision does not send orders or grant Auto Trade eligibility.</small>
                {masterLayoutV2 && <><span className="analysisAutoStatus" aria-label="Auto Trade state">{autoTrade.label}</span>
                  <button type="button" className="analysisAutoShortcut" onClick={() => { shortcutPending.current = !embedDemo; goTab('canli') }}>{autoTrade.action}<ChevronDown aria-hidden="true"/></button>
                </>}
              </div>

              <section className={`triggerMonitor trigger-${triggerMonitor.lifecycle.toLowerCase()}`} aria-label="Trigger monitor">
                <header className="triggerHeader"><div><h4>TRIGGER MONITOR</h4><strong>{masterLayoutV2 && triggerMonitor.lifecycle === 'WAITING' ? 'Waiting' : triggerMonitor.lifecycle}</strong>{(!masterLayoutV2 || triggerMonitor.statusMessage !== triggerMonitor.lifecycle) && <small>{triggerMonitor.statusMessage}</small>}</div><span>{triggerMonitor.available ? 'LIVE SNAPSHOT' : 'DATA UNAVAILABLE'}</span></header>
                <div className="triggerSummary"><div><small>CURRENT</small><strong>{triggerPriceText(triggerMonitor.currentPrice)}</strong></div><div><small>{triggerMonitor.direction === 'SHORT' ? 'SHORT TRIGGER BELOW' : 'LONG TRIGGER ABOVE'}</small><strong>{triggerPriceText(triggerMonitor.triggerPrice)}</strong></div><div><small>DISTANCE</small><strong>{triggerMonitor.distancePct === null ? masterLayoutV2 ? '—' : '--' : `${triggerMonitor.distancePct.toFixed(2)}%`}</strong><em>{masterLayoutV2 ? triggerMonitor.waitingMessage.replace(/^WAITING\s*—\s*/, '') : triggerMonitor.waitingMessage}</em></div></div>
                <details className="triggerConditions masterTradeAccordion"><summary><Crosshair aria-hidden="true"/><h4 title="TRIGGER CONDITIONS">TRIGGER CONDITIONS</h4><span>{triggerMonitor.remainingConditions === null ? '--' : `${triggerMonitor.remainingConditions} CONDITIONS REMAINING`}</span><ChevronDown aria-hidden="true"/></summary>{triggerMonitor.conditions.length ? <div className="triggerConditionGrid">{triggerMonitor.conditions.map(condition => <span key={condition.key} className={!condition.available ? 'unavailable' : condition.passed ? 'passed' : 'pending'}><b>{condition.passed ? '✓' : condition.available ? '✕' : '--'}</b><small>{condition.label}</small><em>{masterLayoutV2 && condition.key === 'breakout' ? `Trigger ${analysisPrice(triggerMonitor.triggerPrice)}` : condition.detail}</em></span>)}</div> : <p className="triggerUnavailable">NO TRADE — waiting for a complete market snapshot.</p>}</details>
                <div className="triggerDetailGrid"><details className="decisionList masterTradeAccordion"><summary><ShieldX aria-hidden="true"/><h4>INVALIDATION</h4><span title={triggerMonitor.invalidation[0]}>{triggerMonitor.invalidation[0] || '--'}</span><ChevronDown aria-hidden="true"/></summary><ul>{triggerMonitor.invalidation.map(item => <li key={item}>- {item}</li>)}</ul></details><details className="decisionList masterTradeAccordion"><summary><History aria-hidden="true"/><h4 title="DECISION TIMELINE">DECISION TIMELINE</h4><span title={decisionTimeline[0]?.message}>{decisionTimeline[0]?.message || 'NO RECENT ACTIVITY'}</span><ChevronDown aria-hidden="true"/></summary>{decisionTimeline.length ? <ul>{decisionTimeline.map(event => <li key={`${event.time}-${event.message}`}>{new Date(event.time).toLocaleTimeString('en-GB')} · {event.message}</li>)}</ul> : <p>NO RECENT ACTIVITY</p>}</details></div>
                {triggerMonitor.entryPreview && <div className="triggerPreview"><h4>ENTRY PREVIEW</h4><div className="triggerPreviewGrid"><span><small>ENTRY</small><strong>{masterLayoutV2 ? analysisPrice(triggerMonitor.entryPreview.entry) : fmtDecisionNumber(triggerMonitor.entryPreview.entry, 6)}</strong></span><span><small>SL</small><strong>{masterLayoutV2 ? analysisPrice(triggerMonitor.entryPreview.stopLoss) : fmtDecisionNumber(triggerMonitor.entryPreview.stopLoss, 6)}</strong></span><span><small>TP1 · 30%</small><strong>{masterLayoutV2 ? analysisPrice(triggerMonitor.entryPreview.tp1) : fmtDecisionNumber(triggerMonitor.entryPreview.tp1, 6)}</strong></span><span><small>TP2 · 30%</small><strong>{masterLayoutV2 ? analysisPrice(triggerMonitor.entryPreview.tp2) : fmtDecisionNumber(triggerMonitor.entryPreview.tp2, 6)}</strong></span><span><small>TP3 · 40%</small><strong>{masterLayoutV2 ? analysisPrice(triggerMonitor.entryPreview.tp3) : fmtDecisionNumber(triggerMonitor.entryPreview.tp3, 6)}</strong></span><span><small>R / R</small><strong>1 : {fmtDecisionNumber(triggerMonitor.entryPreview.riskReward, 2)}</strong></span></div></div>}
                <details className="preTradeCheck masterTradeAccordion"><summary><ListChecks aria-hidden="true"/><h4 title="PRE-TRADE CHECK · READ ONLY">PRE-TRADE CHECK · READ ONLY</h4><span>NO ORDER SENT</span><ChevronDown aria-hidden="true"/></summary><div className="preTradeCheckGrid">{triggerMonitor.preTradeChecks.map(check => <span key={check.label} className={`check-${check.status.toLowerCase()}`}><b>{check.status}</b><small>{check.label}</small><em>{masterLayoutV2 && check.label === 'Stop Loss' ? analysisPrice(analysis?.stop_loss) : check.detail}</em></span>)}</div></details>
              </section>
            </section>

          <details className="masterTradePanel marketAnalysisPanel">
            <summary className="panelHeader">
              <div>
                <span className="panelEyebrow">MARKET ANALYSIS</span>
                <h3>{draft.market}</h3>
              </div>
              <span className="marketAnalysisState">{analysis ? tradeDecision.status : 'Analiz yok'}</span>
            </summary>
            <div className="marketAnalysisDecision">
              <span>MARKET REGIME</span>
              <strong>{tradeDecision.marketRegime || '--'}</strong>
              <em>{analysis ? tradeDecision.direction : '--'} · {tradeDecision.confidenceScore === null ? '--' : `${tradeDecision.confidenceScore}%`} {masterLayoutV2 ? 'Güven' : 'CONFIDENCE'}</em>
            </div>
            <div className="marketAnalysisMetrics">
              <div><small>TREND</small><strong>{analysis?.trend || '--'}</strong></div>
              <div><small>MOMENTUM</small><strong>{analysis?.momentum || '--'}</strong></div>
              <div><small>RSI</small><strong>{fmtDecisionNumber(analysis?.rsi, 2)}</strong></div>
              <div><small>MACD</small><strong className={analysis?.macd === undefined ? '' : analysis.macd >= 0 ? 'positive' : 'negative'}>{fmtSigned(analysis?.macd)}</strong></div>
              <div><small>EMA 20</small><strong>--</strong></div>
              <div><small>EMA 50</small><strong>--</strong></div>
              <div><small>EMA 200</small><strong>--</strong></div>
              <div><small>ATR</small><strong>{fmtDecisionNumber(analysis?.atr, 4)}</strong></div>
              <div><small>ADX</small><strong>{fmtDecisionNumber(analysis?.adx, 2)}</strong></div>
              <div><small>VOLUME</small><strong>{analysis?.volume_ratio === undefined ? '--' : `${fmtDecisionNumber(analysis.volume_ratio, 2)}x`}</strong></div>
              <div><small>SUPPORT</small><strong>{fmtMarketPrice(analysis?.support)}</strong></div>
              <div><small>RESISTANCE</small><strong>{fmtMarketPrice(analysis?.resistance)}</strong></div>
            </div>
            <div className="marketAnalysisFooter">
              <span>DECISION</span>
              <strong>{analysis ? tradeDecision.status : 'Analiz yok'}</strong>
              <em>{tradeDecision.signalStrength || '--'}</em>
            </div>
          </details>
          </aside>

        </div>

        <div className="masterTradeOperationsPanel" id={`master-panel-${layoutTab === 'analiz' ? 'operations' : layoutTab}`} role="tabpanel" aria-labelledby={`master-tab-${layoutTab}`} hidden={layoutTab === 'analiz'}>
          {!embedDemo && coinbaseVisible && (layoutTab === 'baglanti' || (layoutTab === 'canli' && coinbaseOn)) && <CoinbaseExchangeSwitch value={exchange} onChange={chooseExchange}/>}
          {coinbaseOn && <section id="master-trade-live-terminal" className="liveWs" aria-label="Coinbase"><Suspense fallback={<p>Coinbase ekranı hazırlanıyor…</p>}>{layoutTab === 'canli' ? <CoinbaseManualTerminal onGoSetup={() => navigateTab('baglanti')}/> : <CoinbaseManualSetup/>}</Suspense></section>}
          {!embedDemo && !coinbaseOn && <LiveTradingPanel exchangeSlot={coinbaseVisible && layoutTab === 'canli' ? <CoinbaseExchangeSwitch compact value={exchange} onChange={chooseExchange}/> : null} active symbol={draft.market} analysis={analysis} masterTrade masterTradeTab={layoutTab} sharedStatus={liveStatus} sharedStatusVerified={liveStatusVerified} sharedStatusError={liveStatusError} sharedStatusLoading={liveStatusLoading} sharedConnections={liveConnections} onRefreshStatus={async (force = false) => {
            if (!await refreshAccountData(force)) throw new Error('LIVE durum yenilemesi başarısız; işlem durumunu doğrulayın.')
          }} />}

        <div className="masterTradeDataGrid" hidden={layoutTab === 'canli' || layoutTab === 'baglanti'}>
          <section className="masterTradePanel riskMonitorPanel" hidden={layoutTab !== 'baglanti'}>
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">RISK MONITOR</span>
                <h3>Account risk posture</h3>
              </div>
              <Gauge className="panelHeaderIcon" />
            </div>
            <div className="riskMonitorGrid">
              {riskMetrics.map((metric) => <div key={metric.label}><small>{metric.label}</small><strong className={metric.tone}>{metric.value}</strong></div>)}
            </div>
            <div className="riskMonitorFooter"><span>Open positions</span><strong>{account?.positions ? account.positions.length : '--'} / {account?.limits?.max_open_positions ?? '--'}</strong><span>Live trading</span><strong className="warning">CONTROLLED</strong></div>
          </section>

          <section className="masterTradePanel positionsPanel widePanel" hidden={layoutTab !== 'pozisyonlar'}>
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">OPEN POSITIONS</span>
                <h3>Portfolio</h3>
              </div>
              <button type="button" className="panelGhostButton">25% · 50% · 75% · 100%</button>
            </div>

            <div className="tableWrap portfolioScrollRegion">
              {closeLifecycle.state !== 'IDLE' && <p role="status">{closeLifecycle.message}{closeLifecycle.detail ? ` · ${closeLifecycle.detail}` : ''}</p>}
              <table>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th>Size</th>
                    <th>Entry</th>
                    <th>Mark</th>
                    <th>Leverage</th>
                    <th>Margin</th>
                    <th>PnL</th>
                    <th>PnL%</th>
                    <th>SL</th>
                    <th>TP</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {accountSyncState === 'DISCONNECTED' ? <tr><td colSpan={13} className="emptyState">ACCOUNT DISCONNECTED</td></tr> : accountSyncState === 'DATA_UNAVAILABLE' ? <tr><td colSpan={13} className="emptyState">POSITIONS UNAVAILABLE</td></tr> : accountSyncState === 'STALE' ? <tr><td colSpan={13} className="emptyState">STALE DATA</td></tr> : openPositions.length ? openPositions.map((position) => {
                    const plan = account?.plans?.find(item => item.symbol === position.symbol)
                    const liveLevels = liveProtectionLevels(position)
                    const stopLoss = position.stop_loss ?? (plan?.stop_loss ? Number(plan.stop_loss) : undefined) ?? liveLevels.stopLoss
                    const target = plan?.targets?.[0] ? Number(plan.targets[0]) : position.tp1 ?? liveLevels.targets[0]
                    return (
                    <tr key={position.symbol} className="posRow">
                      <td data-cell="symbol"><strong>{position.symbol}</strong><span className="positionAge">{position.age || '--'}</span></td>
                      <td data-cell="side"><span className={position.direction === 'LONG' ? 'positive' : 'negative'}>{position.direction || '--'}</span></td>
                      <td data-cell="size" data-label="Miktar">{fmtNum(position.quantity, 2)}</td>
                      <td data-cell="entry" data-label="Giriş fiyatı">{fmtMarketPrice(position.entry_price)}</td>
                      <td data-cell="mark" data-label="Anlık fiyat">{fmtMarketPrice(position.mark_price)}</td>
                      <td data-cell="lev">{position.leverage ? `${position.leverage}x` : '--'}</td>
                      <td data-cell="margin" data-label="Teminat">{plan?.margin_usdt === undefined ? '--' : usdtText(plan.margin_usdt)}</td>
                      <td data-cell="pnl" data-label="Gerçekleşmemiş K/Z" className={(position.unrealized_pnl || 0) >= 0 ? 'positive' : 'negative'}>{position.unrealized_pnl === undefined ? '--' : signedUsdt(position.unrealized_pnl)}</td>
                      <td data-cell="pct">--</td>
                      <td data-cell="sl" data-label="Stop Loss">{fmtMarketPrice(stopLoss)}</td>
                      <td data-cell="tp" data-label="Take Profit">{fmtMarketPrice(target)}</td>
                      <td data-cell="status"><span className="statusBadge open">OPEN</span></td>
                      <td data-cell="actions"><div className="positionActions"><button type="button" onClick={() => { setPositionActionError(''); setPositionAction({ mode: 'DETAILS', position: positionWithProtection(position) }) }}>DETAILS</button><button type="button" className="dangerAction positionCloseButton" aria-label={`Close ${position.symbol} position`} onClick={() => { setPositionActionError(''); setPositionAction({ mode: 'CLOSE', position }) }}><XCircle size={14} aria-hidden="true" /> CLOSE POSITION</button></div></td>
                    </tr>
                    )
                  }) : <tr><td colSpan={13} className="emptyState">{snapshot?.accountError || 'NO OPEN POSITIONS'}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="masterTradePanel ordersPanel compactPanel" hidden={layoutTab !== 'pozisyonlar'}>
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">ACTIVE ORDERS</span>
                <h3>Orders</h3>
              </div>
            </div>

            <div className="tableWrap compactTable">
              {accountSyncState === 'DISCONNECTED' ? <div className="emptyState">ACCOUNT DISCONNECTED</div> : accountSyncState === 'DATA_UNAVAILABLE' ? <div className="emptyState">POSITIONS UNAVAILABLE</div> : accountSyncState === 'STALE' ? <div className="emptyState">STALE DATA</div> : account?.open_orders?.length || account?.open_algo_orders?.length ? (
                <table>
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th>Type</th>
                      <th>Price</th>
                      <th>Qty</th>
                      <th>Status</th>
                      <th>Reduce Only</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...(account?.open_orders || []), ...(account?.open_algo_orders || [])].map((order, index) => (
                        <tr key={`${order.symbol || 'ORDER'}-${index}`}>
                          <td data-cell="symbol">{order.symbol || '--'}</td>
                          <td data-cell="side" className={order.side === 'BUY' || order.side === 'LONG' ? 'positive' : 'negative'}><span className="friendlyText">{orderSideLabel(order.side)}</span><span className="rawText">{order.side || '--'}</span></td>
                          <td data-cell="type"><span className="friendlyText">{orderTypeLabel(order.type)}</span><span className="rawText">{order.type || '--'}</span></td>
                          <td data-cell="price" data-label="Tetikleme fiyatı">{fmtMarketPrice(order.price || order.trigger_price)}</td>
                          <td data-cell="qty" data-label="Miktar">{fmtNum(order.quantity)}</td>
                          <td data-cell="status"><span className="statusBadge open">{order.status || '--'}</span></td>
                          <td data-cell="reduce" data-label="Sadece azaltma">{order.reduce_only === undefined ? '--' : order.reduce_only ? 'REDUCE ONLY' : 'NO'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="emptyState">{snapshot?.accountError || 'NO ACTIVE ORDERS'}</div>
              )}
            </div>
          </section>

          <section className="masterTradePanel historyPanel widePanel" hidden={layoutTab !== 'pozisyonlar'}>
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">TRADE HISTORY</span>
                <h3>PERSISTENT HISTORY</h3>
              </div>
              <div className="historyControls">
                {([['all', 'All'], ['manual', 'Manual'], ['auto', 'Auto']] as const).map(([key, label]) => <button type="button" key={key} className={`chip${historyFilter === key ? ' active' : ''}`} aria-pressed={historyFilter === key} onClick={() => setHistoryFilter(key)}>{label}</button>)}
              </div>
            </div>

            <div className="tableWrap" ref={historyWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th>Entry</th>
                    <th>Exit</th>
                    <th>PnL</th>
                    <th>PnL%</th>
                    <th>Duration</th>
                    <th>Source</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {historySyncState === 'UNAVAILABLE' ? <tr><td colSpan={10} className="emptyState">TRADE HISTORY UNAVAILABLE</td></tr> : historySyncState === 'DISCONNECTED' ? <tr><td colSpan={10} className="emptyState">ACCOUNT DISCONNECTED</td></tr> : shownHistory.length ? shownHistory.map((trade) => (
                    <tr key={trade.id} onClick={() => setSelectedTrade(trade)} className="historyRow">
                      <td data-cell="date">{new Date(trade.closeTime).toLocaleDateString('en-GB')}</td>
                      <td data-cell="symbol"><strong>{trade.symbol}</strong></td>
                      <td data-cell="side" className={trade.side === 'LONG' ? 'positive' : 'negative'}>{trade.side}</td>
                      <td data-cell="entry" data-label="Giriş">{fmtNum(trade.entryPrice)}</td>
                      <td data-cell="exit" data-label="Çıkış fiyatı">{fmtNum(trade.exitPrice)}</td>
                      <td data-cell="pnl" className={trade.realizedPnl > 0 ? 'positive' : trade.realizedPnl < 0 ? 'negative' : 'muted'}>{signedUsdt(trade.realizedPnl)}</td>
                      <td data-cell="pct" data-empty={trade.pnlPercent === null || undefined} className={trade.pnlPercent === null ? 'muted' : trade.pnlPercent >= 0 ? 'positive' : 'negative'}>{trade.pnlPercent === null ? '--' : signedPct(trade.pnlPercent)}</td>
                      <td data-cell="duration">{trade.duration || '--'}</td>
                      <td data-cell="source">{trade.source}</td>
                      <td data-cell="result"><span className={`statusBadge ${trade.realizedPnl > 0 ? 'win' : trade.realizedPnl < 0 ? 'loss' : 'open'}`}>{trade.realizedPnl > 0 ? 'WIN' : trade.realizedPnl < 0 ? 'LOSS' : '--'}</span></td>
                    </tr>
                  )) : <tr><td colSpan={10} className="emptyState">{history.length ? 'NO TRADES IN THIS FILTER' : 'NO TRADE HISTORY'}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          {layoutTab === 'pozisyonlar' && <JournalCard history={history}/>}

          <section className="masterTradePanel performancePanel compactPanel" hidden={layoutTab !== 'pozisyonlar'}>
            <div className="panelHeader">
              <div>
                <span className="panelEyebrow">PERFORMANCE</span>
                <h3>Execution summary</h3>
              </div>
            </div>

            <div className="performanceMetrics" data-adv={perfAdvOpen || undefined}>
              <div className="perfMain"><small>Total trades</small><strong>{performanceSnapshot?.total_trades ?? '--'}</strong></div>
              <div className="perfMain"><small>Wins</small><strong>{performanceSnapshot?.wins ?? '--'}</strong></div>
              <div className="perfMain"><small>Losses</small><strong>{performanceSnapshot?.losses ?? '--'}</strong></div>
              <div className="perfHero"><small>Win rate</small><strong>{performanceSnapshot ? pctText(performanceSnapshot.win_rate) : '--'}</strong></div>
              <div className="perfHero"><small>Total PnL</small><strong className={(performanceSnapshot?.net_profit ?? 0) >= 0 ? 'positive' : 'negative'}>{performanceSnapshot ? usdtText(performanceSnapshot.net_profit) : '--'}</strong></div>
              <div className="perfMain"><small>Avg win</small><strong>{performanceSnapshot?.average_win === null || performanceSnapshot?.average_win === undefined ? '--' : usdtText(performanceSnapshot.average_win)}</strong></div>
              <div className="perfMain"><small>Avg loss</small><strong>{performanceSnapshot?.average_loss === null || performanceSnapshot?.average_loss === undefined ? '--' : usdtText(performanceSnapshot.average_loss)}</strong></div>
              <div className="perfHero"><small>Profit factor</small><strong>{performanceSnapshot?.profit_factor === null || performanceSnapshot?.profit_factor === undefined ? '--' : performanceSnapshot.profit_factor.toFixed(2)}</strong></div>
              <div className="perfAdv"><small>Best trade</small><strong className="positive">{performanceSnapshot ? usdtText(performanceSnapshot.best_trade) : '--'}</strong></div>
              <div className="perfAdv"><small>Worst trade</small><strong className={(performanceSnapshot?.worst_trade ?? 0) < 0 ? 'negative' : 'muted'}>{performanceSnapshot ? usdtText(performanceSnapshot.worst_trade) : '--'}</strong></div>
              <div className="perfAdv"><small>Max drawdown</small><strong>{performanceSnapshot ? usdtText(performanceSnapshot.max_drawdown) : '--'}</strong></div>
            
              <button type="button" className="perfAdvToggle" aria-expanded={perfAdvOpen} onClick={() => setPerfAdvOpen(value => !value)}>{perfAdvOpen ? 'Gelişmiş istatistikleri gizle' : 'Gelişmiş istatistikleri göster'}</button>
            </div>

            <div className="miniSparkline" aria-label="Performance trend">
              {performanceTrend.map((point, index) => (
                <span key={index} style={{ height: `${point}%` }} />
              ))}
            </div>
          </section>

        </div>
        </div>
      </div>

      {positionAction && (
        <div className="positionActionBackdrop" role="presentation" onClick={() => { if (!positionActionBusy) { setPositionAction(null); setPositionActionError('') } }}>
          <section className="positionActionModal" role="dialog" aria-modal="true" onClick={event => event.stopPropagation()}>
            <header><div><span>LIVE POSITION</span><h2>{positionAction.mode === 'DETAILS' ? 'POSITION DETAILS' : 'CLOSE LIVE POSITION'}</h2></div><button type="button" onClick={() => setPositionAction(null)} disabled={positionActionBusy}>CLOSE</button></header>
            <div className="positionActionGrid">
              <div><small>Symbol</small><b>{positionAction.position.symbol}</b></div>
              <div><small>Direction</small><b>{positionAction.position.direction || '--'}</b></div>
              <div><small>Status</small><b>OPEN</b></div>
              <div><small>Quantity</small><b>{fmtNum(positionAction.position.quantity, 6)}</b></div>
              <div><small>Entry Price</small><b>{fmtMarketPrice(positionAction.position.entry_price)}</b></div>
              <div><small>Mark Price</small><b>{fmtMarketPrice(positionAction.position.mark_price)}</b></div>
              <div><small>Leverage</small><b>{positionAction.position.leverage ? `${positionAction.position.leverage}x` : '--'}</b></div>
              <div><small>Margin</small><b>--</b></div>
              <div><small>Liquidation</small><b>{fmtNum(positionAction.position.liquidation_price)}</b></div>
              <div><small>Unrealized PnL</small><b className={(positionAction.position.unrealized_pnl || 0) >= 0 ? 'positive' : 'negative'}>{positionAction.position.unrealized_pnl === undefined ? '--' : signedUsdt(positionAction.position.unrealized_pnl)}</b></div>
              <div><small>PnL %</small><b>--</b></div>
              <div><small>Stop Loss</small><b>{fmtMarketPrice(positionAction.position.stop_loss)}</b></div>
              <div><small>TP1</small><b>{fmtMarketPrice(positionAction.position.tp1)}</b></div>
              <div><small>TP2</small><b>--</b></div>
              <div><small>TP3</small><b>--</b></div>
            </div>
            {positionAction.mode !== 'DETAILS' && <p className="positionActionWarning">This action uses the existing V25 live ownership and confirmation checks.</p>}
            {positionActionError && <div className="positionActionError" role="alert">{positionActionError}</div>}
            {positionAction.mode !== 'DETAILS' && <footer><button type="button" onClick={() => { setPositionAction(null); setPositionActionError('') }} disabled={positionActionBusy}>CANCEL</button><button type="button" className="dangerAction" onClick={() => void submitPositionAction()} disabled={positionActionBusy}>{positionActionBusy ? 'CLOSING POSITION...' : 'CLOSE POSITION'}</button></footer>}
          </section>
        </div>
      )}

      {selectedTrade && (
        <div className="masterTradeDrawerBackdrop" onClick={() => setSelectedTrade(null)}>
          <aside className="masterTradeDrawer" onClick={(event) => event.stopPropagation()}>
            <header>
              <div>
                <span>TRADE DETAIL</span>
                <h3>{selectedTrade.symbol}</h3>
              </div>
              <button type="button" onClick={() => setSelectedTrade(null)}>Close</button>
            </header>
            {/* İşlem detayı: yalnız sunucu kaydındaki bilgiler. Olmayan bilgi "Kaydedilmedi" yazar; tahmin yok. */}
            <div className="drawerMeta">
              <div><small>Yön</small><b className={selectedTrade.side === 'LONG' ? 'positive' : 'negative'}>{selectedTrade.side}</b></div>
              <div><small>Sonuç</small><b className={selectedTrade.realizedPnl > 0 ? 'positive' : selectedTrade.realizedPnl < 0 ? 'negative' : 'muted'}>{selectedTrade.realizedPnl > 0 ? 'KÂR' : selectedTrade.realizedPnl < 0 ? 'ZARAR' : 'BAŞA BAŞ'}</b></div>
              <div><small>Net kâr / zarar</small><b className={selectedTrade.realizedPnl >= 0 ? 'positive' : 'negative'}>{signedUsdt(selectedTrade.realizedPnl)}</b></div>
              <div><small>ROI (marjine göre)</small><b>{orRecorded(selectedTrade.pnlPercent, value => signedPct(value))}</b></div>
              <div><small>Planlanan giriş</small><b>{orRecorded(selectedTrade.entryPrice, value => `${fmtMarketPrice(value)}`)}</b></div>
              <div><small>Çıkış fiyatı</small><b>{orRecorded(selectedTrade.exitPrice, value => `${fmtMarketPrice(value)}`)}</b></div>
              <div><small>İlk stop</small><b>{orRecorded(selectedTrade.stopLoss, value => `${fmtMarketPrice(value)}`)}</b></div>
              <div><small>Miktar</small><b>{orRecorded(selectedTrade.quantity, value => fmtNum(value, 4))}</b></div>
              <div><small>Kaldıraç</small><b>{orRecorded(selectedTrade.leverage, value => `${value}x`)}</b></div>
              <div><small>Marjin</small><b>{orRecorded(selectedTrade.margin, value => usdtText(value))}</b></div>
              <div><small>Pozisyon büyüklüğü</small><b>{orRecorded(selectedTrade.notional, value => usdtText(value))}</b></div>
              <div><small>Başlangıç riski</small><b>{orRecorded(selectedTrade.initialRisk, value => usdtText(value))}</b></div>
              <div><small>Sonuç (R)</small><b>{orRecorded(selectedTrade.rMultiple, value => `${value >= 0 ? '+' : ''}${value.toFixed(2)}R`)}</b></div>
              <div><small>Komisyon</small><b>{orRecorded(selectedTrade.fees, value => `${fmtPnl(value)} USDT`)}</b></div>
              <div><small>Süre</small><b>{selectedTrade.duration ?? NOT_RECORDED}</b></div>
              <div><small>Kaynak</small><b>{selectedTrade.source}</b></div>
              <div><small>Kapanış nedeni</small><b>{tradeCloseReasonText(selectedTrade.closeReason)}</b></div>
              <div><small>Fonlama ücreti</small><b>{selectedTrade.fundingIncluded ? 'Net K/Z içinde' : 'Net K/Z içinde değil'}</b></div>
            </div>

            <div className="drawerSection">
              <h4>TRADE LIFECYCLE</h4>
              <div className="timelineList">
                {[
                  ['Emir gönderildi', fmtTradeTime(selectedTrade.orderSubmittedTime)],
                  ['Giriş gerçekleşti', fmtTradeTime(selectedTrade.openTime)],
                  ['TP1', `${orRecorded(selectedTrade.tp1, value => `${fmtMarketPrice(value)}`)}${selectedTrade.tp1Done || selectedTrade.closeReason === 'TP1' ? ' · Ulaşıldı' : ''}`],
                  ...(selectedTrade.breakevenTime ? [['Stop girişe çekildi', fmtTradeTime(selectedTrade.breakevenTime)]] : []),
                  ['TP2', `${orRecorded(selectedTrade.tp2, value => `${fmtMarketPrice(value)}`)}${selectedTrade.closeReason === 'TP2' ? ' · Ulaşıldı' : ''}`],
                  ['TP3', `${orRecorded(selectedTrade.tp3, value => `${fmtMarketPrice(value)}`)}${selectedTrade.closeReason === 'TP3' ? ' · Ulaşıldı' : ''}`],
                  ['Kapandı', `${fmtTradeTime(selectedTrade.closeTime)} · ${tradeCloseReasonText(selectedTrade.closeReason)}`],
                ].map(([event, detail], index) => (
                  <div key={`${event}-${index}`} className="timelineItem">
                    <span className="timelineDot" />
                    <div>
                      <strong>{event}</strong>
                      <small>{detail}</small>
                    </div>
                  </div>
                ))}

              </div>
            </div>
          </aside>
        </div>
      )}

    </section>
    </section>
    </PremiumWorkspace>
    </MasterTradePresentation>
  )
}
