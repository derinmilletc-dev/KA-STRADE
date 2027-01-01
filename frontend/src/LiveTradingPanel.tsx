// @ts-nocheck
import {isGuest, requireLogin} from '../../guest-mode'
import { Fragment, useEffect, useRef, useState , useSyncExternalStore} from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, BarChart3, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, X, SlidersHorizontal, CircleDollarSign, Info, Search, Eye, EyeOff, KeyRound, LockKeyhole, Power, RefreshCw, Send, ShieldAlert, ShieldCheck, TriangleAlert, UnlockKeyhole, Trash2, Wallet, PlayCircle } from 'lucide-react'
import { API_BASE } from './api'
import { fetchWithTimeout } from '../../master-trade-request'
import CoinLiveChart from './CoinLiveChart'
import {planForForm, type ReadPlan} from './coin-read-view'
import CoinbaseAlerts from './CoinbaseAlerts'
import {binanceAlertCall, usePriceAlerts} from './price-alert-api'
import {takeAlertSymbol} from './notification-link'
import {visibleInterval, clearVisibleInterval} from '../../visible-interval'
import { useLiveQuotes } from './useLiveQuotes'
import DcaPanel from './DcaPanel'
import { liveChangePercent, midPrice } from './live-quote'
import { analysisFillBlock, checkRows, clampStopToLeverage, priceMap, safeStopPct, stopDistance, switchSymbol, targetDistancePct } from './manual-order-state'
import { CheckList, DirectionCards, DayLimitCard, ElapsedSeconds, PriceMapView, SlideToConfirm, StatusPill, SummaryList, type SummaryItem } from './ManualTerminalParts'
import { AI_DISCLAIMER, STRONG_CONFIDENCE, alignment, strengthLabel, buildSignalMap, filterBySignal, leanText, sortByConfidence, sortCoins, type CoinFilter, type CoinSignal, type CoinSort, type SignalMap } from './coin-ranking'
import {CONNECTION_REQUEST_TIMEOUT_MS, connectionFailureMessage, connectionHttpMessage, redactConnectionMessage} from './exchange-connection-errors'
import { liveCopy } from '../../ui-copy'
import '../../live-ws.css'
import '../../connection-modern.css'
import '../../manual-order.css'
import '../../coin-picker.css'
import '../../manual-mobile.css'
import '../../manual-analysis-sheet.css'
import {askKais} from '../../kais-ask'
import {showToast} from '../../toast-center'
import {CoinIcon} from '../../src/components/CoinIcon'
import {useKaisErrorReaction} from '../../useKaisPageReactions'
import {useTradingPreferences} from '../../useTradingPreferences'
import MasterManualTerminal, {type ManualOrder, type ProtectionChange} from './MasterManualTerminal'
import {accountRequest} from '../../account-settings-api'
import {marginForLoss, preferredRiskMargin} from '../../account-risk-sizing'
import {computeGrid, GRID_MAX_COUNT, GRID_MIN_COUNT, type GridFilters, type GridInput, type GridLimits} from './gridMath'
import {explainGrid, suggestGridFix, maxAffordableMargin, riskSentence, liveSummary, rangeStatus, type LiveGridStats} from './gridDecision'
import GridSmartPlan from './GridSmartPlan'
import type {FiltersState} from './gridAlerts'
import SafetySummary from './SafetySummary'
import {FIX_BY_CHECK, fixTargetFor, type FixTarget} from '../../fix-target'
import './gridSetup.css'
import GridSuitabilityCard from './GridSuitabilityCard'
import {openPositionsRiskToStop} from './gridPortfolio'
import {MasterOnlyGate, PremiumWorkspace, TrialLiveGate, useMemberAccess} from '../../premium-access'
import OriginalV2LiveCard, {type OriginalV2EntryCheck, type OriginalV2LiveStatus, type OriginalPersistenceDiagnostics} from './OriginalV2LiveCard'
import LiveCockpit from './LiveCockpit'
import {beforeClose, trackOrder} from '../../order-flight'
import {addOpened, applyOpened, clearOpened, openedNow, subscribeOpened} from '../../order-overlay'
import {accountNetPnl, positionNetPnl} from '../../net-pnl'
import {LIVE_ORDER_SENT_EVENT, MANUAL_CLOSED_EVENT, MANUAL_INTENT_EVENT, MANUAL_MODE_EVENT, MANUAL_OPENED_EVENT, followSymbol, goPositions, markOrderPending, openLiveSheet, requestPositionsRefresh, takeIntentForOrder} from '../../trade-intent'
import {checkProtection} from './order-protection'
import {sameConfirm} from './confirm-text'
import {suggestVolatilityStop, type StopCandle} from './volatility-stop'
import MacroNotice from './MacroNotice'
import {readLiveStatusResponses, liveCredentialStatusMatches} from './live-status-read'
export {liveCredentialStatusMatches} from './live-status-read'

const CONNECT_GUIDE_VIDEO_URL = 'https://res.cloudinary.com/p159z5bv/video/upload/v1795954640/kaistrade/kaistrade/binance-connect-tutorial.mp4'
const CONNECT_GUIDE_POSTER_URL = 'https://res.cloudinary.com/p159z5bv/video/upload/so_6,w_960,h_1707,c_fill,q_auto:best/kaistrade/kaistrade/binance-connect-tutorial.jpg'

type LivePolicy = Record<string, unknown>
type LiveStatus = {
  manual_hedge?: {available: boolean; enabled: boolean} | null
  original_v2_live?: OriginalV2LiveStatus
  credentials?: {configured?: boolean; fingerprint?: string | null; storage?: string}
  connected?: boolean
  connection?: {last_checked?: string | null; last_error?: string | null; clock_offset_ms?: number | null}
  stream?: {status?: string; last_error?: string | null}
  armed?: boolean
  armed_until?: string | null
  live_lock_reason?: {code: string; message: string; at: string} | null
  account_rate_limit?: {pending_verification?: boolean; locked?: boolean; message?: string} | null
  auto_session_until?: string | null
  real_trading_locked?: boolean
  live_auto_trade?: boolean
  auto?: {enabled?: boolean; status?: string; last_decision?: string; last_error?: string | null; last_scan?: string | null; last_skip_reason?: string | null; last_cycle_stage?: string | null; session_until?: string | null}
  scanner?: {last_scan_at?: string | null; scanned_symbol_count?: number; candidate_symbols?: string[]; candidate_count?: number; selected_symbols?: string[]; selected_symbols_count?: number; last_skip_reason?: string | null; last_cycle_stage?: string | null}
  policy?: LivePolicy
  policy_acknowledged?: boolean
  consent?: {active?: boolean; held?: boolean; held_expires_at?: string | null; expires_at?: string | null; fingerprint?: string | null; reason?: string; scope_match?: boolean}
  authorization?: {valid?: boolean; expires_at?: string | null; reason?: string; scope_match?: boolean}
  readiness?: {ready?: boolean; gates?: Array<{key?: string; label?: string; passed?: boolean; detail?: string}>}
  account?: {wallet_balance?: number | null; available_balance?: number | null; margin_balance?: number | null; unrealized_pnl?: number | null; positions?: Array<Record<string, unknown>>; open_orders?: Array<Record<string, unknown>>}
  daily?: {realized_pnl?: number; pnl_source?: string; remaining_loss_budget?: number; entries?: number; consecutive_losses?: number; unverified_closures?: number}
  plans?: Array<Record<string, unknown> & {targets?: unknown[]; stop_loss?: unknown; protection_state?: string; protection_status?: string; exchange_protection?: {stop: boolean; tp1: boolean; tp2?: boolean; tp3: boolean}}>
  events?: Array<{kind?: string; message?: string; created_at?: string; symbol?: string; failures?: string[]}>
  emergency?: {active?: boolean; reason?: string | null; triggered_at?: string | null}
  recovery_ready?: boolean
  recovery_error?: string | null
  execution_state?: string
  reconciliation_required?: boolean
  reconciliation_diagnostic?: {exception_type?: string; exception_message?: string; reconciliation_stage?: string; source?: string; function?: string; line?: number; request_method?: string | null; request_path?: string | null; timestamp?: string | null}
  last_order_error?: {message?: string; symbol?: string | null; created_at?: string; failed_check?: string | null; checks?: Array<{check?: string; passed?: boolean; detail?: string}>} | null
}

type ConnectionStatus = {
  binance_allowlist_ips?: string[]
  vault?: {ready?: boolean}
  connections?: {LIVE?: {configured?: boolean; active?: boolean; last_test_ok?: boolean; fingerprint?: string | null; last_error?: string | null; account?: {wallet_balance?: number}}}
  binance_ban?: {
    active?: boolean
    blocked_until?: string | null
    remaining_seconds?: number
    message?: string | null
    source?: string | null
    egress_route?: string | null
    status_code?: number | null
    exchange_code?: number | null
    used_weight_1m?: number | null
  }
  safety?: {secrets_returned_to_browser?: boolean; connection_test_creates_orders?: boolean; live_orders_require_v25_gates?: boolean}
}

type ConnectionTestResult = {testedAt?: string; fingerprint?: string | null}
type ConnectionSaveResult = ConnectionStatus & {
  verification?: {readback_verified?: boolean; submitted_fingerprint?: string; stored_fingerprint?: string}
}
type ExternalHistory = {read_only?: boolean; label?: string; external_trades?: Array<Record<string, unknown>>; external_income?: Array<Record<string, unknown>>; errors?: Array<Record<string, unknown>>}

type OrderDraft = {symbol: string; direction: 'LONG' | 'SHORT'; order_type: 'MARKET' | 'LIMIT'; margin_usdt: string; leverage: string; limit_price: string; stop_loss: string; tp1: string; tp2: string; tp3: string; tp_split: TpSplit; limit_expiry_minutes: '' | '60' | '240' | '1440'}
// Manuel hedef payları (TP1-TP2-TP3, %); sunucu aynı listeyi doğrular.
type TpSplit = '60-20-20' | '50-30-20' | '40-30-30' | '34-33-33'
const TP_SPLITS: TpSplit[] = ['60-20-20', '50-30-20', '40-30-30', '34-33-33']
const LIMIT_EXPIRY_OPTIONS: Array<{value: OrderDraft['limit_expiry_minutes']; label: string}> = [{value: '', label: 'Süresiz'}, {value: '60', label: '1 saat'}, {value: '240', label: '4 saat'}, {value: '1440', label: '1 gün'}]
const tp1ShareOf = (split: TpSplit) => Number(split.split('-')[0]) / 100
const orderExtras = (o: OrderDraft) => ({tp_split: o.tp_split, limit_expiry_minutes: o.order_type === 'LIMIT' && o.limit_expiry_minutes ? Number(o.limit_expiry_minutes) : null})

export type SharedLiveStatus = LiveStatus
export type SharedConnectionStatus = ConnectionStatus

const normalizeCredentialFingerprint = (value: string | null | undefined) => (value || '').trim().toUpperCase().replace(/^SHA256:/, '')

type Props = {onShowPositions?: () => void; exchangeSlot?: ReactNode; demo?: boolean; practice?: boolean; onOpenManual?: () => void; active: boolean; symbol: string; analysis?: {direction?: string | null; confidence?: number; entry?: number; stop_loss?: number; tp1?: number; tp2?: number; tp3?: number} | null; masterTrade?: boolean; masterTradeTab?: 'analiz' | 'canli' | 'pozisyonlar' | 'baglanti'; sharedStatus?: LiveStatus | null; sharedStatusVerified?: boolean; sharedStatusError?: string; sharedStatusLoading?: boolean; sharedConnections?: ConnectionStatus | null; onRefreshStatus?: (force?: boolean) => Promise<void>}

const LIVE_V25 = `${API_BASE}/v25`
// Demo ikizi: aynı ekran, adresler demo motoruna gider (/binance-demo/cockpit = canlı /v25'in demo karşılığı).
const DEMO_TWIN = `${API_BASE}/binance-demo/cockpit`
const DEMO_BASE = `${API_BASE}/binance-demo`
const CONNECTIONS = `${API_BASE}/exchange-connections`
// Taslak: yalnız coin, yön, marjin ve kaldıraç kaydedilir (30 dk). Fiyata bağlı stop/hedef kaydedilmez; eski fiyatla emir hazırlanmasın.
// Kais AI sinyalleri sayfa içinde önbellekte tutulur: panel yeniden açılınca LONG/SHORT/Güçlü sekmeleri hemen görünür, arka planda tazelenir.
let signalsCache: SignalMap | null = null
const DRAFT_KEY = 'kt-manual-draft-v1'
const DRAFT_TTL_MS = 30 * 60 * 1000
type PreflightFix = {type: string; margin_usdt?: number; leverage?: number; notional_usdt?: number}
type PreflightCheck = {key: string; passed: boolean; detail: string; fix?: PreflightFix; fixes?: PreflightFix[]}
type PreflightState = {state: 'idle' | 'loading' | 'ready' | 'unknown'; checks: PreflightCheck[]}
type ManualDraft = {t: number; symbol: string; direction: 'LONG' | 'SHORT'; margin_usdt: string; leverage: string; step: number}
const readDraft = (): ManualDraft | null => {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) || 'null')
    if (!raw || typeof raw !== 'object' || Date.now() - Number(raw.t) > DRAFT_TTL_MS || typeof raw.symbol !== 'string' || !/^[A-Z0-9]{2,20}$/.test(raw.symbol)) return null
    return {t: raw.t, symbol: raw.symbol, direction: raw.direction === 'SHORT' ? 'SHORT' : 'LONG', margin_usdt: String(raw.margin_usdt ?? '10').slice(0, 12), leverage: String(raw.leverage ?? '1').slice(0, 4), step: Math.max(0, Math.min(3, Number(raw.step) || 0))}
  } catch { return null }
}
const writeDraft = (draft: ManualDraft | null) => { try { if (draft) window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); else window.sessionStorage.removeItem(DRAFT_KEY) } catch { /* depolama kapalı */ } }
const initialOrder = (symbol: string): OrderDraft => ({symbol, direction: 'LONG', order_type: 'MARKET', margin_usdt: '10', leverage: '1', limit_price: '', stop_loss: '', tp1: '', tp2: '', tp3: '', tp_split: '60-20-20', limit_expiry_minutes: ''})
type CoinRow = {symbol: string; display: string; price: number; change: number; volume: number; category?: string}
const RECENT_COINS_KEY = 'kaistrade-recent-coins'
const readRecentCoins = (): string[] => { try { const v = JSON.parse(localStorage.getItem(RECENT_COINS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [] } catch { return [] } }
const saveRecentCoin = (symbol: string) => { try { localStorage.setItem(RECENT_COINS_KEY, JSON.stringify([symbol, ...readRecentCoins().filter(item => item !== symbol)].slice(0, 6))) } catch { /* kayıt kapalı olabilir */ } }
const coinPrice = (value: number) => Number.isFinite(value) ? value.toLocaleString('tr-TR', {maximumFractionDigits: value < 1 ? 6 : value < 100 ? 4 : 2}) : '—'
const orderKey = (o: OrderDraft) => JSON.stringify([o.symbol, o.direction, o.order_type, o.margin_usdt, o.leverage, o.limit_price, o.stop_loss, o.tp1, o.tp2, o.tp3, o.tp_split, o.limit_expiry_minutes])
const text = (value: unknown) => value === null || value === undefined || value === '' ? '—' : String(value)
const signalPrice = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
const money = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const decimals = Math.abs(value) < 10 ? 4 : 2
  return `${value.toLocaleString('tr-TR', {maximumFractionDigits: decimals, minimumFractionDigits: decimals})} USDT`
}
const date = (value: unknown) => value ? new Date(String(value)).toLocaleString('tr-TR', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—'
const activityTime = (value: unknown) => value ? new Date(String(value)).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit', second: '2-digit'}) : '--:--:--'
const entryCheckLabel = (key: string) => ({
  owner_entry_authorization: 'OWNER canlı giriş yetkisi',
  owner_session_authority: 'OWNER oturum yetkisi',
  live_key_vault: 'OWNER Binance key kasası eşleşmesi',
  api_key_validation: 'Binance API anahtarı doğrulaması',
  signed_account_access: 'Binance hesap erişimi',
  auto_session_authorization: 'otomasyon oturumu yetkisi',
  auto_session_active: 'otomasyon oturumunun aktif olması',
  live_consent: '24 saatlik LIVE risk onayı',
  execution_lock: 'gerçek işlem/acil durdurma kilidi',
  recovery_readiness: 'LIVE recovery hazırlığı',
  one_way_mode: 'One-way hesap modu',
  multi_assets_mode: 'Multi-Assets modu',
  available_collateral: 'kullanılabilir teminat',
  minimum_quantity: 'Binance minimum miktar/notional',
  maximum_quantity: 'Binance maksimum miktar',
  risk_budget: 'işlem başı risk bütçesi',
  risk_reward: 'net getiri/risk eşiği',
  symbol_occupancy: 'sembolde açık pozisyon ve emir kontrolü',
  protection_readiness: 'Stop/TP koruma hazırlığı',
  isolated_margin: 'ISOLATED marjin ayarı',
  leverage: 'kaldıraç doğrulaması',
  liquidation_risk: 'likidasyon riski',
  fresh_live_credentials: 'gönderim öncesi taze LIVE yetkisi',
  entry_submission: 'emir gönderimi',
} as Record<string, string>)[key] || key.replaceAll('_', ' ')

// Onay yazısı büyük/küçük harf ve Türkçe i/ı/İ/I farkından bağımsız karşılaştırılır (telefonda küçük harf yazılsa da kabul edilir).
const sameConfirmText = (typed: string, expected: string) => sameConfirm(typed, expected)

export function liveBlockerMessage(status: LiveStatus | null, liveArmed: boolean): string {
  if (status === null) return 'Canlı işlem durumu alınamıyor.'
  if (!liveArmed && status.live_lock_reason?.message) return status.live_lock_reason.message
  if (status.account_rate_limit?.pending_verification) return status.account_rate_limit.message || 'Binance hesap doğrulaması bekleniyor; yeni girişler kapalı.'
  if (status.emergency?.active) return status.reconciliation_diagnostic?.exception_message && status.emergency.reason === 'LIVE_EXCEPTION'
    ? `${status.emergency.reason}: ${status.reconciliation_diagnostic.exception_message}`
    : status.emergency.reason || 'Acil durdurma aktif.'
  if (status.reconciliation_required || status.recovery_error || status.execution_state === 'UNKNOWN') return status.recovery_error || (status.reconciliation_required
    ? 'Canlı işleme devam etmeden önce uzlaştırma gerekir.' : 'Canlı işleme devam etmeden önce kurtarma gerekir.')
  if (!status.connected) return 'Canlı hesap bağlantısı gerekli.'
  if (status.authorization?.valid !== true) {
    const reason = status.authorization?.reason || status.consent?.reason || 'EXPIRED'
    const messages: Record<string, string> = {
      EXPIRED: '24 saatlik izin sona erdi.',
      TRADING_ACCOUNT_CHANGED: 'Doğrulanmış trading account değişti.',
      CREDENTIAL_CHANGED: 'API credentials değişti.',
      POLICY_CHANGED: 'Risk policy değişti; policy acknowledgement ve authorization yenilenmeli.',
      USER_CHANGED: 'Kullanıcı değişti.',
      RECOVERY_REQUIRED: '24 saatlik izin geçerli. Hesap kurtarma kontrolü bitince emir açılır; yeniden izin vermen gerekmiyor.',
      RECONCILIATION_REQUIRED: '24 saatlik izin geçerli. Hesap uzlaştırması bitince emir açılır; yeniden izin vermen gerekmiyor.',
      EMERGENCY_BLOCKED: 'Acil durdurma aktif. İzin geçerli ama önce acil durumu kaldırmalısın.',
    }
    return Object.hasOwn(messages, reason) ? messages[reason] : '24 saatlik LIVE authorization gerekli.'
  }
  if (status.readiness?.ready !== true) return 'ARM öncesi gereken güvenlik kontrolleri tamamlanmalı.'
  return liveArmed ? 'Engel yok.' : 'Canlı işlem onayı bekleniyor.'
}

type LiveGridOrder = {client_id: string; role: string; level: number; side: string; type: string; price: number; stop_price: number; qty: number; filled: number; status: string}
type LiveGridStatus = {
  enabled?: boolean; max_levels?: number; max_margin_usdt?: number; loop_running?: boolean
  grid: null | LiveGridRowT
  grids?: LiveGridRowT[]
  day?: {grids?: number; cycles?: number; realized_usdt?: number; fees_usdt?: number} | null
}
type LiveGridRowT = {grid_id: string; symbol: string; side: string; status: string; reason: string; position_qty: number; needs_user: boolean; orders: LiveGridOrder[]; alerts: Array<{level: string; text: string}>; stats?: LiveGridStats; updated_at?: number}
const LIVE_GRID_FINAL = ['STOPPED', 'COMPLETED', 'EMERGENCY_CLOSED']
const LIVE_GRID_STATUS_TEXT: Record<string, string> = {
  RUNNING: 'Çalışıyor', PAUSED: 'Durduruldu (açık pozisyon varsa stop/hedefle duruyor)', STOPPED: 'Bitti (stop çalıştı ya da kullanıcı durdurdu)', COMPLETED: 'Tamamlandı',
  EMERGENCY_CLOSED: 'Acil durduruldu, pozisyon kapandı (borsadan doğrulandı)', BLOCKED: 'DURDU: tutarsızlık bulundu, müdahale gerekiyor', INTERVENTION_REQUIRED: 'MÜDAHALE GEREKLİ: kapanış doğrulanamadı, borsayı elle kontrol et',
  CREATED: 'Hazırlanıyor', EMERGENCY: 'Acil durdurma sürüyor',
}

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === 'string' && payload.trim()) return payload
  if (payload && typeof payload === 'object') {
    const row = payload as {detail?: unknown; message?: unknown}
    if (typeof row.detail === 'string' && row.detail.trim()) return row.detail
    if (row.detail && typeof row.detail === 'object') {
      const detail = row.detail as {message?: unknown; msg?: unknown; reason?: unknown}
      const message = detail.message ?? detail.msg ?? detail.reason
      if (typeof message === 'string' && message.trim()) return message
    }
    if (Array.isArray(row.detail)) {
      const messages = row.detail.map(item => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && typeof (item as {msg?: unknown}).msg === 'string') return (item as {msg: string}).msg
        return ''
      }).filter(Boolean)
      if (messages.length) return messages.join(' · ')
    }
    if (typeof row.message === 'string') return row.message
  }
  return fallback
}

const showInView = (el: HTMLElement | null) => { el?.scrollIntoView?.({block: 'center', behavior: 'smooth'}) }

const DEMO_ENTRY_CHECKS = new Set(['live_status', 'global_binance_ban', 'original_session', 'connected', 'original_daily_loss', 'execution_state', 'ui_request'])

export default function LiveTradingPanel({onShowPositions, practice = false, exchangeSlot = null, onOpenManual, active, symbol, analysis, masterTrade, masterTradeTab, sharedStatus, sharedStatusVerified = true, sharedStatusError = '', sharedStatusLoading, sharedConnections, onRefreshStatus, demo = false}: Props) {
  const V25 = demo ? DEMO_TWIN : LIVE_V25
  const GRID = demo ? DEMO_BASE : V25
  const gridPath = (path: string) => demo ? path.replace('/grid/live', '/grid') : path
  const [originalNotice, setOriginalNotice] = useState('')
  const [connectionNotice, setConnectionNotice] = useState<{kind: 'info' | 'ok' | 'error'; text: string} | null>(null)
  const {freeTrial: trialMember, liveAllowed, userId, automationAllowed, openUpgrade} = useMemberAccess()
  const trialLive = trialMember && liveAllowed      // deneme üyesi: elle canlı işlem açık (günde 5 yeni pozisyon), otomasyon kapalı
  const freeTrial = trialMember && !liveAllowed     // deneme üyesi: canlı işlem tamamen kapalı
  const tradingDefaults = useTradingPreferences()
  const defaultsApplied = useRef(false)
  const [sizingNotice, setSizingNotice] = useState('')
  useEffect(() => {
    if (!active || (masterTrade && masterTradeTab !== 'canli') || defaultsApplied.current || !tradingDefaults.preferences) return
    defaultsApplied.current = true
    if (tradingDefaults.untouched() && tradingDefaults.preferences.trading_mode === 'AUTO') {
      document.getElementById('master-trade-auto-trade')?.focus({preventScroll: true})
    }
  }, [active, masterTrade, masterTradeTab, tradingDefaults.preferences, tradingDefaults.untouched])
  const [localStatus, setLocalStatus] = useState<LiveStatus | null>(null)
  const [localStatusVerified, setLocalStatusVerified] = useState(false)
  const [localStatusError, setLocalStatusError] = useState('')
  const [localConnections, setLocalConnections] = useState<ConnectionStatus | null>(null)
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null)
  const [credentials, setCredentials] = useState({apiKey: '', secretKey: '', accepted: false})
  const [keyCode, setKeyCode] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [ipCopied, setIpCopied] = useState(false)
  const [showConnectGuide, setShowConnectGuide] = useState(false)
  // Hesap bağlıyken anahtar kutuları kapalı durur; yalnız "Anahtarı değiştir" ile açılır.
  const [editKey, setEditKey] = useState(false)
  const [order, setOrder] = useState<OrderDraft>(() => {
    const base = initialOrder(symbol)
    const draft = readDraft()
    return draft ? {...base, symbol: draft.symbol, direction: draft.direction, margin_usdt: draft.margin_usdt, leverage: draft.leverage} : base
  })
  const [policyDraft, setPolicyDraft] = useState<LivePolicy | null>(null)
  const [confirm, setConfirm] = useState<{title: string;message: string;expected?: string;simple?: boolean;understanding?: boolean;mfa?: boolean;busyKey?: string;action: (code?: string) => Promise<void>} | null>(null)
  const [confirmUnderstood, setConfirmUnderstood] = useState(false)
  // Manuel işlem risk limitleri düzenleme penceresi (Pozisyonlar > Risk kutusu > Düzenle).
  const [riskEdit, setRiskEdit] = useState<Record<string, string> | null>(null)
  useEffect(() => setConfirmUnderstood(false), [confirm])
  const [confirmText, setConfirmText] = useState('')
  const [confirmCode, setConfirmCode] = useState('')
  const [busy, setBusy] = useState('')
  const [preTick, setPreTick] = useState(0)
  // Seçili coinin fiyatı Binance bookTicker akışından anlık gelir (liste ≤90 sn geriden gelir). Akış yoksa/bayatsa liste fiyatına dönülür.
  const liveFeed = useLiveQuotes(order.symbol ? [order.symbol] : [], Boolean(order.symbol) && active)
  const liveMidFor = (sym: string) => midPrice(liveFeed.quotes[String(sym || '').toUpperCase()], liveFeed.now)
  const [armPendingSync, setArmPendingSync] = useState(false)
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [openStep, setOpenStep] = useState<number | null>(null)
  const [universe, setUniverse] = useState<CoinRow[] | null>(null)
  const [universeError, setUniverseError] = useState(false)
  const [coinQuery, setCoinQuery] = useState('')
  // Telefon coin listesi: satırdaki analiz ikonundan açılan alttan sheet. Yalnız bu sembolü gösterir; seçimi ve listeyi bozmaz.
  const [anaSym, setAnaSym] = useState<string | null>(null)
  const {alerts: priceAlerts, reload: reloadAlerts} = usePriceAlerts(binanceAlertCall, anaSym !== null)
  const [pendingAlertSym, setPendingAlertSym] = useState<string | null>(() => takeAlertSymbol('binance'))   // bildirimden gelindiyse o coinin analiz ekranı açılır
  useEffect(() => {
    if (!pendingAlertSym || universe === null) return
    setPendingAlertSym(null)
    if (universe.some(row => row.symbol === pendingAlertSym)) setAnaSym(pendingAlertSym)
  }, [pendingAlertSym, universe])
  const [coinOpen, setCoinOpen] = useState(false)
  // Kais AI analiz sıralaması (yalnız gösterim): coin -> {LONG %, SHORT %, ana yön}. Alınamazsa liste hacme göre kalır.
  const [signals, setSignals] = useState<SignalMap | null>(() => signalsCache)
  const [signalsError, setSignalsError] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [coinFilter, setCoinFilter] = useState<CoinFilter>('all')
  const [coinSort, setCoinSort] = useState<CoinSort>('confidence')
  const [riskLossInput, setRiskLossInput] = useState('')
  const [manualStep, setManualStep] = useState(() => { const draft = readDraft(); return draft ? draft.step : 0 })
  useEffect(() => {
    if (!order.symbol) return
    writeDraft({t: Date.now(), symbol: order.symbol, direction: order.direction, margin_usdt: order.margin_usdt, leverage: order.leverage, step: manualStep})
  }, [order.symbol, order.direction, order.margin_usdt, order.leverage, manualStep])
  // Canlı kokpitteki "Manuel emir" bölümü açık mı: coin listesi ve risk önizlemesi bu bölüm açıkken de yüklenir.
  const [manualPanelOpen, setManualPanelOpen] = useState(false)
  // Master > Canlı İşlem üstündeki Manuel | Otomatik anahtarı (tarayıcıda hatırlanır). Manuel: Meta Trade tarzı tek ekran.
  const [liveMode, setLiveModeState] = useState<'manual' | 'auto'>(() => { if (isGuest()) return 'manual'; try { return window.localStorage.getItem('kt-live-mode') === 'manual' ? 'manual' : 'auto' } catch { return 'auto' } })
  const setLiveMode = (mode: 'manual' | 'auto') => { if (isGuest()) { if (mode === 'auto') requireLogin(); return } setLiveModeState(mode); try { window.localStorage.setItem('kt-live-mode', mode) } catch { /* depolama kapalı */ } }
  const manualTerminalOn = Boolean(masterTrade && (masterTradeTab ?? 'canli') === 'canli' && liveMode === 'manual')
  const [oneClickLocal, setOneClickLocal] = useState<boolean | null>(null)
  // Emir gönderildikten sonra manuel işlem ekranı bir sonraki açılışta en baştan, boş başlar (eski coin/stop/hedef kalmaz).
  const orderSentRef = useRef(false)
  const resetManualForm = () => {
    orderSentRef.current = false
    setOrder(initialOrder(symbol)); setManualStep(0); setOrderDone(null)
    setReviewedKey(''); setReviewResult(null); setLevelsFromAnalysis(false); setStopPick(null)
    setFromStudio(''); setRiskLossInput(''); setAutoFill(false); setManualMode('single'); setModeLocked(false); setGridAutoPct(null)
    setNotice({kind: 'info', text: ''}); writeDraft(null)
  }
  const resetManualFormRef = useRef(resetManualForm)
  resetManualFormRef.current = resetManualForm
  useEffect(() => { if (manualPanelOpen && orderSentRef.current) resetManualFormRef.current() }, [manualPanelOpen])
  useEffect(() => {
    const onOpened = () => { if (orderSentRef.current) resetManualFormRef.current() }
    // Panel kapanınca (çarpı, dış alan, Esc) form sıfırlanır: bir sonraki açılış ilk adımdan, güncel fiyat ve skorlarla başlar.
    const onClosed = () => resetManualFormRef.current()
    window.addEventListener(MANUAL_OPENED_EVENT, onOpened)
    window.addEventListener(MANUAL_CLOSED_EVENT, onClosed)
    return () => { window.removeEventListener(MANUAL_OPENED_EVENT, onOpened); window.removeEventListener(MANUAL_CLOSED_EVENT, onClosed) }
  }, [])
  // Kais Rehber strateji seçicisi: paneli doğrudan DCA (ya da istenen emir türü) sekmesinde açar.
  useEffect(() => {
    const onMode = (event: Event) => {
      const mode = (event as CustomEvent<{mode?: string}>).detail?.mode
      if (mode === 'dca' || mode === 'grid' || mode === 'single') { setManualMode(mode); setModeLocked((event as CustomEvent<{lock?: boolean}>).detail?.lock === true) }
    }
    window.addEventListener(MANUAL_MODE_EVENT, onMode)
    return () => window.removeEventListener(MANUAL_MODE_EVENT, onMode)
  }, [])
  // Manuel emir "Dalgaya göre" stop önerisi: yalnız form alanlarını doldurur, emir göndermez.
  const [volStopBusy, setVolStopBusy] = useState(false)
  const [volStopNote, setVolStopNote] = useState<{symbol: string; text: string; tone: 'ok' | 'warn'} | null>(null)
  const [manualMode, setManualMode] = useState<'single' | 'grid' | 'dca'>('single')
  // Kais Rehber DCA seçiliyken panel doğrudan DCA ekranıdır: emir türü sekmeleri gizlenir.
  const [modeLocked, setModeLocked] = useState(false)
  const [gridFilters, setGridFilters] = useState<{state: FiltersState; data: GridFilters | null; error: string}>({state: 'idle', data: null, error: ''})
  const [grid, setGrid] = useState({lower: '', upper: '', count: '5', margin: '50', leverage: '2', stop: ''})
  const [liveGrid, setLiveGrid] = useState<LiveGridStatus | null>(null)
  const [recentCoins, setRecentCoins] = useState<string[]>(() => readRecentCoins())
  const [reviewedKey, setReviewedKey] = useState('')
  // Emir sonrası özet ekranı ve analiz stüdyosundan gelen coin (yalnız görünüm; emir akışı aynı).
  const [orderDone, setOrderDone] = useState<{symbol: string; direction: string; type: string; margin: number; leverage: number; entry: number; stop: number} | null>(null)
  const [fromStudio, setFromStudio] = useState('')
  // Stüdyodan gelince analiz seviyeleri (giriş, stop, hedefler) hazır doldurulur; emir yine kullanıcı onayıyla gider.
  const [autoFill, setAutoFill] = useState(false)
  const [gridAutoPct, setGridAutoPct] = useState<number | null>(null)
  const [levelsFromAnalysis, setLevelsFromAnalysis] = useState(false)
  // "Stop ve hedef" adımında hangi hazır öneri uygulandı: Kais analizi, Dalgaya göre ya da Stop %N. Seçili kutu belli olsun diye
  // tutulur; stop/hedefler elle değişince, coin ya da yön değişince temizlenir (öneri artık geçerli olmaz).
  const [stopPick, setStopPick] = useState<'analysis' | 'vol' | 'none' | number | null>(null)
  const stopPickEpoch = useRef(0)
  useEffect(() => { stopPickEpoch.current += 1; setStopPick(null) }, [order.symbol, order.direction])
  useEffect(() => {
    const apply = () => {
      const intent = takeIntentForOrder()
      if (!intent) return
      setOrder(current => {
        const next = switchSymbol(current, intent.symbol)
        const withDirection = intent.direction ? {...next, direction: intent.direction} : next
        const levels = intent.levels
        // Kais'in hazırladığı seviyeler yalnızca formu doldurur; dry-run, izin, ARM ve yazılı onay aynen geçerlidir.
        return levels ? {...withDirection, order_type: 'MARKET', stop_loss: String(levels.stop_loss), tp1: String(levels.tp1), tp2: String(levels.tp2), tp3: String(levels.tp3),
          ...(levels.margin_usdt ? {margin_usdt: String(levels.margin_usdt)} : {}), ...(levels.leverage ? {leverage: String(levels.leverage)} : {})} : withDirection
      })
      orderSentRef.current = false
      setFromStudio(intent.symbol); setOrderDone(null); setReviewedKey(''); setReviewResult(null); setManualStep(1)
      setAutoFill(!intent.mode && !intent.levels); setLevelsFromAnalysis(false)
      if (intent.mode === 'grid') { setManualMode('grid'); setGridAutoPct(intent.pct ?? 5) } else setManualMode('single')
    }
    apply()
    window.addEventListener(MANUAL_INTENT_EVENT, apply)
    return () => window.removeEventListener(MANUAL_INTENT_EVENT, apply)
  }, [])
  useEffect(() => {
    if (!autoFill) return
    const direction = analysis?.direction
    if (!analysis || !Number.isFinite(Number(analysis.entry)) || analysisFillBlock(order.symbol, symbol)) return
    setAutoFill(false)
    if (direction !== 'LONG' && direction !== 'SHORT') return
    fillAnalysis(); setLevelsFromAnalysis(true)
  }, [autoFill, analysis, order.symbol, symbol]) // eslint-disable-line react-hooks/exhaustive-deps
  // Stüdyodan "Grid ile aç": analizdeki fiyata göre aralık ve stop otomatik doldurulur (önizleme; emir göndermez).
  useEffect(() => {
    if (gridAutoPct === null) return
    const price = Number(analysis?.entry)
    if (!(price > 0) || analysisFillBlock(order.symbol, symbol)) return
    const side = order.direction === 'SHORT' ? 'SHORT' : 'LONG'
    const sgn = side === 'LONG' ? -1 : 1
    const near = price * (1 + sgn * 0.005), far = price * (1 + sgn * gridAutoPct / 100), stopAt = price * (1 + sgn * (gridAutoPct + 1.5) / 100)
    const fmt = (value: number) => String(Number(value.toPrecision(6)))
    setGrid(current => ({...current, lower: fmt(Math.min(near, far)), upper: fmt(Math.max(near, far)), stop: fmt(stopAt)}))
    setGridAutoPct(null)
  }, [gridAutoPct, analysis, order.symbol, order.direction, symbol])
  useEffect(() => {
    if (!autoFill) return
    const timer = window.setTimeout(() => setAutoFill(false), 12000)
    return () => window.clearTimeout(timer)
  }, [autoFill])
  // Emir sonrası: Binance'ten güncel durum birkaç kez okunur (yalnız okuma), koruma kontrolü buna göre görünür.
  useEffect(() => {
    if (!orderDone || orderDone.type === 'LIMIT') return
    const timers = [700, 2500, 6000, 12000].map(delay => window.setTimeout(() => { void refresh(true, true) }, delay))   // taze okuma: yeni pozisyon ekranda hemen görünsün
    return () => timers.forEach(timer => window.clearTimeout(timer))
  }, [orderDone]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active || universe !== null || !(openStep === 3 || manualPanelOpen || manualTerminalOn || !masterTrade)) return
    const controller = new AbortController()
    void fetchWithTimeout(`${API_BASE}/markets?all=true&tradfi=true`, {signal: controller.signal}).then(async response => {
      if (!response.ok) throw new Error('markets')
      const rows = await response.json() as CoinRow[]
      setUniverse(Array.isArray(rows) ? rows.filter(row => row && typeof row.symbol === 'string').sort((left, right) => Number(right.volume || 0) - Number(left.volume || 0)) : [])
      setUniverseError(false)
    }).catch(error => { if (error?.name !== 'AbortError') setUniverseError(true) })
    return () => controller.abort()
  }, [active, masterTrade, openStep, manualPanelOpen, manualTerminalOn, universe])
  useEffect(() => {
    // Canlı İşlem sekmesi açıkken sinyaller önceden yüklenir (panel açılınca beklemesin); hata olursa 8 sn sonra yeniden denenir.
    if (!active) return
    let cancelled = false
    let controller: AbortController | null = null
    let retry = 0
    const load = () => {
      window.clearTimeout(retry)
      controller?.abort()
      controller = new AbortController()
      void fetchWithTimeout(`${API_BASE}/analysis-universe?interval=15m&limit=100`, {signal: controller.signal}, 60000).then(async response => {
        if (!response.ok) throw new Error('analysis-universe')
        const map = buildSignalMap(await response.json())
        if (cancelled) return
        if (Object.keys(map).length === 0) throw new Error('empty')
        signalsCache = map
        setSignals(map); setSignalsError(false)
      }).catch(error => {
        if (cancelled || error?.name === 'AbortError') return
        setSignalsError(true)
        retry = window.setTimeout(load, 8000)
      })
    }
    load()
    const timer = visibleInterval(load, 90000)
    return () => { cancelled = true; controller?.abort(); window.clearTimeout(retry); clearVisibleInterval(timer) }
  }, [active])
  const [riskPrev, setRiskPrev] = useState<{notional: number; margin: number; loss: number; stopPct: number; maxStopPct: number; capped: boolean} | {error: string} | null>(null)
  useEffect(() => {
    if (!active || !masterTrade || (openStep !== 3 && !manualPanelOpen)) { setRiskPrev(null); return }
    const row = (universe ?? []).find(item => item.symbol === order.symbol)
    const entry = order.order_type === 'LIMIT' ? Number(order.limit_price) : order.symbol === symbol && Number.isFinite(Number(analysis?.entry)) ? Number(analysis?.entry) : Number(row?.price)
    const stop = Number(order.stop_loss)
    const margin = Number(order.margin_usdt)
    const leverage = Number(order.leverage)
    if (![entry, stop, margin, leverage].every(value => Number.isFinite(value) && value > 0) || entry === stop || margin < 5 || margin > 300 || !Number.isInteger(leverage) || leverage < 1 || leverage > 50) { setRiskPrev(null); return }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchWithTimeout(`${V25}/risk/preview`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({entry, stop_loss: stop, margin_usdt: margin, leverage, manual: true}), signal: controller.signal}).then(async response => {
        const payload: any = await response.json().catch(() => null)
        if (!response.ok) { setRiskPrev({error: errorMessage(payload, 'Risk hesabı yapılamadı.')}); return }
        setRiskPrev({notional: Number(payload.notional_usdt), margin: Number(payload.margin_usdt), loss: Number(payload.estimated_stop_loss_usdt), stopPct: Number(payload.stop_distance_pct), maxStopPct: Number(payload.max_stop_distance_pct), capped: Boolean(payload.capped)})
      }).catch(error => { if (error?.name !== 'AbortError') setRiskPrev(null) })
    }, 500)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [active, masterTrade, openStep, manualPanelOpen, order.symbol, order.order_type, order.limit_price, order.stop_loss, order.margin_usdt, order.leverage, analysis?.entry, symbol, universe])
  // Ön kontrol: gerçek gönderimdeki hesap kapıları (pozisyon sınırı, maruziyet, risk bütçesi, bakiye, coin doluluğu) emir gitmeden
  // okunur ve sihirbazın üstünde gösterilir. Yalnız okuma; emir göndermez. Okunamazsa gönderim engellenmez (gerçek kapılar yine çalışır).
  const [preflight, setPreflight] = useState<PreflightState>({state: 'idle', checks: []})
  const preRow = (universe ?? []).find(item => item.symbol === order.symbol)
  const preEntry = order.order_type === 'LIMIT' ? Number(order.limit_price) : order.symbol === symbol && Number.isFinite(Number(analysis?.entry)) ? Number(analysis?.entry) : Number(preRow?.price)
  const preEntryBucket = Number.isFinite(preEntry) && preEntry > 0 ? Number(preEntry.toPrecision(3)) : 0
  useEffect(() => {
    if (!active || !masterTrade || (openStep !== 3 && !manualPanelOpen)) { setPreflight({state: 'idle', checks: []}); return }
    const margin = Number(order.margin_usdt)
    const leverage = Number(order.leverage)
    if (!order.symbol || !(margin >= 5 && margin <= 300) || !Number.isInteger(leverage) || leverage < 1 || leverage > 50) { setPreflight({state: 'idle', checks: []}); return }
    const stop = Number(order.stop_loss)
    const levels = preEntry > 0 && stop > 0 && preEntry !== stop ? {entry: preEntry, stop_loss: stop} : {}
    const controller = new AbortController()
    setPreflight(current => current.state === 'ready' ? current : {state: 'loading', checks: current.checks})
    const timer = window.setTimeout(() => {
      void fetchWithTimeout(`${V25}/order/preflight`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({symbol: order.symbol, direction: order.direction, margin_usdt: margin, leverage, ...levels}), signal: controller.signal}).then(async response => {
        const payload: any = await response.json().catch(() => null)
        if (!response.ok || !payload || !Array.isArray(payload.checks) || payload.ok === null) { setPreflight({state: 'unknown', checks: []}); return }
        const toFix = (raw: any): PreflightFix | undefined => raw && typeof raw.type === 'string' ? {type: raw.type, margin_usdt: Number.isFinite(Number(raw.margin_usdt)) ? Number(raw.margin_usdt) : undefined, leverage: Number.isFinite(Number(raw.leverage)) ? Number(raw.leverage) : undefined, notional_usdt: Number.isFinite(Number(raw.notional_usdt)) ? Number(raw.notional_usdt) : undefined} : undefined
        setPreflight({state: 'ready', checks: payload.checks.filter((item: any) => item && typeof item.key === 'string' && typeof item.detail === 'string').map((item: any) => ({key: item.key, passed: item.passed === true, detail: item.detail, fix: toFix(item.fix), fixes: Array.isArray(item.fixes) ? item.fixes.map(toFix).filter((fix: PreflightFix | undefined): fix is PreflightFix => Boolean(fix)) : undefined}))})
      }).catch(error => { if (error?.name !== 'AbortError') setPreflight({state: 'unknown', checks: []}) })
    }, 700)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [active, masterTrade, openStep, manualPanelOpen, manualStep, order.symbol, order.direction, order.order_type, order.margin_usdt, order.leverage, order.stop_loss, preEntryBucket, preTick])
  // Hazır öneri (Kais analizi, dalgaya göre, yüzde stop) seçilince kayıp, işlem başına limiti aşıyorsa teminat limite sığacak şekilde
  // küçültülür ve ekranda söylenir; böylece öneri en sonda "risk limiti" hatasına takılmaz. Elle girilen stopa dokunulmaz.
  const fitKey = useRef('')
  useEffect(() => {
    if (stopPick === null && !levelsFromAnalysis) { fitKey.current = ''; return }
    const stop = Number(order.stop_loss), margin = Number(order.margin_usdt), leverage = Number(order.leverage)
    const limit = numericPolicy('max_loss_per_trade', 0)
    if (!(limit > 0 && preEntry > 0 && stop > 0 && margin > 0 && leverage >= 1)) return
    const key = `${order.symbol}|${order.direction}|${order.stop_loss}`
    if (fitKey.current === key) return
    fitKey.current = key
    const distance = Math.abs(preEntry - stop) / preEntry
    if (!(distance > 0 && distance < 1) || margin * leverage * distance <= limit * 0.97) return
    const available = Number(status?.account?.available_balance)
    const result = marginForLoss({lossUsdt: Math.floor(limit * 0.97 * 100) / 100, available: available > 0 ? available : 1e9, entry: preEntry, stop, leverage})
    if (result.margin !== null && result.margin < margin) {
      setOrder(current => ({...current, margin_usdt: String(result.margin)}))
      const text = `Öneri risk limitine sığsın diye teminatı ${result.margin} USDT yaptım (stopta en fazla ≈ ${limit} USDT kayıp). Değiştirebilirsin.`
      setSizingNotice(text); setNotice({kind: 'ok', text})
    } else if (result.margin === null) {
      const text = `Bu stop, işlem başına ${limit} USDT kayıp limitine sığmıyor (teminat 5 USDT'nin altına düşer). Stopu yaklaştır ya da limiti artır.`
      setSizingNotice(text); setNotice({kind: 'error', text})
    }
  }, [stopPick, levelsFromAnalysis, order.stop_loss, order.symbol, order.direction, preEntryBucket])
  useEffect(() => {
    if (!active || manualMode !== 'grid' || !order.symbol) { setGridFilters({state: 'idle', data: null, error: ''}); return }
    const controller = new AbortController()
    setGridFilters({state: 'loading', data: null, error: ''})
    void fetchWithTimeout(`${GRID}/grid/filters?symbol=${encodeURIComponent(order.symbol)}`, {signal: controller.signal}).then(async response => {
      const payload: any = await response.json().catch(() => null)
      if (!response.ok) { setGridFilters({state: 'error', data: null, error: errorMessage(payload, 'Borsa kuralları okunamadı.')}); return }
      const tick = Number(payload?.tickSize), step = Number(payload?.stepSize), min = Number(payload?.minNotional)
      if (!(tick > 0) || !(step > 0) || !(min >= 0)) { setGridFilters({state: 'error', data: null, error: 'Yanıt geçersiz'}); return }
      setGridFilters({state: 'ok', data: {tickSize: tick, stepSize: step, minNotional: min}, error: ''})
    }).catch(error => { if (error?.name !== 'AbortError') setGridFilters({state: 'error', data: null, error: 'Bağlantı kurulamadı'}) })
    return () => controller.abort()
  }, [active, manualMode, order.symbol])
  const [strategyInfo, setStrategyInfo] = useState(false)
  const [externalHistory, setExternalHistory] = useState<ExternalHistory | null>(null)
  const [reviewResult, setReviewResult] = useState<{message: string; notional?: number; estimated_stop_loss_usdt?: number} | null>(null)
  const [credentialModalOpen, setCredentialModalOpen] = useState(false)
  const [refreshPending, setRefreshPending] = useState(true)
  const [adoptionCandidate, setAdoptionCandidate] = useState<{
    symbol: string
    candidatePlan: any
    confirmToken: string
  } | null>(null)
  const [notice, setNotice] = useState<{kind: 'info' | 'ok' | 'error'; text: string}>({kind: 'info', text: 'LIVE başlatılmadı. Gerçek emir kilidi varsayılan olarak kapalıdır.'})
  useKaisErrorReaction(notice)
  const refreshInFlight = useRef(false)
  const actionInFlight = useRef(false)
  const confirmationOpen = useRef(false)
  confirmationOpen.current = confirm !== null
  const status = sharedStatus !== undefined ? sharedStatus : localStatus
  const statusVerified = sharedStatus !== undefined ? sharedStatusVerified : localStatusVerified
  const connections = sharedConnections !== undefined ? sharedConnections : localConnections
  const statusLoading = sharedStatusLoading ?? refreshPending
  const backendBan = connections?.binance_ban

  useEffect(() => {
    if (rateLimitSeconds === null || rateLimitSeconds <= 0) return
    const timer = window.setInterval(() => setRateLimitSeconds(current => current === null ? null : Math.max(0, current - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [rateLimitSeconds])

  useEffect(() => {
    if (backendBan?.active !== true) return
    const seconds = Number(backendBan.remaining_seconds)
    if (Number.isFinite(seconds) && seconds > 0) {
      setRateLimitSeconds(Math.ceil(seconds))
    }
  }, [backendBan?.active, backendBan?.blocked_until, backendBan?.remaining_seconds])

  const isConnectionAction = (path: string) => ['/test', '/save', '/activate'].includes(path)
  const rateLimitMessage = (seconds: number | null) => seconds && seconds > 0
    ? `Binance bağlantısı geçici olarak hız sınırına ulaştı. Tekrar denemeden önce ${seconds} saniye bekleyin.`
    : 'Binance bağlantısı geçici olarak hız sınırına ulaştı.'

  const opened = useSyncExternalStore(subscribeOpened, openedNow)
  const call = async <T,>(base: string, path: string, options: RequestInit = {}): Promise<T> => {
    if (rateLimitSeconds !== null && rateLimitSeconds > 0 && base === CONNECTIONS && isConnectionAction(path)) throw new Error(rateLimitMessage(rateLimitSeconds))
    const headers = new Headers(options.headers)
    if (options.body) headers.set('Content-Type', 'application/json')
    const connectionAction = base === CONNECTIONS && isConnectionAction(path)
    let response: Response
    try {
      const {timeoutMs, ...requestOptions} = options as RequestInit & {timeoutMs?: number}
      response = await fetchWithTimeout(`${base}${path}`, {...requestOptions, headers}, connectionAction ? CONNECTION_REQUEST_TIMEOUT_MS : timeoutMs)
    } catch (error) {
      if (connectionAction) throw new Error(connectionFailureMessage(error, [credentials.apiKey, credentials.secretKey]))
      throw error
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch (error) {
      if (connectionAction) throw new Error(response.ok
        ? connectionFailureMessage(error, [credentials.apiKey, credentials.secretKey])
        : connectionHttpMessage(response.status, 'Sunucu geçerli bir hata açıklaması döndürmedi.', [credentials.apiKey, credentials.secretKey]))
      throw error
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After'))
      const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 0
      setRateLimitSeconds(seconds)
      throw new Error(rateLimitMessage(seconds || null))
    }
    if (!response.ok) {
      if (connectionAction) throw new Error(connectionHttpMessage(response.status,
        errorMessage(payload, 'Sunucu bir sebep bildirmedi; bağlantı ve kasa durumunu kontrol edin.'),
        [credentials.apiKey, credentials.secretKey]))
      const statusLabel = response.status === 423
        ? 'LIVE KİLİTLİ / GATE BLOCKED'
        : response.status === 502
          ? (/belirsiz|kilitlendi|uzlaştır/i.test(errorMessage(payload, '')) ? 'BELİRSİZ YÜRÜTME / MANUEL İNCELEME GEREKLİ' : 'BORSA REDDETTİ')
          : response.status === 503
            // 503 her zaman bakım modu değildir (günlük defter / Binance okuma sorunu da 503 döner); yalnız sunucu açıkça söylerse "bakım" yazılır.
            ? ((payload as {detail?: {code?: unknown}} | null)?.detail?.code === 'MAINTENANCE_MODE' ? 'BAKIM MODU / YENİ GİRİŞLER KAPALI' : 'GEÇİCİ SORUN / YENİ GİRİŞ DURDU')
            : `LIVE HTTP ${response.status}`
      throw new Error(`${statusLabel}: ${errorMessage(payload, 'LIVE isteği reddedildi.')}`)
    }
    return payload as T
  }

  const refresh = async (quiet = true, fresh = false) => {
    if (!onRefreshStatus && (refreshInFlight.current || confirmationOpen.current)) return
    setRefreshPending(true)
    if (onRefreshStatus) {
      try {
        await onRefreshStatus(fresh || !quiet)
        return true
      } catch (error) {
        if (!quiet) setNotice({kind: 'error', text: error instanceof Error ? error.message : 'LIVE durumu okunamadı.'})
        return false
      }
      finally { setRefreshPending(false) }
    }
    refreshInFlight.current = true
    try {
      const [statusResponse, connectionResponse] = await readLiveStatusResponses(setLocalConnections)
      const connectionResult = await connectionResponse.json() as ConnectionStatus
      const nextStatus = await statusResponse.json() as LiveStatus
      if (confirmationOpen.current) return
      setLocalConnections(connectionResult)
      if (!statusResponse.ok) throw new Error(errorMessage(nextStatus, `Canlı hesap durumu alınamadı (HTTP ${statusResponse.status}).`))
      if (!liveCredentialStatusMatches(nextStatus, connectionResult)) {
        throw new Error('LIVE durumu ile kayıtlı Binance anahtarı uyuşmuyor; yeni girişler kapalı.')
      }
      setLocalStatus(nextStatus)
      setLocalStatusVerified(true)
      setLocalStatusError('')
      setPolicyDraft(current => current || nextStatus.policy || {})
      return true
    } catch (error) {
      setLocalStatusVerified(false)
      setLocalStatusError(error instanceof Error ? error.message : 'LIVE durumu okunamadı.')
      if (!quiet) setNotice({kind: 'error', text: error instanceof Error ? error.message : 'LIVE durumu okunamadı.'})
      return false
    } finally {
      refreshInFlight.current = false
      setRefreshPending(false)
    }
  }

  useEffect(() => {
    if (!active) return
    setOrder(initialOrder(symbol))
    setConfirm(null)
    setConfirmText('')
    setConfirmCode('')
    void refresh()
    const timer = visibleInterval(() => void refresh(), 10000)
    return () => { if (timer !== undefined) clearVisibleInterval(timer) }
  }, [active, symbol, Boolean(onRefreshStatus)])

  const run = async (key: string, action: () => Promise<void>, success: string): Promise<boolean> => {
    if (actionInFlight.current) return false
    actionInFlight.current = true
    setBusy(key)
    const connectionAction = ['test', 'save', 'connect', 'connect-save'].includes(key)
    if (connectionAction) setConnectionNotice({kind: 'info', text: 'Binance bağlantısı doğrulanıyor; hiçbir emir gönderilmiyor.'})
    try {
      await action()
      // Durum okuması bir kez takılırsa işlem başarılı olsa bile hata göstermeyelim: kısa bekleyip bir kez daha oku (kullanıcı tekrar basmak zorunda kalmasın).
      let verified = await refresh()
      if (!verified) { await new Promise(resolve => window.setTimeout(resolve, 900)); verified = await refresh() }
      if (!verified) throw new Error('İşlem sonrasında LIVE durumu doğrulanamadı; tekrar göndermeden önce durumu kontrol edin.')
      if (success) setNotice({kind: 'ok', text: success})
      if (success && !connectionAction) showToast({body: success, tone: 'ok'})
      if (connectionAction) setConnectionNotice({kind: 'ok', text: success})
      return true
    }
    catch (error) {
      const message = connectionAction ? connectionFailureMessage(error, [credentials.apiKey, credentials.secretKey])
        : error instanceof Error ? error.message : 'LIVE işlemi tamamlanamadı.'
      setNotice({kind: 'error', text: message})
      if (connectionAction) setConnectionNotice({kind: 'error', text: message})
      await refresh()
      setNotice({kind: 'error', text: message})
      return false
    }
    finally { actionInFlight.current = false; setBusy('') }
  }

  const liveConnection = connections?.connections?.LIVE
  const globalBanActive = Boolean(backendBan?.active && (rateLimitSeconds ?? backendBan?.remaining_seconds ?? 0) > 0)
  const banCountdown = Math.max(0, rateLimitSeconds ?? backendBan?.remaining_seconds ?? 0)
  const banCountdownText = `${String(Math.floor(banCountdown / 3600)).padStart(2, '0')}:${String(Math.floor((banCountdown % 3600) / 60)).padStart(2, '0')}:${String(banCountdown % 60).padStart(2, '0')}`
  const banUntilText = backendBan?.blocked_until
    ? new Date(backendBan.blocked_until).toLocaleString('tr-TR', {day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'})
    : null
  const globalBanMessage = globalBanActive
    ? `Binance geçici olarak engelledi; bitiş saati: ${banUntilText ?? 'sunucudan alınamadı'}. Kalan süre: ${banCountdownText}.`
    : ''
  const configured = Boolean(liveConnection?.configured || status?.credentials?.configured)
  const connected = Boolean(status?.connected)
  const marketDataConnected = status?.stream?.status === 'CANLI'
  const emergency = Boolean(status?.emergency?.active)
  const recoveryRequired = Boolean(emergency || status?.reconciliation_required || status?.recovery_error || status?.execution_state === 'UNKNOWN')
  const protectionGate = status?.readiness?.gates?.find(gate => /protection|koruma/i.test(`${gate.key} ${gate.label}`))
  const recoveryState = recoveryRequired ? 'REQUIRED' : status?.recovery_ready === true ? 'READY' : 'UNKNOWN'
  const readinessReady = status?.readiness?.ready === true
  const authorizationValid = status?.authorization?.valid === true
  const authorizationReason = status?.authorization?.reason || status?.consent?.reason || 'EXPIRED'
  // 24 saatlik izin kendi başına geçerli ama sistem engeli (kurtarma / uzlaştırma / acil durum) var: yeniden "izin ver" işe yaramaz.
  const consentHeld = status?.consent?.held === true
  const permissionBlocked = !authorizationValid && consentHeld
  const authorizationReasonText = authorizationReason === 'EXPIRED'
    ? '24 saatlik izin sona erdi.'
    : authorizationReason === 'TRADING_ACCOUNT_CHANGED'
      ? 'Doğrulanmış trading account değişti.'
      : authorizationReason === 'CREDENTIAL_CHANGED'
        ? 'API credentials değişti.'
        : authorizationReason === 'POLICY_CHANGED'
          ? 'Risk policy değişti; policy acknowledgement ve authorization yenilenmeli.'
          : authorizationReason === 'USER_CHANGED'
            ? 'Kullanıcı değişti.'
            : authorizationReason === 'RECOVERY_REQUIRED'
              ? 'Recovery tamamlanmadan authorization kullanılamaz.'
              : authorizationReason === 'RECONCILIATION_REQUIRED'
                ? 'Reconciliation tamamlanmadan authorization kullanılamaz.'
                : authorizationReason === 'EMERGENCY_BLOCKED'
                  ? 'Emergency block aktif.'
                  : '24 saatlik LIVE authorization gerekli.'
  const riskGate = status?.readiness?.gates?.find(gate => /risk|policy|limit|safety|guven/i.test(`${gate.key} ${gate.label}`)) || {passed: false}
  const activePlans = status?.plans?.filter(plan => !['CLOSED', 'CANCELLED', 'CLOSED_CONFIRMED'].includes(String(plan.status || '').toUpperCase())).length ?? 0
  const noActivePositionOrPlan = (status?.account?.positions || []).length === 0 && activePlans === 0
  const protectionState = recoveryRequired ? 'BLOCKED' : noActivePositionOrPlan ? 'READY' : activePlans === 0 ? 'EXTERNAL' : protectionGate ? protectionGate.passed ? 'READY' : 'REQUIRED' : 'UNKNOWN'
  const protectionReady = protectionState === 'READY'
  const exposure = (status?.account?.positions || []).reduce((sum, item) => sum + Math.abs(Number(item.notional || item.positionAmt || 0)), 0)
  const executionLocked = !statusVerified || status === null || status.real_trading_locked !== false
  const gateState = (patterns: RegExp[]) => {
    if (!status) return 'UNKNOWN'
    const gate = status.readiness?.gates?.find(item => patterns.some(pattern => pattern.test(`${item.key} ${item.label}`)))
    return gate ? gate.passed ? 'READY' : 'BLOCKED' : 'UNKNOWN'
  }
  const connectionReady = status !== null && connections !== null && connected
  const connectionState = status === null || connections === null ? 'UNKNOWN' : connected ? 'CONNECTED' : 'NOT CONNECTED'
  useEffect(() => {
    if (!active || manualMode !== 'grid') return
    let cancelled = false
    const load = () => { void call<LiveGridStatus>(GRID, gridPath('/grid/live/status')).then(result => { if (!cancelled) setLiveGrid(result) }).catch(() => { if (!cancelled) setLiveGrid(null) }) }
    load()
    const timer = visibleInterval(load, 5000)
    return () => { cancelled = true; clearVisibleInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, manualMode])
  const liveArmed = Boolean(status?.armed && status.real_trading_locked === false)
  const armState = !statusVerified || status === null ? 'UNKNOWN' : liveArmed ? 'READY' : 'LOCKED'
  const riskState = riskGate ? riskGate.passed ? 'READY' : 'BLOCKED' : gateState([/risk/i, /policy/i, /limit/i, /safety/i, /guven/i])
  const exposureGate = gateState([/exposure/i, /notional/i])
  const exposureState = exposureGate !== 'UNKNOWN' ? exposureGate : status === null ? 'UNKNOWN' : exposure === 0 ? 'READY' : 'BLOCKED'
  const activePlanState = status === null ? 'UNKNOWN' : activePlans ? 'CONFLICT' : 'READY'
  const emergencyState = status === null ? 'UNKNOWN' : emergency ? 'ACTIVE' : 'CLEAR'
  const policy = policyDraft || status?.policy || {}
  const selectedAutoTimeframe = String(policy.interval ?? status?.policy?.interval ?? '15m')
  const savedAutoTimeframe = String(status?.policy?.interval ?? '15m')
  const autoTimeframeSupported = selectedAutoTimeframe === '15m' && savedAutoTimeframe === '15m'
  const autoTimeframeMessage = "LIVE Auto Trade yalnızca 15m zaman diliminde çalışır. Başlatmak için timeframe'i 15m seçip politikayı kaydedin."
  const timeframeWarning = !autoTimeframeSupported ? <div className="liveNotice error" role="alert" data-testid="live-auto-timeframe-warning"><TriangleAlert aria-hidden="true"/><span>{autoTimeframeMessage} Timeframe: {selectedAutoTimeframe !== '15m' ? selectedAutoTimeframe : savedAutoTimeframe}.</span></div> : null
  const autoReady = Boolean(!freeTrial && !trialLive && automationAllowed !== false && autoTimeframeSupported && status && connections && authorizationValid && connectionReady && armState === 'READY' && !executionLocked && readinessReady && riskState === 'READY' && exposureState === 'READY' && activePlanState === 'READY' && protectionState === 'READY' && recoveryState === 'READY' && emergencyState === 'CLEAR')
  const originalEntryChecks: OriginalV2EntryCheck[] = []
  const originalRuntime = status?.original_v2_live
  if (status && originalRuntime) {
    const addCheck = (key: string, label: string, passed: boolean, reason: string) => {
      originalEntryChecks.push({key, label, passed, reason})
    }
    const originalSessionActive = originalRuntime.enabled === true
      && originalRuntime.paused !== true
      && (originalRuntime.session?.remaining_seconds ?? 0) > 0
    const autoSessionExpiresAt = status.auto_session_until ? Date.parse(status.auto_session_until) : Number.NaN
    const autoSessionActive = status.live_auto_trade === true
      && Number.isFinite(autoSessionExpiresAt)
      && autoSessionExpiresAt > Date.now()
    const accountRateLimited = status.account_rate_limit?.locked === true || status.account_rate_limit?.pending_verification === true
    // Engel yalnız paylaşımlı Render IP'sindeyse canlı strateji sabit IP'li korumalı yoldan taramaya devam eder.
    const hasGlobalBanStatus = backendBan?.active === false || backendBan?.live_scanning_continues === true
    const originalDaily = originalRuntime.daily
    const originalDailyLossReady = originalDaily?.locked === false
      && typeof originalDaily.loss === 'number'
      && Number.isFinite(originalDaily.loss)
      && typeof originalDaily.limit === 'number'
      && Number.isFinite(originalDaily.limit)
      && originalDaily.loss < originalDaily.limit
    const policyNumber = (key: string) => {
      const value = status.policy?.[key]
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
    }
    const dailyTradeLimitRaw = status.policy?.daily_trade_limit
    const dailyTradeUnlimited = dailyTradeLimitRaw === 0 || Boolean(status.original_v2_live)
    const dailyTradeLimit = dailyTradeUnlimited ? null : policyNumber('daily_trade_limit')
    const dailyLossLimit = policyNumber('daily_loss_limit')
    // Sahip kararı: canlı Original V2'de ardışık kayıp sınırı yok (sunucu 0 = kapalı uygular).
    const consecutiveLossUnlimited = status.policy?.consecutive_loss_limit === 0 || Boolean(status.original_v2_live)
    const consecutiveLossLimit = consecutiveLossUnlimited ? null : policyNumber('consecutive_loss_limit')
    const dailyEntries = status.daily?.entries
    const realizedPnl = status.daily?.realized_pnl
    const consecutiveLosses = status.daily?.consecutive_losses
    const openPnl = status.account?.unrealized_pnl
    const unverifiedClosures = status.daily?.unverified_closures
    const releaseGateText: Record<string, {label: string; passed: string; failed: string}> = {
      credentials: {label: 'API anahtarının hesap kasasında olması', passed: 'LIVE anahtarı kayıtlı; değerleri gösterilmez.', failed: 'Hesap kasasında kullanılabilir LIVE API anahtarı yok.'},
      local_consent: {label: 'LIVE izin süresi', passed: 'LIVE izin kapısı geçti.', failed: 'LIVE izni geçerli değil.'},
      read_only: {label: 'Binance hesap snapshot’ı', passed: 'İmzalı hesap snapshot’ı hazır.', failed: 'İmzalı Binance hesap snapshot’ı hazır değil.'},
      one_way: {label: 'One-way pozisyon modu', passed: 'Hesap One-way modunda.', failed: 'Hesap One-way modunda değil.'},
      policy: {label: 'Risk politikası onayı', passed: 'Güncel risk politikası onaylı.', failed: 'Güncel risk politikası onayı yok.'},
      demo_certificate: {label: 'Demo sertifikası / LIVE izni', passed: 'Gerekli Demo sertifikası veya LIVE izni mevcut.', failed: 'Gerekli Demo sertifikası / LIVE izni tamamlanmamış.'},
    }
    addCheck('live_status', 'Güncel LIVE durumu', statusVerified === true, statusVerified ? 'Sunucu durumu doğrulandı.' : 'Sunucu durumu doğrulanmadı; eski bilgiyle girişe izin verilmez.')
    addCheck('global_binance_ban', 'Binance genel engeli', hasGlobalBanStatus, hasGlobalBanStatus
      ? backendBan?.live_scanning_continues === true ? 'Engel yalnız paylaşımlı sunucu IP\'sinde; canlı tarama sabit IP\'den sürüyor.' : 'Aktif Binance genel engeli yok.'
      : backendBan?.active === true
        ? globalBanMessage || `Binance geçici engel aktif${banUntilText ? ` – bitiş saati ${banUntilText}` : '; bitiş saati sunucudan alınamadı'}.`
        : 'Binance engel durumu doğrulanamadı; girişe izin verilmez.')
    const knownFillLock = originalRuntime.fill_lock === null || typeof originalRuntime.fill_lock?.active === 'boolean'
    const fillLockReady = knownFillLock && originalRuntime.fill_lock?.active !== true
    addCheck('fill_lock', 'Dolum güvenlik kilidi', fillLockReady, fillLockReady ? 'Dolum güvenlik kilidi aktif değil.' : originalRuntime.fill_lock?.active === true ? 'Dolum güvenlik kilidi aktif; OWNER incelemesi gerekiyor.' : 'Dolum kilidi durumu doğrulanamadı.')
    addCheck('original_session', 'Original V2 oturumu', originalSessionActive, originalSessionActive ? 'Original V2 oturumu açık ve süresi devam ediyor.' : 'Original V2 oturumu kapalı veya süresi dolmuş.')
    addCheck('auto_session', 'Canlı otomasyon oturumu', autoSessionActive, autoSessionActive ? 'Canlı otomasyon oturumu etkin.' : 'Canlı otomasyon oturumu etkin değil veya süresi dolmuş.')
    addCheck('connected', 'Binance hesap bağlantısı', status.connected === true, status.connected === true ? 'Hesap bağlantısı ve snapshot hazır.' : 'Binance hesap bağlantısı veya güncel hesap snapshot’ı hazır değil.')
    addCheck('account_rate_limit', 'Binance hesap hız sınırı', !accountRateLimited, accountRateLimited ? 'Binance hesap doğrulaması / hız sınırı beklemede.' : 'Hesap hız sınırı kilidi yok.')
    addCheck('credentials', 'Kayıtlı LIVE API anahtarı', status.credentials?.configured === true, status.credentials?.configured === true ? 'Hesap kasasında kayıtlı; anahtar veya secret gösterilmez.' : 'Hesap kasasında kullanılabilir LIVE API anahtarı yok.')
    const authorizationReady = status.authorization?.valid === true && status.authorization.scope_match === true
    addCheck('authorization', 'LIVE yetkilendirmesi', authorizationReady, authorizationReady ? 'LIVE yetkisi geçerli ve hesap kapsamı eşleşiyor.' : authorizationReasonText)
    addCheck('real_trading_lock', 'Gerçek işlem kilidi', status.real_trading_locked === false, status.real_trading_locked === false ? 'Gerçek işlem kilidi kapalı.' : 'Gerçek işlem kilidi açık veya durumu doğrulanamadı.')
    const executionKnown = typeof status.execution_state === 'string' && status.execution_state.length > 0
    const executionBlockedNow = status.execution_state === 'UNKNOWN' || status.reconciliation_required === true || status.emergency?.active === true
    const executionPassed = executionKnown && !executionBlockedNow
    const executionReason = status.emergency?.active === true
      ? 'Acil durdurma aktif.'
      : status.reconciliation_required === true || status.execution_state === 'UNKNOWN'
        ? 'Belirsiz emir veya uzlaştırma çözülmeden yeni giriş yapılamaz.'
        : executionPassed
          ? `Yürütme durumu belirsiz değil (${status.execution_state === 'LOCKED' ? 'beklemede' : status.execution_state}).`
          : 'Yürütme durumu sunucudan alınamadı.'
    addCheck('execution_state', 'Yürütme / uzlaştırma durumu', executionPassed, executionReason)
    addCheck('recovery', 'LIVE recovery', status.recovery_ready === true && !status.recovery_error, status.recovery_ready === true && !status.recovery_error ? 'LIVE recovery tamamlandı.' : 'LIVE recovery tamamlanmadı veya hata bekliyor.')
    addCheck('original_daily_loss', 'Original V2 günlük kayıp sınırı', originalDailyLossReady, originalDailyLossReady
      ? `Günlük kayıp ${money(originalDaily?.loss)} / limit ${money(originalDaily?.limit)}; kilit yok.`
      : originalDaily?.locked === true ? 'Original V2 günlük kayıp kilidi aktif.' : 'Original V2 günlük kayıp durumu doğrulanamadı veya limit doldu.')
    const dailyTradesReady = dailyTradeUnlimited
      || (typeof dailyEntries === 'number' && dailyTradeLimit !== null && dailyEntries < dailyTradeLimit)
    addCheck('daily_trades', 'Günlük işlem adedi', dailyTradesReady, dailyTradeUnlimited
      ? `Bugün ${typeof dailyEntries === 'number' ? dailyEntries : 0} işlem; günlük işlem sınırı yok.`
      : dailyTradesReady
      ? `Bugün ${dailyEntries}/${dailyTradeLimit} işlem; günlük sınır içinde.`
      : typeof dailyEntries === 'number' && dailyTradeLimit !== null
        ? `Günlük işlem sınırı doldu (${dailyEntries}/${dailyTradeLimit}).`
        : 'Günlük işlem sayısı veya limit doğrulanamadı.')
    const dailyLossReady = typeof realizedPnl === 'number' && dailyLossLimit !== null && realizedPnl > -dailyLossLimit
    addCheck('daily_loss', 'Günlük gerçekleşen kayıp sınırı', dailyLossReady, dailyLossReady
      ? `Günlük gerçekleşen PnL ${money(realizedPnl)}; limit içinde.`
      : typeof realizedPnl === 'number' && dailyLossLimit !== null
        ? `Günlük kayıp limiti doldu (${money(realizedPnl)} / -${money(dailyLossLimit)}).`
        : 'Günlük gerçekleşen PnL veya limit doğrulanamadı.')
    const openLossReady = typeof openPnl === 'number' && dailyLossLimit !== null && openPnl > -dailyLossLimit
    addCheck('open_loss', 'Açık zarar sınırı', openLossReady, openLossReady
      ? `Açık PnL ${money(openPnl)}; sınır içinde.`
      : typeof openPnl === 'number' && dailyLossLimit !== null
        ? `Açık zarar sınırı doldu (${money(openPnl)} / -${money(dailyLossLimit)}).`
        : 'Açık PnL veya zarar limiti doğrulanamadı.')
    const consecutiveLossReady = consecutiveLossUnlimited
      || (typeof consecutiveLosses === 'number' && consecutiveLossLimit !== null && consecutiveLosses < consecutiveLossLimit)
    addCheck('consecutive_losses', 'Ardışık kayıp sınırı', consecutiveLossReady, consecutiveLossUnlimited
      ? `Ardışık kayıp ${typeof consecutiveLosses === 'number' ? consecutiveLosses : 0} · sınır yok.`
      : consecutiveLossReady
      ? `Ardışık kayıp ${consecutiveLosses}/${consecutiveLossLimit}; sınır içinde.`
      : typeof consecutiveLosses === 'number' && consecutiveLossLimit !== null
        ? `Ardışık kayıp sınırı doldu (${consecutiveLosses}/${consecutiveLossLimit}).`
        : 'Ardışık kayıp verisi veya limit doğrulanamadı.')
    const verifiedPnlReady = unverifiedClosures === 0
    addCheck('verified_closures', 'Kapanış / PnL doğrulaması', verifiedPnlReady, verifiedPnlReady ? 'Doğrulanmamış kapanış yok.' : typeof unverifiedClosures === 'number' ? `${unverifiedClosures} kapanışın PnL doğrulaması bekliyor.` : 'Kapanış doğrulama durumu alınamadı.')
    const readinessGates = status.readiness?.gates
    readinessGates?.forEach((gate, index) => {
      const gateText = releaseGateText[gate.key || '']
      const passed = gate.passed === true
      addCheck(`readiness_${gate.key || index}`, gateText?.label || 'Ek LIVE güvenlik kapısı', passed, gateText
        ? (passed ? gateText.passed : gateText.failed)
        : (passed ? 'Sunucunun ek LIVE güvenlik kapısı geçti.' : 'Sunucunun ek LIVE güvenlik kapısı geçmedi.'))
    })
    const readinessPassed = status.readiness?.ready === true
      && Array.isArray(readinessGates)
      && readinessGates.every(gate => gate.passed === true)
    addCheck('readiness', 'Genel LIVE hazırlık kapıları', readinessPassed, readinessPassed ? 'Sunucunun LIVE hazırlık kapıları tamam.' : 'Bir veya daha fazla LIVE hazırlık kapısı tamam değil.')
    addCheck('ui_request', 'Devam eden ekran işlemi', !busy, busy ? 'Başka bir ekran işlemi sürüyor; tamamlanmasını bekleyin.' : 'Bekleyen ekran işlemi yok.')
    // Demo: gerçek para kapıları (gerçek işlem kilidi, LIVE hazırlık vb.) uygulanmaz; yoksa "yeni giriş beklemede" yanlış görünür.
    if ((originalRuntime as {demo?: boolean}).demo === true) {
      originalEntryChecks.splice(0, originalEntryChecks.length, ...originalEntryChecks.filter(check => DEMO_ENTRY_CHECKS.has(check.key)))
    }
  }
  // İzin (24 sa risk izni + ARM) ayrı adım değil: emir gönderilirken sunucu kendisi açar (auto_authorize_manual).
  const manualOrderReady = Boolean(!freeTrial && statusVerified && status && connected && !recoveryRequired && !emergency)
  const setPolicy = (key: string, value: unknown) => setPolicyDraft(current => ({...(current || {}), [key]: value}))
  const numericPolicy = (key: string, fallback: number) => Number(policy[key] ?? fallback)
  const hourlyModel = status?.original_v2_live?.entry_model === 'pullback_1h'
  const RISK_FIELDS = [
    {key: 'max_margin_per_trade', label: 'İşlem başı en fazla marjin', unit: 'USDT', min: 5, max: 300, int: false, hint: '5 – 300'},
    {key: 'max_loss_per_trade', label: 'İşlem başı en fazla kayıp (stopta)', unit: 'USDT', min: 0.5, max: 25, int: false, hint: '0,5 – 25'},
    {key: 'daily_loss_limit', label: 'Günlük zarar limiti', unit: 'USDT', min: 5, max: 1_000_000, int: false, hint: 'en az 5'},
    {key: 'max_leverage', label: 'En yüksek kaldıraç', unit: 'x', min: 1, max: 50, int: true, hint: '1 – 50'},
    {key: 'max_positions', label: 'Aynı anda en fazla pozisyon', unit: 'adet', min: 1, max: 5, int: true, hint: '1 – 5'},
  ] as const
  const openRiskEdit = (suggest?: Partial<Record<string, number>>) => {
    if (!status?.policy) { setNotice({kind: 'error', text: 'Risk limitleri henüz okunamadı; durumu yenileyip tekrar dene.'}); return }
    setRiskEdit(Object.fromEntries(RISK_FIELDS.map(field => [field.key, String(suggest?.[field.key] ?? status.policy?.[field.key] ?? '')])))
  }
  // Günlük zarar limiti %90'a gelince (ya da dolunca) uyarı kartı; manuel emir ekranında ve otomatik işlem ekranında ortak.
  const dayLimitValue = numericPolicy('daily_loss_limit', NaN)
  const dayUsedLoss = Math.max(0, -Number(status?.daily?.realized_pnl ?? 0), -Number(status?.account?.unrealized_pnl ?? 0))
  const dayUsedPct = Number.isFinite(dayLimitValue) && dayLimitValue > 0 ? dayUsedLoss / dayLimitValue * 100 : 0
  const suggestedDayLimit = Number.isFinite(dayLimitValue) ? Math.min(1000, Math.max(5, Math.ceil(dayLimitValue * 1.5 / 5) * 5)) : null
  const renderDayLimitCard = (onSuggest: () => void, onEdit: () => void, note?: string) => dayUsedPct >= 90
    ? <DayLimitCard used={dayUsedLoss} limit={dayLimitValue} suggested={suggestedDayLimit} onSuggest={onSuggest} onEdit={onEdit} note={note}/>
    : null
  // Türkçe klavyede ondalık ayıracı virgül gelir (50,5); noktaya çevrilip okunur.
  const riskNumber = (text: string) => Number(String(text ?? '').trim().replace(/\s/g, '').replace(',', '.'))
  const riskEditProblem = (form: Record<string, string>) => {
    for (const field of RISK_FIELDS) {
      const value = riskNumber(form[field.key])
      if (form[field.key].trim() === '' || !Number.isFinite(value) || value < field.min || value > field.max || (field.int && !Number.isInteger(value))) return `${field.label}: ${field.hint}${field.int ? ' arası tam sayı' : ' arası bir sayı'} olmalı.`
    }
    return ''
  }
  const saveRiskEdit = () => {
    if (!riskEdit || riskEditProblem(riskEdit)) return
    const values = Object.fromEntries(RISK_FIELDS.map(field => [field.key, riskNumber(riskEdit[field.key])]))
    setRiskEdit(null)
    setConfirm({
      title: 'Manuel işlem risk limitlerini kaydet',
      message: `Yeni limitler: marjin ${values.max_margin_per_trade} USDT, işlem başı kayıp ${values.max_loss_per_trade} USDT, günlük limit ${values.daily_loss_limit} USDT, kaldıraç ${values.max_leverage}x, en fazla ${values.max_positions} pozisyon. Kaydedince varsa otomatik işlem durur; yeni limitleri sen onaylamış olursun ve manuel emirler bu limitlerle devam eder.`,
      simple: true, understanding: true, busyKey: 'policy',
      action: async () => {
        await call<LiveStatus>(V25, '/policy', {method: 'PUT', body: JSON.stringify({...(status?.policy ?? {}), ...values, understood: true})})
        await call<LiveStatus>(V25, '/policy/acknowledge', {method: 'POST', body: JSON.stringify({understood: true})})
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const updatePolicy = () => {
    setConfirm({
      title: 'LIVE risk politikasını kaydet',
      message: 'Politika değişikliği otomasyonu durdurur ve risk onayını geçersiz kılar. Sunucu limitleri ve diğer güvenlik kapıları korunur.',
      simple: true, understanding: true,
      action: async () => {
        await call<LiveStatus>(V25, '/policy', {method: 'PUT', body: JSON.stringify({...policy, understood: true})})
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const testConnection = () => run('test', async () => {
    const body = credentials.apiKey && credentials.secretKey ? {mode: 'LIVE', api_key: credentials.apiKey, secret_key: credentials.secretKey} : {mode: 'LIVE'}
    const result = await call<{ok?: boolean; fingerprint?: string | null; account?: {tested_at?: string}}>(CONNECTIONS, '/test', {method: 'POST', body: JSON.stringify(body)})
    if (result?.ok !== true) throw new Error('Binance bağlantı testi başarıyla doğrulanmadı; bağlantı kapalı kaldı.')
    setTestResult({testedAt: result.account?.tested_at, fingerprint: result.fingerprint})
  }, 'LIVE API erişimi doğrulandı; test bağlantısı emir oluşturmadı.')

  const connectAndSave = () => {
    if (!credentials.apiKey || !credentials.secretKey || keyCode.length < 6) {
      setNotice({kind: 'error', text: 'LIVE API Key, Secret Key ve güncel 2FA kodunu girin.'})
      return
    }
    // Açık işlem ya da belirsiz yürütme durumu varken hesap değişimi: sade onay sorulur, evet denirse tek seferde geçilir.
    const openNow = (status?.account?.positions?.length ?? 0) > 0 || recoveryRequired
    if (openNow && !window.confirm('Açık işlem var. Yeni hesaba geçmek istiyor musun?\n\nEski hesaptaki açık işlem KaisTrade\'den yönetilmez; stop ve kapatmayı Binance uygulamasından sen yapmalısın. Yeni hesapta emir kilidi kapalı başlar.')) return
    setTestResult(null)
    void run('connect-save', async () => {
      let saved = false
      try {
        const result = await call<ConnectionSaveResult>(CONNECTIONS, '/save', {method: 'POST', body: JSON.stringify({
          mode: 'LIVE', api_key: credentials.apiKey, secret_key: credentials.secretKey,
          confirmation: 'CANLI KASAYA KAYDET',
          totp_code: keyCode,
          ...(openNow ? {acknowledge_open_exposure: true} : {}),
        })})
        const connection = result.connections?.LIVE
        const fingerprint = normalizeCredentialFingerprint(connection?.fingerprint)
        if (
          connection?.configured !== true || connection.active !== true || connection.last_test_ok !== true
          || result.verification?.readback_verified !== true || !fingerprint
          || fingerprint !== normalizeCredentialFingerprint(result.verification.submitted_fingerprint)
          || fingerprint !== normalizeCredentialFingerprint(result.verification.stored_fingerprint)
        ) throw new Error('Sunucu yeni kasa kaydının anahtar kimliğini doğrulamadı; bağlantı açılmadı.')
        saved = true
        setCredentials({apiKey: '', secretKey: '', accepted: false})
        if (!await refresh()) throw new Error('Güncel LIVE durumu okunamadı; bağlantı isteği gönderilmedi.')
        const activation = await call<LiveStatus>(CONNECTIONS, '/activate', {method: 'POST', body: JSON.stringify({
          mode: 'LIVE', confirmation: 'CANLI SALT OKUNUR BAĞLANTIYI AÇ',
          expected_fingerprint: connection.fingerprint,
        })})
        if (activation.connected !== true) throw new Error('Sunucu salt-okunur hesap bağlantısının açıldığını doğrulamadı.')
        setEditKey(false)
      } catch (error) {
        const phase = saved ? 'Anahtar kasada kayıtlı; salt-okunur bağlantı doğrulanamadı.' : 'Yeni anahtar kaydı doğrulanamadı; bağlantı açılmadı.'
        throw new Error(`${phase} ${connectionFailureMessage(error, [credentials.apiKey, credentials.secretKey])}`)
      } finally {
        setKeyCode('')
      }
    }, 'API anahtarı şifreli kasaya kaydedildi ve LIVE hesabı salt-okunur bağlandı. Emir kilidi kapalı kaldı.')
  }

  const recoverSession = () => {
    setConfirm({
      title: 'LIVE oturumunu geri bağla', expected: 'LIVE OTURUMUNU GERİ BAĞLA', mfa: true,
      message: 'Aynı OWNER hesabının şifreli Binance anahtarıyla hesap durumu yenilenir. Anahtarı tekrar girmeniz gerekmez; açık pozisyonlar ve mevcut güvenlik kilitleri korunur. Emir gönderilmez.',
      action: async code => {
        const result = await call<{ok: boolean; entries_enabled: boolean; orders_created: boolean}>(V25, '/session/recover', {
          method: 'POST', body: JSON.stringify({confirmation: 'LIVE OTURUMUNU GERİ BAĞLA', totp_code: code}),
        })
        if (result.ok !== true || result.entries_enabled !== false || result.orders_created !== false) throw new Error('Oturum geri bağlama sonucu doğrulanamadı.')
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const deactivateCredentials = () => {
    setConfirm({
      title: 'LIVE bağlantısını kapat', expected: 'BAĞLANTIYI KAPAT',
      message: 'Yeni emir yetkileri ve otomasyon sıfırlanır. Açık pozisyonlar kapatılmaz; korumaları Binance üzerinden kontrol edin.',
      action: async () => {
        await call(CONNECTIONS, '/deactivate', {method: 'POST', body: JSON.stringify({mode:'LIVE', confirmation:'BAĞLANTIYI KAPAT'})})
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const deleteCredentials = () => {
    setConfirm({
      title: 'LIVE anahtarını sil', expected: 'ANAHTARI KALICI SİL',
      message: 'Önce bağlantı kapatılmalıdır. Doğrulanmış açık pozisyon varsa sunucu silmeyi reddeder. Şifreli anahtar bu oturumdan kalıcı silinir; gerçek emir gönderilmez.',
      action: async () => {
        await call(CONNECTIONS, '/credentials', {method:'DELETE', body:JSON.stringify({mode:'LIVE', confirmation:'ANAHTARI KALICI SİL'})})
        setCredentials({apiKey:'', secretKey:'', accepted:false})
        setTestResult(null)
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const disconnectBinance = () => {
    setConfirm({
      title: 'Binance bağlantısını kes', expected: 'BAĞLANTIYI KES',
      message: 'Yeni emir yetkileri ve otomasyon kapanır, kayıtlı API anahtarı sunucudan kalıcı silinir. Açık pozisyonlar kapatılmaz; korumalarını Binance üzerinden kontrol et. Açık pozisyon varsa sunucu silmeyi reddeder.',
      action: async () => {
        if (connected) await call(CONNECTIONS, '/deactivate', {method: 'POST', body: JSON.stringify({mode:'LIVE', confirmation:'BAĞLANTIYI KAPAT'})})
        await call(CONNECTIONS, '/credentials', {method:'DELETE', body: JSON.stringify({mode:'LIVE', confirmation:'ANAHTARI KALICI SİL'})})
        setCredentials({apiKey:'', secretKey:'', accepted:false})
        setTestResult(null)
      },
    })
    setConfirmText('')
    setConfirmCode('')
  }

  const armLive = () => {
    if (freeTrial) {setNotice({kind:'error',text:'LIVE işlem MASTER TRADE ile açılır'});return}
    if (!authorizationValid) {
      setNotice({kind: 'error', text: authorizationReasonText})
      return
    }
    if (!readinessReady) {
      setNotice({kind: 'error', text: 'LIVE ARM için tüm backend readiness gate’leri PASS olmalıdır.'})
      return
    }
    setConfirm({title: 'LIVE ARM onayı', message: 'Gerçek hesapta yeni emir kilidi açılır. Sunucu güvenlik kontrolleri korunur; otomasyon başlamaz.', simple: true, understanding: true, action: async () => {
      await call(V25, '/arm', {method: 'POST', body: JSON.stringify({understood: true})})
      setArmPendingSync(true)
    }})
    setConfirmText('')
  }

  const grantConsent = () => {
    setConfirm({title: '24 saatlik LIVE risk izni', message: 'Bu izin OWNER hesabına ve etkin Binance anahtarına bağlıdır. Gerçek parayla işlemde kayıp olabilir.', simple: true, understanding: true, action: async () => {
      await call(V25, '/consent', {method: 'POST', body: JSON.stringify({understood: true})})
    }})
    setConfirmText('')
  }

  // Kaydırarak izin: kaydırma, açıkça yazılı onaydır (onay penceresi yok). İzin yoksa önce 24 saatlik risk izni, ardından ARM; sunucu kapıları aynen geçerli.
  const [permDone, setPermDone] = useState(false)
  const [permError, setPermError] = useState('')
  const slidePermission = async (silent = false): Promise<boolean> => {
    if (freeTrial) { setNotice({kind: 'error', text: 'LIVE işlem MASTER TRADE ile açılır'}); return false }
    setPermError('')
    if (permissionBlocked) { setPermError(authorizationReasonText); return false }      // izin zaten geçerli; yeniden vermek engeli kaldırmaz, ARM'ı sıfırlar
    // Kullanıcı bastığında arka planda başka bir işlem (ör. otomatik izin) sürüyorsa dokunuş sessizce yutulmasın: bitmesini bekle, sonra devam et.
    if (!silent && actionInFlight.current) {
      setNotice({kind: 'info', text: 'Önceki işlem bitiyor; izin hemen verilecek…'})
      for (let waited = 0; actionInFlight.current && waited < 12_000; waited += 200) await new Promise(resolve => window.setTimeout(resolve, 200))
      if (actionInFlight.current) { setNotice({kind: 'error', text: 'Önceki işlem hâlâ sürüyor; birkaç saniye sonra tekrar dene.'}); return false }
    }
    const ok = await run('permission', async () => {
      try {
        if (!authorizationValid) await call(V25, '/consent', {method: 'POST', body: JSON.stringify({understood: true})})
        // "İzni ver" düğmesine bilerek basıldıysa (silent değil) mevcut risk limitlerinin onayı da verilir; ARM bunsuz açılmaz.
        // Otomatik/sessiz izinde limit onayı verilmez: limitler değişince onay bilerek yeniden istenir.
        if (!silent && status?.policy_acknowledged !== true) await call(V25, '/policy/acknowledge', {method: 'POST', body: JSON.stringify({understood: true})})
        // Sunucunun hazırlık kapıları (akış, uzlaştırma…) saniyeler içinde açılabilir: "bekleniyor" cevabında kullanıcıdan yeniden basmasını istemek yerine kısa süre kendimiz tekrar deneriz.
        // Acil durdurma / belirsiz uzlaştırma gibi gerçek engeller "bekleniyor" demez; onlar hemen hata olarak gösterilir. Sunucu kapıları aynen geçerlidir.
        for (let attempt = 0; ; attempt += 1) {
          try { await call(V25, '/arm', {method: 'POST', body: JSON.stringify({understood: true})}); break }
          catch (error) {
            const waiting = error instanceof Error && /GATE BLOCKED/.test(error.message) && /bekleniyor/.test(error.message)
            if (silent || !waiting || attempt >= 5) throw error
            setNotice({kind: 'info', text: 'Güvenlik kapıları hazırlanıyor; birkaç saniye bekleniyor…'})
            await new Promise(resolve => window.setTimeout(resolve, 1500))
          }
        }
      } catch (error) {
        setPermError(error instanceof Error ? error.message : 'İzin verilemedi.')
        throw error
      }
      setArmPendingSync(true)
    }, silent ? '' : 'İzin verildi; gerçek emir için hazırsın.')
    if (ok) window.setTimeout(() => setPreTick(value => value + 1), 1200)
    if (ok && !silent) { setPermDone(true); window.setTimeout(() => setPermDone(false), 1800) }
    return ok
  }
  // Otomatik izin: Manuel işlem paneli açıkken izin (24 sa risk izni + ARM) yoksa ve hesap sağlıklıysa sistem, sahibin kendi hesabı için
  // aynı kaydırma akışını kendisi çalıştırır. Sunucu kapıları (günlük zarar, pozisyon limiti, acil durdurma, uzlaştırma) aynen geçerlidir.
  // Hata olursa kaydırıcı yedek olarak görünür; en sık 30 sn'de bir denenir (kilit açılıp kapanırsa döngüye girmesin).
  const autoPermissionAt = useRef(0)
  const autoPermissionFails = useRef(0)
  const autoPermissionWanted = Boolean((manualPanelOpen || manualTerminalOn) && !freeTrial && !trialLive && statusVerified && status && connected && readinessReady && !emergency && !recoveryRequired
    && !permissionBlocked && !(authorizationValid && liveArmed))
  useEffect(() => {
    if (!autoPermissionWanted || busy) return
    const wait = autoPermissionAt.current + (autoPermissionFails.current >= 2 ? 300_000 : 30_000) - Date.now()      // 2 başarısızlıktan sonra 5 dakikada bir dene
    const timer = window.setTimeout(() => { autoPermissionAt.current = Date.now(); void slidePermission(true).then(ok => { autoPermissionFails.current = ok ? 0 : autoPermissionFails.current + 1 }) }, Math.max(300, wait))
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPermissionWanted, busy, authorizationValid, liveArmed])
  const revokeConsent = () => {
    setConfirm({title: 'LIVE consent kaldırma', message: '24 saatlik LIVE risk izni, ARM penceresi ve Auto Trade yetkisi kaldırılacak. Binance pozisyonlarına veya emirlerine dokunulmaz.', expected: '24 SAATLİK CONSENTİ KALDIR', action: async () => {
      await call(V25, '/consent/revoke', {method: 'POST', body: JSON.stringify({confirmation: '24 SAATLİK CONSENTİ KALDIR'})})
      setArmPendingSync(false)
    }})
    setConfirmText('')
  }

  const acknowledgePolicy = () => {
    setConfirm({title: 'LIVE risk limitleri onayı', message: 'Mevcut sunucu limitlerini onaylıyorsun. Politika değişirse onay geçersiz olur.', simple: true, understanding: true, action: async () => {
      await call(V25, '/policy/acknowledge', {method: 'POST', body: JSON.stringify({understood: true})})
    }})
    setConfirmText('')
  }

  const stopAutoTrade = () => run('auto-stop', () => call(V25, '/auto/stop', {method: 'POST'}).then(() => undefined), 'LIVE AUTO-TRADE kapatıldı; mevcut protection yönetimi backend’de devam eder.')
  const disarmLive = () => run('disarm', () => call(V25, '/disarm', {method: 'POST'}).then(() => { setArmPendingSync(false) }), 'LIVE disarmed; AUTO-TRADE kapalı.')
  const checkRecovery = () => {
    setConfirm({title: 'LIVE recovery kontrolü', message: 'Bu özel kurtarma işlemi güncel 2FA gerektirir. Binance hesap durumu yeniden doğrulanır; yeni işlemler ayrıca onay ve ARM gerektirir.', expected: 'LIVE RECOVERY CHECK', mfa: true, action: async code => {
      await call(V25, '/recovery/check', {method: 'POST', body: JSON.stringify({confirmation: 'LIVE RECOVERY CHECK', totp_code: code})})
    }})
    setConfirmText('')
    setConfirmCode('')
  }
  const autoToggle = () => {
    if (status?.live_auto_trade || status?.auto?.enabled) return stopAutoTrade()
    if (trialLive) {setNotice({kind:'error',text:'Canlı otomatik işlem Master Trade ile açılır; denemede elle canlı işlem açabilirsin.'});return}
    if (freeTrial) {setNotice({kind:'error',text:'LIVE işlem MASTER TRADE ile açılır'});return}
    if (automationAllowed === false) {openUpgrade('Canlı Auto Trade', 'master');return}
    if (!autoTimeframeSupported) {
      setNotice({kind: 'error', text: autoTimeframeMessage})
      return
    }
    const confirmation = {
      title: 'LIVE AUTO-TRADE onayı', message: 'REAL MONEY WILL BE USED. Otomatik işlemler yalnız mevcut V25 live safety chain üzerinden ilerler.',
      simple: true, understanding: true,
      action: async () => {
        await call(V25, '/auto/start', {method: 'POST', body: JSON.stringify({understood: true})})
      },
    }
    setConfirm(confirmation)
    setConfirmText('')
    setConfirmCode('')
  }

  const emergencyStop = () => {
    setConfirm({title: 'EMERGENCY STOP', message: 'Yeni LIVE işlemler engellenir ve otomasyon durur. Bota ait giriş ve koruma emirleri iptal edilir; doğrulanmış açık bot pozisyonları reduce-only emirle kapatılır. Yalnız yeni girişleri durdurmak için Auto Trade’i veya Original V2’yi durdurun.', expected: 'CANLI ACİL DURDUR', action: async () => { await call(V25, '/emergency', {method: 'POST', body: JSON.stringify({confirmation: 'CANLI ACİL DURDUR', close_tracked_positions: true})}) }})
    setConfirmText('')
  }

  const clearEmergency = () => {
    setConfirm({title: 'Emergency Stop kaldırma', message: 'Güncel 2FA ve temiz backend recovery gerekir. Gerçek emir kilidi kapalı kalır; yeniden ARM ayrıca gerekir.', expected: 'ACİL DURDURMAYI KALDIRIYORUM', mfa: true, action: async code => {
      await call(V25, '/emergency/clear', {method: 'POST', body: JSON.stringify({confirmation: 'ACİL DURDURMAYI KALDIRIYORUM', totp_code: code})})
    }})
    setConfirmText('')
  }

  const previewAdoption = async (adoptionSymbol: string) => {
    setBusy('adoption-preview')
    try {
      const result = await call<{
        would_create_plan?: boolean
        candidate_plan?: any
        confirm_token?: string | null
      }>(V25, '/adopt-external-position/preview', {
        method: 'POST',
        body: JSON.stringify({symbol: adoptionSymbol}),
      })
      if (result.would_create_plan !== true || !result.candidate_plan || !result.confirm_token) {
        setAdoptionCandidate(null)
        setNotice({kind: 'info', text: `${adoptionSymbol} için read-only plan oluşturulamadı.`})
        return
      }
      const candidate = {
        symbol: adoptionSymbol,
        candidatePlan: result.candidate_plan,
        confirmToken: result.confirm_token,
      }
      setAdoptionCandidate(candidate)
      setConfirm({
        title: 'Adopt & Manage',
        message: `${adoptionSymbol} pozisyonu V25 read-only plan olarak sahiplenilecek. Mevcut emirler değiştirilmeyecek, yalnızca izlenecek.`,
        simple: true,
        action: async () => {
          const executeResult = await call<{ok?: boolean; code?: string}>(V25, '/adopt-external-position', {
            method: 'POST',
            body: JSON.stringify({symbol: candidate.symbol, confirm_token: candidate.confirmToken}),
          })
          if (executeResult.ok === false && executeResult.code === 'ADOPTION_PERSISTENCE_UNCERTAIN') {
            throw new Error('Pozisyon sahiplenilmiş olabilir ancak kayıt belirsiz; reconciliation gerekiyor.')
          }
          setAdoptionCandidate(null)
          if (onRefreshStatus) await onRefreshStatus(true)
        },
      })
      setConfirmText('')
    } catch (error) {
      setAdoptionCandidate(null)
      setNotice({kind: 'error', text: error instanceof Error ? error.message : 'Pozisyon sahiplenme önizlemesi alınamadı.'})
    } finally {
      setBusy('')
    }
  }

  // Doldurulduysa true: çağıran "Kais analizi seçili" işaretini yalnız başarıda koyar.
  const fillAnalysis = (): boolean => {
    if (!analysis || !Number.isFinite(Number(analysis.entry))) {
      setNotice({kind: 'error', text: liveCopy.noSelectedCoin})
      return false
    }
    // Analiz yalnız sayfada açık coin içindir; seçili coin farklıysa sessizce coin değiştirmez, başka coinin fiyatlarını da yazmaz.
    const fillBlock = analysisFillBlock(order.symbol, symbol)
    if (fillBlock) { setNotice({kind: 'error', text: fillBlock}); return false }
    // Seçili kaldıraçta stop tasfiyeden sonra kalıyorsa, analizin stopu girişe doğru güvenli sınıra çekilir (hedefler değişmez).
    const fitted = clampStopToLeverage(analysis.direction === 'SHORT' ? 'SHORT' : 'LONG', Number(analysis.entry), Number(analysis.stop_loss), Number(order.leverage))
    const analysisStop = fitted.clamped ? String(Number(fitted.stop.toPrecision(6))) : text(analysis.stop_loss).replace('—', '')
    setOrder(current => ({...current, direction: analysis.direction === 'SHORT' ? 'SHORT' : 'LONG', limit_price: text(analysis.entry).replace('—', ''), stop_loss: analysisStop, tp1: text(analysis.tp1).replace('—', ''), tp2: text(analysis.tp2).replace('—', ''), tp3: text(analysis.tp3).replace('—', '')}))
    setNotice({kind: 'ok', text: fitted.clamped && fitted.maxPct !== null ? `Seçili analiz forma dolduruldu. ${order.leverage}x kaldıraçta stop girişten en fazla yaklaşık %${fitted.maxPct.toFixed(1).replace('.', ',')} uzakta olabilir; analizin stopu buna çekildi.` : 'Seçili analiz yönü ve seviyeleri forma dolduruldu.'})
    return true
  }
  // Adım değişince eski uyarı kalmasın (pencere içi uyarı yalnız o anki işlemin sonucunu göstersin).
  // İzin yokken ileri gitmeye çalışınca "İzni ver" şeridine kaydır ve vurgula.
  const permStripRef = useRef<HTMLDivElement | null>(null)
  const [permFlash, setPermFlash] = useState(false)
  const focusPermission = () => {
    permStripRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'})
    setPermFlash(false)
    window.setTimeout(() => setPermFlash(true), 30)
    window.setTimeout(() => setPermFlash(false), 2900)
  }
  const goStep = (index: number) => {
    if (index > manualStep && statusVerified && !authorizationValid && !freeTrial && !permissionBlocked) { setNotice({kind: 'error', text: 'Devam etmek için önce 24 saatlik izni ver.'}); focusPermission(); return }
    setNotice(current => current.kind === 'info' ? current : {kind: 'info', text: ''}); setManualStep(index)
  }
  const reviewOrder = (nextOrder = order) => {
    if (freeTrial) {setNotice({kind:'error',text:'LIVE işlem MASTER TRADE ile açılır'});return}
    const noStopOrder = stopPick === 'none'
    const values = [nextOrder.margin_usdt, nextOrder.leverage, ...(noStopOrder ? [] : [nextOrder.stop_loss]), nextOrder.tp1, nextOrder.tp2, nextOrder.tp3]
    if (!nextOrder.symbol.endsWith('USDT') || values.some(value => !Number.isFinite(Number(value)) || Number(value) <= 0)) {
      setNotice({kind: 'error', text: 'Sembol, miktar, kaldıraç, Stop Loss ve tüm TP seviyeleri pozitif olmalıdır.'}); return
    }
    if (Number(nextOrder.margin_usdt) < 5 || Number(nextOrder.margin_usdt) > 10000) {
      setNotice({kind: 'error', text: 'Marjin 5 ile 10.000 USDT arasında olmalıdır.'}); return
    }
    // Manuel emirde risk ayarındaki marjin üst sınırı uygulanmaz (sunucu da uygulamıyor); bakiyeyi borsa denetler.
    const policyLeverage = Number(status?.policy?.max_leverage)
    if (Number.isFinite(policyLeverage) && policyLeverage > 0 && Number(nextOrder.leverage) > policyLeverage) {
      setNotice({kind: 'error', text: `Kaldıraç, risk ayarındaki üst sınırı (${policyLeverage}x) aşıyor. Kaldıracı düşür veya ayarı değiştir.`}); return
    }
    const leverage = Number(nextOrder.leverage)
    if (!Number.isInteger(leverage) || leverage < 1 || leverage > 50) {
      setNotice({kind: 'error', text: 'Kaldıraç 1x ile 50x arasında tam sayı olmalıdır.'}); return
    }
    if (nextOrder.order_type === 'LIMIT' && (!Number.isFinite(Number(nextOrder.limit_price)) || Number(nextOrder.limit_price) <= 0)) {
      setNotice({kind: 'error', text: 'Limit emir için pozitif bir limit fiyatı girin.'}); return
    }
    // Piyasa emrinde referans, SEÇİLİ coinin fiyatı: grafikteki coin aynıysa analiz girişi, değilse coin listesindeki son fiyat.
    // (Eskiden her zaman grafikteki coinin analizi kullanılıyordu; başka coin seçilince yersiz "Stop yanlış tarafta" hatası çıkıyordu.)
    const listedPrice = Number((universe ?? []).find(row => row.symbol === nextOrder.symbol)?.price)
    const referencePrice = nextOrder.order_type === 'LIMIT' ? Number(nextOrder.limit_price)
      : liveMidFor(nextOrder.symbol) ?? (nextOrder.symbol === symbol && Number.isFinite(Number(analysis?.entry)) && Number(analysis?.entry) > 0 ? Number(analysis?.entry)
      : listedPrice)
    const stop = Number(nextOrder.stop_loss)
    const targets = [Number(nextOrder.tp1), Number(nextOrder.tp2), Number(nextOrder.tp3)]
    if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
      setNotice({kind: 'error', text: `${nextOrder.symbol} için güncel fiyat okunamadı; Stop yönü doğrulanamadı. Coin listesini yenileyin veya Limit seçin.`}); return
    }
    const validDirection = nextOrder.direction === 'LONG' ? (noStopOrder || stop < referencePrice) && targets[0] > referencePrice : (noStopOrder || stop > referencePrice) && targets[0] < referencePrice
    const orderedTargets = nextOrder.direction === 'LONG' ? targets[0] < targets[1] && targets[1] < targets[2] : targets[0] > targets[1] && targets[1] > targets[2]
    if (!validDirection) {
      setNotice({kind: 'error', text: 'Stop Loss, seçilen yöne göre giriş fiyatının doğru tarafında olmalıdır.'}); return
    }
    if (!orderedTargets) {
      setNotice({kind: 'error', text: 'TP seviyeleri seçilen yöne göre sıralı olmalıdır.'}); return
    }
    const availableBalance = Number(status?.account?.available_balance)
    if (Number.isFinite(availableBalance) && availableBalance > 0 && Number(nextOrder.margin_usdt) > availableBalance) {
      setNotice({kind: 'error', text: `Seçilen marjin ${Number(nextOrder.margin_usdt).toFixed(2)} USDT; kullanılabilir bakiye yalnızca ${availableBalance.toFixed(2)} USDT.`}); return
    }
    const payload = {...nextOrder, margin_usdt: Number(nextOrder.margin_usdt), leverage, limit_price: nextOrder.order_type === 'LIMIT' ? Number(nextOrder.limit_price) : null, stop_loss: noStopOrder ? null : Number(nextOrder.stop_loss), ...(noStopOrder ? {no_stop: true} : {}), tp1: Number(nextOrder.tp1), tp2: Number(nextOrder.tp2), tp3: Number(nextOrder.tp3), ...orderExtras(nextOrder), intent_id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}
    void run('review', async () => {
      const result = await call<{message?: string; notional_usdt?: number; estimated_stop_loss_usdt?: number}>(V25, '/order/test', {method: 'POST', body: JSON.stringify(payload)})
      setReviewResult({message: result.message || 'Dry-run tamamlandı; gerçek emir gönderilmedi.', notional: result.notional_usdt, estimated_stop_loss_usdt: result.estimated_stop_loss_usdt})
      setReviewedKey(orderKey(nextOrder))
    }, 'Dry-run tamamlandı; gerçek emir gönderilmedi.')
  }

  const confirmAction = () => {
    if (actionInFlight.current && confirm) { showToast({body: 'Önceki işlem hâlâ sürüyor; birkaç saniye sonra tekrar dene.', tone: 'warn'}); return }
    if (actionInFlight.current || !confirm || (!confirm.simple && !sameConfirmText(confirmText, confirm.expected))
        || (confirm.understanding && !confirmUnderstood)
        || (confirm.mfa && confirmCode.length < 6)) return
    const action = confirm.action
    const code = confirmCode
    setConfirm(null); setConfirmText(''); setConfirmCode('')
    void run(confirm.busyKey || 'confirmed', () => action(code), 'LIVE backend safety zinciri işlemi tamamlandı.')
  }

  const stateRows = [
    ['LIVE LOCK', executionLocked ? 'LOCKED' : 'READY', !executionLocked],
    ['BINANCE CONNECTION', connected ? 'CONNECTED' : 'DISCONNECTED', connected],
    ['ACCOUNT STATUS', configured ? 'CONFIGURED' : 'MISSING', configured],
    ['RISK GATE', riskGate ? riskGate.passed ? 'PASS' : 'BLOCKED' : 'UNKNOWN', Boolean(riskGate?.passed)],
    ['PROTECTION', protectionState, protectionReady],
    ['AUTO TRADE', status?.live_auto_trade ? 'ON' : 'OFF', Boolean(status?.live_auto_trade)],
  ] as const

  const positions = status?.account?.positions || []
  const openOrders = status?.account?.open_orders || []
  const liveExposure = positions.reduce((sum, position) => sum + Math.abs(Number(position.quantity || 0) * Number(position.mark_price || 0)), 0)
  const positionLeverage = (position: Record<string, unknown>) => position.leverage === null || position.leverage === undefined ? '—' : `${text(position.leverage)}x`
  const terminalPlanStatuses = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL']
  // Aynı sembolde birden fazla açık plan varsa (eski işlemden kalan), yönü pozisyonla tutan plan seçilir.
  const findActivePlanForPosition = (position: Record<string, unknown>) => {
    const candidates = (status?.plans ?? []).filter(plan => String(plan.symbol || '').toUpperCase() === String(position.symbol || '').toUpperCase() && !terminalPlanStatuses.includes(String(plan.status || '').toUpperCase()))
    const direction = String(position.direction || '').toUpperCase()
    return candidates.find(plan => String(plan.direction || '').toUpperCase() === direction) ?? (status?.manual_hedge?.enabled ? undefined : candidates[0])   // Hedge'de karşı tarafın planına düşülmez
  }
  const recentOrder = status?.events?.find(event => ['LIVE_ENTRY', 'LIVE_ENTRY_RECOVERED', 'LIVE_ORDER_UPDATE'].includes(String(event.kind)))
  const protectionLabelForPlan = (plan: Record<string, unknown> | undefined) => {
    const protectionStatus = String(plan?.protection_status || plan?.protection_state || 'UNKNOWN').toUpperCase()
    return protectionStatus === 'MATCHED' ? 'PROTECTED' : protectionStatus === 'MISSING' ? 'NOT PROTECTED' : 'OWNERSHIP UNKNOWN'
  }
  const protectionPriority = ['BLOCKED', 'OWNERSHIP UNKNOWN', 'NOT PROTECTED', 'EXTERNAL / NOT MANAGED', 'PROTECTED']
  const positionProtectionStates = positions.map(position => {
    const activePlanForPosition = findActivePlanForPosition(position)
    return activePlanForPosition ? protectionLabelForPlan(activePlanForPosition) : 'EXTERNAL / NOT MANAGED'
  })
  const currentProtection = recoveryRequired
    ? 'BLOCKED'
    : positions.length === 0
      ? protectionState
      : positionProtectionStates.reduce((worst, current) => protectionPriority.indexOf(current) < protectionPriority.indexOf(worst) ? current : worst, 'PROTECTED')
  const blocker = !status && !sharedStatusError ? 'Hesap yükleniyor…' : !statusVerified ? `${sharedStatusError ? `${sharedStatusError} ` : ''}Güncel LIVE durumu doğrulanamadı; ${status ? 'son görülen onaylar gösteriliyor. ' : ''}Yeni emir ve otomasyon başlatma kapalı.` : freeTrial ? 'LIVE işlem MASTER TRADE ile açılır' : liveBlockerMessage(status, liveArmed)
  const autoStatusLabel = status === null ? 'UNKNOWN' : status.live_auto_trade ? executionLocked ? 'SCANNING ONLY' : 'RUNNING' : 'OFF'
  const liveState = status === null ? 'UNKNOWN' : emergency || recoveryRequired ? 'BLOCKED' : status.live_auto_trade ? executionLocked ? 'SCANNING ONLY' : 'RUNNING' : liveArmed ? 'ARMED' : readinessReady ? 'READY' : 'LOCKED'
  const activeConfirm = confirm
  const statusValue = (value: string) => value === 'READY' || value === 'CLEAR' || value === 'CONNECTED' || value === 'ON' || value === 'PROTECTED' ? 'READY' : value === 'UNKNOWN' ? 'UNKNOWN' : 'BLOCKED'
  const statusItems = [
    [liveCopy.status.liveTrading, status === null ? 'UNKNOWN' : statusValue(liveState === 'READY' || liveState === 'ARMED' ? 'READY' : liveState)],
    [liveCopy.status.autoTrade, status === null ? 'UNKNOWN' : statusValue(status.live_auto_trade ? 'ON' : 'BLOCKED')],
    [liveCopy.status.marketData, status === null ? 'UNKNOWN' : statusValue(marketDataConnected ? 'CONNECTED' : 'DISCONNECTED')],
    [liveCopy.status.liveAccount, status === null ? 'UNKNOWN' : statusValue(connected ? 'CONNECTED' : 'DISCONNECTED')],
    [liveCopy.status.risk, status === null ? 'UNKNOWN' : statusValue(riskState)],
    [liveCopy.status.exposure, status === null ? 'UNKNOWN' : statusValue(exposureState)],
    [liveCopy.status.protection, status === null ? 'UNKNOWN' : statusValue(currentProtection)],
    [liveCopy.status.recovery, status === null ? 'UNKNOWN' : statusValue(recoveryState)],
    [liveCopy.status.emergency, status === null ? 'UNKNOWN' : statusValue(emergencyState)],
  ] as const
  const closeCredentialModal = () => {
    setCredentialModalOpen(false)
    setCredentials({apiKey: '', secretKey: '', accepted: false})
  }
  const confirmationModal = activeConfirm && typeof document !== 'undefined' ? createPortal(
    <div className="liveConfirmBackdrop"><section className="liveConfirm" role="dialog" aria-modal="true" data-tone={!activeConfirm.simple || activeConfirm.mfa ? 'danger' : 'warn'}>
      <span className="liveConfirmGrab" aria-hidden="true"/>
      <span className="liveConfirmIcon" aria-hidden="true"><ShieldAlert/></span>
      <h2>{activeConfirm.title}</h2><p>{activeConfirm.message}</p>
      {activeConfirm.understanding && <label className="liveConfirmCheck"><input type="checkbox" checked={confirmUnderstood} onChange={event => setConfirmUnderstood(event.target.checked)}/><span><b>Riski anladım</b><small>Gerçek işlemde kayıp olabilir.</small></span></label>}
      {!activeConfirm.simple && <label>TYPE TO CONFIRM<input autoFocus value={confirmText} onChange={event => setConfirmText(event.target.value)} onKeyDown={event => {if (event.key === 'Enter') confirmAction()}} placeholder={activeConfirm.expected}/></label>}
      {activeConfirm.mfa && <label>2FA kodu<input data-private="true" type="password" autoComplete="one-time-code" maxLength={32} value={confirmCode} onChange={event => setConfirmCode(event.target.value)} onKeyDown={event => {if (event.key === 'Enter') confirmAction()}}/></label>}
      <div className="liveConfirmBtns"><button type="button" className="liveConfirmNo" onClick={() => {setConfirm(null);setConfirmText('');setConfirmCode('')}}>{activeConfirm.simple ? 'HAYIR' : 'CANCEL'}</button>
        <button type="button" className="liveConfirmYes" disabled={(activeConfirm.understanding && !confirmUnderstood) || (!activeConfirm.simple && !sameConfirmText(confirmText, activeConfirm.expected)) || (activeConfirm.mfa && confirmCode.length < 6)} onClick={confirmAction}>{activeConfirm.simple ? 'EVET' : 'CONFIRM'}</button>
      </div>
    </section></div>,
    document.body,
  ) : null
  const riskEditProblemText = riskEdit ? riskEditProblem(riskEdit) : ''
  const riskEditModal = riskEdit && typeof document !== 'undefined' ? createPortal(
    <div className="liveConfirmBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) setRiskEdit(null) }}><section className="liveConfirm mxRiskEdit" role="dialog" aria-modal="true" aria-labelledby="mx-risk-edit-title" data-tone="warn">
      <span className="liveConfirmGrab" aria-hidden="true"/>
      <h2 id="mx-risk-edit-title">Manuel işlem risk limitleri</h2>
      <p>Manuel emir verirken geçerli üst sınırlar. Sunucu bu sınırları aşan emri reddeder.</p>
      <div className="mxRiskEditGrid">{RISK_FIELDS.map(field => <label key={field.key}>{field.label}
        <span className="mxRiskEditField"><input type="text" inputMode={field.int ? 'numeric' : 'decimal'} value={riskEdit[field.key]} onChange={event => setRiskEdit(current => current ? {...current, [field.key]: event.target.value} : current)}/><em>{field.unit}</em></span>
        <small>{field.hint}</small></label>)}</div>
      {riskEditProblemText && <p className="mxRiskEditError" role="alert">{riskEditProblemText}</p>}
      <div className="liveConfirmBtns"><button type="button" className="liveConfirmNo" onClick={() => setRiskEdit(null)}>VAZGEÇ</button>
        <button type="button" className="liveConfirmYes" disabled={Boolean(riskEditProblemText)} onClick={saveRiskEdit}>KAYDET</button></div>
    </section></div>,
    document.body,
  ) : null
  const credentialModal = credentialModalOpen && typeof document !== 'undefined' ? createPortal(
    <div className="liveCredentialBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) closeCredentialModal() }}>
      <section className="liveCredentialModal" role="dialog" aria-modal="true" aria-labelledby="live-credentials-title">
        <header><div><small>{liveCopy.configureCredentials}</small><h2 id="live-credentials-title">{liveCopy.credentialsTitle}</h2></div><button type="button" onClick={closeCredentialModal} aria-label={liveCopy.close}>×</button></header>
        <p>{liveCopy.credentialsHint} Gerçek emir gönderilmez.</p>
        <label>{liveCopy.apiKey}<input data-private="true" type="password" autoComplete="new-password" value={credentials.apiKey} onChange={event => setCredentials({...credentials, apiKey: event.target.value})}/></label>
        <label>{liveCopy.secretKey}<input data-private="true" type="password" autoComplete="new-password" value={credentials.secretKey} onChange={event => setCredentials({...credentials, secretKey: event.target.value})}/></label>
        <label className="liveCredentialCheck"><input type="checkbox" checked={credentials.accepted} onChange={event => setCredentials({...credentials, accepted: event.target.checked})}/><span>Secret yalnızca şifreli sunucu kasasında tutulur.</span></label>
        {globalBanActive && <div className="liveNotice error" role="alert"><TriangleAlert aria-hidden="true"/><span>{globalBanMessage}</span></div>}
        <div className="liveCredentialActions"><button type="button" onClick={testConnection} disabled={Boolean(busy) || globalBanActive}>{busy === 'test' ? 'TEST EDİLİYOR...' : liveCopy.testConnection}</button><button type="button" className="primary" onClick={connectAndSave} disabled={Boolean(busy) || globalBanActive}>{busy === 'connect-save' ? 'BAĞLANIYOR...' : liveCopy.saveAndConnect}</button></div>
        <small className="liveCredentialNote">Test ve kaydetme bağlantı doğrulaması yapar; bu işlemler emir oluşturmaz.</small>
      </section>
    </div>,
    document.body,
  ) : null

  const safetyStatus = (value: string) => value === 'READY' || value === 'CLEAR' || value === 'PASS' ? 'ready' : value === 'UNKNOWN' ? 'unknown' : 'blocked'
  const configuredSymbols = Array.isArray(policy.allowed_symbols) ? policy.allowed_symbols as string[] : []
  const approvedSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']
  const toggleSymbol = (value: string) => {
    const next = configuredSymbols.includes(value) ? configuredSymbols.filter(item => item !== value) : [...configuredSymbols, value]
    setPolicy('allowed_symbols', next)
  }
  const activity = (status?.events || []).slice(-8).reverse()
  const externalDate = (value: unknown) => {
    const timestamp = Number(value)
    return Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp).toLocaleString('tr-TR', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : date(value)
  }
  useEffect(() => {
    if (!active || !status) return
    void call<ExternalHistory>(V25, '/history?limit=1000').then(setExternalHistory).catch(() => setExternalHistory(null))
  }, [active, status?.events?.length, status?.plans?.length])
  const ownershipUncertain = status?.events?.find(event => String(event.kind) === 'OWNERSHIP_UNCERTAIN')
  const latestSignal = activity.find(event => /SIGNAL|ENTRY|ORDER|SCAN|CANDIDATE/i.test(String(event.kind || '')))
  const signalStatus = status?.live_auto_trade ? autoStatusLabel : latestSignal ? text(latestSignal.kind).replaceAll('_', ' ') : 'WAITING'
  const originalActive = status?.original_v2_live?.enabled === true
  const originalScanner = status?.original_v2_live?.scanner
  const scannerStage = originalActive ? originalScanner?.stage : status?.scanner?.last_cycle_stage
  const originalScannerLabels: Record<string, string> = {
    UNIVERSE_PENDING: 'Günlük sembol listesi bekleniyor',
    UNIVERSE_REFRESH: 'Günlük sembol listesi yenileniyor',
    SCANNING: 'Sembol taraması sürüyor',
    SCAN_COMPLETE: 'Tarama tamamlandı',
    WAITING_NEXT_CANDLE: 'Sonraki mum kapanışı bekleniyor',
    WAITING_RISK_DATA: 'Günlük risk verisi bekleniyor',
    RATE_LIMIT_WAIT: 'Binance istek sınırı bekleniyor',
    NO_ELIGIBLE_SYMBOLS: 'Filtrelere uyan sembol yok',
    BLOCKED: 'Yeni girişler engellendi',
  }
  const scannerStatus = originalActive
    ? originalScannerLabels[scannerStage || ''] || scannerStage || 'İlk tarama bekleniyor'
    : scannerStage || (status?.scanner?.last_scan_at ? 'WAITING FOR NEXT SCAN' : 'WAITING')
  const candidateCount = originalActive ? originalScanner?.candidate_count ?? 0 : status?.scanner?.selected_symbols_count ?? status?.scanner?.candidate_count ?? 0
  const automationReason = originalActive ? status?.original_v2_live?.pause_reason || `Original V2 · ${status?.original_v2_live?.symbols.length} sembol · risk %${status?.original_v2_live?.risk_percent}` : status?.auto?.last_error || status?.auto?.last_skip_reason || status?.scanner?.last_skip_reason || status?.auto?.last_decision || blocker
  const safetyRows = [
    ['Account', configured && connected ? 'PASS' : 'BLOCKED', configured && connected ? 'LIVE account verified' : 'Connect and verify LIVE API'],
    ['Risk', riskState === 'READY' ? 'PASS' : riskState, riskGate?.detail || 'Risk policy is backend-controlled'],
    ['Exposure', exposureState === 'READY' ? 'PASS' : exposureState, activePlanState === 'CONFLICT' ? 'Active plan conflict' : `Current exposure ${money(liveExposure)}`],
    ['Protection', protectionState === 'READY' ? 'PASS' : protectionState, protectionGate?.detail || 'Protection readiness is backend-controlled'],
    ['LIVE lock', manualOrderReady ? 'MANUAL READY' : 'BLOCKED', manualOrderReady ? 'Manual LIVE orders require the active ARM window and final EVET confirmation.' : blocker],
    ['Execution', status?.execution_state === 'UNKNOWN' || status?.reconciliation_required ? 'BLOCKED' : readinessReady ? 'PASS' : 'WARNING', status?.reconciliation_required ? 'Reconciliation required' : blocker],
  ] as const

  const renderManualOrderCard = (wizard = false) => {
    const q = coinQuery.trim().toUpperCase().replace('/', '')
    const rows = universe ?? []
    const selectedRow = rows.find(row => row.symbol === order.symbol)
    const livePrice = liveMidFor(order.symbol)
    const shownPrice = livePrice ?? (selectedRow ? Number(selectedRow.price) : NaN)
    const shownChange = selectedRow ? (liveChangePercent(Number(selectedRow.price), Number(selectedRow.change), livePrice) ?? Number(selectedRow.change)) : NaN
    const signedPct = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
    const liveBadge = livePrice !== null ? <em className="mxtMLive" title="Binance anlık fiyatı"><i aria-hidden="true"/>CANLI</em> : null
    const filteredRows = filterBySignal(rows, signals, coinFilter)
    const rankedRows = sortCoins(filteredRows, signals, coinSort)
    const matches = (q ? rankedRows.filter(row => row.symbol.includes(q) || String(row.display || '').toUpperCase().replace('/', '').includes(q)) : rankedRows)
    const listed = matches.slice(0, 80)
    const recentRows = !q ? recentCoins.map(item => rows.find(row => row.symbol === item)).filter((row): row is CoinRow => Boolean(row)) : []
    const chooseCoin = (value: string) => { setOrder(current => switchSymbol(current, value)); setCoinOpen(false); setCoinQuery(''); saveRecentCoin(value); setRecentCoins(readRecentCoins()) }
    const marginValue = Number(order.margin_usdt)
    const leverageValue = Number(order.leverage)
    // Manuel işlemde sabit marjin tavanı yok: üst sınır kasandaki kullanılabilir bakiyedir (okunamazsa geniş bir üst değer).
    const walletMax = Number(status?.account?.available_balance)
    const marginMax = Number.isFinite(walletMax) && walletMax >= 5 ? Math.floor(walletMax) : 1_000_000
    const entryRef = order.order_type === 'LIMIT' ? Number(order.limit_price) : livePrice ?? (order.symbol === symbol && Number.isFinite(Number(analysis?.entry)) ? Number(analysis?.entry) : Number(selectedRow?.price))
    const notional = marginValue * leverageValue
    const stopValue = Number(order.stop_loss)
    const noStop = stopPick === 'none'
    const tp1Value = Number(order.tp1)
    const lossAtStop = Number.isFinite(entryRef) && entryRef > 0 && stopValue > 0 && notional > 0 ? notional * Math.abs(entryRef - stopValue) / entryRef : null
    const gainAtTp1 = Number.isFinite(entryRef) && entryRef > 0 && tp1Value > 0 && notional > 0 ? notional * Math.abs(tp1Value - entryRef) / entryRef : null
    const rewardRisk = lossAtStop && gainAtTp1 ? gainAtTp1 / lossAtStop : null
    const risk = riskPrev && !('error' in riskPrev) ? riskPrev : null
    const riskError = riskPrev && 'error' in riskPrev ? `Bu stop kabul edilmez: ${riskPrev.error.replace(/^Risk preview reddedildi:\s*/i, '')}` : ''
    const realNotional = riskError ? NaN : risk ? risk.notional : notional
    // Komisyon dahil tahmin (yalnız gösterim): giriş + çıkış, taraf başı politika ücreti (varsayılan %0,05).
    // TP1 pozisyonun %60'ını kapatır; kâr o paya göre. Kayma ve fonlama dahil değil.
    const policyFeeBps = numericPolicy('fee_bps_per_side', 5)
    const feeRate = (Number.isFinite(policyFeeBps) && policyFeeBps >= 0 ? policyFeeBps : 5) / 10000
    const feeNotional = Number.isFinite(realNotional) && realNotional > 0 ? realNotional : null
    const roundTripFee = feeNotional === null ? null : feeNotional * feeRate * 2
    const priceLoss = riskError ? null : risk ? risk.loss : lossAtStop
    const priceGainFull = riskError ? null : risk && Number.isFinite(entryRef) && entryRef > 0 && tp1Value > 0 ? risk.notional * Math.abs(tp1Value - entryRef) / entryRef : gainAtTp1
    const realLoss = priceLoss === null || priceLoss === undefined || roundTripFee === null ? priceLoss : priceLoss + roundTripFee
    const realGain = priceGainFull === null || priceGainFull === undefined || roundTripFee === null ? null : (priceGainFull - roundTripFee) * tp1ShareOf(order.tp_split)
    const realRR = realLoss && priceGainFull && roundTripFee !== null && realLoss > 0 ? (priceGainFull - roundTripFee) / realLoss : null
    const reviewed = reviewedKey !== '' && reviewedKey === orderKey(order)
    const sendBlock = riskError ? riskError : !manualOrderReady ? (!authorizationValid && !freeTrial && statusVerified ? authorizationReasonText : blocker && blocker !== 'Engel yok.' ? blocker : 'Önce 1-2. adımları tamamla ve ARM\'ı aç.') : !reviewed ? 'Önce "Dry-run ile kontrol et" düğmesine bas.' : ''
    const sendOrder = () => {
      if (preBlocked.length > 0) { setNotice({kind: 'error', text: preBlocked[0].detail}); return }
      if (permNeeded) { setNotice({kind: 'error', text: 'Önce yukarıdaki “İzni ver” butonuna dokun.'}); return }
      if (!manualOrderReady || !reviewed) { setNotice({kind: 'error', text: sendBlock || 'Emir göndermeden önce dry-run kontrolü gerekir.'}); if (!authorizationValid && !freeTrial && !permissionBlocked) focusPermission(); return }
      const payload = {...order, margin_usdt: marginValue, leverage: leverageValue, limit_price: order.order_type === 'LIMIT' ? Number(order.limit_price) : null, stop_loss: noStop ? null : stopValue, ...(noStop ? {no_stop: true} : {}), tp1: tp1Value, tp2: Number(order.tp2), tp3: Number(order.tp3), ...orderExtras(order), intent_id: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}
      const done = {symbol: order.symbol, direction: order.direction, type: order.order_type, margin: marginValue, leverage: leverageValue, entry: entryRef, stop: noStop ? 0 : stopValue}
      setConfirm({title: demo ? 'DEMO MANUEL EMİR' : 'CANLI MANUEL EMİR', message: `${demo ? 'DEMO HESAP, gerçek para kullanılmaz.' : 'GERÇEK PARA KULLANILACAK.'} ${order.symbol} · ${order.direction} · ${order.order_type === 'LIMIT' ? 'LİMİT' : 'PİYASA'} · marjin ${marginValue} USDT · ${leverageValue}x · ${noStop ? 'STOPSUZ (zarar sınırı yok, tasfiye olabilir; stopu sonradan Pozisyonlar\'dan ekleyebilirsin)' : `stop ${order.stop_loss}`}. Emir tüm V25 güvenlik kontrollerinden geçerse gönderilir.`, expected: noStop ? 'STOPSUZ AÇ' : demo ? 'DEMO EMİR GÖNDER' : 'CANLI EMİR GÖNDER', busyKey: 'send', action: async () => {
        try {
          // Emir + koruma kurulumu 15 sn'den uzun sürebilir; erken kesilirse ekran hata gösterir ama emir borsada açılmış olur.
          await call(V25, '/order', {method: 'POST', timeoutMs: 90000, body: JSON.stringify({...payload, confirmation: demo ? 'DEMO EMİR GÖNDER' : 'CANLI EMİR GÖNDER'})})
        } catch (error) {
          const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
          if (/abort|timeout|zaman aşımı|failed to fetch|load failed|network/i.test(text)) {
            void refresh()
            throw new Error('Sunucunun cevabı gecikti; emir borsaya gitmiş olabilir. Tekrar göndermeden önce Pozisyonlar sekmesine bak.')
          }
          throw error
        }
        setReviewedKey(''); setReviewResult(null); setManualStep(0)
        setOrder(initialOrder(symbol)); setLevelsFromAnalysis(false); setStopPick(null); setFromStudio(''); setRiskLossInput('')
        writeDraft(null)
        orderSentRef.current = true
        markOrderPending(payload.symbol); requestPositionsRefresh(true) // pozisyon listesi birkaç sn geç gelir: kart "yükleniyor" gösterir, liste sık yenilenir
        setOrderDone(done)
        try { window.dispatchEvent(new CustomEvent(LIVE_ORDER_SENT_EVENT, {detail: {symbol: payload.symbol, direction: payload.direction, stop_loss: payload.stop_loss, tp1: payload.tp1}})) } catch { /* olay kapalı olsa da emir sonucu etkilenmez */ }
      }})
      setConfirmText('')
    }
    const set = (key: keyof OrderDraft, value: string) => { if (key === 'stop_loss' || key === 'tp1' || key === 'tp2' || key === 'tp3') { setLevelsFromAnalysis(false); setStopPick(current => current === 'none' && key !== 'stop_loss' ? current : null) } setOrder(current => ({...current, [key]: value})) }
    const armable = authorizationValid && readinessReady && !liveArmed && !freeTrial
    // İzin (24 sa risk izni + ARM) işlemin en başında zorunludur: düzeltilebilir durumdaysa ilk adımdan ileri gidilemez.
    // Kaydırarak izin adımı kaldırıldı: izin arka planda otomatik verilir (panel açılınca ve emir gönderilirken sunucuda).
    const needPermission = false as boolean
    const wallet = Number(status?.account?.wallet_balance)
    const walletShare = wallet > 0 && marginValue > 0 ? marginValue / wallet * 100 : null
    const presetPrice = (value: number) => String(Number(value.toPrecision(6)))
    const applyPreset = (pct: number) => {
      if (!(entryRef > 0)) return
      const sign = order.direction === 'LONG' ? 1 : -1
      setOrder(current => ({...current, stop_loss: presetPrice(entryRef * (1 - sign * pct / 100)), tp1: presetPrice(entryRef * (1 + sign * pct / 100)), tp2: presetPrice(entryRef * (1 + sign * 2 * pct / 100)), tp3: presetPrice(entryRef * (1 + sign * 3 * pct / 100))}))
      setLevelsFromAnalysis(false) // "Kais analizinden geldi" notu ve seçimi, başka öneri seçilince kalmasın
      setStopPick(pct)
    }
    // "Stopsuz": stop yok; hedefler girişten %1-%2-%3 uzağa konur (sonra değiştirilebilir). Stop sonradan Pozisyonlar'dan eklenir.
    const applyNoStop = () => {
      if (!(entryRef > 0)) return
      const sign = order.direction === 'LONG' ? 1 : -1
      setOrder(current => ({...current, stop_loss: '', tp1: presetPrice(entryRef * (1 + sign * 0.01)), tp2: presetPrice(entryRef * (1 + sign * 0.02)), tp3: presetPrice(entryRef * (1 + sign * 0.03))}))
      setLevelsFromAnalysis(false)
      setStopPick('none')
    }
    const applyVolatilityStop = async () => {
      if (!(entryRef > 0) || volStopBusy) return
      const pickEpoch = stopPickEpoch.current // fetch sürerken coin/yön değişirse seçim işaretlenmesin
      const symbolNow = order.symbol, entryNow = entryRef
      const directionNow: 'LONG' | 'SHORT' = order.direction === 'SHORT' ? 'SHORT' : 'LONG'
      setVolStopBusy(true)
      setVolStopNote(null)
      try {
        const response = await fetchWithTimeout(`${API_BASE}/klines/${encodeURIComponent(symbolNow)}?interval=15m&limit=60`, {cache: 'no-store'})
        if (!response.ok) throw new Error('klines')
        const candles: unknown = await response.json()
        const result = Array.isArray(candles) ? suggestVolatilityStop(candles as StopCandle[], entryNow, directionNow) : null
        if (!result) { setVolStopNote({symbol: symbolNow, text: 'Bu coin için yeterli mum verisi yok; stopu elle gir.', tone: 'warn'}); return }
        const sgn = directionNow === 'LONG' ? 1 : -1
        const fittedStop = clampStopToLeverage(directionNow, entryNow, result.stop, Number(order.leverage))
        const riskDistance = Math.abs(entryNow - fittedStop.stop)
        const pct = (value: number) => value.toFixed(2).replace('.', ',')
        setLevelsFromAnalysis(false)
        if (pickEpoch === stopPickEpoch.current) setStopPick('vol')
        setOrder(current => current.symbol !== symbolNow || current.direction !== directionNow ? current : {...current,
          stop_loss: presetPrice(fittedStop.stop), tp1: presetPrice(entryNow + sgn * riskDistance), tp2: presetPrice(entryNow + sgn * riskDistance * 2), tp3: presetPrice(entryNow + sgn * riskDistance * 3)})
        setVolStopNote({symbol: symbolNow, tone: fittedStop.clamped ? 'warn' : 'ok', text: fittedStop.clamped && fittedStop.maxPct !== null ? `${order.leverage}x kaldıraçta stop girişten en fazla yaklaşık %${pct(fittedStop.maxPct)} uzakta olabilir; coinin normal hareketine göre bulunan stop buna çekildi. Hedefler 1R / 2R / 3R. Daha uzak stop için kaldıracı düşür.` : `Stop girişten %${pct(result.distancePct)} uzakta. Bu coin 15 dakikada ortalama %${pct(result.atrPct)} oynuyor; stop bu hareketin yaklaşık ${(riskDistance / result.atr).toFixed(1).replace('.', ',')} katı uzakta; küçük dalgalanmayla tetiklenme ihtimali azalır. Hedefler 1R / 2R / 3R. Kayıp, risk ayarına göre küçültülen pozisyonla aynı kalır.`})
      } catch {
        setVolStopNote({symbol: symbolNow, text: 'Mum verisi alınamadı; tekrar dene veya stopu elle gir.', tone: 'warn'})
      } finally {
        setVolStopBusy(false)
      }
    }
    const volNote = volStopNote && volStopNote.symbol === order.symbol ? volStopNote : null
    const signedChange = (row: CoinRow) => `${Number(row.change) >= 0 ? '+' : ''}${Number(row.change).toFixed(2)}%`
    const duo = (signal: CoinSignal | undefined) => signal
      ? <span className="cpkDuo" data-lean={signal.lean} role="img" aria-label={`LONG yüzde ${signal.long ?? 'bilinmiyor'}, SHORT yüzde ${signal.short ?? 'bilinmiyor'}`}>
        <span className="cpkSide cpkLong" data-lead={signal.lean === 'LONG'}><span className="cpkSideHead"><em>LONG</em><strong>{signal.long === null ? '–' : `%${signal.long}`}</strong></span><span className="cpkMeter"><i style={{width: `${signal.long ?? 0}%`}}/></span></span>
        <span className="cpkSide cpkShort" data-lead={signal.lean === 'SHORT'}><span className="cpkSideHead"><em>SHORT</em><strong>{signal.short === null ? '–' : `%${signal.short}`}</strong></span><span className="cpkMeter"><i style={{width: `${signal.short ?? 0}%`}}/></span></span>
      </span>
      : <span className="cpkDuo cpkNone" aria-hidden="true"/>
    const signalCount = (filter: CoinFilter) => signals ? filterBySignal(rows, signals, filter).length : 0
    const filterChips: [CoinFilter, string][] = [['all', 'Tümü'], ['long', 'LONG ağır'], ['short', 'SHORT ağır'], ['strong', 'Güçlü sinyal']]
    const sortChips: [CoinSort, string][] = [['confidence', 'Güvene göre'], ['volume', 'Hacme göre'], ['change', 'Değişime göre']]
    const toolbar = signals !== null && <div className="cpkTools">
      <div className="cpkChips" role="group" aria-label="Filtre">{filterChips.map(([key, label]) => <button type="button" key={key} aria-pressed={coinFilter === key} className={coinFilter === key ? 'on' : ''} onClick={() => setCoinFilter(key)}>{label}<span>{key === 'all' ? rows.length : signalCount(key)}</span></button>)}</div>
      <div className="cpkChips cpkSorts" role="group" aria-label="Sıralama">{sortChips.map(([key, label]) => <button type="button" key={key} aria-pressed={coinSort === key} className={coinSort === key ? 'on' : ''} onClick={() => setCoinSort(key)}>{label}</button>)}</div>
    </div>
    // Filtre ve sıralama listeye gerçekten uygulanır (eskiden hep güvene göre ilk 6 gösteriliyordu, filtre değişse de aynı coinler kalıyordu).
    const pickAll = signals ? sortCoins(filteredRows, signals, coinSort).filter(row => signals[row.symbol]) : []
    const PICK_LIMIT = 120
    const pickRows = pickAll.slice(0, PICK_LIMIT)
    const sortLabel = (sortChips.find(([key]) => key === coinSort) || [null, ''])[1]
    const picksBlock = !coinOpen && <section className="cpkPicks" aria-label="Kais AI güçlü sinyaller">
      <header className="cpkPicksHead"><h5>Kais AI güçlü sinyaller</h5>{signals === null && !signalsError && <span className="cpkStatus">Analiz yükleniyor…</span>}{signalsError && <span className="cpkStatus warn">Analiz şu an alınamadı; liste hacme göre.</span>}</header>
      {toolbar}
      {signals === null && !signalsError && <ul className="cpkPickList" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(index => <li key={index} className="cpkSkeleton"/>)}</ul>}
      {signals !== null && pickRows.length === 0 && <p className="cpkEmpty">Bu filtrede coin yok. Başka bir filtre seç.</p>}
      {pickRows.length > 0 && <p className="cpkPickCount" role="status"><b>{pickAll.length} coin</b> · {sortLabel}{pickAll.length > 4 ? ' · kaydırarak hepsini gör' : ''}</p>}
      {pickRows.length > 0 && <ul className="cpkPickList cpkPickScroll" key={`${coinFilter}-${coinSort}`}>{pickRows.map(row => {
        const signal = signals![row.symbol]
        return <li key={row.symbol}><button type="button" aria-pressed={row.symbol === order.symbol} data-lean={signal.lean} className={`cpkCard ${row.symbol === order.symbol ? 'on' : ''}`} onClick={() => chooseCoin(row.symbol)}>
          <span className="cpkCardTop"><strong>{row.display || row.symbol}</strong><span className="cpkTick"><span>{coinPrice(row.price)}</span><em className={Number(row.change) >= 0 ? 'up' : 'down'}>{signedChange(row)}</em></span></span>
          {duo(signal)}
          <span className="cpkLeanLine">{leanText(signal)}</span>
        </button></li>
      })}</ul>}
      {pickAll.length > PICK_LIMIT && <p className="cpkNote">{pickAll.length} coinden ilk {PICK_LIMIT} gösteriliyor; yukarıdaki aramayla daralt.</p>}
      <p className="cpkNote">{AI_DISCLAIMER}</p>
    </section>
    const selectedSignal = signals?.[order.symbol]
    const coinBlock = (
        <div className="liveWsBlock liveWsCoin cpk">
          <span className="liveWsLabel">1 · Coin</span>
          <button type="button" className="liveWsCoinBtn cpkHero" data-lean={selectedSignal?.lean ?? 'NONE'} aria-haspopup="listbox" aria-expanded={coinOpen} onClick={() => setCoinOpen(value => !value)}>
            <span className="cpkHeroMain"><b>{selectedRow?.display || order.symbol || 'Coin seç'}</b>
              <span className="cpkTick">{selectedRow ? <><span>{coinPrice(shownPrice)} USDT</span><em className={shownChange >= 0 ? 'up' : 'down'}>{signedPct(shownChange)}</em>{liveBadge}</> : <span>{universeError ? 'Liste alınamadı' : 'Listeden seç'}</span>}</span>
              {selectedSignal && <span className="cpkLeanLine">{leanText(selectedSignal)}</span>}</span>
            {duo(selectedSignal)}
            <ChevronDown/>
          </button>
          {coinOpen && <div className="cpkPop">
            <label className="cpkSearch"><Search/><input autoFocus value={coinQuery} placeholder="Coin ara: BTC, ETH, SOL…" aria-label="Coin ara" onChange={event => setCoinQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setCoinOpen(false); if (event.key === 'Enter' && listed[0]) chooseCoin(listed[0].symbol); if (event.key === 'Enter' && !listed[0] && /^[A-Z0-9]{5,20}$/.test(q)) chooseCoin(q) }}/></label>
            {toolbar}
            {recentRows.length > 0 && <div className="cpkRecent"><span>Son kullanılanlar</span><div>{recentRows.map(row => <button type="button" key={row.symbol} onClick={() => chooseCoin(row.symbol)}>{row.display || row.symbol}</button>)}</div></div>}
            {universe === null && !universeError && <p className="cpkEmpty">Coin listesi yükleniyor…</p>}
            {universeError && <p className="cpkEmpty warn">Liste alınamadı. Coin kodunu yazıp Enter'a bas (ör. BTCUSDT).</p>}
            {universe !== null && <ul role="listbox" aria-label="Coin listesi" className="cpkList">{listed.map(row => <li key={row.symbol}><button type="button" role="option" aria-selected={row.symbol === order.symbol} data-lean={signals?.[row.symbol]?.lean ?? 'NONE'} className="cpkRow" onClick={() => chooseCoin(row.symbol)}><strong>{row.display || row.symbol}</strong>{row.category === 'TRADFI' && <small title="TradFi kontratı: altın, gümüş, petrol, hisse, ETF. Piyasa saatleri ve kurallar kriptodan farklıdır." style={{marginLeft: 4, fontSize: 9, opacity: .75}}>TradFi</small>}{duo(signals?.[row.symbol])}<span className="cpkRowPrice">{coinPrice(row.price)}</span><em className={Number(row.change) >= 0 ? 'up' : 'down'}>{signedChange(row)}</em></button></li>)}{listed.length === 0 && <li className="cpkEmpty">Sonuç yok.</li>}</ul>}
            {signals !== null && <p className="cpkNote">{AI_DISCLAIMER}</p>}
            {universe !== null && matches.length > listed.length && <p className="cpkNote">{matches.length} sonuçtan ilk {listed.length} gösteriliyor; aramayı daralt.</p>}
          </div>}
          {picksBlock}
          {order.symbol !== symbol && <small className="liveWsHint">Analiz seviyeleri yalnız {symbol} içindir; "Analizden doldur" ancak bu coin seçiliyken çalışır.</small>}
        </div>
    )
    const dirBlock = (
        <div className="liveWsBlock">
          <span className="liveWsLabel">2 · Yön</span>
          <div className="liveChoice liveWsDir"><button type="button" aria-pressed={order.direction === 'LONG'} className={order.direction === 'LONG' ? 'selectedLong' : ''} onClick={() => set('direction', 'LONG')}>LONG</button><button type="button" aria-pressed={order.direction === 'SHORT'} className={order.direction === 'SHORT' ? 'selectedShort' : ''} onClick={() => set('direction', 'SHORT')}>SHORT</button></div>
          {selectedSignal && <div className="cpk cpkDirHint" data-lean={selectedSignal.lean} data-clash={selectedSignal.lean !== 'NEUTRAL' && selectedSignal.lean !== order.direction ? '1' : undefined}>
            <span className="cpkDirTitle">Kais AI · {selectedRow?.display || order.symbol}</span>{duo(selectedSignal)}
            <span className="cpkLeanLine">{selectedSignal.lean !== 'NEUTRAL' && selectedSignal.lean !== order.direction ? `Seçtiğin yön (${order.direction}), analizin ağır bastığı yönün tersi.` : leanText(selectedSignal)}</span>
            <p className="cpkNote">{AI_DISCLAIMER}</p></div>}
        </div>
    )
    const amountBlock = (
        <div className="liveWsBlock">
          <span className="liveWsLabel">3 · Giriş ve miktar</span>
          <div className="liveWsSeg" role="group" aria-label="Emir türü"><button type="button" aria-pressed={order.order_type === 'MARKET'} className={order.order_type === 'MARKET' ? 'on' : ''} onClick={() => set('order_type', 'MARKET')}>Piyasa</button><button type="button" aria-pressed={order.order_type === 'LIMIT'} className={order.order_type === 'LIMIT' ? 'on' : ''} onClick={() => set('order_type', 'LIMIT')}>Limit</button></div>
          <div className="liveWsTwo manualAmount">
            <label className="liveWsField">Marjin (USDT)<input type="number" min="5" max={marginMax} value={order.margin_usdt} onChange={event => set('margin_usdt', event.target.value)}/><span className="liveWsChips">{[10, 25, 50, 100].filter(v => v <= marginMax).map(v => <button type="button" key={v} aria-pressed={String(order.margin_usdt) === String(v)} onClick={() => set('margin_usdt', String(v))}>{v}</button>)}</span><input type="range" className="manualRange" min="5" max={marginMax} step="1" value={Number.isFinite(marginValue) && marginValue > 0 ? Math.min(marginValue, marginMax) : Math.min(10, marginMax)} onChange={event => set('margin_usdt', event.target.value)} aria-label="Marjin kaydırıcı"/><small className="liveWsHint">{walletShare !== null ? `Hesabının %${walletShare.toFixed(1)}'i kullanılır · ` : ''}Risk ayarına göre en çok {marginMax} USDT</small></label>
            <label className="liveWsField">Kaldıraç (x)<input type="number" min="1" max="50" value={order.leverage} onChange={event => set('leverage', event.target.value)}/><span className="liveWsChips">{[1, 2, 3, 5, 10].map(v => <button type="button" key={v} aria-pressed={String(order.leverage) === String(v)} onClick={() => set('leverage', String(v))}>{v}x</button>)}</span><input type="range" className="manualRange" min="1" max="50" step="1" value={Number.isFinite(leverageValue) && leverageValue > 0 ? leverageValue : 1} onChange={event => set('leverage', event.target.value)} aria-label="Kaldıraç kaydırıcı"/><small className="liveWsHint">Düşük kaldıraç daha güvenlidir</small></label>
          </div>
          {order.order_type === 'LIMIT' && <label className="liveWsField">Limit fiyatı<input type="number" value={order.limit_price} onChange={event => set('limit_price', event.target.value)}/></label>}
          {order.order_type === 'LIMIT' && <div className="liveWsField">Dolmazsa iptal et<div className="liveWsSeg" role="group" aria-label="Limit emir süresi">{LIMIT_EXPIRY_OPTIONS.map(item => <button type="button" key={item.label} aria-pressed={order.limit_expiry_minutes === item.value} className={order.limit_expiry_minutes === item.value ? 'on' : ''} onClick={() => setOrder(current => ({...current, limit_expiry_minutes: item.value}))}>{item.label}</button>)}</div><small className="liveWsHint">Süre dolunca dolmamış emri Binance kendisi iptal eder.</small></div>}
        </div>
    )
    const stopBlock = (
        <div className="liveWsBlock">
          <span className="liveWsLabel">4 · Stop ve hedefler</span>
          <div className="liveWsChips manualPresets" role="group" aria-label="Hazır stop ve hedef"><small className="liveWsHint">Hazır:</small>{[1, 2, 3].map(pct => <button type="button" key={pct} disabled={!(entryRef > 0)} onClick={() => applyPreset(pct)}>Stop %{pct} · hedef 1R/2R/3R</button>)}</div>
          <div className="liveWsTwo">
            <label className="liveWsField">Stop Loss<input type="number" value={order.stop_loss} onChange={event => set('stop_loss', event.target.value)}/></label>
            <label className="liveWsField">Hedef 1 (TP1)<input type="number" value={order.tp1} onChange={event => set('tp1', event.target.value)}/></label>
            <label className="liveWsField">Hedef 2 (TP2)<input type="number" value={order.tp2} onChange={event => set('tp2', event.target.value)}/></label>
            <label className="liveWsField">Hedef 3 (TP3)<input type="number" value={order.tp3} onChange={event => set('tp3', event.target.value)}/></label>
          </div>
          <div className="liveWsField">Hedef payları (TP1 / TP2 / TP3)<div className="liveWsSeg" role="group" aria-label="Hedef payları">{TP_SPLITS.map(split => <button type="button" key={split} aria-pressed={order.tp_split === split} className={order.tp_split === split ? 'on' : ''} onClick={() => setOrder(current => ({...current, tp_split: split}))}>%{split.replace(/-/g, ' / ')}</button>)}</div><small className="liveWsHint">TP1 dolunca stop girişe çekilir; TP3 kalan her şeyi kapatır.</small></div>
          <div className="liveWsRow"><button type="button" className="liveWsGhost" onClick={fillAnalysis}><CircleDollarSign/> Analizden doldur</button></div>
          {tradingDefaults.preferences?.risk_per_trade && <div className="liveWsRow"><span className="liveWsHint">Kişisel risk tercihi: %{tradingDefaults.preferences.risk_per_trade}</span><button type="button" className="liveWsGhost" disabled={Boolean(busy) || !manualOrderReady} onClick={() => {
            const result = preferredRiskMargin({wallet: Number(status?.account?.wallet_balance), available: Number(status?.account?.available_balance), entry: order.order_type === 'LIMIT' ? Number(order.limit_price) : Number(analysis?.entry), stop: Number(order.stop_loss), leverage: Number(order.leverage), percent: tradingDefaults.preferences.risk_per_trade})
            setSizingNotice(result.reason)
            if (result.margin !== null) setOrder(current => ({...current, margin_usdt: String(result.margin)}))
          }}>Tercih edilen riskle marjı hesapla</button></div>}
          {(sizingNotice || tradingDefaults.error) && <p className="liveWsHint" role="status">{sizingNotice || `İşlem tercihleri alınamadı: ${tradingDefaults.error}`}</p>}
        </div>
    )
    const stepNames = ['Coin', 'Yön', 'Tutar', 'Stop ve hedef', 'Kontrol']
    const limitMax = numericPolicy('max_positions', NaN)
    const limitFull = Number.isFinite(limitMax) && limitMax > 0 && positions.length >= limitMax
    const limitCoins = Array.from(new Set(positions.map(item => String(item.symbol || '').replace(/USDT$/, '')).filter(Boolean))).join(', ')
    const stepOk = [Boolean(order.symbol) && !needPermission, true,
      marginValue >= 5 && leverageValue >= 1 && (order.order_type !== 'LIMIT' || Number(order.limit_price) > 0),
      (noStop || stopValue > 0) && tp1Value > 0, true]
    const wzStep = Math.min(manualStep, stepNames.length - 1)
    const wzHint = [needPermission ? 'Devam etmek için aşağıdaki kaydırıcıyı sağa kaydır. Kaydırarak gerçek para riskini ve 24 saatlik izni onaylamış olursun.' : !stepOk[0] ? 'Önce bir coin seç.' : '', '', !stepOk[2] ? 'Marjin en az 5 USDT, kaldıraç en az 1x olmalı' + (order.order_type === 'LIMIT' ? '; limit fiyatı da gerekli.' : '.') : '', !stepOk[3] ? 'Stop ve en az TP1 gerekli. Aşağıdaki hazır önerilerden birine dokunabilirsin.' : '', ''][wzStep]
    const sign = order.direction === 'LONG' ? 1 : -1
    // Seçilen kaldıraçta stopun girişten en fazla ne kadar uzak olabileceği (tasfiyeden önce kalması için). Yalnız bilgi ve ön uyarı; kesin karar sunucuda.
    const levMax = safeStopPct(Number(order.leverage))
    const levNoteText = levMax !== null && levMax <= 30 ? `${order.leverage}x kaldıraçta stop girişten en fazla yaklaşık %${levMax.toFixed(1).replace('.', ',')} uzakta olabilir. Daha uzak stop için kaldıracı düşür.` : null
    const suggest = [1, 2, 3].map(pct => ({pct, stop: entryRef > 0 ? presetPrice(entryRef * (1 - sign * pct / 100)) : null, tp1: entryRef > 0 ? presetPrice(entryRef * (1 + sign * pct / 100)) : null}))
    const hasAnalysis = order.symbol === symbol && Number.isFinite(Number(analysis?.entry))
    const dirSide: 'LONG' | 'SHORT' = order.direction === 'SHORT' ? 'SHORT' : 'LONG'
    const tpValues: [number, number, number] = [tp1Value, Number(order.tp2), Number(order.tp3)]
    const stopDist = stopDistance(dirSide, entryRef, stopValue)
    const pmap = priceMap(dirSide, entryRef, stopValue, tpValues)
    const splitParts = order.tp_split.split('-')
    const availableBalanceNum = Number(status?.account?.available_balance)
    const policyLevMax = Number(status?.policy?.max_leverage)
    const leverageCap = Number.isFinite(policyLevMax) && policyLevMax > 0 ? Math.min(50, policyLevMax) : 50
    const targetsValid: boolean | null = entryRef > 0 && tpValues.every(value => value > 0)
      ? (dirSide === 'LONG' ? tpValues[0] > entryRef && tpValues[0] < tpValues[1] && tpValues[1] < tpValues[2] : tpValues[0] < entryRef && tpValues[0] > tpValues[1] && tpValues[1] > tpValues[2])
      : null
    const dryRunStale = reviewResult !== null && !reviewed
    // Kontrol listesi yalnız gerçek durumdan beslenir: bilinmeyen madde "bekliyor" kalır, borsa maddeleri dry-run geçmeden onaylanmaz.
    const checks = checkRows({
      symbolKnown: universe === null ? null : rows.some(row => row.symbol === order.symbol),
      balanceOk: availableBalanceNum > 0 && marginValue > 0 ? marginValue <= availableBalanceNum : null,
      marginOk: marginValue >= 5 && marginValue <= marginMax,
      leverageOk: Number.isInteger(leverageValue) && leverageValue >= 1 && leverageValue <= leverageCap,
      quantityOk: riskError ? false : risk ? true : null,
      stopOk: stopDist ? stopDist.sideOk : null,
      targetsOk: targetsValid,
      dryRunPassed: reviewed,
      dryRunStale,
    })
    const sizeValue = Number.isFinite(realNotional) && realNotional > 0 ? `${money(realNotional)}${risk ? '' : ' (tahmini)'}` : null
    const lossValue = realLoss !== null && realLoss !== undefined && Number.isFinite(Number(realLoss)) ? money(realLoss) : null
    const priceOrNull = (value: number) => Number.isFinite(value) && value > 0 ? coinPrice(value) : null
    const summaryRows: SummaryItem[] = [
      {label: 'Coin', value: order.symbol ? (selectedRow?.display || order.symbol) : null},
      {label: 'Anlık fiyat', value: Number.isFinite(shownPrice) && shownPrice > 0 ? `${coinPrice(shownPrice)} USDT${livePrice !== null ? ' · canlı' : ''}` : null},
      {label: 'Yön', value: order.direction, tone: dirSide === 'LONG' ? 'up' : 'down'},
      {label: 'Emir tipi', value: order.order_type === 'LIMIT' ? 'Limit' : 'Piyasa'},
      {label: 'Marjin', value: marginValue > 0 ? `${marginValue} USDT` : null},
      {label: 'Kaldıraç', value: leverageValue > 0 ? `${leverageValue}x` : null},
      {label: 'Pozisyon büyüklüğü', value: sizeValue},
      {label: 'Giriş fiyatı', value: priceOrNull(entryRef) === null ? null : `${priceOrNull(entryRef)}${order.order_type === 'LIMIT' ? ' (limit)' : ' (piyasa, yaklaşık)'}`},
      {label: 'Stop Loss', value: priceOrNull(stopValue), tone: 'down'},
      {label: 'TP1', value: priceOrNull(tpValues[0]), tone: 'up'},
      {label: 'TP2', value: priceOrNull(tpValues[1]), tone: 'up'},
      {label: 'TP3', value: priceOrNull(tpValues[2]), tone: 'up'},
      {label: 'Tahmini komisyon', value: roundTripFee === null ? null : money(roundTripFee)},
      {label: 'Tahmini maksimum zarar', value: lossValue, tone: 'down'},
      {label: 'Risk / ödül', value: realRR ? `1 : ${realRR.toFixed(1)}` : null},
      {label: 'Emir doğrulama', value: reviewed ? 'Dry-run geçti' : dryRunStale ? 'Dry-run yenilenmeli' : 'Dry-run bekliyor', tone: reviewed ? 'up' : dryRunStale ? 'warn' : undefined},
    ]
    const entryFee = feeNotional === null ? null : feeNotional * feeRate
    const calcRows: SummaryItem[] = [
      {label: 'Pozisyon büyüklüğü', value: sizeValue, big: true},
      {label: 'Kullanılan bakiye', value: walletShare !== null ? `%${walletShare.toFixed(1)} · ${money(marginValue)}` : null},
      {label: 'Tahmini giriş komisyonu', value: entryFee === null ? null : money(entryFee)},
      {label: 'Tahmini çıkış komisyonu', value: entryFee === null ? null : money(entryFee)},
      {label: 'Tahmini toplam komisyon', value: roundTripFee === null ? null : money(roundTripFee)},
      {label: 'Tahmini risk (stopta)', value: lossValue, tone: 'down'},
    ]
    const align = alignment(selectedSignal, dirSide)
    const noticeEl = notice.kind !== 'info' && notice.text
      ? <p className={`mxtNotice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'} data-testid="mwz-notice">{notice.text}</p>
      : null
    const permissionLabel = !authorizationValid ? (authorizationReason === 'EXPIRED' ? 'İzni yenile' : 'İzni ver') : 'İzni aç'
    const permissionCard = needPermission && !orderDone ? <div className="mxtPerm" role="alert">
      <span><b>Önce izni aç</b><small>Gerçek emir için 24 saatlik risk izni ve ARM şart. Şimdi aç; son adımda kilitli çıkıp geri dönmeyesin.</small></span>
      <button type="button" className="mxtBtn primary" onClick={() => void slidePermission()} disabled={Boolean(busy)}>{permissionLabel}</button>
    </div> : null
    const progressEl = busy === 'review' || busy === 'send' ? <div className="mxtProgress" role="status" aria-live="polite" key={busy}>
      <RefreshCw className="spin" aria-hidden="true"/>
      <span><b>{busy === 'review' ? 'Dry-run kontrol ediliyor…' : 'Emir Binance\'e gönderiliyor, onay bekleniyor…'}</b>
        <small>{busy === 'review' ? 'Gerçek emir gitmez; borsa kurallarına göre doğrulanıyor.' : 'Ekranı kapatma, tekrar basma; sonuç gelince burada görünür.'} <ElapsedSeconds/></small></span>
    </div> : null
    const feeNote = `Tahminlere giriş ve çıkış komisyonu (taraf başı %${(feeRate * 100).toFixed(2)}) dahildir; kayma ve fonlama ücreti dahil değildir.`
    const statusStrip = <div className="mxtStatus" aria-label="Bağlantı ve güvenlik durumu">
      <span className="mxtBrand">KAISTRADE MANUAL EXECUTION<small>Manuel emir · gerçek para</small></span>
      <StatusPill tone={connected ? 'ok' : 'bad'}>Binance {connected ? 'bağlı' : 'bağlı değil'}</StatusPill>
      <StatusPill tone={configured ? 'ok' : 'bad'}>Hesap / API {configured ? 'tanımlı' : 'eksik'}</StatusPill>
      <StatusPill tone={manualOrderReady ? 'ok' : 'warn'}>Güvenlik: {manualOrderReady ? 'emir kilidi açık' : 'emir kilitli'}</StatusPill>
      <StatusPill tone="warn">Gerçek para</StatusPill>
    </div>
    // ---- Telefon görünümüne özel parçalar (masaüstünde gizli). Hepsi mevcut hesaplardan beslenir; bilinmeyen değer gösterilmez. ----
    const openSymbols = Array.from(new Set(positions.map(item => String(item.symbol || '')).filter(Boolean)))
    const openRows = openSymbols.map(item => rows.find(row => row.symbol === item)).filter((row): row is CoinRow => Boolean(row))
    const maxPositions = numericPolicy('max_positions', NaN)
    const positionsFull = Number.isFinite(maxPositions) && maxPositions > 0 && positions.length >= maxPositions
    const hasHere = Boolean(order.symbol) && openSymbols.includes(order.symbol)
    const gainBoxValue = realGain !== null && realGain !== undefined && Number.isFinite(Number(realGain)) ? money(Number(realGain)) : null
    const lossBoxValue = lossValue
    const dayLimit = numericPolicy('daily_loss_limit', NaN)
    const dayLeft = Number(status?.daily?.remaining_loss_budget)
    const lossNum = realLoss !== null && realLoss !== undefined && Number.isFinite(Number(realLoss)) ? Number(realLoss) : null
    const dayAfter = Number.isFinite(dayLeft) && lossNum !== null ? Math.max(0, dayLeft - lossNum) : null
    const sideOkForBar = Boolean(stopDist?.sideOk) && entryRef > 0 && tp1Value > 0 && (dirSide === 'LONG' ? tp1Value > entryRef : tp1Value < entryRef)
    const barLo = Math.min(stopValue, tp1Value), barHi = Math.max(stopValue, tp1Value)
    const barPos = sideOkForBar && barHi > barLo ? Math.min(100, Math.max(0, (entryRef - barLo) / (barHi - barLo) * 100)) : null
    const stopPct = sideOkForBar ? Math.abs(entryRef - stopValue) / entryRef * 100 : null
    const tpPct = sideOkForBar ? Math.abs(tp1Value - entryRef) / entryRef * 100 : null
    const winLoseBoxes = (gainBoxValue || lossBoxValue) ? <div className="mxtMBoxes"><div data-k="win"><small>TP1 dolarsa kazanç</small><b>{gainBoxValue ? `+${gainBoxValue}` : '—'}</b></div><div data-k="lose"><small>Stopta kayıp</small><b>{lossBoxValue ? `-${lossBoxValue}` : '—'}</b></div></div> : null
    const stopVisual = barPos !== null ? <div className="mxtM mxtMVis" aria-label="Stop, giriş ve hedef görünümü">
      <div className="mxtMTags" data-dir={dirSide}>
        <span data-k={dirSide === 'LONG' ? 'stop' : 'tp'}><small>{dirSide === 'LONG' ? 'STOP' : 'TP1'}</small><b>{coinPrice(dirSide === 'LONG' ? stopValue : tp1Value)}</b></span>
        <span data-k="entry"><small>GİRİŞ</small><b>{coinPrice(entryRef)}</b></span>
        <span data-k={dirSide === 'LONG' ? 'tp' : 'stop'}><small>{dirSide === 'LONG' ? 'TP1' : 'STOP'}</small><b>{coinPrice(dirSide === 'LONG' ? tp1Value : stopValue)}</b></span>
      </div>
      <div className="mxtMTrack" data-dir={dirSide} style={{'--entry': `${barPos}%`}}><i/><em/></div>
      <div className="mxtMPcts" data-dir={dirSide}><span>{dirSide === 'LONG' ? `-%${stopPct?.toFixed(2)}` : `-%${tpPct?.toFixed(2)}`}</span><span>{dirSide === 'LONG' ? `+%${tpPct?.toFixed(2)}` : `+%${stopPct?.toFixed(2)}`}</span></div>
      {winLoseBoxes}
      {realRR ? <span className="mxtMRR">Risk / kazanç 1 : {realRR.toFixed(1)}</span> : null}
    </div> : null
    const riskCalc = <details className="mxtM mxtMMore"><summary><span>Riske göre miktar hesapla</span></summary><div className="mxtMRisk">
      <small>Stopta en fazla kaç USDT kaybetmek istiyorsun? Teminatı ben hesaplarım.</small>
      <div className="mxtMRiskRow"><input type="number" inputMode="decimal" min="0" step="any" placeholder="örn. 1" aria-label="Stopta en fazla kaybetmek istediğim tutar (USDT)" value={riskLossInput} onChange={event => setRiskLossInput(event.target.value)}/>
        <button type="button" disabled={!(Number(riskLossInput) > 0) || !(stopValue > 0) || !(entryRef > 0)} onClick={() => {
          const result = marginForLoss({lossUsdt: Number(riskLossInput), available: availableBalanceNum, entry: entryRef, stop: stopValue, leverage: leverageValue})
          setSizingNotice(result.reason)
          if (result.margin !== null) setOrder(current => ({...current, margin_usdt: String(result.margin)}))
        }}>Teminatı hesapla</button></div>
      {!(stopValue > 0) && <small className="mxtMRiskHint">Önce yukarıda stop gir ya da hazır bir öneri seç.</small>}
    </div></details>
    const coinShortcuts = (openRows.length > 0 || recentRows.length > 0) ? <div className="mxtM mxtMShort">
      {openRows.length > 0 && <><span>AÇIK POZİSYONLARIN</span><div>{openRows.map(row => <button type="button" key={row.symbol} data-on={row.symbol === order.symbol || undefined} onClick={() => chooseCoin(row.symbol)}>{row.display || row.symbol}<i aria-hidden="true">●</i></button>)}</div></>}
      {recentRows.length > 0 && <><span>SON İŞLEMLERİN</span><div>{recentRows.map(row => <button type="button" key={row.symbol} data-on={row.symbol === order.symbol || undefined} onClick={() => chooseCoin(row.symbol)}>{row.display || row.symbol}</button>)}</div></>}
    </div> : null
    const posStat = <div className="mxtM mxtMStat"><span data-tone={positionsFull ? 'warn' : 'ok'}><small>Açık pozisyon</small><b>{positions.length}{Number.isFinite(maxPositions) && maxPositions > 0 ? ` / ${maxPositions}` : ''}</b></span><span data-tone={hasHere ? 'warn' : undefined}><small>Bu coinde</small><b>{order.symbol ? (hasHere ? 'Açık pozisyon var' : 'Yok') : '—'}</b></span>{positionsFull && <p>Pozisyon sınırı dolu; yeni emir reddedilebilir.</p>}</div>
    const reviewVisual = <div className="mxtM mxtMReview">{winLoseBoxes}
      {Number.isFinite(dayLimit) && dayLimit > 0 && Number.isFinite(dayLeft) && <div className="mxtMDay"><span>Günlük zarar bütçesi: kalan <b>{money(dayLeft)}</b> / {money(dayLimit)}{dayAfter !== null ? <> · bu emir stopta olursa <b>{money(dayAfter)}</b> kalır</> : null}</span><div className="mxtMBar"><i style={{width: `${Math.min(100, Math.max(0, (dayAfter ?? dayLeft) / dayLimit * 100))}%`}}/></div></div>}
    </div>
    const dirStep = <>
      <h4>Hangi yön?</h4>
      <p className="mxtLead">LONG: fiyat yükselirse kazanırsın. SHORT: fiyat düşerse kazanırsın.</p>
      <DirectionCards value={dirSide} onChange={side => set('direction', side)}/>
      {selectedSignal ? <div className="cpk mxtAi" data-align={align}>
        <h5>Kais AI analizi · {selectedRow?.display || order.symbol}</h5>
        {duo(selectedSignal)}
        <div className="mxtFacts">
          <div><span>Sinyal yönü</span><b data-tone={selectedSignal.lean === 'LONG' ? 'up' : selectedSignal.lean === 'SHORT' ? 'down' : undefined}>{selectedSignal.lean === 'NEUTRAL' ? 'Net yön yok' : selectedSignal.lean}</b></div>
          <div><span>Sinyal gücü</span><b>{strengthLabel(selectedSignal.confidence)} · %{selectedSignal.confidence}</b></div>
          <div><span>Seçtiğinle uyum</span><b data-tone={align === 'aligned' ? 'up' : align === 'opposed' ? 'warn' : undefined}>{align === 'aligned' ? 'Uyumlu' : align === 'opposed' ? 'Ters yönde' : 'Karşılaştırılamaz'}</b></div>
        </div>
        {align === 'opposed' && <div className="mxsaAlert" role="alert" data-strong={selectedSignal.confidence >= STRONG_CONFIDENCE || undefined}>
          <TriangleAlert aria-hidden="true"/>
          <div>
            <b>{selectedSignal.confidence >= STRONG_CONFIDENCE ? 'Güçlü analizin tersine gidiyorsun' : 'Yön analizle uyuşmuyor'}</b>
            <p>Kais AI bu coinde <strong>{selectedSignal.lean} %{selectedSignal.confidence}</strong> diyor, sen <strong>{dirSide}</strong> seçtin. Bu yalnızca bilgidir; kararı sen verirsin.</p>
            <div className="mxsaAlertActs"><button type="button" onClick={() => set('direction', selectedSignal.lean)}>{selectedSignal.lean} yap</button></div>
          </div>
        </div>}
        <p className="mxtHint">{AI_DISCLAIMER}</p>
      </div> : <p className="mxtHint">{signals === null && !signalsError ? 'Kais AI analizi yükleniyor…' : 'Bu coin için Kais AI analizi yok. Yön seçimi tamamen sana ait.'}</p>}
      {posStat}
    </>
    // Telefon: coin seçimi tek ekranda (arama açık, sekmeli filtre, tek seçici sıralama, kaydırılan liste). Masaüstünde gizli.
    const leanBadge = (signal: CoinSignal | undefined) => !signal ? null : signal.lean === 'LONG' ? <span className="mxtMLean" data-lean="LONG">LONG{signal.long !== null ? ` %${signal.long}` : ''}</span> : signal.lean === 'SHORT' ? <span className="mxtMLean" data-lean="SHORT">SHORT{signal.short !== null ? ` %${signal.short}` : ''}</span> : <span className="mxtMLean">Nötr</span>
    const coinMark = (row: CoinRow | undefined, fallback: string) => <span className="mxtMLogo" aria-hidden="true"><CoinIcon symbol={row?.symbol || fallback} size={40}/></span>
    const mobileList = matches.slice(0, 120)
    // Analiz sheet'i: listedeki sinyalden (yön, LONG/SHORT oranı, güç) beslenir; yeni istek atmaz. Önceki/sonraki mevcut filtreye göre gezer.
    const anaIdx = anaSym ? matches.findIndex(row => row.symbol === anaSym) : -1
    const anaRow = anaIdx >= 0 ? matches[anaIdx] : undefined
    const anaSig = anaRow ? signals?.[anaRow.symbol] : undefined
    const anaStep = (delta: number) => { const next = matches[anaIdx + delta]; if (next && signals?.[next.symbol]) setAnaSym(next.symbol) }
    const anaPick = () => { if (!anaRow) return; chooseCoin(anaRow.symbol); setAnaSym(null) }
    // Akıllı yorumun stop/hedef planını forma yazar (emir göndermez). Yalnız form aynı coindeyse ve seviyeler güncel fiyata göre geçerliyse.
    const applyReadPlan = (plan: ReadPlan): string => {
      if (!anaRow || anaRow.symbol !== order.symbol) return 'Önce bu coini emir formuna seç ("Seç"), sonra planı yaz.'
      const levels = planForForm(plan, entryRef)
      if (!levels.ok) return levels.error
      setOrder(current => ({...current, direction: levels.side, stop_loss: presetPrice(levels.stop), tp1: presetPrice(levels.tps[0]), tp2: presetPrice(levels.tps[1]), tp3: presetPrice(levels.tps[2])}))
      setLevelsFromAnalysis(false); setStopPick(null)
      return `Yön ${levels.side}, stop ve 3 hedef forma yazıldı. Analizi kapatıp kontrol et; emir gönderilmedi.`
    }
    const anaLeanTitle = !anaSig ? '' : anaSig.lean === 'LONG' ? 'Yükseliş yönü ağır basıyor' : anaSig.lean === 'SHORT' ? 'Düşüş yönü ağır basıyor' : 'Belirgin yön yok'
    const anaPos = anaSig && anaSig.long !== null && anaSig.short !== null && anaSig.long + anaSig.short > 0 ? anaSig.long / (anaSig.long + anaSig.short) * 100 : 50
    const anaRead = !anaSig ? '' : anaSig.lean === 'NEUTRAL' ? 'LONG ve SHORT tarafları birbirine yakın. Net bir yön yok.'
      : `${anaSig.lean === 'SHORT' ? 'Düşüş' : 'Yükseliş'} tarafı ${strengthLabel(anaSig.confidence) === 'Güçlü' ? 'belirgin şekilde' : strengthLabel(anaSig.confidence) === 'Orta' ? 'kısmen' : 'hafifçe'} ağır basıyor.${strengthLabel(anaSig.confidence) === 'Zayıf' ? ' Tek başına yön için yeterli değil.' : ''}`
    const anaSheet = anaRow && anaSig && typeof document !== 'undefined' ? createPortal(<div className="mxsaRoot" data-open="1">
      <button type="button" className="mxsaScrim" aria-label="Analizi kapat" onClick={() => setAnaSym(null)}/>
      <section className="mxsaSheet" role="dialog" aria-modal="true" aria-label={`${anaRow.display || anaRow.symbol} analizi`} data-lean={anaSig.lean}
        onKeyDown={event => { if (event.key === 'Escape') setAnaSym(null); if (event.key === 'ArrowRight') anaStep(1); if (event.key === 'ArrowLeft') anaStep(-1) }}>
        <span className="mxsaGrab" aria-hidden="true"/>
        <header className="mxsaHead">
          <button type="button" className="mxsaIcon" aria-label="Önceki coin" disabled={anaIdx <= 0} onClick={() => anaStep(-1)}><ChevronLeft aria-hidden="true"/></button>
          <span className="mxsaTitle"><small>ANALİZ SONUCU · {anaIdx + 1} / {matches.length}</small><b>{anaRow.display || anaRow.symbol}</b></span>
          <button type="button" className="mxsaIcon" aria-label="Sonraki coin" disabled={anaIdx >= matches.length - 1 || !signals?.[matches[anaIdx + 1]?.symbol]} onClick={() => anaStep(1)}><ChevronRight aria-hidden="true"/></button>
          <button type="button" className="mxsaIcon" aria-label="Analizi kapat" onClick={() => setAnaSym(null)}><X aria-hidden="true"/></button>
        </header>
        <div className="mxsaBody">
          <section className="mxsaHero" aria-label="Analiz özeti">
            <div className="mxsaHeroTxt">
              <span className="mxsaPrice">{coinPrice(Number(anaRow.price))}{Number.isFinite(Number(anaRow.change)) && <em data-tone={Number(anaRow.change) >= 0 ? 'up' : 'down'}>{signedChange(anaRow)}</em>}</span>
              <b className="mxsaVerdictT" data-lean={anaSig.lean}>{anaLeanTitle}</b>
              <p className="mxsaRead">{anaRead}</p>
            </div>
            <div className="mxsaRing" data-lean={anaSig.lean} style={{'--mxsa-p': `${anaSig.confidence}%`}} role="img" aria-label={`Güven yüzde ${anaSig.confidence}, ${strengthLabel(anaSig.confidence)}`}>
              <span><strong>%{anaSig.confidence}</strong><small>{strengthLabel(anaSig.confidence)}</small></span>
            </div>
          </section>
          <CoinLiveChart symbol={anaRow.symbol} onApplyPlan={applyReadPlan} alert={{productId: anaRow.symbol, call: binanceAlertCall, onSet: reloadAlerts}}/>
          <section className="mxsaGauge" aria-label="LONG ve SHORT dengesi">
            <div className="mxsaTrack" data-lean={anaSig.lean}><i style={{left: `${anaPos}%`}}/></div>
            <div className="mxsaEnds"><span data-side="SHORT">SHORT</span><span data-side="BEKLE">NÖTR</span><span data-side="LONG">LONG</span></div>
          </section>
          <div className="mxsaPair">
            <div className="mxsaTile" data-side="SHORT" data-lead={anaSig.lean === 'SHORT' || undefined}><span>SHORT</span><strong>{anaSig.short === null ? '–' : `%${anaSig.short}`}</strong><span className="mxsaMeter"><i style={{width: `${anaSig.short ?? 0}%`}}/></span></div>
            <div className="mxsaTile" data-side="LONG" data-lead={anaSig.lean === 'LONG' || undefined}><span>LONG</span><strong>{anaSig.long === null ? '–' : `%${anaSig.long}`}</strong><span className="mxsaMeter"><i style={{width: `${anaSig.long ?? 0}%`}}/></span></div>
          </div>
          <CoinbaseAlerts productId={anaRow.symbol} display={anaRow.display || anaRow.symbol} price={Number.isFinite(Number(anaRow.price)) ? Number(anaRow.price) : null} alerts={priceAlerts} onChanged={reloadAlerts} call={binanceAlertCall}/>
          <p className="mxsaNote">{AI_DISCLAIMER}</p>
        </div>
        <footer className="mxsaFoot">
          {anaSig.lean === 'NEUTRAL'
            ? <button type="button" className="mxsaCta" data-lean="NEUTRAL" onClick={anaPick}>{anaRow.display || anaRow.symbol} seç</button>
            : <button type="button" className="mxsaCta" data-lean={anaSig.lean} onClick={anaPick}>{anaRow.display || anaRow.symbol} seç · analiz {anaSig.lean}</button>}
          <button type="button" className="mxsaBack" onClick={() => setAnaSym(null)}>Listeye dön</button>
        </footer>
      </section>
    </div>, document.body) : null
    const coinMobile = <div className="mxtM mxtMCoin">
      {order.symbol && <div className="mxtMSel">{coinMark(selectedRow, order.symbol)}<span className="mxtMSelN"><b>{selectedRow?.display || order.symbol}</b><small>{selectedRow ? <>{coinPrice(Number(selectedRow.price))} · <em data-tone={Number(selectedRow.change) >= 0 ? 'up' : 'down'}>{signedChange(selectedRow)}</em></> : 'Fiyat bekleniyor'}</small></span>{leanBadge(selectedSignal)}</div>}
      {order.symbol && <CoinLiveChart symbol={order.symbol} compact paused={anaSym !== null}/>}
      <label className="mxtMSearch"><Search aria-hidden="true"/><input value={coinQuery} placeholder="Coin ara: BTC, ETH, SOL…" aria-label="Coin ara" onChange={event => setCoinQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && q && !rows.some(row => row.symbol === q) && /^[A-Z0-9]{2,20}$/.test(q)) chooseCoin(q.endsWith('USDT') ? q : `${q}USDT`) }}/></label>
      {recentRows.length > 0 && <div className="mxtMRecent"><span>Son:</span>{recentRows.slice(0, 5).map(row => <button type="button" key={row.symbol} onClick={() => chooseCoin(row.symbol)}>{String(row.display || row.symbol).replace('/USDT', '')}</button>)}</div>}
      <div className="mxtMTabs" role="group" aria-label="Filtre" aria-busy={signals === null || undefined} data-loading={signals === null || undefined}>{filterChips.map(([key, label]) => <button type="button" key={key} disabled={signals === null && key !== 'all'} aria-pressed={coinFilter === key} data-on={coinFilter === key || undefined} onClick={() => setCoinFilter(key)}>{label.replace(' ağır', '').replace(' sinyal', '')}<em>{key === 'all' ? rows.length : signals === null ? <i className="mxtMSpin" aria-hidden="true"/> : signalCount(key)}</em></button>)}</div>
      {signals === null && signalsError && <p className="mxtMSigNote" role="status">Kais AI sinyalleri alınamadı; birkaç saniye içinde yeniden deneniyor.</p>}
      <div className="mxtMMeta"><span><b>{matches.length} coin</b>{matches.length > 5 ? ' · kaydır' : ''}</span>{signals !== null && <label className="mxtMSort">Sırala:<select value={coinSort} aria-label="Sıralama" onChange={event => setCoinSort(event.target.value as CoinSort)}>{sortChips.map(([key, label]) => <option key={key} value={key}>{label.replace(' göre', '').replace('Güvene', 'Güven').replace('Hacme', 'Hacim').replace('Değişime', 'Değişim')}</option>)}</select></label>}</div>
      {universe === null && !universeError && <p className="mxtMEmpty">Coin listesi yükleniyor…</p>}
      {universeError && <p className="mxtMEmpty">Liste alınamadı. Coin kodunu yazıp Enter'a bas (ör. BTCUSDT).</p>}
      {universe !== null && matches.length === 0 && <p className="mxtMEmpty">Bu aramada ya da filtrede coin yok.</p>}
      {mobileList.length > 0 && <ul className="mxtMList" key={`${coinFilter}-${coinSort}-${q}`} role="listbox" aria-label="Coin listesi">{mobileList.map(row => <li key={row.symbol} className="mxsaLi" role="none"><button type="button" role="option" aria-selected={row.symbol === order.symbol} data-on={row.symbol === order.symbol || undefined} onClick={() => chooseCoin(row.symbol)}>
        {coinMark(row, row.symbol)}<span className="mxtMRowN"><b>{row.display || row.symbol}</b><small>{coinPrice(Number(row.price))}</small></span>
        <span className="mxtMRowR">{Number.isFinite(Number(row.change)) && <em data-tone={Number(row.change) >= 0 ? 'up' : 'down'}>{signedChange(row)}</em>}{leanBadge(signals?.[row.symbol])}</span>
        {row.symbol === order.symbol && <i className="mxtMTick" aria-hidden="true">✓</i>}
      </button>{signals?.[row.symbol] && <button type="button" className="mxsaBtn" aria-label={`${row.display || row.symbol} analizini aç`} onClick={() => setAnaSym(row.symbol)}><BarChart3 aria-hidden="true"/></button>}</li>)}</ul>}
      {anaSheet}
      {matches.length > mobileList.length && <p className="mxtMEmpty">{matches.length} coinden ilk {mobileList.length} gösteriliyor; aramayla daralt.</p>}
      {signals !== null && <p className="mxtMNote">{AI_DISCLAIMER}</p>}
    </div>
    // Telefon: tutar adımı (aynı alanlar, aynı durum; yalnız yerleşim ve görünüm). Masaüstünde gizli.
    const maxPick = Math.max(5, Math.min(marginMax, Number.isFinite(availableBalanceNum) && availableBalanceNum >= 5 ? Math.floor(availableBalanceNum) : marginMax))
    const marginChips = Array.from(new Set([10, 25, 50, 100].filter(v => v < maxPick).concat(maxPick)))
    const levBand = !(leverageValue >= 1) ? null : leverageValue <= 3 ? ['Düşük risk', 'low'] : leverageValue <= 10 ? ['Orta risk', 'mid'] : ['Yüksek risk', 'high']
    const amountMobile = <div className="mxtM mxtMAmt">
      <div className="mxtMSeg" role="group" aria-label="Emir türü"><button type="button" aria-pressed={order.order_type === 'MARKET'} data-on={order.order_type === 'MARKET' || undefined} onClick={() => set('order_type', 'MARKET')}>Piyasa fiyatından</button><button type="button" aria-pressed={order.order_type === 'LIMIT'} data-on={order.order_type === 'LIMIT' || undefined} onClick={() => set('order_type', 'LIMIT')}>Limit fiyatla</button></div>
      {order.order_type === 'LIMIT' && <div className="mxtMCard"><label className="mxtMField">Limit fiyatı<input type="number" inputMode="decimal" value={order.limit_price} onChange={event => set('limit_price', event.target.value)}/></label>
        <div className="mxtMField">Dolmazsa iptal et<div className="mxtMSeg" role="group" aria-label="Limit emir süresi">{LIMIT_EXPIRY_OPTIONS.map(item => <button type="button" key={item.label} aria-pressed={order.limit_expiry_minutes === item.value} data-on={order.limit_expiry_minutes === item.value || undefined} onClick={() => setOrder(current => ({...current, limit_expiry_minutes: item.value}))}>{item.label}</button>)}</div><small>Süre dolunca dolmamış emri Binance kendisi iptal eder.</small></div></div>}
      <div className="mxtMCard">
        <div className="mxtMLbl"><span>TEMİNAT</span>{walletShare !== null && <span>Hesabının <b>%{walletShare.toFixed(1)}</b>’ü</span>}</div>
        <div className="mxtMBig"><input type="number" inputMode="decimal" min="5" max={marginMax} style={{width: `${Math.max(2, String(order.margin_usdt).length + 0.6)}ch`}} value={order.margin_usdt} aria-label="Marjin (USDT)" onChange={event => set('margin_usdt', event.target.value)}/><span>USDT</span></div>
        <p className="mxtMUnder">Kullanılabilir <b>{Number.isFinite(availableBalanceNum) ? money(availableBalanceNum) : 'okunamadı'}</b> · sınır: kasan</p>
        <div className="mxtMChips">{marginChips.map(v => <button type="button" key={v} aria-pressed={String(order.margin_usdt) === String(v)} data-on={String(order.margin_usdt) === String(v) || undefined} onClick={() => set('margin_usdt', String(v))}>{v === maxPick && marginChips.length > 1 ? `Maks ${v}` : v}</button>)}</div>
        <input type="range" className="mxtMRange" min="5" max={marginMax} step="1" value={Number.isFinite(marginValue) && marginValue > 0 ? Math.min(marginValue, marginMax) : Math.min(10, marginMax)} onChange={event => set('margin_usdt', event.target.value)} aria-label="Marjin kaydırıcı"/>
      </div>
      <div className="mxtMCard">
        <div className="mxtMLbl"><span>KALDIRAÇ</span><span>Pozisyon = teminat × kaldıraç</span></div>
        <div className="mxtMLev"><input type="number" inputMode="numeric" min="1" max="50" style={{width: `${Math.max(1.6, String(order.leverage).length + 0.6)}ch`}} value={order.leverage} aria-label="Kaldıraç (x)" onChange={event => set('leverage', event.target.value)}/><i>x</i>{levBand && <span className="mxtMBand" data-band={levBand[1]}>{levBand[0]}</span>}</div>
        <div className="mxtMChips">{[1, 2, 3, 5, 10].map(v => <button type="button" key={v} aria-pressed={String(order.leverage) === String(v)} data-on={String(order.leverage) === String(v) || undefined} onClick={() => set('leverage', String(v))}>{v}x</button>)}</div>
        <input type="range" className="mxtMRange" min="1" max="50" step="1" value={Number.isFinite(leverageValue) && leverageValue > 0 ? leverageValue : 1} onChange={event => set('leverage', event.target.value)} aria-label="Kaldıraç kaydırıcı"/>
      </div>
      <div className="mxtMTiles">
        <div className="mxtMTileW"><span><small>Pozisyon büyüklüğü</small><b>{sizeValue || '—'}</b></span></div>
        <div><small>Toplam komisyon</small><b>{roundTripFee === null ? '—' : money(roundTripFee)}</b></div>
        <div><small>Stopta risk</small><b data-muted={!lossValue || undefined}>{lossValue || 'Stop girilince'}</b></div>
      </div>
      {riskError && <p className="mxtWarn" role="alert">{riskError}</p>}
      <p className="mxtMNote">Giriş ve çıkış komisyonu dahil (taraf başı %{(feeRate * 100).toFixed(2)}). Kayma ve fonlama dahil değil.</p>
    </div>
    const amountStep = <>
      <h4>Ne kadar ve nasıl girelim?</h4>
      <p className="mxtLead">Marjin, bu işe ayırdığın para. Kaldıraç arttıkça kazanç da zarar da büyür.</p>
      {amountMobile}
      <div className="mxtTwoCol">
        <div className="mxtCol">{amountBlock}<small className="liveWsHint">Kullanılabilir bakiye: {Number.isFinite(availableBalanceNum) ? money(availableBalanceNum) : 'okunamadı'}</small></div>
        <div className="mxtCol mxtCalc">
          <h5>Hesaplamalar</h5>
          <SummaryList rows={calcRows}/>
          {riskError && <p className="mxtWarn" role="alert">{riskError}</p>}
          <p className="mxtHint">{feeNote} Tahmini risk, stop girilince hesaplanır.</p>
        </div>
      </div>
    </>
    // Telefon: stop ve hedef adımı (aynı alanlar ve durum; yalnız yerleşim/görünüm). Masaüstünde gizli.
    // Stop/hedef elle ayar: −/+ adımı, girişe göre yüzde ve risk katı (R). Yalnız form alanlarını doldurur; emir göndermez.
    const levelFmt = (value: number) => String(Number(value.toPrecision(6)))
    const levelSgn = dirSide === 'SHORT' ? -1 : 1
    const nudgeLevel = (key: 'stop_loss' | 'tp1' | 'tp2' | 'tp3', direction: 1 | -1) => {
      if (!(entryRef > 0)) return
      const step = Math.max(entryRef * 0.001, entryRef * 1e-6)
      const current = Number(order[key])
      const base = current > 0 ? current : entryRef
      const next = base + direction * step
      if (next > 0) set(key, levelFmt(next))
    }
    const setStopPct = (pct: number) => { if (entryRef > 0) set('stop_loss', levelFmt(entryRef * (1 - levelSgn * pct / 100))) }
    const setTargetsByR = (multiple: number) => {
      if (!(entryRef > 0) || !(stopValue > 0)) return
      const risk = Math.abs(entryRef - stopValue)
      if (!(risk > 0)) return
      setLevelsFromAnalysis(false); setStopPick(null)
      setOrder(current => ({...current, tp1: levelFmt(entryRef + levelSgn * risk * multiple), tp2: levelFmt(entryRef + levelSgn * risk * multiple * 2), tp3: levelFmt(entryRef + levelSgn * risk * multiple * 3)}))
    }
    // Hazır önerilerde seçili olan belli olur (data-on + aria-pressed); seçilen kutu yana kaydırılmış satırda görünür kalsın diye öne alınır.
    const analysisOn = levelsFromAnalysis || stopPick === 'analysis'
    const volOn = stopPick === 'vol'
    const showPick = (event: {currentTarget: HTMLElement}) => event.currentTarget.scrollIntoView?.({block: 'nearest', inline: 'nearest', behavior: 'smooth'})
    const stopMobile = <div className="mxtM mxtMStop">
      <div className="mxtMPicks" role="group" aria-label="Hazır stop ve hedef önerileri">
        {hasAnalysis && <button type="button" className="mxtMPk" data-rec="1" data-on={analysisOn || undefined} aria-pressed={analysisOn} onClick={event => { if (fillAnalysis()) { setStopPick('analysis'); showPick(event) } }}><b>Kais analizi</b><small>Önerilen</small></button>}
        <button type="button" className="mxtMPk" data-rec={!hasAnalysis ? '1' : undefined} data-on={volOn || undefined} aria-pressed={volOn} disabled={!(entryRef > 0) || volStopBusy} onClick={event => { showPick(event); void applyVolatilityStop() }}><b>{volStopBusy ? 'Hesaplanıyor…' : 'Dalgaya göre'}</b><small>{hasAnalysis ? 'Coinin hareketine göre' : 'Önerilen'}</small></button>
        {suggest.map(item => <button type="button" key={item.pct} className="mxtMPk" data-on={stopPick === item.pct || undefined} data-far={(levMax !== null && item.pct > levMax) || undefined} aria-pressed={stopPick === item.pct} disabled={!(entryRef > 0)} onClick={event => { applyPreset(item.pct); showPick(event) }}><b>Stop %{item.pct}</b><small>{levMax !== null && item.pct > levMax ? `${order.leverage}x'te geçmez` : item.tp1 ? `TP1 ${item.tp1}` : 'Giriş bekleniyor'}</small></button>)}
        <button type="button" className="mxtMPk" data-on={noStop || undefined} aria-pressed={noStop} disabled={!(entryRef > 0)} data-testid="mwz-no-stop" onClick={event => { applyNoStop(); showPick(event) }}><b>Stopsuz</b><small>Stop yok · sonra eklersin</small></button>
      </div>
      {volNote && <p className="mxtHint" role="status" data-tone={volNote.tone}>{volNote.text}</p>}
      {noStop && <p className="mxtWarn" role="alert" data-testid="mwz-nostop-warn">Stopsuz açılıyor: zarar sınırı yok, fiyat ters giderse tasfiye olabilirsin. Stopu açık işlemlerden istediğin an ekleyebilirsin.</p>}
      {levNoteText && <p className="mxtHint" role="note" data-testid="mwz-lev-note">{levNoteText}</p>}
      {stopVisual}
      <div className="mxtMCard" data-tone="stop">
        <div className="mxtMLbl"><span>STOP</span><span>{stopDist ? `Girişe %${stopDist.pct.toFixed(2)}` : 'Henüz girilmedi'}</span></div>
        <div className="mxtMBig mxtMStep"><button type="button" aria-label="Stopu düşür" disabled={!(entryRef > 0)} onClick={() => nudgeLevel('stop_loss', -1)}>−</button><input type="number" inputMode="decimal" placeholder="Stop fiyatı" aria-label="Stop fiyatı" value={order.stop_loss} onChange={event => set('stop_loss', event.target.value)}/><button type="button" aria-label="Stopu yükselt" disabled={!(entryRef > 0)} onClick={() => nudgeLevel('stop_loss', 1)}>+</button></div>
        <div className="mxtMChips" role="group" aria-label="Stop uzaklığı (girişe göre yüzde)">{[0.5, 1, 2, 3, 5].map(pct => <button type="button" key={pct} disabled={!(entryRef > 0)} data-on={stopDist && Math.abs(stopDist.pct - pct) < 0.005 || undefined} onClick={() => setStopPct(pct)}>%{String(pct).replace('.', ',')}</button>)}</div>
        <p className="mxtMSum" aria-label="Stop özeti">
          <span>Uzaklık <b data-muted={!stopDist || undefined}>{stopDist ? `%${stopDist.pct.toFixed(2)}` : '—'}</b></span>
          <span>Zarar <b data-muted={!lossValue || undefined}>{lossValue || '—'}</b></span>
          <span>Risk <b data-tone={riskError ? 'down' : risk ? 'up' : undefined} data-muted={(!riskError && !risk) || undefined}>{riskError ? 'Reddedildi' : risk ? 'Uygun ✓' : '—'}</b></span>
        </p>
        {stopDist && !stopDist.sideOk && <p className="mxtWarn" role="alert">Stop, {dirSide} için yanlış tarafta: {dirSide === 'LONG' ? 'girişin altında' : 'girişin üstünde'} olmalı.</p>}
        {stopDist && stopDist.sideOk && levMax !== null && stopDist.pct > levMax && <p className="mxtWarn" role="alert" data-testid="mwz-stop-too-far">Bu stop {order.leverage}x kaldıraçta tasfiyeden sonra kalıyor; son kontrolde reddedilir. En fazla yaklaşık %{levMax.toFixed(1).replace('.', ',')} uzakta olmalı.</p>}
        {riskError && <p className="mxtWarn" role="alert">{riskError}</p>}
      </div>
      <div className="mxtMCard" data-tone="tp">
        <div className="mxtMLbl"><span>HEDEFLER</span><span>TP1 dolunca stop girişe çekilir</span></div>
        <div className="mxtMTp">{([['tp1', 'TP1', 0], ['tp2', 'TP2', 1], ['tp3', 'TP3', 2]] as const).map(([key, label, index]) => {
          const dist = targetDistancePct(entryRef, tpValues[index])
          return <Fragment key={key}><i>{label}</i><span className="mxtMStep"><button type="button" aria-label={`${label} düşür`} disabled={!(entryRef > 0)} onClick={() => nudgeLevel(key, -1)}>−</button><input type="number" inputMode="decimal" aria-label={`${label} fiyatı`} value={order[key]} onChange={event => set(key, event.target.value)}/><button type="button" aria-label={`${label} yükselt`} disabled={!(entryRef > 0)} onClick={() => nudgeLevel(key, 1)}>+</button></span><em>%{splitParts[index]} kapanır{dist === null ? '' : ` · girişten %${dist.toFixed(2)}`}</em></Fragment>
        })}</div>
        <details className="mxtMMore"><summary><span>Hedef ayarları</span><em>{String(order.tp_split).replace(/-/g, '/')}</em></summary>
        <div className="mxtMLbl"><span>Riske göre</span><span>TP1 = R, TP2 = 2R, TP3 = 3R</span></div>
        <div className="mxtMChips" role="group" aria-label="Hedefi risk katına göre ayarla">{[1, 1.5, 2, 3].map(multiple => <button type="button" key={multiple} disabled={!(entryRef > 0) || !(stopValue > 0)} onClick={() => setTargetsByR(multiple)}>R {String(multiple).replace('.', ',')}</button>)}</div>
        <div className="mxtMLbl"><span>Kapanış payları</span></div>
        <div className="mxtMSeg" role="group" aria-label="Hedef payları">{TP_SPLITS.map(split => <button type="button" key={split} aria-pressed={order.tp_split === split} data-on={order.tp_split === split || undefined} onClick={() => setOrder(current => ({...current, tp_split: split}))}>{split.replace(/-/g, '/')}</button>)}</div>
        </details>
      </div>
    </div>
    const stopStep = <>
      <h4>Stop ve hedefleri belirle</h4>
      <p className="mxtLead">Stop, zararı sınırlar; hedefler kârı alır. Hazır önerilerden birine dokun, sonra değiştirebilirsin.</p>
      <MacroNotice/>
      {stopMobile}
      <div className="mxtSuggest mxtDesk" role="group" aria-label="Hazır stop ve hedef önerileri">
        {hasAnalysis && <button type="button" className="mxtPick" data-rec="1" data-on={analysisOn || undefined} aria-pressed={analysisOn} onClick={() => { if (fillAnalysis()) setStopPick('analysis') }}><b>Kais analizi <em>Önerilen</em></b><small>Analizin stop ve hedefleri doldurulur</small></button>}
        <button type="button" className="mxtPick" data-rec={!hasAnalysis ? '1' : undefined} data-on={volOn || undefined} aria-pressed={volOn} disabled={!(entryRef > 0) || volStopBusy} onClick={() => void applyVolatilityStop()}>
          <b>{volStopBusy ? 'Hesaplanıyor…' : 'Dalgaya göre'}{!hasAnalysis && <em>Önerilen</em>}</b><small>Son dip ve coinin normal hareketine göre stop</small></button>
        {suggest.map(item => <button type="button" key={item.pct} className="mxtPick" data-on={stopPick === item.pct || undefined} data-far={(levMax !== null && item.pct > levMax) || undefined} aria-pressed={stopPick === item.pct} disabled={!(entryRef > 0)} onClick={() => applyPreset(item.pct)}>
          <b>Stop %{item.pct}</b><small>{levMax !== null && item.pct > levMax ? `${order.leverage}x kaldıraçta tasfiyeden sonra kalır, geçmez` : item.stop ? `Stop ${item.stop} · TP1 ${item.tp1}` : 'Giriş fiyatı bekleniyor'}</small></button>)}
        <button type="button" className="mxtPick" data-on={noStop || undefined} aria-pressed={noStop} disabled={!(entryRef > 0)} onClick={applyNoStop}><b>Stopsuz</b><small>Stop yok; sonradan açık işlemlerden eklersin</small></button>      </div>
      {volNote && <p className="mxtHint mxtDesk" role="status" data-tone={volNote.tone}>{volNote.text}</p>}
      {noStop && <p className="mxtWarn mxtDesk" role="alert">Stopsuz açılıyor: zarar sınırı yok, fiyat ters giderse tasfiye olabilirsin. Stopu açık işlemlerden istediğin an ekleyebilirsin.</p>}
      {levNoteText && <p className="mxtHint mxtDesk" role="note">{levNoteText}</p>}
      <section className="mxtSec mxtDesk" aria-label="Stop Loss">
        <h5>Stop Loss</h5>
        <label className="liveWsField">Stop fiyatı<input type="number" value={order.stop_loss} onChange={event => set('stop_loss', event.target.value)}/></label>
        <SummaryList rows={[
          {label: 'Girişe uzaklık', value: stopDist ? `${coinPrice(Math.abs(entryRef - stopValue))} · %${stopDist.pct.toFixed(2)}` : null},
          {label: 'Tahmini zarar (komisyon dahil)', value: lossValue, tone: 'down'},
          {label: 'Risk kontrolü', value: riskError ? 'Sunucu reddetti' : risk ? `Uygun · en çok ${money(risk.loss)}` : null, tone: riskError ? 'down' : risk ? 'up' : undefined},
        ]}/>
        {stopDist && !stopDist.sideOk && <p className="mxtWarn" role="alert">Stop, {dirSide} için yanlış tarafta: {dirSide === 'LONG' ? 'girişin altında' : 'girişin üstünde'} olmalı.</p>}
        {stopDist && stopDist.sideOk && levMax !== null && stopDist.pct > levMax && <p className="mxtWarn" role="alert" data-testid="mwz-stop-too-far">Bu stop {order.leverage}x kaldıraçta tasfiyeden sonra kalıyor; son kontrolde reddedilir. En fazla yaklaşık %{levMax.toFixed(1).replace('.', ',')} uzakta olmalı.</p>}
        {riskError && <p className="mxtWarn" role="alert">{riskError}</p>}
      </section>
      <section className="mxtSec mxtDesk" aria-label="Take Profit">
        <h5>Take Profit</h5>
        {([['tp1', 'TP1', 0], ['tp2', 'TP2', 1], ['tp3', 'TP3', 2]] as const).map(([key, label, index]) => {
          const dist = targetDistancePct(entryRef, tpValues[index])
          return <div className="mxtTpRow" key={key}><b>{label}</b><input type="number" aria-label={`${label} fiyatı`} value={order[key]} onChange={event => set(key, event.target.value)}/><span>%{splitParts[index]} kapanır{dist === null ? '' : ` · girişten %${dist.toFixed(2)}`}</span></div>
        })}
        <div className="liveWsField">Hedef payları (TP1 / TP2 / TP3)<div className="liveWsSeg" role="group" aria-label="Hedef payları">{TP_SPLITS.map(split => <button type="button" key={split} aria-pressed={order.tp_split === split} className={order.tp_split === split ? 'on' : ''} onClick={() => setOrder(current => ({...current, tp_split: split}))}>%{split.replace(/-/g, ' / ')}</button>)}</div></div>
        <small className="liveWsHint">TP1 dolunca stop girişe çekilir; TP3 kalan her şeyi kapatır.</small>
      </section>
      <section className="mxtSec mxtDesk" aria-label="Fiyat haritası">
        <h5>Fiyat haritası</h5>
        <PriceMapView map={pmap} format={coinPrice}/>
        <SummaryList rows={[{label: 'Risk / ödül (TP1, komisyon dahil)', value: realRR ? `1 : ${realRR.toFixed(1)}` : null}]}/>
      </section>
      {riskCalc}
      <div className="liveWsRow mxtDesk"><button type="button" className="liveWsGhost" onClick={fillAnalysis}><CircleDollarSign/> Analizden doldur</button></div>
      {tradingDefaults.preferences?.risk_per_trade && <div className="liveWsRow"><span className="liveWsHint">Kişisel risk tercihi: %{tradingDefaults.preferences.risk_per_trade}</span><button type="button" className="liveWsGhost" disabled={Boolean(busy) || !manualOrderReady} onClick={() => {
        const result = preferredRiskMargin({wallet: Number(status?.account?.wallet_balance), available: Number(status?.account?.available_balance), entry: order.order_type === 'LIMIT' ? Number(order.limit_price) : Number(analysis?.entry), stop: Number(order.stop_loss), leverage: Number(order.leverage), percent: tradingDefaults.preferences.risk_per_trade})
        setSizingNotice(result.reason)
        if (result.margin !== null) setOrder(current => ({...current, margin_usdt: String(result.margin)}))
      }}>Tercih edilen riskle marjı hesapla</button></div>}
      {(sizingNotice || tradingDefaults.error) && <p className="mxtHint" role="status">{sizingNotice || `İşlem tercihleri alınamadı: ${tradingDefaults.error}`}</p>}
    </>
    const reviewStep = <>
      <h4>Son kontrol</h4>
      <p className="mxtLead">Önce dry-run ile kontrol et (gerçek emir gitmez), sonra gönder. Gönderirken yazı onayı istenir.</p>
      <MacroNotice/>
      {reviewVisual}
      {!manualOrderReady && <div className="mxtLockCard" role="status"><span><b>Emir şu an kilitli</b><small>{sendBlock || blocker}</small></span>{armable && <button type="button" className="mxtBtn primary" onClick={() => void slidePermission()} disabled={Boolean(busy)}>İzni aç</button>}</div>}
      <div className="mxtReviewGrid"><SummaryList rows={summaryRows.slice(0, 8)}/><SummaryList rows={summaryRows.slice(8)}/></div>
      <CheckList rows={checks}/>
      {risk && <p className="mxtHint">Stop'ta kaybın en çok {money(risk.loss)} olur. {risk.capped ? `İşlem başı risk ayarın yüzünden pozisyon küçültüldü: girdiğin ${text(order.margin_usdt)} USDT marjinin tamamı değil, ${money(risk.margin)} kullanılır.` : 'Girdiğin marjin tamamen kullanılır.'}</p>}
      {riskError && <p className="mxtWarn" role="alert">{riskError}</p>}
      {reviewResult && reviewed && <p className="mxtOk" role="status">{reviewResult.message} Gerçek emir gönderilmedi.</p>}
      {progressEl}
      <div className="mxtActions">
        <button type="button" className="mxtBtn ghost" onClick={() => reviewOrder()} disabled={Boolean(busy)}>{busy === 'review' ? <RefreshCw className="spin"/> : <Send/>} {busy === 'review' ? 'Kontrol ediliyor…' : 'Dry-run ile kontrol et'}</button>
        <button type="button" className="mxtBtn danger mxtSendPop" data-sending={busy === 'send' || undefined} onClick={sendOrder} disabled={Boolean(busy) || Boolean(sendBlock)} aria-busy={busy === 'send'}>
          {busy === 'send'
            ? <><svg className="mxtSendSpin" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="3"/><path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg><span className="mxtSendText"><b>Binance'e gönderiliyor</b><small>Onay bekleniyor · <ElapsedSeconds/></small></span></>
            : <><Send/> Gerçek emri gönder</>}
        </button>
      </div>
      {busy !== 'send' && noticeEl}
      {sendBlock && sendBlock !== riskError && <p className="mxtHint">{sendBlock}</p>}
      <p className="mxtHint">{feeNote} Hedefler: TP1 %{splitParts[0]}, TP2 %{splitParts[1]}, TP3 kalanı kapatır.{order.order_type === 'LIMIT' ? ` Limit emir: ${LIMIT_EXPIRY_OPTIONS.find(item => item.value === order.limit_expiry_minutes)?.label ?? 'Süresiz'}.` : ''}</p>
    </>
    const summaryAside = <aside className="mxtSummary" data-open={summaryOpen} aria-label="Emir özeti">
      <button type="button" className="mxtSumToggle" aria-expanded={summaryOpen} onClick={() => setSummaryOpen(open => !open)}><span>Emir özeti · {selectedRow?.display || order.symbol || 'coin seçilmedi'}</span><ChevronDown aria-hidden="true"/></button>
      <div className="mxtSumBody"><SummaryList rows={summaryRows}/></div>
    </aside>
    const askText = `Manuel emirde "${stepNames[wzStep]}" adımındayım${order.symbol ? `, coin ${order.symbol}, yön ${dirSide}` : ''}. Bu ayarlar mantıklı mı? Ne dikkat etmeliyim?`
    const doneView = orderDone ? <div className="mxtDone" role="status">
      <span className="mxtDoneIco" aria-hidden="true">✓</span>
      <h4>{orderDone.type === 'LIMIT' ? 'Limit emir gönderildi' : 'Emir gönderildi'}</h4>
      <p>{orderDone.symbol} · {orderDone.direction} {Number.isFinite(orderDone.leverage) ? `${orderDone.leverage}x` : ''} · {money(orderDone.margin)} teminat</p>
      <div className="mxtDoneGrid">
        {orderDone.entry > 0 && <div><small>{orderDone.type === 'LIMIT' ? 'Limit fiyatı' : 'Giriş (yaklaşık)'}</small><b>{coinPrice(orderDone.entry)}</b></div>}
        {orderDone.stop > 0 && <div data-k="stop"><small>Stop</small><b>{coinPrice(orderDone.stop)}</b></div>}
      </div>
      {orderDone.type === 'LIMIT' && <p className="mxtHint">Emir bekliyor; dolunca pozisyon grafikte görünür.</p>}
      {orderDone.type !== 'LIMIT' && (() => {
        const check = checkProtection(orderDone.symbol, orderDone.direction, positions, [...openOrders, ...(((status?.account as any)?.open_algo_orders as Array<Record<string, unknown>>) || [])])
        return <div className="mxtProt" aria-label="Koruma kontrolü">
          <div data-ok={check.position || undefined}><span>Pozisyon</span><b>{check.position ? 'Açık ✓' : 'Bekleniyor…'}</b></div>
          <div data-ok={check.stop || undefined} data-bad={check.position && !check.stop ? '' : undefined}><span>Stop</span><b>{check.stop ? 'Binance’te duruyor ✓' : check.position ? 'Bulunamadı ✕' : 'Bekleniyor…'}</b></div>
          <div data-ok={check.targets > 0 || undefined} data-bad={check.position && check.targets === 0 ? '' : undefined}><span>Hedef emirleri</span><b>{check.targets > 0 ? `${check.targets} adet duruyor ✓` : check.position ? 'Bulunamadı ✕' : 'Bekleniyor…'}</b></div>
          {check.position && (!check.stop || check.targets === 0) && <p className="mxtProtWarn">⚠ Binance’te {!check.stop ? 'stop' : 'hedef'} emri görünmüyor. Pozisyonlarım ekranından kontrol et.</p>}
        </div>
      })()}
      <button type="button" className="mxtBtn primary" onClick={() => { const symbol = orderDone.symbol; setOrderDone(null); followSymbol(symbol) }}>Grafikte canlı takip et</button>
      <button type="button" className="mxtBtn ghost" onClick={() => { const symbol = orderDone.symbol; setOrderDone(null); goPositions(symbol) }}>Pozisyonlarıma git</button>
      <button type="button" className="mxtDoneNew" onClick={() => setOrderDone(null)}>Yeni emir</button>
    </div> : null
    // İzin verilemiyorsa nedenini ve ne yapılacağını açıkça göster (müşteri "buton çalışmıyor" sanmasın).
    const failedGates = (status?.readiness?.gates ?? []).filter(gate => gate.passed === false)
    const permBlockers: Array<{key: string; title: string; text: string; action?: {label: string; run: () => void}}> = []
    if (needPermission && !orderDone) {
      if (freeTrial) permBlockers.push({key: 'trial', title: 'Canlı işlem Master Trade ile açılır', text: 'Deneme üyeliğinde gerçek emir verilemez.'})
      else if (emergency) permBlockers.push({key: 'emergency', title: 'Acil durdurma açık', text: 'Yeni işlemler kapalı olduğu için izin verilemez. Önce acil durdurmayı kaldırman gerekiyor.', action: {label: 'Acil durdurmayı kaldır', run: () => openLiveSheet('clear-emergency')}})
      else if (recoveryRequired) permBlockers.push({key: 'recovery', title: 'Hesap kontrolü gerekiyor', text: 'Binance hesabın ile sistem kaydı eşleşmiyor. Kontrol yapılana kadar yeni işlem açılamaz.', action: {label: 'Kontrolü yap', run: () => openLiveSheet('recovery')}})
      else if (!connected) permBlockers.push({key: 'connection', title: 'Binance hesabına ulaşılamıyor', text: 'Bağlantı kurulamadı. Birkaç saniye sonra tekrar dene; sürerse Bağlantı sekmesinden anahtarını kontrol et.'})
      else if (authorizationValid && !readinessReady && failedGates.length) permBlockers.push({key: 'gates', title: 'Güvenlik kontrolleri tamamlanmadı', text: failedGates.slice(0, 3).map(gate => gate.detail || gate.label || gate.key).filter(Boolean).join(' · ') || 'Sunucunun güvenlik kapılarından biri geçmedi.'})
    }
    const permBlockCard = (permBlockers.length > 0 || (permError && needPermission && !orderDone)) ? <div className="mxtBlockPopup" role="alert">
      <div className="mxtBlockHead"><span className="mxtBlockIcon" aria-hidden="true"><TriangleAlert/></span><small>İZİN VERİLEMİYOR</small></div>
      {permBlockers.map(item => <div key={item.key} className="mxtBlockItem"><b>{item.title}</b><span>{item.text}</span>{item.action && <button type="button" onClick={item.action.run}><em>{item.action.label}</em><i aria-hidden="true">→</i></button>}</div>)}
      {permError && <div className="mxtBlockItem"><b>Sunucu izni vermedi</b><span>{permError.replace(/^(LIVE KİLİTLİ \/ GATE BLOCKED|BORSA REDDETTİ|BELİRSİZ YÜRÜTME \/ MANUEL İNCELEME GEREKLİ|BAKIM MODU \/ YENİ GİRİŞLER KAPALI|GEÇİCİ SORUN \/ YENİ GİRİŞ DURDU|LIVE HTTP \d+):\s*/, '')}</span></div>}
    </div> : null
    // İzin kapısı (readiness) kendi izin akışında yönetilir; burada hata gibi gösterilmez.
    const preBlocked = preflight.checks.filter(item => !item.passed && item.key !== 'readiness')
    const permNeeded = !orderDone && !freeTrial && preflight.checks.some(item => item.key === 'readiness' && !item.passed)
    const noticePerm = !orderDone && !freeTrial && !authorizationValid && notice.kind === 'error' && /24 saat|izin|consent|EXPIRED/i.test(notice.text)
    // İzin sistem tarafından arka planda otomatik verilir; kart yalnızca otomatik izin başarısız olduysa (permError) görünür.
    const permAskEl = ((permNeeded && wzStep >= stepNames.length - 1 && Boolean(permError)) || noticePerm) ? <div className="mxtAsk" role="alert" data-testid="mwz-permask" ref={showInView}>
      <span className="mxtAskIcon" aria-hidden="true"><ShieldCheck/></span>
      <div><b>{noticePerm ? '24 saatlik izin bitmiş' : 'Emir için 24 saatlik izin gerekiyor'}</b><small>Gerçek parayla işlem riskini ve mevcut risk limitlerini onaylarsın. İzin bir kez verilir, sayfadan ayrılmazsın.</small></div>
      <button type="button" disabled={Boolean(busy)} onClick={() => { void slidePermission() }}>{busy === 'permission' ? 'Veriliyor…' : 'İzni ver'}</button>
    </div> : null
    const applyPreflightFix = (fix: PreflightFix) => {
      if (fix.type === 'set_leverage' && fix.leverage) {
        // Kaldıraç düşünce emir borsanın kademe sınırına sığar; dry-run otomatik yenilenir.
        set('leverage', String(fix.leverage))
        setNotice({kind: 'ok', text: `Kaldıraç ${fix.leverage}x yapıldı; dry-run yenileniyor.`})
        reviewOrder({...order, leverage: String(fix.leverage)})
      }
      else if (fix.type === 'reduce_margin' && fix.margin_usdt) {
        // Miktar düzeltilince dry-run da otomatik yenilenir; kullanıcı tekrar kontrol düğmesine basmak zorunda kalmaz.
        set('margin_usdt', String(fix.margin_usdt))
        setNotice({kind: 'ok', text: `Miktar ${fix.margin_usdt} USDT yapıldı; dry-run yenileniyor.`})
        reviewOrder({...order, margin_usdt: String(fix.margin_usdt)})
      }
      else if (fix.type === 'positions') goPositions()
      else if (fix.type === 'other_coin') setManualStep(0)
      else if (fix.type === 'widen_or_edit_limits') openRiskEdit()
    }
    const preflightFixLabel = (fix: PreflightFix) => fix.type === 'set_leverage' && fix.leverage ? `${fix.leverage}x kaldıraçla devam`
      : fix.type === 'reduce_margin' && fix.margin_usdt ? `Miktarı ${fix.margin_usdt} USDT yap`
      : fix.type === 'positions' ? 'Pozisyonlara git' : fix.type === 'other_coin' ? 'Başka coin seç' : fix.type === 'widen_or_edit_limits' ? 'Limitleri düzenle' : ''
    const preflightEl = orderDone || preflight.state === 'idle' || wzStep < 2 ? null
      : preBlocked.length > 0 ? <div className="mxtPre" data-state="bad" role="alert" data-testid="mwz-preflight" ref={showInView}>
        <b>{preBlocked.length === 1 ? 'Küçük bir ayar gerekiyor' : `${preBlocked.length} küçük ayar gerekiyor`}</b>
        {preBlocked.slice(0, 3).map(item => {
          const options = (item.fixes?.length ? item.fixes : item.fix ? [item.fix] : []).filter(fix => preflightFixLabel(fix))
          return <div key={item.key} className="mxtPreRow"><span>{item.detail}</span>
            {options.length > 0 ? <div className="mxtPreFixes">{options.map(fix => <div key={`${fix.type}-${fix.leverage ?? ''}-${fix.margin_usdt ?? ''}`} className="mxtPreFix">
              <button type="button" onClick={() => applyPreflightFix(fix)}>{preflightFixLabel(fix)}</button>
              {fix.notional_usdt ? <small>Pozisyon ≈ {Math.round(fix.notional_usdt)} USDT olur</small> : null}</div>)}</div> : null}</div>
        })}
      </div>
      : preflight.state === 'ready' && preflight.checks.some(item => item.key === 'gate_exposure' && item.detail.includes('uyarı')) ? <p className="mxtPre" data-state="wait" data-testid="mwz-preflight">⚠ Bu işlem toplam büyüklük sınırını aşıyor. Çok riskli: fiyat ters gidince zarar bakiyene göre büyük olabilir. Emir yine de gönderilebilir, karar senin.</p>
      : preflight.state === 'ready' && preflight.checks.some(item => item.key === 'gate_spread' && item.detail.includes('uyarı')) ? <p className="mxtPre" data-state="wait" data-testid="mwz-preflight">⚠ Alış-satış farkı şu an yüksek; emir yine gönderilebilir, fiyat biraz kayabilir.</p>
      : preflight.state === 'ready' ? <p className="mxtPre" data-state="ok" data-testid="mwz-preflight">✓ Hesap kuralları uygun, emir geçer</p>
      : preflight.state === 'unknown' ? null
      : <p className="mxtPre" data-state="wait" data-testid="mwz-preflight">Hesap kuralları kontrol ediliyor…</p>
    const wizardBody = <div className="mxt" data-step={wzStep} data-done={orderDone ? 'yes' : undefined}>
      {doneView}
      {statusStrip}
      {!orderDone && renderDayLimitCard(() => openRiskEdit({daily_loss_limit: suggestedDayLimit ?? undefined}), () => openRiskEdit())}
      {!orderDone && <button type="button" className="mxtRiskLink" onClick={() => openRiskEdit()} aria-label="Risk limitlerini düzenle"><SlidersHorizontal aria-hidden="true"/><span>Risk limitleri</span><ChevronRight aria-hidden="true"/></button>}
      {limitFull && !orderDone && <div className="mxtLimit" role="alert"><b>⚠ Pozisyon sınırı dolu · {positions.length} / {limitMax}</b><span>Yeni işlem açmak için önce bir pozisyonu kapat.{limitCoins ? ` Açık işlemlerin: ${limitCoins}.` : ''}</span><button type="button" onClick={() => { goPositions() }}>Pozisyonlarıma git →</button></div>}
      {levelsFromAnalysis && fromStudio === order.symbol && !orderDone && <p className="mxtFrom mxtLevels" role="status">✓ Giriş, stop ve hedefler Kais analizinden geldi; değiştirebilirsin. <button type="button" onClick={() => { setOrder(current => ({...current, stop_loss: '', tp1: '', tp2: '', tp3: '', limit_price: current.order_type === 'LIMIT' ? '' : current.limit_price})); setLevelsFromAnalysis(false); setStopPick(null) }}>Kendim gireceğim</button></p>}
      {fromStudio && fromStudio === order.symbol && !orderDone && <p className="mxtFrom" role="status">✓ <b>{fromStudio}</b> analiz stüdyosundan seçildi{hasAnalysis ? ' · Kais analizi hazır' : ''}</p>}
      <div className="mxtM mxtMHead">
        <div className="mxtMLabel"><span>ADIM {wzStep + 1} / {stepNames.length} · <em>{stepNames[wzStep]}</em></span><span className="mxtMTools">{!orderDone && <button type="button" className="mxtMIcon" onClick={() => openRiskEdit()} aria-label="Risk limitlerini düzenle"><SlidersHorizontal aria-hidden="true"/></button>}<button type="button" className="mxtMAsk" onClick={() => askKais(askText)}>✦ Kais’e sor</button></span></div>
        {selectedRow && Number.isFinite(Number(selectedRow.price)) && <div className="mxtMPrice"><i aria-hidden="true"/><b>{selectedRow.display || order.symbol}</b><span>{coinPrice(shownPrice)}</span>{Number.isFinite(shownChange) && <span className="mxtMChg" data-tone={shownChange >= 0 ? 'up' : 'down'}>{signedPct(shownChange)}</span>}{liveBadge}</div>}
      </div>
      <ol className="mxtSteps" aria-label="Manuel emir adımları">{stepNames.map((name, index) => <li key={name} data-state={index === wzStep ? 'current' : index < wzStep ? 'done' : 'todo'}>
        <button type="button" disabled={index > wzStep && !stepOk.slice(0, index).every(Boolean)} aria-current={index === wzStep ? 'step' : undefined} onClick={() => goStep(index)}><i>{index < wzStep ? '✓' : index + 1}</i><span>{name}</span></button></li>)}</ol>
      <div className="mxtLayout">
        <div className="mxtCard" key={wzStep}>
          <span className="mxtKicker">Adım {wzStep + 1} / {stepNames.length}</span>
          {wzStep !== 4 && noticeEl}
          {wzStep === 0 && <><h4>Hangi coin?</h4><p className="mxtLead">Listeden seç ya da kodunu yaz (ör. BTCUSDT).</p>{coinShortcuts}{coinMobile}{coinBlock}</>}
          {wzStep === 1 && dirStep}
          {wzStep === 2 && amountStep}
          {wzStep === 3 && stopStep}
          {wzStep === 4 && reviewStep}
          {permBlockCard}
          {wzHint && <p className="mxtWarn" role="status">{wzHint}</p>}
          {needPermission && !orderDone && status?.live_lock_reason?.message && <p className="mxtWhyLocked" role="status"><b>İzin neden kapandı?</b> {status.live_lock_reason.message}</p>}
          {needPermission && !orderDone && <p className="mxtPermState" role="status" aria-label="İzin durumu">
            <b>İzin durumu</b>
            <span>izin: {authorizationValid ? 'geçerli' : (status?.authorization?.reason || 'yok')}</span>
            <span>kilit: {liveArmed ? 'açık' : 'kapalı'}</span>
            <span>yürütme: {status?.execution_state || '—'}</span>
            <span>uzlaştırma: {status?.reconciliation_required ? 'gerekli' : 'yok'}</span>
            <span>acil durdurma: {emergency ? 'açık' : 'yok'}</span>
            <span>kurtarma: {status?.recovery_ready === false ? 'bekliyor' : 'hazır'}</span>
            {!readinessReady && <span>eksik kapı: {(status?.readiness?.gates ?? []).filter(gate => gate.passed === false).map(gate => gate.label || gate.key).join(', ') || '—'}</span>}
            {permError && <span>son hata: {permError}</span>}
          </p>}
          {preflightEl}
          {permAskEl}
          <div className="mxtNav">
            <button type="button" className="mxtBtn ghost" disabled={wzStep === 0} onClick={() => goStep(Math.max(0, wzStep - 1))}>← Geri</button>
            {(needPermission || permDone) && !orderDone
              ? <SlideToConfirm label={permissionLabel} doneLabel="İzin verildi" hint="Sağa kaydır" disabled={Boolean(busy) || permBlockers.some(item => item.key === 'emergency' || item.key === 'trial')} onConfirm={() => slidePermission()}/>
              : wzStep < stepNames.length - 1 && <button type="button" className="mxtBtn primary" disabled={!stepOk[wzStep] || limitFull} onClick={() => goStep(wzStep + 1)}>Devam →</button>}
          </div>
          {order.symbol && <p className="mxtM mxtMDraft"><i aria-hidden="true">●</i> Taslak kaydedildi: coin, yön ve tutar. Stop ve hedefler güncel fiyata göre yeniden girilir.</p>}
        </div>
        {summaryAside}
      </div>
    </div>
    const gridPrice = Number(selectedRow?.price) > 0 ? Number(selectedRow?.price) : order.symbol === symbol && Number(analysis?.entry) > 0 ? Number(analysis?.entry) : NaN
    const gridSide = order.direction === 'SHORT' ? 'SHORT' : 'LONG'
    const setGridField = (key: keyof typeof grid, value: string) => setGrid(current => ({...current, [key]: value}))
    const gridAuto = (pct: number) => {
      if (!(gridPrice > 0)) return
      const sgn = gridSide === 'LONG' ? -1 : 1
      const near = gridPrice * (1 + sgn * 0.005), far = gridPrice * (1 + sgn * pct / 100), stopAt = gridPrice * (1 + sgn * (pct + 1.5) / 100)
      setGrid(current => ({...current, lower: presetPrice(Math.min(near, far)), upper: presetPrice(Math.max(near, far)), stop: presetPrice(stopAt)}))
    }
    const gridOpenRisk = openPositionsRiskToStop(status?.account?.positions || [], [...(status?.account?.open_orders || []), ...(((status?.account as any)?.open_algo_orders as Array<Record<string, unknown>>) || [])])
    const gridInput: GridInput = {side: gridSide, price: gridPrice, lower: Number(grid.lower), upper: Number(grid.upper), count: Number(grid.count), totalMargin: Number(grid.margin), leverage: Number(grid.leverage), stop: Number(grid.stop), filters: gridFilters.data ?? undefined}
    const gridLimits: GridLimits = {
      maxPositions: numericPolicy('max_positions', 2), maxLossPerTrade: numericPolicy('max_loss_per_trade', 1), maxTotalExposure: numericPolicy('max_total_exposure_usdt', 350),
      maxMarginPerTrade: Number.isFinite(Number(status?.policy?.max_margin_per_trade)) ? Number(status?.policy?.max_margin_per_trade) : undefined,
      currentExposure: liveExposure, openPositions: (status?.account?.positions || []).length,
      dailyLossBudgetLeft: typeof status?.daily?.remaining_loss_budget === 'number' ? status.daily.remaining_loss_budget : null,
      openPositionRisk: gridOpenRisk.total,
    }
    const gridResult = computeGrid(gridInput, gridLimits)
    const gridReasons = explainGrid(gridResult, gridFilters.state)
    const gridFix = gridResult.allOk ? null : suggestGridFix(computeGrid, gridInput, gridLimits)
    const gridMaxMargin = gridResult.levels.length > 0 || gridResult.errors.length === 0 ? maxAffordableMargin(computeGrid, gridInput, gridLimits) : null
    const gridRisk = riskSentence(gridResult.worstLoss, gridResult.bestGain, gridLimits.dailyLossBudgetLeft)
    const liveGridRow = liveGrid?.grid && !LIVE_GRID_FINAL.includes(liveGrid.grid.status) ? liveGrid.grid : null
    const liveGridLast = liveGrid?.grid && LIVE_GRID_FINAL.includes(liveGrid.grid.status) ? liveGrid.grid : null
    const liveGridMargin = Number(grid.margin), liveGridCount = Number(grid.count)
    const liveGridWhy = !liveArmed ? 'Canlı emir kilidi (ARM) kapalı.' : !gridResult.allOk ? 'Önce yukarıdaki tüm kontroller geçmeli.'
      : !(liveGridCount >= 2 && liveGridCount <= (liveGrid?.max_levels ?? 20)) ? `Kademe sayısı 2 ile ${liveGrid?.max_levels ?? 20} arasında olmalı.`
      : !(liveGridMargin > 0 && liveGridMargin <= (liveGrid?.max_margin_usdt ?? 300)) ? `Toplam marjin en fazla ${liveGrid?.max_margin_usdt ?? 300} USDT.` : ''
    const startLiveGrid = () => setConfirm({
      title: demo ? 'DEMO GRID BAŞLAT' : 'CANLI GRID BAŞLAT',
      message: `${demo ? 'DEMO HESAP, gerçek para yok.' : 'GERÇEK PARA.'} ${order.symbol} ${gridSide}, ${liveGridCount} kademe, toplam marjin ${grid.margin} USDT, kaldıraç ${grid.leverage}x, ortak stop ${grid.stop}. Tüm kademeler dolup stop çalışırsa tahmini zarar ${money(gridResult.worstLoss)}. Limit emirler hemen borsaya konur; dolan her kademe için stop kurulur.`,
      expected: demo ? 'DEMO GRID BAŞLAT' : 'CANLI GRID BAŞLAT',
      action: async () => {
        const result = await call<LiveGridStatus>(GRID, gridPath('/grid/live/start'), {method: 'POST', timeoutMs: 60000, body: JSON.stringify({
          symbol: order.symbol, direction: gridSide, lower: Number(grid.lower), upper: Number(grid.upper), count: liveGridCount,
          margin_usdt: liveGridMargin, leverage: Number(grid.leverage), stop: Number(grid.stop), confirmation: demo ? 'DEMO GRID BAŞLAT' : 'CANLI GRID BAŞLAT'})})
        setLiveGrid(result)
      },
    })
    const stopLiveGrid = () => setConfirm({
      title: 'GRID\'İ DURDUR',
      message: 'Bekleyen giriş emirleri iptal edilir. Açık pozisyon varsa stop ve hedefleriyle yerinde kalır.',
      simple: true,
      action: async () => { setLiveGrid(await call<LiveGridStatus>(GRID, gridPath(`/grid/live/stop${liveGridRow ? `?grid_id=${encodeURIComponent(liveGridRow.grid_id)}` : ''}`), {method: 'POST', timeoutMs: 60000})) },
    })
    const emergencyLiveGrid = () => setConfirm({
      title: 'GRID ACİL DURDUR',
      message: 'Bekleyen girişler iptal edilir, grid pozisyonu piyasadan kapatılır ve kapandığı borsadan doğrulanır. Doğrulanamazsa koruyucu stoplara dokunulmaz.',
      expected: 'ACİL DURDUR',
      action: async () => { setLiveGrid(await call<LiveGridStatus>(GRID, gridPath(`/grid/live/emergency${liveGridRow ? `?grid_id=${encodeURIComponent(liveGridRow.grid_id)}` : ''}`), {method: 'POST', timeoutMs: 90000})) },
    })
    const gridHistory = (liveGrid?.grids || []).filter(item => LIVE_GRID_FINAL.includes(item.status)).slice(0, 5)
    const gridLiveSum = liveGridRow ? liveSummary(liveGridRow.stats, new Set(liveGridRow.orders.filter(o => o.role === 'E').map(o => o.level)).size) : null
    const gridLiveEntries = liveGridRow ? liveGridRow.orders.filter(o => o.role === 'E').map(o => o.price) : []
    const gridLivePrice = liveGridRow ? Number(rows.find(r => r.symbol === liveGridRow.symbol)?.price) : NaN
    const gridLiveRange = liveGridRow ? rangeStatus(gridLivePrice, gridLiveEntries) : 'unknown'
    const gridLiveBlock = liveGrid?.enabled || liveGridRow || liveGridLast || gridHistory.length > 0 ? <div className="mgpLive gsuLive" role="group" aria-label="Canlı grid">
      {liveGridRow && gridLiveSum && <>
        <div className="gsuLiveHead">
          <div><b>{liveGridRow.symbol}</b><span className={liveGridRow.side === 'LONG' ? 'up' : 'down'}>{liveGridRow.side}</span></div>
          <span className="gsuLiveState" data-warn={liveGridRow.needs_user ? '1' : undefined}>{LIVE_GRID_STATUS_TEXT[liveGridRow.status] || liveGridRow.status}</span>
        </div>
        {liveGridRow.reason && <p className={liveGridRow.needs_user ? 'liveWsWarn' : 'liveWsHint'} role="status">{liveGridRow.reason}</p>}
        {gridLiveRange === 'outside' && <p className="gsuRange" data-level="outside" role="alert"><b>Fiyat aralığın dışına çıktı.</b> Grid şu an işe yaramıyor; durdurmak isteyebilirsin.</p>}
        {gridLiveRange === 'near-edge' && <p className="gsuRange" data-level="near" role="status"><b>Fiyat aralığın kenarına yaklaştı.</b> Dikkat et.</p>}
        <div className="gsuNums">
          <span><small>Biten tur</small><b>{gridLiveSum.cycles}</b></span>
          <span><small>Net kazanç</small><b className={gridLiveSum.net >= 0 ? 'up' : 'down'}>{gridLiveSum.net >= 0 ? '+' : ''}{money(gridLiveSum.net)}</b></span>
          <span><small>Açık kademe</small><b>{gridLiveSum.filled}/{gridLiveSum.levels}</b></span>
        </div>
        <p className="liveWsHint">{gridLiveSum.text} Pozisyon: {liveGridRow.position_qty} · döngü {liveGrid?.loop_running ? 'çalışıyor' : 'DURMUŞ (sunucu yeniden başlamış olabilir)'}</p>
        {liveGridRow.alerts.length > 0 && <ul className="mgpAlerts" role="alert" aria-label="Canlı grid uyarıları">{liveGridRow.alerts.slice(-3).map((item, index) => <li key={index} data-level={item.level}><b>{item.level === 'kritik' ? 'KRİTİK' : item.level === 'uyari' ? 'UYARI' : 'BİLGİ'}</b><span>{item.text}</span></li>)}</ul>}
        <details className="gsuMore">
          <summary>Emirler <span>{liveGridRow.orders.filter(o => o.status !== 'CANCELED' && o.status !== 'REJECTED' || o.filled > 0).length} satır</span></summary>
          <div className="mgpTable" role="table" aria-label="Grid emirleri">
            {liveGridRow.orders.filter(o => o.status !== 'CANCELED' && o.status !== 'REJECTED' || o.filled > 0).map(o => <div role="row" key={o.client_id}><span>{o.role === 'E' ? 'Giriş' : o.role === 'T' ? 'Hedef' : o.role === 'S' ? 'Stop' : 'Kapat'} {o.level || ''}</span><span>{presetPrice(o.price || o.stop_price)}</span><span>{o.filled}/{o.qty}</span><span>{o.status}</span></div>)}
          </div>
        </details>
        <div className="mxtNav">
          <button type="button" className="mxtBtn ghost" disabled={busy !== ''} onClick={stopLiveGrid}>Grid'i durdur</button>
          <button type="button" className="mxtBtn primary" disabled={busy !== ''} onClick={emergencyLiveGrid}>ACİL DURDUR</button>
        </div>
      </>}
      {!liveGridRow && liveGrid?.enabled && <>
        <h4>Canlı grid başlat</h4>
        {liveGridWhy && <p className="liveWsWarn" role="status">{liveGridWhy}</p>}
        <div className="mxtNav"><button type="button" className="mxtBtn primary" disabled={busy !== '' || liveGridWhy !== ''} onClick={startLiveGrid}>{demo ? 'DEMO GRID BAŞLAT' : 'CANLI GRID BAŞLAT'}</button></div>
      </>}
      {(gridHistory.length > 0 || (liveGrid?.day?.grids ?? 0) > 0) && <details className="gsuMore gsuHist">
        <summary>Geçmiş <span>{(liveGrid?.day?.grids ?? 0) > 0 ? `bugün ${Number(liveGrid?.day?.realized_usdt) >= 0 ? '+' : ''}${money(liveGrid?.day?.realized_usdt ?? 0)} · ${liveGrid?.day?.cycles ?? 0} tur` : 'biten gridler'}</span></summary>
        <ul className="gsuHistList">{gridHistory.map(item => { const net = Number(item.stats?.realized_usdt) || 0; return <li key={item.grid_id}><span><b>{item.symbol}</b> <small className={item.side === 'LONG' ? 'up' : 'down'}>{item.side}</small></span><span>{Number(item.stats?.cycles) || 0} tur</span><b className={net >= 0 ? 'up' : 'down'}>{net >= 0 ? '+' : ''}{money(net)}</b><small>{LIVE_GRID_STATUS_TEXT[item.status] ? String(LIVE_GRID_STATUS_TEXT[item.status]).split(' (')[0] : item.status}</small></li> })}</ul>
        <p className="liveWsHint">Net kazanç, biten turların ücret düşülmüş kârıdır; stop ya da acil kapanış zararı borsadaki gerçek fiyata göre farklı olabilir.</p>
      </details>}
    </div> : null
    // Akıllı özet: yalnız hesaplanmış verilerden (kademeler, limit kontrolleri) türetilir; emir göndermez.
    const gridLevelsSorted = [...gridResult.levels].sort((a, b) => Math.abs(a.entry - gridPrice) - Math.abs(b.entry - gridPrice))
    const gridTooTight = gridResult.levels.length > 1 && gridResult.spacingPct > 0 && gridResult.spacingPct < 0.4
    const gridRangePct = gridResult.spacingPct * Math.max(1, gridResult.levels.length - 1)
    const gridFitCount = Math.max(GRID_MIN_COUNT, Math.min(GRID_MAX_COUNT, Math.floor(gridRangePct / 0.5) + 1))
    const gridMapPrices = gridResult.levels.length ? [gridPrice, Number(grid.stop), ...gridResult.levels.map(level => level.entry)].filter(value => value > 0) : []
    const gridMapHi = gridMapPrices.length ? Math.max(...gridMapPrices) : 0, gridMapLo = gridMapPrices.length ? Math.min(...gridMapPrices) : 0
    const gridMapY = (value: number) => gridMapHi > gridMapLo ? ((gridMapHi - value) / (gridMapHi - gridMapLo)) * 100 : 50
    const gridMap = gridResult.levels.length > 0 && gridMapHi > gridMapLo ? <div className="mgpMap" role="img" aria-label="Kademe haritası">
      <div className="mgpMapZone" style={{top: `${gridMapY(Math.max(...gridResult.levels.map(level => level.entry)))}%`, bottom: `${100 - gridMapY(Math.min(...gridResult.levels.map(level => level.entry)))}%`}}/>
      {gridResult.levels.map(level => <div className="mgpMapLv" key={level.index} style={{top: `${gridMapY(level.entry)}%`}}><i>{level.index}</i><span>{presetPrice(level.entry)}</span><em>{level.notional.toFixed(0)} USDT</em></div>)}
      {gridPrice > 0 && <div className="mgpMapPx" style={{top: `${gridMapY(gridPrice)}%`}}><span>Fiyat {presetPrice(gridPrice)}</span></div>}
      {Number(grid.stop) > 0 && <div className="mgpMapStop" style={{top: `${gridMapY(Number(grid.stop))}%`}}><span>STOP {presetPrice(Number(grid.stop))}</span></div>}
    </div> : null
    const gridWhatIf = gridLevelsSorted.length > 0 ? <ul className="mgpWhat" aria-label="Ne olur?">
      {gridLevelsSorted.slice(0, 3).map((level, index) => <li key={level.index}>Fiyat <b>{presetPrice(level.entry)}</b> seviyesine gelirse <b>{index + 1}</b> kademe dolar, toplam büyüklük <b>{money(gridLevelsSorted.slice(0, index + 1).reduce((sum, item) => sum + item.notional, 0))}</b>.</li>)}
      <li>Stop <b>{grid.stop || '—'}</b> olursa toplam zarar <b className="down">{money(gridResult.worstLoss)}</b> (hepsi dolmuşsa).</li>
      <li>Fiyat ilk kademeye hiç gelmezse emir dolmaz, kâr da zarar da olmaz.</li>
    </ul> : null
    const gridHasPlan = gridResult.levels.length > 0
    const gridVerdict: 'ok' | 'fix' | 'wait' = !(gridPrice > 0) ? 'wait' : gridResult.allOk ? 'ok' : 'fix'
    const gridShown = gridReasons.slice(0, 3)
    const gridBody = <div className="mgp gsu">
      <div className="gsuTop">
        <div className="gsuCoin"><b>{selectedRow?.display || order.symbol || 'Coin seçilmedi'}</b><span className={gridSide === 'LONG' ? 'up' : 'down'}>{gridSide}</span><small>{gridPrice > 0 ? `Fiyat ${presetPrice(gridPrice)}` : 'Fiyat yok'}</small></div>
        <span className="gsuMode" data-live={liveGrid?.enabled ? '1' : '0'}>{liveGrid?.enabled ? (demo ? 'Demo' : 'Canlı') : 'Önizleme · emir gitmez'}</span>
      </div>
      <div className="gsuPresets" role="group" aria-label="Hazır aralık">{[[3, 'Dar', 3], [5, 'Dengeli', 5], [8, 'Geniş', 5]].map(([pct, name, cnt]) => <button type="button" key={pct as number} disabled={!(gridPrice > 0)} onClick={() => { gridAuto(pct as number); setGridField('count', String(Math.min(cnt as number, GRID_MAX_COUNT))) }}><b>{name}</b><small>±%{pct} · {cnt} kademe</small></button>)}</div>
      <GridSmartPlan symbol={order.symbol} side={gridSide} price={gridPrice} margin={Number(grid.margin)} leverage={Number(grid.leverage)} active={active && manualMode === 'grid'}
        evaluate={plan => computeGrid({...gridInput, lower: plan.lower, upper: plan.upper, count: plan.count, totalMargin: plan.margin, stop: plan.stop}, gridLimits)}
        onApply={plan => setGrid(current => ({...current, lower: String(plan.lower), upper: String(plan.upper), count: String(plan.count), margin: String(plan.margin), stop: String(plan.stop)}))}/>
      <div className="gsuCols">
      <div className="gsuCol">
      <div className="gsuVerdict" data-state={gridVerdict} role="status">
        {gridVerdict === 'wait' && <><b>Önce bir coin seç</b><small>Fiyat gelince hazır planlardan birine dokun.</small></>}
        {gridVerdict === 'ok' && <><b>✓ Plan limitlerin içinde</b><small>{liveGrid?.enabled ? 'Aşağıdan başlatabilirsin; başlatmadan emir gitmez.' : 'Canlı grid sunucuda kapalı; emir gönderilmez.'}</small></>}
        {gridVerdict === 'fix' && <>
          <b>Bu haliyle başlamaz</b>
          {gridShown.length > 0 && <ul>{gridShown.map(item => <li key={item.key} data-unknown={item.unknown ? '1' : undefined}>{item.text}</li>)}</ul>}
          {gridReasons.length > gridShown.length && <small>+{gridReasons.length - gridShown.length} neden daha (aşağıda “Ayrıntılar”da)</small>}
          {gridFix && <button type="button" className="gsuFix" onClick={() => { setGridField('count', String(gridFix.count)); setGridField('margin', String(gridFix.margin)) }}>Düzelt: {gridFix.count} kademe · {gridFix.margin} USDT marjin</button>}
        </>}
      </div>

      <div className="gsuFields">
        <label className="liveWsField">Alt sınır<input type="number" inputMode="decimal" value={grid.lower} onChange={event => setGridField('lower', event.target.value)}/></label>
        <label className="liveWsField">Üst sınır<input type="number" inputMode="decimal" value={grid.upper} onChange={event => setGridField('upper', event.target.value)}/></label>
        <label className="liveWsField">Kademe ({GRID_MIN_COUNT}–{GRID_MAX_COUNT})<input type="number" inputMode="numeric" min={GRID_MIN_COUNT} max={GRID_MAX_COUNT} value={grid.count} onChange={event => setGridField('count', event.target.value)}/></label>
        <label className="liveWsField">Toplam marjin (USDT)<input type="number" inputMode="decimal" min="5" value={grid.margin} onChange={event => setGridField('margin', event.target.value)}/></label>
      </div>
      {gridPrice > 0 && (gridMaxMargin !== null
        ? <p className="gsuHint">Bu aralık ve kademeyle en fazla <button type="button" onClick={() => setGridField('margin', String(gridMaxMargin))}>{gridMaxMargin} USDT</button> yazabilirsin (limitlere sığan en yüksek marjin).</p>
        : gridResult.levels.length > 0 && <p className="gsuHint">Bu aralık ve kademeyle limitlere sığan marjin yok; kademeyi azalt ya da aralığı daralt.</p>)}
      <details className="gsuMore">
        <summary>Kaldıraç ve stop <span>{grid.leverage}x · stop {grid.stop || '—'}</span></summary>
        <div className="gsuFields">
          <label className="liveWsField">Kaldıraç (x)<input type="number" inputMode="numeric" min="1" max="50" value={grid.leverage} onChange={event => setGridField('leverage', event.target.value)}/></label>
          <label className="liveWsField">Ortak stop<input type="number" inputMode="decimal" value={grid.stop} onChange={event => setGridField('stop', event.target.value)}/></label>
        </div>
      </details>
      </div>
      <div className="gsuCol">
      {gridHasPlan && <>
        <p className="gsuRisk">En kötü ihtimalde <b className="down">{gridRisk.loss}</b> kaybedersin{gridRisk.pct !== null ? ` (bugünkü kalan zarar hakkının %${gridRisk.pct}'i)` : ''}; hedeflerin hepsi dolarsa yaklaşık <b className="up">{gridRisk.gain}</b> kazanırsın.</p>
        <div className="gsuNums">
          <span><small>En kötü zarar</small><b className="down">{money(gridResult.worstLoss)}</b></span>
          <span><small>Tahmini kâr</small><b className="up">{money(gridResult.bestGain)}</b></span>
          <span><small>Toplam büyüklük</small><b>{money(gridResult.totalNotional)}</b></span>
        </div>
        {gridTooTight && <p className="gsuTip">Kademeler çok sık (%{gridResult.spacingPct.toFixed(2)}); ücretler kârı yer.{gridFitCount < Number(grid.count) && <button type="button" onClick={() => setGridField('count', String(gridFitCount))}>{gridFitCount} kademeye düşür</button>}</p>}
        {gridMap}
      </>}
      </div>
      </div>

      {gridLiveBlock}

      <details className="gsuMore gsuDetails">
        <summary>Ayrıntılar <span>puan, kontroller, ücretler, kademe tablosu</span></summary>
        <GridSuitabilityCard symbol={order.symbol} price={gridPrice} lower={Number(grid.lower)} upper={Number(grid.upper)} side={gridSide} active={active && manualMode === 'grid'}/>
        <p className="liveWsHint mgpRules">{gridFilters.state === 'ok' && gridFilters.data ? `Borsa kuralları: fiyat adımı ${gridFilters.data.tickSize} · miktar adımı ${gridFilters.data.stepSize} · en düşük emir ${gridFilters.data.minNotional} USDT` : gridFilters.state === 'loading' ? 'Borsa kuralları okunuyor…' : gridFilters.state === 'error' ? 'Borsa kuralları okunamadı.' : 'Coin seçince borsa kuralları okunur.'}{gridOpenRisk.items.length > 0 && ` · Açık pozisyonların stopa kadar zararı: ${gridOpenRisk.total === null ? 'bilinmiyor' : money(gridOpenRisk.total)}`}</p>
        {gridHasPlan && <>
          <ul className="mgpChecks" aria-label="Limit kontrolleri">{gridResult.checks.map(check => <li key={check.id} data-ok={check.ok ? '1' : '0'}><i aria-hidden="true">{check.ok ? '✓' : '!'}</i><span><b>{check.label}</b><small>{check.detail}</small></span></li>)}</ul>
          <div className="liveWsSumGrid mgpSum">
            <span><small>Kademe aralığı</small><b>%{gridResult.spacingPct.toFixed(2)}</b></span>
            <span><small>Maker ücreti (giriş+hedef, %0.02)</small><b>{money(gridResult.entryFees)}</b></span>
            <span><small>Taker ücreti (stop vurursa, %0.05)</small><b>{money(gridResult.exitFees)}</b></span>
            <span><small>Tahmini likidasyon (hepsi dolarsa)</small><b>{gridResult.liquidation ? presetPrice(gridResult.liquidation) : '—'}</b></span>
          </div>
          {gridWhatIf}
          <div className="mgpTable" role="table" aria-label="Kademeler (USDT)"><div role="row" className="mgpHead"><span>#</span><span>Giriş</span><span>Hedef</span><span>Boyut</span><span>Zarar</span></div>
            {gridResult.levels.map(level => <div role="row" key={level.index}><span>{level.index}</span><span>{presetPrice(level.entry)}</span><span>{presetPrice(level.target)}</span><span>{level.notional.toFixed(1)}</span><span className="down">{level.lossAtStop.toFixed(2)}</span></div>)}</div>
        </>}
        <p className="liveWsHint">Hepsi tahmindir: funding ücreti, kayma ve borsanın gerçek teminat tablosu dahil değil. Zarar, her kademenin ayrı stopu değil, <b>hepsinin toplamı</b> olarak hesaplanır.</p>
      </details>
    </div>
    return <div className="liveWsOrder liveUxOrderGrid">
      {!wizard && progressEl}
      {!manualOrderReady && !(wizard && manualMode === 'dca') && !(wizard && needPermission && !orderDone) && <div ref={permStripRef} className={`manualLockStrip${permFlash ? ' permFocus' : ''}`} role="status"><div><b>Emir şu an kilitli</b><small>{sendBlock}</small></div>{!authorizationValid && !freeTrial ? (permissionBlocked ? null : <button type="button" className="liveWsPrimary manualRenewBtn" onClick={grantConsent} disabled={Boolean(busy)}><RefreshCw aria-hidden="true"/>{authorizationReason === 'EXPIRED' ? 'İzni yenile' : 'İzni ver'}</button>) : armable && <button type="button" className="liveWsPrimary" onClick={armLive} disabled={Boolean(busy)}>İzni aç</button>}</div>}
      <section className="liveWsOrderForm liveUxManual" data-locked={masterTrade && executionLocked || undefined}>
        <div className="liveWsOrderHead"><Send/><div><b>Emir hazırla</b><small>Önce kontrol et, sonra gönder. Gerçek emir yazı onayı ister.</small></div><span className={`liveWsTag ${executionLocked ? 'warn' : ''}`}>{executionLocked ? 'KİLİTLİ' : 'HAZIR'}</span></div>

        {wizard && !modeLocked && <div className="liveWsSeg mgpSwitch" role="group" aria-label="Emir türü"><button type="button" aria-pressed={manualMode === 'single'} className={manualMode === 'single' ? 'on' : ''} onClick={() => setManualMode('single')}>Tek işlem</button><button type="button" aria-pressed={manualMode === 'grid'} className={manualMode === 'grid' ? 'on' : ''} onClick={() => setManualMode('grid')}>Grid{liveGrid?.enabled ? null : <> <em>ÖNİZLEME</em></>}</button></div>}
        {wizard ? (manualMode === 'dca' ? <DcaPanel demo={demo} coins={rows} signals={signals} onPickSymbol={chooseCoin} onPickSide={side => set('direction', side)} authorizationValid={authorizationValid} emergency={Boolean(emergency)} permBusy={busy === 'permission'} permError={permError} onGrant={() => slidePermission(false)} onClearEmergency={() => openLiveSheet('clear-emergency')} symbol={order.symbol} price={Number(selectedRow?.price) > 0 ? Number(selectedRow?.price) : order.symbol === symbol && Number(analysis?.entry) > 0 ? Number(analysis?.entry) : NaN} side={order.direction === 'SHORT' ? 'SHORT' : 'LONG'} liveArmed={liveArmed} call={call} v25Base={V25} demoBase={DEMO_BASE} askConfirm={config => { setConfirm(config); setConfirmText(''); setConfirmCode('') }} /> : manualMode === 'grid' ? gridBody : wizardBody) : <>
          {coinBlock}
          {dirBlock}
          {amountBlock}
          {stopBlock}
        </>}
      </section>

      {!wizard && <aside className="liveWsOrderSummary liveUxSummary" aria-label="Emir özeti">
        <div className="liveWsOrderHead"><ShieldCheck/><div><b>{selectedRow?.display || order.symbol || 'Coin seçilmedi'}</b><small>Emir özeti</small></div></div>
        <div className="liveUxSummaryLead"><strong className={order.direction === 'LONG' ? 'up' : 'down'}>{order.direction}</strong><span>{order.order_type === 'LIMIT' ? 'Limit' : 'Piyasa'}</span><span>{Number.isFinite(leverageValue) ? `${leverageValue}x` : '—'}</span></div>
        <div className="liveWsSumGrid">
          <span><small>Marjin</small><b>{text(order.margin_usdt)} USDT</b></span>
          <span><small>Pozisyon büyüklüğü</small><b>{Number.isFinite(realNotional) ? money(realNotional) : '—'}</b></span>
          <span><small>Stop Loss</small><b>{noStop ? 'Stopsuz' : text(order.stop_loss)}</b></span>
          <span><small>TP1 / TP2 / TP3</small><b>{text(order.tp1)} / {text(order.tp2)} / {text(order.tp3)}</b></span>
          <span><small>Tahmini zarar (stopta, komisyon dahil)</small><b className="down">{realLoss === null || realLoss === undefined ? '—' : money(realLoss)}</b></span>
          <span><small>TP1'de kâr (%{order.tp_split.split('-')[0]} kapanır, komisyon dahil)</small><b className={realGain !== null && realGain < 0 ? 'down' : 'up'}>{realGain === null || realGain === undefined ? '—' : money(realGain)}{realRR ? ` · 1:${realRR.toFixed(1)}` : ''}</b></span>
        </div>
        {risk && <small className="liveWsHint">Stop'ta kaybın en çok {money(risk.loss)} olur. {risk.capped ? `İşlem başı risk ayarın yüzünden pozisyon küçültüldü: girdiğin ${text(order.margin_usdt)} USDT marjinin tamamı değil, ${money(risk.margin)} kullanılır.` : 'Girdiğin marjin tamamen kullanılır.'}</small>}
        {riskError && <p className="liveWsWarn" role="alert">{riskError}</p>}
        <small className="liveWsHint">Tahminlere giriş ve çıkış komisyonu (taraf başı %{(feeRate * 100).toFixed(2)}) dahildir; kayma ve fonlama ücreti dahil değildir. Hedefler: TP1 %{order.tp_split.split('-')[0]}, TP2 %{order.tp_split.split('-')[1]}, TP3 kalanı kapatır.{order.order_type === 'LIMIT' ? ` Limit emir: ${LIMIT_EXPIRY_OPTIONS.find(item => item.value === order.limit_expiry_minutes)?.label ?? 'Süresiz'}.` : ''}</small>
        {reviewResult && reviewed && <p className="liveWsOk" role="status">{reviewResult.message} Gerçek emir gönderilmedi.</p>}
        <div className="liveWsSendRow">
          <button type="button" className="liveWsGhost" onClick={() => reviewOrder()} disabled={Boolean(busy)}>{busy === 'review' ? <RefreshCw className="spin"/> : <Send/>} {busy === 'review' ? 'Kontrol ediliyor…' : 'Dry-run ile kontrol et'}</button>
          <button type="button" className="liveWsPrimary danger" onClick={sendOrder} disabled={Boolean(busy) || Boolean(sendBlock)}><Send/> Emri gönder</button>
        </div>
        {sendBlock && sendBlock !== riskError && <small className="liveWsHint">{sendBlock}</small>}
      </aside>}
    </div>
  }

  if (!active) return null
  if (!masterTrade) return <section className="originalLiveWorkspace" aria-label="Canlı İşlem"><h2>Canlı İşlem</h2><p>Canlı strateji ve risk ayarları Master Trade’de, API anahtarları yalnız Bağlantı sekmesinde yönetilir.</p><a href="/master-trade?tab=canli">Canlı İşlem’i aç →</a><a href="/master-trade?tab=baglanti">Bağlantı ayarları →</a></section>
  const emergencyTriggeredAt = status?.emergency?.triggered_at ? new Date(status.emergency.triggered_at) : null
  const emergencyNoticeText = `Acil durdurma kilidi açık${emergencyTriggeredAt && !Number.isNaN(emergencyTriggeredAt.getTime()) ? ` (${emergencyTriggeredAt.toLocaleString('tr-TR')})` : ''}. Bağlantı ve bakiye sorunu yok; kilit kalkana kadar risk ayarları ve yeni girişler kapalı. Açık pozisyonun yoksa kilidi 2FA ile kaldırabilirsin.`
  const statusNotice = !statusVerified && statusLoading
    ? <p role="status">Kayıtlı anahtar ve güncel Binance bakiyesi okunuyor; emir yetkisi kapalı.</p>
    : !statusVerified
    ? <div className="liveNotice error" role="alert" data-testid="live-status-unverified"><TriangleAlert aria-hidden="true"/><span>{localStatusError && !sharedStatusError ? `${localStatusError} ` : ''}{blocker}</span>{[sharedStatusError, notice.text].some(message => message.includes('LIVE kontrolü başka bir kullanıcı veya oturuma ait.')) && <button type="button" className="masterTradeLiveSecondary" onClick={recoverSession} disabled={Boolean(busy)} title="Aynı OWNER ve hesap için 2FA ile oturumu geri bağla"><RefreshCw size={16} aria-hidden="true"/> LIVE oturumunu geri bağla</button>}</div>
    : !liveArmed && status?.live_lock_reason?.message
      ? <div className="liveNotice error" role="alert" data-testid="live-arm-cancellation"><TriangleAlert aria-hidden="true"/><span>{status.live_lock_reason.message}</span>{emergency && <button type="button" className="masterTradeLiveSecondary" onClick={clearEmergency} disabled={Boolean(busy)}>Acil durdurma kilidini kaldır</button>}</div>
    : emergency
      ? <div className="liveNotice error" role="alert" data-testid="live-emergency-active"><TriangleAlert aria-hidden="true"/><span>{emergencyNoticeText}</span><button type="button" className="masterTradeLiveSecondary" onClick={clearEmergency} disabled={Boolean(busy)}>Acil durdurma kilidini kaldır</button></div>
    : status?.account_rate_limit?.pending_verification
      ? <div className="liveNotice error" role="alert" data-testid="live-account-rate-limit-wait"><TriangleAlert aria-hidden="true"/><span>{blocker}</span></div>
    : recoveryRequired
      ? <div className="liveNotice error" role="alert" data-testid="live-recovery-required"><TriangleAlert aria-hidden="true"/><span>{status?.recovery_error || status?.reconciliation_diagnostic?.exception_message || 'Hesap ve pozisyon kurtarma kontrolü gerekiyor; bakiye ve risk ayarları bu kontrol tamamlanana kadar kilitli.'}</span><button type="button" className="masterTradeLiveSecondary" onClick={checkRecovery} disabled={Boolean(busy)}>Kurtarma kontrolünü yap</button></div>
      : null
  if (masterTrade && (masterTradeTab ?? 'canli') === 'canli' && (status === null || status.original_v2_live?.available)) {
    const runtime = status?.original_v2_live
    const snapshotVerified = Boolean(status && statusVerified && connected && !recoveryRequired
      && !status.account_rate_limit?.pending_verification
      && typeof status.account?.wallet_balance === 'number' && Number.isFinite(status.account.wallet_balance) && status.account.wallet_balance > 0
      && Array.isArray(status.account?.positions))
    const available = Number(status?.account?.available_balance)
    const sessionConflict = [sharedStatusError, localStatusError, notice.text].some(message => message.includes('LIVE kontrolü başka bir kullanıcı veya oturuma ait.'))
    const entryBlocker = originalEntryChecks.find(check => !check.passed && check.key !== 'ui_request')?.reason ?? null
    const guideInput = {
      statusLoaded: status !== null, statusVerified: Boolean(status && statusVerified), statusError: sharedStatusError || localStatusError || null,
      loading: statusLoading, freeTrial: Boolean(freeTrial), credentialsConfigured: configured, connected: Boolean(status && statusVerified && connected),
      balance: snapshotVerified ? status.account.wallet_balance : null,
      emptyWallet: Boolean(status && statusVerified && connected && !recoveryRequired && !status.account_rate_limit?.pending_verification && typeof status.account?.wallet_balance === 'number' && status.account.wallet_balance <= 0 && Array.isArray(status.account?.positions)),
      emergency, emergencyText: status?.emergency?.reason === 'LIVE_EXCEPTION' && status.reconciliation_diagnostic?.exception_message
        ? `Beklenmeyen bir hata nedeniyle durduruldu: ${status.reconciliation_diagnostic.exception_message}.`
        : status?.emergency?.triggered_at ? `Acil durdurma ${new Date(status.emergency.triggered_at).toLocaleString('tr-TR')} tarihinde açıldı; yeni işlemler kapalı.` : null,
      recoveryRequired: recoveryRequired && !emergency, recoveryText: status?.recovery_error || status?.reconciliation_diagnostic?.exception_message || null,
      accountRateLimited: Boolean(status?.account_rate_limit?.pending_verification || status?.account_rate_limit?.locked), accountRateLimitText: status?.account_rate_limit?.message || null,
      marketBanSeconds: globalBanActive ? banCountdown : 0, scanningContinues: backendBan?.live_scanning_continues === true,
      fillLocked: runtime?.fill_lock?.active === true, fillLockSymbol: runtime?.fill_lock?.symbol || null,
      dailyLocked: runtime?.daily?.locked === true && runtime?.daily?.day === new Date().toISOString().slice(0, 10), riskApproved: (runtime?.risk_revision ?? 0) > 0,
      authorizationValid, policyAcknowledged: status?.policy_acknowledged === true, armed: liveArmed,
      running: runtime?.enabled === true || status?.live_auto_trade === true,
      paused: runtime?.paused === true, pauseReason: runtime?.pause_reason || null,
      entryBlocker, sessionRemainingSeconds: runtime?.session?.remaining_seconds ?? 0,
    }
    const cockpit = <LiveCockpit
      onOpenManual={onOpenManual} demo={demo} key={userId} status={status} verified={Boolean(status && statusVerified)} loading={statusLoading} guideInput={guideInput}
      wallet={snapshotVerified ? status.account.wallet_balance : null} availableBalance={snapshotVerified && Number.isFinite(available) ? available : null}
      marketBanSeconds={globalBanActive ? banCountdown : 0} externalBusy={Boolean(busy)} userId={userId}
      request={(path, body) => call(V25, path, {method: 'POST', timeoutMs: 60000, ...(body ? {body: JSON.stringify(body)} : {})})}
      get={path => call(V25, path, {timeoutMs: 20000})}
      refresh={() => refresh(true)} findPlan={findActivePlanForPosition} onManualRiskEdit={openRiskEdit}
      extras={<>
        {sessionConflict && <div className="liveNotice error" role="alert"><TriangleAlert aria-hidden="true"/><span>Canlı kontrol başka bir oturuma bağlı görünüyor. Aynı hesapsa 2FA ile bu oturuma geri bağlayabilirsin; anahtar tekrar istenmez.</span><button type="button" className="masterTradeLiveSecondary" onClick={recoverSession} disabled={Boolean(busy)}><RefreshCw size={16} aria-hidden="true"/> Oturumu geri bağla</button></div>}
        {status && <details className="originalSurface originalManualOrder advRow" onToggle={event => setManualPanelOpen((event.currentTarget as HTMLDetailsElement).open)}><summary className="advHead">
          <span className="advHeadIcon amber"><CircleDollarSign aria-hidden="true"/></span>
          <span className="advHeadText"><small>MANUEL</small><b>{demo ? 'Manuel emir · demo hesap' : 'Manuel emir · gerçek para'}</b></span>
          <span className={`advChip ${demo ? 'ok' : 'warn'}`}>{demo ? 'DEMO HESAP' : 'GERÇEK PARA'}</span>
          <ChevronDown className="advChevron" aria-hidden="true"/>
        </summary>
          <div id="master-trade-live-terminal" className="liveWs">{renderManualOrderCard(true)}</div>
        </details>}
        {status && (() => {
          const failedChecks = originalEntryChecks.filter(check => !check.passed)
          const passedChecks = originalEntryChecks.filter(check => check.passed)
          const orderedChecks = [...failedChecks, ...passedChecks]
          const openPositions = (status?.account?.positions || []).length
          const pct = originalEntryChecks.length ? Math.round(passedChecks.length / originalEntryChecks.length * 100) : 0
          return <details className="originalAdvanced advPanel" data-testid="original-advanced">
            <summary className="advHead">
              <span className="advHeadIcon"><ShieldCheck aria-hidden="true"/></span>
              <span className="advHeadText"><small>GELİŞMİŞ</small><b>Gelişmiş · kurtarma ve teşhis</b></span>
              <span className={`advChip ${emergency ? 'bad' : 'ok'}`}><i aria-hidden="true"/>{emergency ? 'Acil durdurma kilidi var' : 'Kilit yok'} · Açık pozisyon {openPositions} / 5</span>
              <ChevronDown className="advChevron" aria-hidden="true"/>
            </summary>
            <div className="advActions">
              <button type="button" className="advAction info" onClick={checkRecovery} disabled={Boolean(busy)}>
                <span className="advActionTop"><span className="advActionIcon"><RefreshCw aria-hidden="true"/></span><em>GÜVENLİ</em></span>
                <b>Kurtarma kontrolü</b>
                <span>Binance ile sistemin kayıtlarını karşılaştırır. Emir açmaz, kapatmaz.</span>
                <strong>Kontrolü çalıştır →</strong>
              </button>
              <button type="button" className="advAction warn" onClick={clearEmergency} disabled={Boolean(busy) || !emergency}>
                <span className="advActionTop"><span className="advActionIcon"><UnlockKeyhole aria-hidden="true"/></span><em>{emergency ? 'KİLİT VAR' : 'KİLİT YOK'}</em></span>
                <b>Acil durdurma kilidini kaldır</b>
                <span>Acil durdurma sonrası girişleri yeniden açar. 2 adımlı doğrulama ister.</span>
                <strong>{emergency ? 'Kilidi kaldır →' : 'Şu an gerekmiyor'}</strong>
              </button>
              <button type="button" className="advAction danger" onClick={emergencyStop} disabled={Boolean(busy)}>
                <span className="advActionTop"><span className="advActionIcon"><TriangleAlert aria-hidden="true"/></span><em>GERİ ALINAMAZ</em></span>
                <b>Pozisyonları kapatan tam acil durdurma</b>
                <span>Tüm pozisyonları piyasa fiyatından kapatır, bekleyen emirleri iptal eder, girişleri kilitler.</span>
                <strong>Onay penceresini aç →</strong>
              </button>
            </div>
            {originalEntryChecks.length > 0 && <details className="advChecks" data-testid="original-entry-checks">
              <summary className="advChecksHead">
                <b>Giriş kontrolleri · {passedChecks.length}/{originalEntryChecks.length} geçti</b>
                <span className="advProgress"><i><u style={{width: `${pct}%`}}/></i></span>
                {failedChecks.length > 0 && <span className="advMini bad">{failedChecks.length} geçmedi</span>}
                <span className="advMore">Ayrıntıları göster →</span>
              </summary>
              <ul className="advCheckGrid">{orderedChecks.map(check => <li key={check.key} data-result={check.passed ? 'passed' : 'failed'}>
                <span className="advDot" aria-hidden="true">{check.passed ? <CheckCircle2/> : <AlertTriangle/>}</span>
                <span><strong>{check.passed ? 'GEÇTİ' : 'GEÇMEDİ'} · {check.label}</strong><small>{check.reason}</small></span>
              </li>)}</ul>
            </details>}
          </details>
        })()}
        {confirmationModal}{riskEditModal}
      </>}
    />
    // Demo'nun "tek tıkla" seçimi yalnız bu tarayıcıda tutulur: demo'da açmak gerçek hesapta onay kutusunu kapatmamalı.
    const demoOneClick = () => { try { return window.localStorage.getItem('kt-demo-one-click') !== '0' } catch { return true } }
    const oneClick = oneClickLocal ?? (demo ? demoOneClick() : tradingDefaults.preferences?.one_click === true)
    const setOneClick = async (value: boolean) => {
      if (demo) { try { window.localStorage.setItem('kt-demo-one-click', value ? '1' : '0') } catch { /* depolama kapalı */ } setOneClickLocal(value); return }
      await accountRequest('/account/preferences', {method: 'PATCH', body: JSON.stringify({one_click: value})})
      setOneClickLocal(value)
      window.dispatchEvent(new Event('protrebot-preferences-refresh'))
    }
    // Emir ve kapatma: kullanıcı onay kutusunda onayladıysa yazı gönderilir; "tek tıkla" açıksa yazı boş gider ve sunucu hesap ayarını doğrular.
    // MetaTrader tarzı: /ticket/open coinde işlem yoksa yeni pozisyon açar, aynı yönde işlem varsa ayrı işlem olarak ekler.
    const placeManualOrder = async (order: ManualOrder, confirmed: boolean): Promise<{added: boolean; fill?: unknown; targetProblem?: string}> => {
      let response: {added?: boolean; fill?: unknown; target_problem?: string; plan?: Record<string, unknown>; server_ms?: number} | null = null
      try {
        response = await trackOrder(order.symbol, order.direction, call(V25, '/ticket/open', {method: 'POST', timeoutMs: 90000, body: JSON.stringify({...order, confirmation: confirmed ? 'CANLI EMİR GÖNDER' : ''})}))
      } catch (error) {
        const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
        if (/abort|timeout|zaman aşımı|failed to fetch|load failed|network/i.test(text)) {
          void refresh()
          throw new Error('Sunucunun cevabı gecikti; emir borsaya gitmiş olabilir. Tekrar göndermeden önce açık pozisyonlara bak.')
        }
        throw error
      }
      markOrderPending(order.symbol); requestPositionsRefresh(true)
      if (demo && response?.plan) addOpened(response.plan)
      const added = response?.added === true
      if (!added && order.stop_loss !== null && order.tp1 !== undefined) { try { window.dispatchEvent(new CustomEvent(LIVE_ORDER_SENT_EVENT, {detail: {symbol: order.symbol, direction: order.direction, stop_loss: order.stop_loss, tp1: order.tp1}})) } catch { /* olay kapalı olsa da emir sonucu etkilenmez */ } }
      void refresh()
      return {added, fill: response?.fill, targetProblem: response?.target_problem, serverMs: response?.server_ms}
    }
    const closeManualPosition = async (closeSymbol: string, side: 'LONG' | 'SHORT', confirmed: boolean) => {
      clearOpened()
      await beforeClose(closeSymbol, side)
      const position = (status?.account?.positions ?? []).find(item => String(item.symbol || '').toUpperCase() === closeSymbol && String(item.direction || '').toUpperCase() === side)
      const planId = String((position ? findActivePlanForPosition(position)?.id : '') ?? '')
      const confirmation = confirmed ? 'CANLI POZİSYONU KAPAT' : ''
      if (demo && planId.length < 6) await call(V25, '/position/close', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({symbol: closeSymbol, position_side: status?.manual_hedge?.enabled ? side : 'BOTH'})})
      else if (planId.length >= 6) await call(V25, '/position/close', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, confirmation})})
      else await call(V25, '/position/close-external', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({symbol: closeSymbol, confirmation, ...(status?.manual_hedge?.enabled ? {position_side: side} : {})})})
      requestPositionsRefresh(true); void refresh()
    }
    const changeProtection = async (planId: string, change: ProtectionChange, confirmed: boolean) => {
      clearOpened()
      await call(V25, '/position/protection', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, ...change, confirmation: confirmed ? 'KORUMAYI GÜNCELLE' : ''})})
      requestPositionsRefresh(true); void refresh()
    }
    const closeManualTicket = async (planId: string, ticketId: string, confirmed: boolean) => {
      clearOpened()
      await call(V25, '/ticket/close', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, ticket_id: ticketId, confirmation: confirmed ? 'CANLI POZİSYONU KAPAT' : ''})})
      requestPositionsRefresh(true); void refresh()
    }
    const setTicketProtection = async (planId: string, ticketId: string, stop: number | null, target: number | null, confirmed: boolean) => {
      await call(V25, '/ticket/protection', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, ticket_id: ticketId, stop_loss: stop, take_profit: target, ...(demo ? {} : {confirmation: confirmed ? 'KORUMAYI GÜNCELLE' : ''})})})
      requestPositionsRefresh(true); void refresh()
    }
    const setManualDailyLimit = async (mode: 'fixed' | 'auto' | 'none', usdt: number | null) => {
      await call(V25, '/manual/daily-limit', {method: 'POST', timeoutMs: 30000, body: JSON.stringify({mode, usdt})})
      void refresh()
    }
    const ackManualIntro = async (version: number) => {
      await call(V25, '/manual/intro-ack', {method: 'POST', timeoutMs: 30000, body: JSON.stringify({version})})
      void refresh()
    }
    const reduceManualPosition = async (planId: string, percent: 25 | 50 | 75, confirmed: boolean) => {
      clearOpened()
      await call(V25, '/position/reduce', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, percent, confirmation: confirmed ? 'KISMİ KAPAT' : ''})})
      requestPositionsRefresh(true); void refresh()
    }
    const trailManualPosition = async (planId: string, pct: number | null, confirmed: boolean) => {
      await call(V25, '/position/trail', {method: 'POST', timeoutMs: 30000, body: JSON.stringify({plan_id: planId, pct, confirmation: confirmed ? 'İZ SÜREN STOP' : ''})})
      void refresh()
    }
    const repricePendingOrder = async (planId: string, price: number, confirmed: boolean) => {
      await call(V25, '/pending/reprice', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, limit_price: price, confirmation: confirmed ? 'KORUMAYI GÜNCELLE' : ''})})
      requestPositionsRefresh(true); void refresh()
    }
    // Emir ön hesabı (yalnız okuma, emir göndermez). Genel istek fonksiyonu kullanılmaz: 429 gelirse bağlantı işlemlerini kilitlemesin.
    const previewManualOrder = async (request: unknown, signal: AbortSignal) => {
      const response = await fetchWithTimeout(`${V25}/ticket/preview`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request), signal}, 15000)
      const payload: any = await response.json().catch(() => null)
      if (!response.ok || !payload || payload.ok !== true || !payload.long || !payload.short) throw new Error(errorMessage(payload, 'Ön hesap alınamadı.'))
      return payload
    }
    const cancelPendingOrder = async (planId: string, confirmed: boolean) => {
      await call(V25, '/pending/cancel', {method: 'POST', timeoutMs: 60000, body: JSON.stringify({plan_id: planId, confirmation: confirmed ? 'EMRİ İPTAL ET' : ''})})
      requestPositionsRefresh(true); void refresh()
    }
    // Borsa seçici (MasterTrade'den gelir) ve Manuel | Otomatik tek ince satırda: grafik ve Sat/Al ilk ekrana sığsın.
    const modeSwitch = <div className="mmtTopRow">
      {exchangeSlot}
      <div className="mmtMode" role="group" aria-label="İşlem türü">
        <button type="button" aria-pressed={liveMode === 'manual'} onClick={() => setLiveMode('manual')}>Manuel</button>
        <button type="button" aria-pressed={liveMode !== 'manual'} onClick={() => setLiveMode('auto')}>Otomatik</button>
      </div>
    </div>
    const shown = applyOpened((status?.account?.positions ?? []) as unknown as Array<Record<string, unknown>>, (status?.plans ?? []) as Array<Record<string, unknown>>, demo ? opened : [], Date.now())
    const manualTerminal = <MasterManualTerminal
      rows={universe ?? []} initialSymbol={symbol} livePrice={liveMidFor}
      positions={shown.positions} plans={shown.plans} orders={[...(status?.account?.open_orders ?? []), ...((((status?.account as any)?.open_algo_orders as Array<Record<string, unknown>>) ?? []))] as Array<Record<string, unknown>>}
      available={Number.isFinite(available) ? available : null}
      ready={isGuest() || manualOrderReady} blocker={isGuest() ? null : blocker} autoRunning={runtime?.enabled === true || status?.live_auto_trade === true}
      oneClick={oneClick} onOneClick={setOneClick} onOrder={placeManualOrder} onClose={closeManualPosition} onProtection={changeProtection} onCancelPending={cancelPendingOrder} onCloseTicket={closeManualTicket}
      dailyLimit={status?.manual_daily_limit ?? null} onDailyLimit={setManualDailyLimit} intro={status?.manual_intro ?? null} onIntroAck={ackManualIntro} onReduce={reduceManualPosition} onTrail={trailManualPosition} onReprice={repricePendingOrder} onPreview={isGuest() ? undefined : previewManualOrder} demo={demo}
      hedge={status?.manual_hedge ?? null} onTicketProtection={setTicketProtection}
      onShowPositions={onShowPositions ?? (demo ? undefined : () => {
        const url = new URL(window.location.href); url.searchParams.set('tab', 'pozisyonlar')
        window.history.pushState(window.history.state, '', url); window.dispatchEvent(new PopStateEvent('popstate')); window.scrollTo({top: 0})
      })}/>
    // İzin güvenlik nedeniyle iptal edildiyse sebebi kokpitte de yazılır (Manuel ekranda zaten var).
    const lockReason = statusVerified && !liveArmed && status?.live_lock_reason?.message
      ? <div className="liveNotice error" role="alert" data-testid="live-arm-cancellation"><TriangleAlert aria-hidden="true"/><span>{status.live_lock_reason.message}</span></div>
      : null
    return <PremiumWorkspace practice={demo && practice}><TrialLiveGate open={demo && practice}>{modeSwitch}{liveMode === 'manual' ? manualTerminal : <>{lockReason}{cockpit}</>}</TrialLiveGate></PremiumWorkspace>
  }
  if (masterTrade) {
    const running = Boolean(status?.live_auto_trade)
    const consentDone = authorizationValid && status?.policy_acknowledged === true
    const step1Done = configured && connected
    const stepDone = [step1Done, step1Done && consentDone && readinessReady, running, false]
    const currentStep = !step1Done ? 0 : !(consentDone && readinessReady) ? 1 : 2
    const shownStep = openStep ?? currentStep
    const stepOpen = (index: number) => shownStep === index
    const stepLocked = (index: number) => index === 1 ? !step1Done : false
    const focusApiKey = () => { setOpenStep(0); window.setTimeout(() => document.getElementById('live-api-key')?.focus({preventScroll: true}), 60) }
    const next = status === null
      ? {tone: 'wait', title: 'Durum yükleniyor', text: demo ? 'Demo hesap bilgileri alınıyor.' : 'Canlı hesap bilgileri alınıyor.', label: 'Yenile', run: () => void refresh(false), off: Boolean(busy) || refreshPending}
      : emergency || recoveryRequired
        ? {tone: 'stop', title: demo ? 'Demo işlem şu an durduruldu' : 'Canlı işlem şu an durduruldu', text: status?.reconciliation_diagnostic?.exception_message || status?.recovery_error || 'Önce kurtarma kontrolü tamamlanmalı. Bu sırada yeni emir açılmaz.', label: 'Kurtarma kontrolünü yap', run: checkRecovery, off: Boolean(busy)}
        : !step1Done
          ? {tone: 'go', title: 'Binance API anahtarını bağla', text: 'İlk adım: hesabını güvenli şekilde bağla. Emir açmaz, sadece okur.', label: 'Bağlantıyı başlat', run: focusApiKey, off: false}
          : !authorizationValid
            ? {tone: 'go', title: '24 saatlik izni ver', text: demo ? 'Demo işlemde gerçek para kullanılmaz. Devam etmek için 24 saatlik izni vermelisin.' : 'Canlı işlem gerçek parayla çalışır. Devam etmek için riski 24 saatliğine kabul etmelisin.', label: '24 saatlik izni ver', run: () => void slidePermission(), off: Boolean(busy)}
            : status?.policy_acknowledged !== true
              ? {tone: 'go', title: 'Risk limitlerini onayla', text: 'Günlük zarar, pozisyon ve maruziyet limitlerini görüp onaylaman gerekiyor.', label: 'Limitleri onayla', run: () => void slidePermission(), off: Boolean(busy)}
              : !readinessReady
                ? {tone: 'wait', title: 'Güvenlik kontrolleri tamamlanıyor', text: blocker || 'Sistem hazır olunca bir sonraki adım açılır.', label: 'Durumu yenile', run: () => void refresh(false), off: Boolean(busy) || refreshPending}
                : !liveArmed
                  ? {tone: 'go', title: demo ? 'Demo emir iznini aç (ARM)' : 'Canlı emir iznini aç (ARM)', text: 'Son güvenlik onayı. Bu, otomatik işlemin emir açabilmesi için gerekli.', label: demo ? 'Demo emir iznini aç' : 'Canlı emir iznini aç', run: () => void slidePermission(), off: Boolean(busy)}
                  : !running
                    ? {tone: 'go', title: 'Otomatik işlemi başlat', text: autoReady ? 'Her şey hazır. Başlattığında strateji seçili coinleri tarar ve kurallara uyan fırsatta emir açar.' : (blocker || 'Başlatma şartları henüz tamamlanmadı.'), label: 'Otomatik işlemi başlat', run: autoToggle, off: Boolean(busy) || (!autoReady && automationAllowed !== false)}
                    : {tone: 'ok', title: 'Otomatik işlem çalışıyor', text: 'Seçili coinler izleniyor. İstediğin an durdurabilirsin.', label: 'Durdur', run: stopAutoTrade, off: Boolean(busy)}
    const stateText = status === null ? 'Bilinmiyor' : emergency || recoveryRequired ? 'Durduruldu' : running ? (executionLocked ? 'Sadece tarıyor' : 'Çalışıyor') : liveArmed ? 'Hazır (ARM açık)' : readinessReady ? 'Hazır' : 'Kilitli'
    const gateTr = (value: string) => value === 'READY' || value === 'CLEAR' ? 'Tamam' : value === 'UNKNOWN' ? 'Bilinmiyor' : 'Engelli'
    const marketsText = configuredSymbols.length ? configuredSymbols.map(item => item.replace('USDT', '')).join(', ') : 'Varsayılan liste'
    const stepsMeta = [
      {key: 'baglanti', title: '1 · Bağlantı', sub: step1Done ? (practice ? 'Sanal hesabın bağlı' : 'Binance hesabın bağlı') : 'API anahtarını bağla'},
      {key: 'izinler', title: '2 · İzinler', sub: consentDone ? (readinessReady ? 'İzinler tamam' : 'Güvenlik kontrolü bekleniyor') : 'Sırayla iki onay gerekiyor'},
      {key: 'auto', title: '3 · Otomatik işlem', sub: running ? 'Çalışıyor' : 'Strateji ve başlatma'},
      {key: 'manuel', title: '4 · Manuel emir', sub: manualOrderReady ? 'Hazır' : 'Önce 1-2. adımlar ve ARM'},
    ]
    // Uyarıya basınca sorunun çözüldüğü ekrana götürür.
    const showTab = (tab: 'canli' | 'pozisyonlar' | 'baglanti') => {
      if (masterTradeTab === tab) return
      const url = new URL(window.location.href)
      url.searchParams.set('tab', tab)
      window.history.pushState(window.history.state, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
      window.scrollTo({top: 0})
    }
    const openFix = (target: FixTarget) => {
      if (target === 'connect') {
        showTab('baglanti')
        setOpenStep(0)
        if (connected) setEditKey(true)
        window.setTimeout(() => { const field = document.getElementById('live-api-key'); field?.scrollIntoView({block: 'center', behavior: 'smooth'}); field?.focus({preventScroll: true}) }, 80)
      } else if (target === 'positions') showTab('pozisyonlar')
      else if (target === 'limits' && statusVerified && status && authorizationValid) openRiskEdit()
      else { setOpenStep(1); showTab('canli') }
    }
    const noticeTarget = notice.kind === 'error' ? fixTargetFor(notice.text) : null
    const connectGuideButton = <button type="button" className="liveWsGhost liveWsGuideBtn" onClick={() => setShowConnectGuide(true)}><PlayCircle aria-hidden="true"/> Nasıl bağlarım?</button>
    const connectGuidePreview = <aside className="liveWsConnectGuide" aria-label="Bağlantı video rehberi">
      <button type="button" className="liveWsConnectGuideCard" onClick={() => setShowConnectGuide(true)}>
        <img src={CONNECT_GUIDE_POSTER_URL} alt="" loading="lazy"/>
        <span className="liveWsConnectGuidePlay"><PlayCircle aria-hidden="true"/></span>
        <span className="liveWsConnectGuideLabel"><b>Nasıl bağlarım?</b><small>Adım adım video rehber · 2 dk</small></span>
      </button>
    </aside>
    const connectGuideModal = showConnectGuide && createPortal(
      <div className="liveWsGuideModal" role="dialog" aria-modal="true" aria-label="Bağlantı video rehberi" onClick={() => setShowConnectGuide(false)}>
        <div className="liveWsGuideModalInner" onClick={event => event.stopPropagation()}>
          <button type="button" className="liveWsGuideModalClose" aria-label="Kapat" onClick={() => setShowConnectGuide(false)}><X aria-hidden="true"/></button>
          <video src={`${CONNECT_GUIDE_VIDEO_URL}#t=4.7`} poster={CONNECT_GUIDE_POSTER_URL} controls autoPlay playsInline/>
        </div>
      </div>,
      document.body
    )
    const connectionBlock = <div className="liveWsConnect">
      <div className="liveWsConnectMain">
      <div className="liveWsConnectHead"><span className={`liveWsDot ${connected ? 'on' : ''}`}/><div><b>{connected ? 'Hesap bağlı' : 'Hesap bağlı değil'}</b><small>Binance · USDT-M Futures · Son kontrol: {date(testResult?.testedAt || status?.connection?.last_checked)}</small></div><div className="liveWsConnectActions">{connectGuideButton}{connected && <button type="button" className="liveWsGhost" onClick={() => setEditKey(open => !open)} aria-expanded={editKey}>{editKey ? 'Vazgeç' : 'Anahtarı değiştir'}</button>}{configured && <button type="button" className="liveWsGhost liveWsDisconnect" disabled={Boolean(busy)} onClick={disconnectBinance}><Trash2 aria-hidden="true"/> Bağlantıyı kes</button>}</div></div>
      {status?.connection?.last_error && !connected && <p className="liveWsWarn">Bağlantı hatası: {text(status.connection.last_error)}</p>}
      {(!connected || editKey) && <>
      <div className="liveWsFields">
        <label>API anahtarı<input id="live-api-key" data-private="true" type="password" autoComplete="new-password" value={credentials.apiKey} onChange={event => setCredentials({...credentials, apiKey: event.target.value})} placeholder="API anahtarını yapıştır"/></label>
        <label>Gizli anahtar<div className="masterTradeLiveSecretField"><input data-private="true" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={credentials.secretKey} onChange={event => setCredentials({...credentials, secretKey: event.target.value})} placeholder="Gizli anahtarı yapıştır"/><button type="button" aria-label={showSecret ? 'Gizli anahtarı gizle' : 'Gizli anahtarı göster'} onClick={() => setShowSecret(value => !value)}>{showSecret ? <EyeOff/> : <Eye/>}</button></div></label>
        <label>2FA kodu<input data-private="true" type="password" autoComplete="one-time-code" inputMode="numeric" value={keyCode} onChange={event => setKeyCode(event.target.value)} maxLength={32} placeholder="Doğrulama uygulamasındaki 6 haneli kod"/></label>
      </div>
      <label className="liveWsCheck masterTradeLiveCheck"><input type="checkbox" checked={credentials.accepted} onChange={event => setCredentials({...credentials, accepted: event.target.checked})}/><span>Anahtarlarımın şifreli sunucu kasasında saklanmasını kabul ediyorum.</span></label>
      <div className="liveWsRow"><button type="button" className="liveWsGhost" onClick={testConnection} disabled={Boolean(busy) || globalBanActive || !connections?.vault?.ready}>{busy === 'test' ? <RefreshCw className="spin"/> : <ShieldCheck/>} Bağlantıyı test et</button><button type="button" className="liveWsPrimary" onClick={connectAndSave} disabled={Boolean(busy) || globalBanActive}>{busy === 'connect-save' ? <RefreshCw className="spin"/> : <LockKeyhole/>} Kaydet ve bağlan</button></div>
      {globalBanActive && <div className="liveNotice error" role="alert" data-testid="binance-global-ban"><TriangleAlert aria-hidden="true"/><span>{globalBanMessage}</span></div>}
      {connectionNotice && <div className={`liveNotice ${connectionNotice.kind}`} role={connectionNotice.kind === 'error' ? 'alert' : 'status'}>{connectionNotice.kind === 'error' ? <TriangleAlert aria-hidden="true"/> : <CheckCircle2 aria-hidden="true"/>}<span>{connectionNotice.text}</span></div>}
      <p className="liveWsHint">Futures izni olan, para çekme izni olmayan bir anahtar kullan. Bu adım emir açmaz.</p>
      {(connections?.binance_allowlist_ips?.length ?? 0) > 0 && <div className="liveWsIpInfo">
        <b><Info/> Binance'te izinli IP listesi</b>
        <p>Anahtarında IP kısıtlaması varsa, Binance'te API Management → anahtarın "Edit restrictions" bölümünde "Restrict access to trusted IPs only" listesine aşağıdaki IP adreslerinin <u>hepsini</u> ekle. Eklemezsen bağlantı "-2015" hatasıyla reddedilir. IP kısıtlamasını hiç kullanmıyorsan "Unrestricted" bırakabilirsin; para çekme izni her durumda kapalı olmalı.</p>
        <div className="liveWsIpList">{connections?.binance_allowlist_ips?.map(ip => <code key={ip}>{ip}</code>)}</div>
        <button type="button" className="liveWsGhost" onClick={() => { try { void navigator.clipboard.writeText((connections?.binance_allowlist_ips ?? []).join(', ')).then(() => { setIpCopied(true); window.setTimeout(() => setIpCopied(false), 2500) }).catch(() => undefined) } catch { /* panoya kopyalanamadi */ } }}>{ipCopied ? 'Kopyalandı' : 'IP adreslerini kopyala'}</button>
      </div>}
      </>}
      </div>
      {(!connected || editKey) && connectGuidePreview}
      {connectGuideModal}
    </div>
    const manualOrderCard = renderManualOrderCard()
    return <PremiumWorkspace practice={demo && practice}>
      {notice.kind !== 'info' && <div className={`liveNotice masterTradeLiveNotice ${notice.kind}`} {...(noticeTarget ? {onClick: () => openFix(noticeTarget), onKeyDown: (event: {key: string}) => { if (event.key === 'Enter') openFix(noticeTarget) }, tabIndex: 0, style: {cursor: 'pointer'}} : {})} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.kind === 'error' ? <TriangleAlert/> : <CheckCircle2/>}<span>{notice.text}</span></div>}
      <TrialLiveGate open={demo && practice}><section id="master-trade-live-terminal" className="liveWs" aria-label="Canlı işlem" hidden={masterTradeTab === 'pozisyonlar'}>
        {statusNotice}
        {masterTradeTab === 'canli' && <>
          <section className="liveWsSection liveWsBand masterTradeLiveAccountHud" aria-label="Hesap özeti">
            <h3>Hesap özeti</h3>
            <div className="masterTradeLiveAccountMetrics">
              <span><small>CÜZDAN</small><b>{money(status?.account?.wallet_balance)}</b><em>USDT</em></span>
              <span><small>KULLANILABİLİR</small><b>{money(status?.account?.available_balance)}</b><em>USDT</em></span>
              {(() => { const open = accountNetPnl(status?.account?.positions, status?.account?.unrealized_pnl); return <span><small>AÇIK KÂR/ZARAR · {open.net ? 'NET' : 'BRÜT'}</small><b className={Number(open.value || 0) >= 0 ? 'positive' : 'negative'}>{money(open.value)}</b><em>{open.net ? 'Komisyon dahil (tahmini)' : 'Komisyon dahil değil'}</em></span> })()}
              <span><small>TOPLAM MARUZİYET</small><b>{money(liveExposure)}</b><em>Pozisyon değeri</em></span>
              <span><small>AÇIK POZİSYON</small><b>{positions.length}</b><em>Anlık</em></span>
              <span><small>AÇIK EMİR</small><b>{openOrders.length}</b><em>Anlık</em></span>
              <span><small>KALDIRAÇ</small><b>{positions.length ? positions.map(positionLeverage).join(' / ') : '--'}</b><em>Pozisyon başına</em></span>
              <span><small>RİSK</small><b>{gateTr(riskState)}</b><em>Risk kapısı</em></span>
              <span><small>KORUMA</small><b>{gateTr(currentProtection === 'PROTECTED' ? 'READY' : currentProtection === 'UNKNOWN' ? 'UNKNOWN' : 'BLOCKED')}</b><em>Stop/hedef emirleri</em></span>
              <span><small>KURTARMA</small><b>{gateTr(recoveryState)}</b><em>Uzlaştırma</em></span>
            </div>
          </section>

          {/* Masaüstünde iki sütun: solda yapılacak adımlar, sağda hesap/durum paneli (telefonda alt alta). */}
          <div className="liveWsMain">
          <header className={`liveWsHero ${next.tone}`}>
            <div className="liveWsHeroTop"><div><small>{demo ? 'DEMO İŞLEM · GERÇEK PARA KULLANILMAZ' : 'CANLI İŞLEM · GERÇEK PARA'}</small><h2>{demo ? 'Demo İşlem' : 'Canlı İşlem'}</h2></div><span className={`liveWsPill ${running ? 'on' : emergency || recoveryRequired ? 'stop' : ''}`}><i/>{stateText}</span></div>
            <div id="master-trade-auto-trade" tabIndex={-1} aria-label="Şimdi yapman gereken" className="liveWsNext">
              <small>ŞİMDİ YAPMAN GEREKEN</small>
              <strong>{next.title}</strong>
              <p>{next.text}</p>
              {timeframeWarning}
              {status?.reconciliation_diagnostic && <p className="liveWsWarn" role="alert">Uzlaştırma hatası: {text(status.reconciliation_diagnostic.exception_message)}</p>}
              <button type="button" className="liveWsPrimary big" onClick={next.run} disabled={next.off}>{next.label}</button>
            </div>
            <div className="liveWsHeroStats">
              <span><small>Tarayıcı</small><b>{scannerStatus}</b></span>
              <span><small>Son tarama</small><b>{date(status?.scanner?.last_scan_at || status?.auto?.last_scan)}</b></span>
              <span><small>Tarama aralığı</small><b>{numericPolicy('scan_seconds', 60)} sn</b></span>
            </div>
            <ol className="liveWsStepper" aria-label="Canlı işlem adımları">{stepsMeta.map((item, index) => <li key={item.key} className={stepDone[index] ? 'done' : index === currentStep ? 'current' : stepLocked(index) ? 'locked' : ''}><button type="button" disabled={stepLocked(index)} onClick={() => setOpenStep(index)} aria-current={index === currentStep ? 'step' : undefined}><span className="liveWsNum">{stepDone[index] ? <CheckCircle2/> : stepLocked(index) ? <LockKeyhole/> : index + 1}</span><span><b>{item.title.slice(4)}</b><small>{item.sub}</small></span></button></li>)}</ol>
          </header>
          <section className="liveWsSection liveWsPositions" aria-label="Açık pozisyonlar">
            <div className="liveWsPosHead"><h3>Açık pozisyonlar <em>{positions.length}</em></h3><small>En fazla 5</small></div>
            {positions.length ? <div className="liveWsPosScroll"><table className="liveWsPosTable"><thead><tr><th>Sembol</th><th>Yön</th><th>Miktar</th><th>Giriş</th><th>Mark</th><th>Net K/Z (USDT)</th><th>Kaldıraç</th></tr></thead><tbody>{positions.map((position, index) => {
              const pnl = positionNetPnl(position) ?? Number(position.unrealized_pnl || 0)  // komisyon sonrası net (veri eksikse brüt)
              const direction = String(position.direction || '')
              return <tr key={`${text(position.symbol)}-${index}`}><td><b>{text(position.symbol)}</b></td><td><span className={`liveWsDir ${direction === 'LONG' ? 'up' : direction === 'SHORT' ? 'down' : ''}`}>{direction || '—'}</span></td><td>{text(position.quantity)}</td><td>{text(position.entry_price)}</td><td>{text(position.mark_price)}</td><td className={pnl >= 0 ? 'up' : 'down'}>{money(pnl)}</td><td>{positionLeverage(position)}</td></tr>
            })}</tbody></table></div> : <div className="liveWsPosEmpty" role="status"><b>Açık pozisyon bulunmuyor</b><small>Uygun sinyal bulunduğunda işlemler burada görünür.</small></div>}
          </section>

          <section className={`liveWsCard ${stepOpen(0) ? 'open' : ''}`}>
            <button type="button" className="liveWsCardHead" aria-expanded={stepOpen(0)} onClick={() => setOpenStep(stepOpen(0) ? -1 : 0)}><span className={`liveWsBadge ${step1Done ? 'done' : 'current'}`}>{step1Done ? <CheckCircle2/> : '1'}</span><span><b>Bağlantı</b><small>{stepsMeta[0].sub}</small></span><ChevronDown className="liveWsChev"/></button>
            {stepOpen(0) && <div className="liveWsBody">{connectionBlock}</div>}
          </section>

          <section className={`liveWsCard ${stepOpen(1) ? 'open' : ''} ${stepLocked(1) ? 'locked' : ''}`}>
            <button type="button" className="liveWsCardHead" aria-expanded={stepOpen(1)} disabled={stepLocked(1)} onClick={() => setOpenStep(stepOpen(1) ? -1 : 1)}><span className={`liveWsBadge ${stepDone[1] ? 'done' : stepLocked(1) ? 'locked' : 'current'}`}>{stepDone[1] ? <CheckCircle2/> : stepLocked(1) ? <LockKeyhole/> : '2'}</span><span><b>İzinler</b><small>{stepsMeta[1].sub}</small></span><ChevronDown className="liveWsChev"/></button>
            {stepOpen(1) && <div className="liveWsBody">
              <div className="liveWsChecks">
                <article className={authorizationValid ? 'done' : 'todo'}>
                  <div className="liveWsCheckText"><b>① 24 saatlik risk izni</b><small>{authorizationValid ? `Geçerli: ${date(status?.authorization?.expires_at || status?.consent?.expires_at)} tarihine kadar` : 'Gerçek parayla işlem riskini 24 saatliğine kabul edersin.'}</small></div>
                  <div className="liveWsRow"><button type="button" className="liveWsPrimary" onClick={() => void slidePermission()} disabled={Boolean(busy) || authorizationValid}>{authorizationValid ? 'İzin verildi' : '24 SAAT İZİN VER'}</button>{authorizationValid && <button type="button" className="liveWsGhost" onClick={revokeConsent} disabled={Boolean(busy)}>İzni geri al</button>}</div>
                </article>
                <article className={status?.policy_acknowledged ? 'done' : authorizationValid ? 'todo' : 'wait'}>
                  <div className="liveWsCheckText"><b>② Risk limitleri onayı</b><small>{status?.policy_acknowledged ? 'Mevcut limitler onaylandı.' : authorizationValid ? 'Limitleri gördüm ve kabul ediyorum.' : 'Önce 1. onayı ver.'}</small></div>
                  <label className="masterTradeLivePolicyCheck liveWsCheck"><input type="checkbox" aria-label="Mevcut risk limitlerini onaylıyorum" checked={status?.policy_acknowledged === true} onChange={event => { if (event.target.checked) acknowledgePolicy() }} disabled={Boolean(busy) || status?.policy_acknowledged === true}/><span>{status?.policy_acknowledged ? 'Limitler onaylandı' : 'Risk limitlerini onaylıyorum'}</span></label>
                  <div className="liveWsRow"><button type="button" className="liveWsPrimary" onClick={acknowledgePolicy} disabled={Boolean(busy) || status?.policy_acknowledged === true}>{status?.policy_acknowledged ? 'Onaylandı' : 'LİMİTLERİ ONAYLA'}</button></div>
                </article>
              </div>
              <p className="liveWsHint">Manuel emir için de ARM gerekir. ARM'ı 3. adımda açarsın.</p>
              <div className="liveWsGates">{(status?.readiness?.gates || []).map(gate => <span key={gate.key} className={gate.passed ? 'ok' : 'bad'}>{gate.passed ? <CheckCircle2/> : <AlertTriangle/>}{gate.label || gate.key}</span>)}</div>
            </div>}
          </section>

          <section className={`liveWsCard ${stepOpen(2) ? 'open' : ''} ${stepLocked(2) ? 'locked' : ''}`}>
            <button type="button" className="liveWsCardHead" aria-expanded={stepOpen(2)} disabled={stepLocked(2)} onClick={() => setOpenStep(stepOpen(2) ? -1 : 2)}><span className={`liveWsBadge ${stepDone[2] ? 'done' : stepLocked(2) ? 'locked' : 'current'}`}>{stepDone[2] ? <CheckCircle2/> : stepLocked(2) ? <LockKeyhole/> : '3'}</span><span><b>Otomatik işlem</b><small>{stepsMeta[2].sub}</small></span><ChevronDown className="liveWsChev"/></button>
            {stepOpen(2) && <div className="liveWsBody">
              <div className="liveWsStrategy">
                <div className="liveWsStrategyHead"><div className="liveWsStrategyIcon"><Power/></div><div><b>Kais Original · Gözetimli</b><small>{hourlyModel ? '1 saatlik mum' : '15 dakikalık mum'} · {marketsText}</small></div><span className="liveWsTag">{running ? 'ÇALIŞIYOR' : 'SEÇİLİ'}</span><button type="button" className="liveWsInfo" aria-label="Strateji nasıl çalışır?" aria-expanded={strategyInfo} onClick={() => setStrategyInfo(value => !value)}><Info/></button></div>
                {strategyInfo && <div className="liveWsInfoBox" role="note">
                  <b>Bu strateji nasıl çalışır?</b>
                  <ul>
                    <li>Seçili coinleri her {numericPolicy('scan_seconds', 60)} saniyede bir tarar; yeni giriş kararı {hourlyModel ? 'her saat başı, 1 saatlik grafikle' : 'her 15 dakikalık mum kapanışında'} verilir.</li>
                    <li>Sinyal güveni en az %{numericPolicy('min_confidence', 85)} ve tuzak puanı en fazla {Math.min(35, numericPolicy('max_trap_score', 35))} olmalıdır.</li>
                    <li>Uygun fırsatta stop-loss ve 3 kâr hedefiyle emri kendisi açar; korumasız pozisyon bırakmaz.</li>
                    <li>Tek işlemde en fazla {numericPolicy('max_loss_per_trade', 1)} USDT, aynı anda en fazla {numericPolicy('max_positions', 2)} pozisyon ve toplam {numericPolicy('max_total_exposure_usdt', 350)} USDT maruziyet.</li>
                    <li>Günlük zarar {numericPolicy('daily_loss_limit', 20)} USDT'ye veya üst üste {numericPolicy('consecutive_loss_limit', 3)} zarara ulaşırsa yeni işlem açmaz.</li>
                  </ul>
                </div>}
                <div className="masterTradeLiveSetupGrid liveWsGrid">
                  <label>Zaman dilimi<select value={selectedAutoTimeframe} onChange={event => setPolicy('interval', event.target.value)}><option>1m</option><option>5m</option><option>15m</option><option>1h</option><option>4h</option></select></label>
                  <label>İşlem başı risk<div className="masterTradeLiveUnitField"><input type="number" min="0.5" max="25" step="0.1" value={numericPolicy('max_loss_per_trade', 1)} onChange={event => setPolicy('max_loss_per_trade', Number(event.target.value))}/><span>USDT</span></div></label>
                  <label>En fazla pozisyon<input type="number" min="1" max="5" value={numericPolicy('max_positions', 2)} onChange={event => setPolicy('max_positions', Number(event.target.value))}/></label>
                  <label>En fazla maruziyet<div className="masterTradeLiveUnitField"><input type="number" min="25" max="1000" value={numericPolicy('max_total_exposure_usdt', 350)} onChange={event => setPolicy('max_total_exposure_usdt', Number(event.target.value))}/><span>USDT</span></div></label>
                </div>
                <div className="masterTradeLiveMarkets"><span>COİNLER</span><div className="masterTradeLiveMarketsScroll">{approvedSymbols.map(item => <button type="button" key={item} aria-pressed={configuredSymbols.includes(item)} className={configuredSymbols.includes(item) ? 'selected' : ''} onClick={() => toggleSymbol(item)}>{item.replace('USDT', '')}</button>)}</div><small>{configuredSymbols.length ? `${configuredSymbols.length} coin seçili` : 'Varsayılan liste'}</small></div>
                <button type="button" className="liveWsLink" onClick={() => setAdvancedOpen(value => !value)}>{advancedOpen ? 'Gelişmiş ayarları gizle' : 'Gelişmiş ayarlar'}</button>
                {advancedOpen && <div className="masterTradeLiveSetupGrid liveWsGrid">
                  <label>En düşük güven<div className="masterTradeLiveUnitField"><input type="number" min="70" max="95" value={numericPolicy('min_confidence', 85)} onChange={event => setPolicy('min_confidence', Number(event.target.value))}/><span>%</span></div></label>
                  <label>En yüksek kaldıraç<input type="number" min="1" max="50" value={numericPolicy('max_leverage', 2)} onChange={event => setPolicy('max_leverage', Number(event.target.value))}/></label>
                  <label>Tasfiye tamponu<div className="masterTradeLiveUnitField"><input type="number" min="0.05" max="5" step="0.05" value={numericPolicy('liquidation_buffer_pct', 0.5)} onChange={event => setPolicy('liquidation_buffer_pct', Number(event.target.value))}/><span>% giriş</span></div></label>
                  <label>Günlük zarar limiti<div className="masterTradeLiveUnitField"><input type="number" min="5" max="1000" value={numericPolicy('daily_loss_limit', 20)} onChange={event => setPolicy('daily_loss_limit', Number(event.target.value))}/><span>USDT</span></div></label>
                  <label>Üst üste zarar<input type="number" min="1" max="10" value={numericPolicy('consecutive_loss_limit', 3)} onChange={event => setPolicy('consecutive_loss_limit', Number(event.target.value))}/></label>
                  <label>Tarama aralığı (sn)<input type="number" min="30" max="300" value={numericPolicy('scan_seconds', 60)} onChange={event => setPolicy('scan_seconds', Number(event.target.value))}/></label>
                  <div className="masterTradeLiveSide"><span>YÖN</span><button type="button" className={policy.allow_long !== false ? 'selected' : ''} onClick={() => setPolicy('allow_long', policy.allow_long === false)}>LONG</button><button type="button" className={policy.allow_short !== false ? 'selected' : ''} onClick={() => setPolicy('allow_short', policy.allow_short === false)}>SHORT</button></div>
                </div>}
                <div className="liveWsRow"><button type="button" className="liveWsGhost" onClick={updatePolicy} disabled={Boolean(busy)}>Ayarları kaydet</button></div>
                <p className="liveWsHint">Ayarlar sunucuda doğrulanır. Ayar değiştirirsen limit onayını yenilemen gerekebilir.</p>
              </div>
              {renderDayLimitCard(() => { if (suggestedDayLimit !== null) setPolicy('daily_loss_limit', suggestedDayLimit); setAdvancedOpen(true) }, () => setAdvancedOpen(true), 'Gelişmiş ayarlardan değiştirip "Ayarları kaydet"e bas.')}
              <div className="liveWsLaunch">
                <div className="liveWsLaunchRow"><span><small>CANLI EMİR İZNİ (ARM)</small><b>{liveArmed ? 'Açık' : 'Kapalı'}</b></span><button type="button" className="liveWsGhost" onClick={liveArmed ? disarmLive : armLive} disabled={Boolean(busy) || (!liveArmed && (!authorizationValid || !configured || !connected || emergency || recoveryRequired || !readinessReady))}>{liveArmed ? 'ARM\'ı kapat' : 'ARM\'ı aç'}</button></div>
                <div className="masterTradeLiveAssistantActions" aria-label="Auto Trade controls">
                  <button type="button" className={`liveWsPrimary big ${running ? 'danger' : ''}`} onClick={running ? stopAutoTrade : autoToggle} disabled={Boolean(busy) || (!running && !autoReady && automationAllowed !== false)}>{!running && !autoReady ? <LockKeyhole/> : <Power/>} {running ? 'OTOMATİK İŞLEMİ DURDUR' : 'OTOMATİK İŞLEMİ BAŞLAT'}</button>
                </div>
                {!running && !autoReady && <p className="liveWsHint">Başlatılamıyor: {automationAllowed === false ? 'Canlı otomatik stratejiler MASTER TRADE ile açılır (Smart Trade\'de canlı işlem elle yapılır).' : blocker || 'önceki adımları tamamla'}</p>}
                <div className="liveWsMeta"><span><small>Tarayıcı</small><b>{scannerStatus}</b></span><span><small>Taranan</small><b>{status?.scanner?.scanned_symbol_count ?? 0}</b></span><span><small>Aday</small><b>{candidateCount}</b></span><span><small>Son tarama</small><b>{date(status?.scanner?.last_scan_at || status?.auto?.last_scan)}</b></span></div>
                {running && <p className="liveWsHint">{automationReason}</p>}
              </div>
            </div>}
          </section>

          <section className={`liveWsCard ${stepOpen(3) ? 'open' : ''} ${stepLocked(3) ? 'locked' : ''}`}>
            <button type="button" className="liveWsCardHead" aria-expanded={stepOpen(3)} disabled={stepLocked(3)} onClick={() => setOpenStep(stepOpen(3) ? -1 : 3)}><span className={`liveWsBadge ${manualOrderReady ? 'current' : ''}`}>4</span><span><b>Manuel emir</b><small>{stepsMeta[3].sub}</small></span><ChevronDown className="liveWsChev"/></button>
            {stepOpen(3) && <div className="liveWsBody">{manualOrderCard}</div>}
          </section>
          </div>

          <aside className="liveWsSide" aria-label="Hesap ve durum">
          <section className="liveWsSection liveWsScan" aria-label="Canlı tarama" data-state={!running ? 'off' : candidateCount > 0 ? 'signal' : 'idle'}>
            <div className="liveWsScanHead"><h3>Canlı tarama</h3><span className={`liveWsScanPill ${running ? 'on' : ''}`}><i aria-hidden="true"/>{running ? 'Tarıyor' : 'Beklemede'}</span></div>
            <div className="liveWsScanGrid">
              <span><small>Tarayıcı</small><b>{scannerStatus}</b></span>
              <span><small>Taranan coin</small><b>{status?.scanner?.scanned_symbol_count ?? 0}</b></span>
              <span><small>Aday</small><b>{candidateCount}</b></span>
              <span><small>Son tarama</small><b>{date(status?.scanner?.last_scan_at || status?.auto?.last_scan)}</b></span>
              <span><small>Sonraki tarama</small><b>{(() => { const last = Date.parse(String(status?.scanner?.last_scan_at || status?.auto?.last_scan || '')); if (!running || !Number.isFinite(last)) return '—'; const next = last + numericPolicy('scan_seconds', 60) * 1000; return next > Date.now() ? new Date(next).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit', second: '2-digit'}) : 'Birazdan' })()}</b></span>
            </div>
            {candidateCount === 0 && <div className="liveWsScanEmpty" role="status"><b>Şu an uygun sinyal yok</b><small>Strateji koşulları sağlanmadığında bot işlem açmaz. Bu normaldir; tarama sürerken bekler.</small></div>}
          </section>

          <section className="liveWsSection liveWsSignal masterTradeLiveSignal">
            <h3>Son sinyal · {symbol}</h3>
            <div className="masterTradeLiveSignalGrid">
              <span><small>YÖN</small><b>{analysis?.direction || '—'}</b></span>
              <span className="liveWsConf"><small>GÜVEN</small><b>{analysis?.confidence !== undefined ? `${analysis.confidence}%` : '—'}</b><u aria-hidden="true"><i style={{width: `${Math.max(0, Math.min(100, Number(analysis?.confidence) || 0))}%`}}/></u></span>
              <span><small>GİRİŞ</small><b title={text(analysis?.entry)}>{signalPrice(analysis?.entry)}</b></span>
              <span><small>STOP</small><b title={text(analysis?.stop_loss)}>{signalPrice(analysis?.stop_loss)}</b></span>
              <span><small>HEDEF 1</small><b title={text(analysis?.tp1)}>{signalPrice(analysis?.tp1)}</b></span>
              <span><small>DURUM</small><b>{signalStatus}</b></span>
            </div>
            <p className="liveWsHint">{latestSignal ? `${text(latestSignal.message)} · ${date(latestSignal.created_at)}` : 'Henüz yeni sinyal olayı yok.'}</p>
          </section>

          <section className="liveWsSection liveWsActivity">
            <h3>Son olaylar</h3>
            {activity.length ? <ol>{activity.map((event, index) => <li key={`${event.created_at}-${event.kind}-${index}`} className={/FAIL|BLOCK|LOCK|STALE|RATE|ERROR|UNKNOWN|EMERGENCY/i.test(String(event.kind)) ? 'warn' : ''}><time>{date(event.created_at)}</time><span>{text(event.message || event.kind).replaceAll('_', ' ')}</span></li>)}</ol> : <p className="liveWsHint">Henüz canlı olay yok.</p>}
          </section>

          <section className="liveWsSection liveWsDanger">
            <div><b>Acil durum</b><small>Yeni emirleri ve otomatik işlemi hemen durdurur.</small></div>
            <div className="liveWsRow"><button type="button" className="liveWsGhost danger" onClick={emergencyStop} disabled={Boolean(busy)}><ShieldAlert/> ACİL DURDUR</button>{emergency && <button type="button" className="liveWsGhost" onClick={clearEmergency} disabled={Boolean(busy)}>Kurtarma sonrası kaldır</button>}</div>
          </section>
          </aside>
        </>}

        {masterTradeTab === 'baglanti' && <>
          <section className="liveWsCard open"><div className="liveWsCardHead static"><span className={`liveWsBadge ${step1Done ? 'done' : 'current'}`}>{step1Done ? <CheckCircle2/> : '1'}</span><span><b>Binance bağlantısı</b><small>{stepsMeta[0].sub}</small></span></div><div className="liveWsBody">{connectionBlock}</div></section>
          <section className="liveWsSection liveWsActivity">
            <h3>Son olaylar</h3>
            {activity.length ? <ol>{activity.map((event, index) => <li key={`${event.created_at}-${event.kind}-${index}`} className={/FAIL|BLOCK|LOCK|STALE|RATE|ERROR|UNKNOWN|EMERGENCY/i.test(String(event.kind)) ? 'warn' : ''}><time>{date(event.created_at)}</time><span>{text(event.message || event.kind).replaceAll('_', ' ')}</span></li>)}</ol> : <p className="liveWsHint">Henüz canlı olay yok.</p>}
          </section>
          <section className="liveWsSection masterTradeLiveSafety">
            <SafetySummary items={safetyRows.map(([key, value, detail]) => ({key, state: safetyStatus(value) === 'ready' || value === 'MANUAL READY' ? 'ready' as const : safetyStatus(value) === 'unknown' ? 'unknown' as const : 'blocked' as const, detail: String(detail)}))} onFix={key => openFix(FIX_BY_CHECK[key] ?? 'permission')}/>
          </section>
        </>}
      </section>
      </TrialLiveGate>
      {confirmationModal}{riskEditModal}
    </PremiumWorkspace>
  }
  return null
}
