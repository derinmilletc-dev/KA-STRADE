import Greeting from './Greeting'
import {currentLang} from './i18n'
import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {AnalystIcon, SupportIcon} from './MenuIcons'
import { CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, type IPriceLine } from 'lightweight-charts'
import { Activity, BarChart3, Bell, BrainCircuit, ChevronRight, Settings, Star, Trash2, CheckCircle2, CircleDollarSign, Cloud, CloudCog, Home, KeyRound, LifeBuoy, LockKeyhole, Menu, RefreshCw, Save, ShieldCheck, Sparkles, TestTube2, X } from 'lucide-react'
import { API_BASE, buildDemoSavePayload, userSessionToken } from './api'
import {connectionFailureMessage, connectionHttpMessage} from './frontend/src/exchange-connection-errors'
import {loadWorkspaceWithDeadline, withRequestDeadline} from './browser-request'
import {applyPageMetadataForPath} from './public-page-metadata'
import BackButton from './BackButton'
import {spotStream, type StreamStatus} from './market-stream'
import CoinAnalysisCenter from './CoinAnalysisCenter'
import MobileHome from './MobileHome'
import ScannerCenter from './ScannerCenter'
import AssistantChat from './AssistantChat'
import AppReadyPrompt from './AppReadyPrompt'
import SiteTour from './SiteTour'
import ComplianceContent from './ComplianceContent'
import {useKaisErrorReaction, useKaisWorkspaceReaction} from './useKaisPageReactions'
import {useTradingPreferences} from './useTradingPreferences'
import {fetchPublicMarketData, fetchWithTimeout} from './master-trade-request'
import {marketDataResponseError} from './master-trade-data-error'
import {parseRequiredMarketQuotes} from './master-market-data'
import {useMemberAccess} from './premium-access'
import './cws.css'
import './cws-mobile-minimal.css'
import './notification-panel-modern.css'
import LiveConnectionCard from './LiveConnectionCard'
import NotificationSettings from './NotificationSettings'
import MarketCalendarStrip from './MarketCalendarStrip'
import {readCoinParam, stripCoinParam} from './deeplink'
import ActiveSessionsCard from './ActiveSessionsCard'
import SupportCenter from './SupportCenter'
import LivePerformance from './LivePerformance'
import DemoMasterShell, {DemoTopBar, type DemoMasterTab} from './DemoMasterShell'
import './performance-live.css'
import {userIsScrolling, userScrollDirection, watchUserScroll} from './user-scroll'
import {useKaisScreenContext} from './useKaisScreenContext'
import FoundingResume from './FoundingResume'

const retryImport = async <T,>(load:() => Promise<T>,retry:() => Promise<T>):Promise<T> => {
  try {
    return await load()
  } catch (error) {
    console.warn('Workspace import failed; retrying once:',error)
    await new Promise<void>(resolve => window.setTimeout(resolve,250))
    return retry()
  }
}

const BinanceDemo = lazy(() => loadWorkspaceWithDeadline(() => retryImport(
  () => import('./BinanceDemo'),
  () => import.meta.env.DEV ? import(/* @vite-ignore */ `/BinanceDemo.tsx?retry=${Date.now()}`) : import('./BinanceDemo'),
)))
const CommercialHub = lazy(() => loadWorkspaceWithDeadline(() => import('./CommercialHub')))
const CloudOpsCenter = lazy(() => loadWorkspaceWithDeadline(() => import('./CloudOpsCenter')))
const SubscriptionCenter = lazy(() => loadWorkspaceWithDeadline(() => import('./SubscriptionCenter')))
const MasterTrade = lazy(() => loadWorkspaceWithDeadline(() => import('./MasterTrade')))
const BUILD_COMMIT = import.meta.env.VITE_BUILD_COMMIT
type View = 'dashboard'|'trading'|'risk'|'analyst'|'scanner'|'performance'|'testnet'|'ops'|'support'|'setup'|'pricing'|'billing'|'master-trade'
// Her ekranın kendi adresi var: geri tuşu, yenileme ve paylaşılan bağlantı doğru ekranı açar.
// /risk yasal sayfa olduğu için Risk Kasası /risk-kasasi adresini kullanır.
const VIEW_PATHS: Partial<Record<View,string>> = {trading:'/demo',analyst:'/analist',scanner:'/tarama',performance:'/performans',ops:'/operasyon',support:'/support',setup:'/ayarlar',risk:'/risk-kasasi',pricing:'/pricing',billing:'/billing','master-trade':'/master-trade'}
function viewForPath(pathname:string):View {
  const clean = pathname.replace(/\/+$/,'') || '/'
  const hit = (Object.entries(VIEW_PATHS) as [View,string][]).find(([,path]) => path === clean)
  return hit ? hit[0] : 'dashboard'
}
type Market = {symbol:string;display:string;price:number;change:number;volume:number}
type Candle = {time:number;open:number;high:number;low:number;close:number;volume:number}
type Point = {time:number;value:number}
type Analysis = {
  direction:'LONG'|'SHORT'|'BEKLE';confidence:number;entry:number;stop_loss:number;tp1:number;tp2:number;tp3:number;
  support:number;resistance:number;trend:string;momentum:string;rsi:number;adx:number;volume_ratio:number;explanation:string;
  series:{ema20:Point[];ema50:Point[];ema200:Point[]}
}
type Health = {status:string;version:string;mode:string;testnet:string;live_guard:string;paper:string;database:string;cloud_evidence:string;web_access:string}
type ConnectionStatus = {connections?:Record<'TESTNET'|'LIVE',{configured:boolean;active:boolean;last_test_ok:boolean;api_key_masked?:string;last_error?:string|null;storage?:string;account?:{active_positions?:number}|null}>;vault?:{ready:boolean;reason?:string|null}}
type NotificationItem = {id:string;type:string;severity:'success'|'warning'|'error'|'critical'|'info';title:string;message:string;timestamp:string|null;read:boolean;target:string}
type NotificationPanelState = 'loading'|'empty'|'error'|'data'
const notificationUrgent = (item:NotificationItem) => item.severity === 'critical' || item.severity === 'error'
const notificationAgo = (timestamp:string|null) => {
  const time = timestamp ? Date.parse(timestamp) : NaN
  if (!Number.isFinite(time)) return '—'
  const minutes = Math.max(0,Math.floor((Date.now() - time) / 60000))
  if (minutes < 1) return 'şimdi'
  if (minutes < 60) return `${minutes} dk önce`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} sa önce`
  return `${Math.floor(hours / 24)} gün önce`
}
type NotificationFilter = 'all'|'important'|'unread'
// Sunucu önem derecesini çoğu kayıt için 'info' gönderiyor; başlık/mesajdaki anahtar kelimelerle önemli olanı öne alırız.
const notificationImportant = (item:NotificationItem) => notificationUrgent(item) || item.severity === 'warning'
  || /güvenlik|kilit|acil|hata|uyar[ıi]|kritik|durdur|reconcil|koruma|stop|bağlantı sorun|izin süresi/i.test(`${item.title} ${item.message}`)
type NotificationGroup = {key:string;items:NotificationItem[];important:boolean;unread:number}
const groupNotifications = (items:NotificationItem[]):NotificationGroup[] => {
  const map = new Map<string,NotificationGroup>()
  for (const item of items) {
    const key = `${item.title}|${item.message}`
    const group = map.get(key) ?? {key,items:[],important:false,unread:0}
    group.items.push(item)
    group.important = group.important || notificationImportant(item)
    if (!item.read) group.unread += 1
    map.set(key,group)
  }
  return [...map.values()]
}
const NOTIFICATION_CLEARED_KEY = 'kt_notifications_cleared'
type NotificationCleared = {at:number;ids:string[]}
const readNotificationCleared = ():NotificationCleared => {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIFICATION_CLEARED_KEY) || 'null')
    if (raw && typeof raw.at === 'number' && Array.isArray(raw.ids)) return {at:raw.at,ids:raw.ids.filter((id:unknown) => typeof id === 'string')}
  } catch {}
  return {at:0,ids:[]}
}
const notificationWasCleared = (item:NotificationItem,cleared:NotificationCleared) => cleared.ids.includes(item.id)
  || (cleared.at > 0 && item.timestamp !== null && Number.isFinite(Date.parse(item.timestamp)) && Date.parse(item.timestamp) <= cleared.at)
const notificationLevelLabels = {critical:'KRİTİK',error:'KRİTİK',warning:'UYARI',success:'BAŞARILI',info:'BİLGİ'}

// Sunucu bazı bildirimleri (ör. canlı işlem uyarıları) eksik alanla gönderebilir. Tek bir bozuk kayıt tüm listeyi
// "yüklenemedi" yapmasın: eksik alanlar güvenli varsayılanla tamamlanır, kimliği olmayan kayıt atlanır.
function normalizeNotification(value:unknown):NotificationItem|null {
  if (value === null || typeof value !== 'object') return null
  const raw = value as Record<string,unknown>
  if (typeof raw.id !== 'string' || !raw.id) return null
  const severities:NotificationItem['severity'][] = ['success','warning','error','critical','info']
  const severity = severities.find(level => level === raw.severity) ?? 'info'
  const message = typeof raw.message === 'string' ? raw.message : ''
  return {
    id:raw.id,
    type:typeof raw.type === 'string' ? raw.type : 'system',
    severity,
    title:typeof raw.title === 'string' && raw.title ? raw.title : (message || 'Bildirim'),
    message,
    timestamp:typeof raw.timestamp === 'string' ? raw.timestamp : null,
    read:raw.read === true,
    target:typeof raw.target === 'string' ? raw.target : '',
  }
}

function notificationItems(payload:unknown):NotificationItem[] {
  if (!payload || typeof payload !== 'object' || !('items' in payload) || !Array.isArray(payload.items)) {
    throw new Error('Bildirim yanıtı geçersiz.')
  }
  return payload.items.map(normalizeNotification).filter((item):item is NotificationItem => item !== null)
}
const ANALYSIS_TIMEOUT_MS = 30000

// Çok küçük fiyatlar (SHIB gibi) "0" görünmesin: anlamlı ilk 4 basamağa kadar ondalık gösterilir.
const formatPct = (value:number) => value.toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})
const format = (value:number) => {
  const abs = Math.abs(value)
  const digits = abs >= 10 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : abs > 0 ? Math.min(10, Math.ceil(-Math.log10(abs)) + 3) : 2
  return value.toLocaleString('tr-TR',{maximumFractionDigits:digits})
}

type PulseCoin = {symbol:string;stream:string;label:string}
type PulseQuote = {price:number;change:number}
type PulseQuoteNode = {button:HTMLButtonElement;price:HTMLSpanElement;change:HTMLElement;label:string;flashTimer:number|undefined;flashFrame:number|undefined}
type PulseQuoteNodesRef = {current:Map<string,Set<PulseQuoteNode>>}
type PulseQuoteCacheRef = {current:Record<string,PulseQuote>}
type TickerMessage = {data?:{s?:string;c?:string;P?:string}}
type TickerSnapshot = {symbol:string;lastPrice:string;priceChangePercent:string}

const MOBILE_PULSE_COINS:PulseCoin[] = [
  {symbol:'BTCUSDT',stream:'btcusdt',label:'BTC'}, {symbol:'ETHUSDT',stream:'ethusdt',label:'ETH'},
  {symbol:'BNBUSDT',stream:'bnbusdt',label:'BNB'}, {symbol:'SOLUSDT',stream:'solusdt',label:'SOL'},
  {symbol:'XRPUSDT',stream:'xrpusdt',label:'XRP'}, {symbol:'DOGEUSDT',stream:'dogeusdt',label:'DOGE'},
  {symbol:'ADAUSDT',stream:'adausdt',label:'ADA'}, {symbol:'AVAXUSDT',stream:'avaxusdt',label:'AVAX'},
  {symbol:'LINKUSDT',stream:'linkusdt',label:'LINK'}, {symbol:'TONUSDT',stream:'tonusdt',label:'TON'},
  {symbol:'DOTUSDT',stream:'dotusdt',label:'DOT'}, {symbol:'TRXUSDT',stream:'trxusdt',label:'TRX'},
  {symbol:'LTCUSDT',stream:'ltcusdt',label:'LTC'}, {symbol:'SHIBUSDT',stream:'shibusdt',label:'SHIB'},
  {symbol:'POLUSDT',stream:'polusdt',label:'POL'},
]
const TABLET_PULSE_SYMBOLS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT']
const QUIET_PULSE_SYMBOLS = ['TONUSDT','POLUSDT']
const PULSE_REST_RETRY_DELAYS_MS = [1000,2000,4000,8000]

const paintPulseQuote = (node:PulseQuoteNode,quote:PulseQuote,flashDirection?:'up'|'down') => {
  node.price.textContent = format(quote.price)
  node.change.textContent = `${quote.change >= 0 ? '▲ +' : '▼ '}${formatPct(quote.change)}%`
  node.change.classList.toggle('up',quote.change >= 0)
  node.change.classList.toggle('down',quote.change < 0)
  node.button.setAttribute('aria-label',`${node.label}/USDT, ${format(quote.price)}, ${quote.change >= 0 ? 'yükseliş' : 'düşüş'} ${formatPct(quote.change)}%`)
  if (!flashDirection) return
  if (node.flashFrame !== undefined) window.cancelAnimationFrame(node.flashFrame)
  if (node.flashTimer !== undefined) window.clearTimeout(node.flashTimer)
  const flashClass = `flash-${flashDirection}`
  node.price.classList.remove('flash-up','flash-down')
  node.flashFrame = window.requestAnimationFrame(() => {
    node.flashFrame = undefined
    node.price.classList.add(flashClass)
    node.flashTimer = window.setTimeout(() => {
      node.price.classList.remove('flash-up','flash-down')
      node.flashTimer = undefined
    },700)
  })
}

const paintPulseQuoteNodes = (registry:Map<string,Set<PulseQuoteNode>>,symbol:string,quote:PulseQuote,previous?:PulseQuote) => {
  const flashDirection = previous && previous.price !== quote.price ? quote.price > previous.price ? 'up' : 'down' : undefined
  registry.get(symbol)?.forEach(node => paintPulseQuote(node,quote,flashDirection))
}

const MarketPulseChip = memo(function MarketPulseChip({coin,onSelect,quoteNodesRef,quoteCacheRef,clone=false}:{coin:PulseCoin;onSelect:(symbol:string)=>void;quoteNodesRef:PulseQuoteNodesRef;quoteCacheRef:PulseQuoteCacheRef;clone?:boolean}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const priceRef = useRef<HTMLSpanElement>(null)
  const changeRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const button = buttonRef.current
    const price = priceRef.current
    const change = changeRef.current
    if (!button || !price || !change) return
    const node:PulseQuoteNode = {button,price,change,label:coin.label,flashTimer:undefined,flashFrame:undefined}
    const nodes = quoteNodesRef.current.get(coin.symbol) || new Set<PulseQuoteNode>()
    nodes.add(node)
    quoteNodesRef.current.set(coin.symbol,nodes)
    const quote = quoteCacheRef.current[coin.symbol]
    if (quote) paintPulseQuote(node,quote)
    return () => {
      if (node.flashFrame !== undefined) window.cancelAnimationFrame(node.flashFrame)
      if (node.flashTimer !== undefined) window.clearTimeout(node.flashTimer)
      nodes.delete(node)
      if (!nodes.size) quoteNodesRef.current.delete(coin.symbol)
    }
  },[coin.label,coin.symbol,quoteCacheRef,quoteNodesRef])

  return <button ref={buttonRef} type="button" className="marketPulseChip" title={`${coin.label}/USDT`} aria-label={`${coin.label}/USDT, fiyat bekleniyor`} aria-hidden={clone} tabIndex={clone ? -1 : 0} onClick={event => {event.preventDefault();onSelect(coin.symbol)}}>
    <b>{coin.label}</b><span className="marketPulsePrice" ref={priceRef}>—</span><em className="marketPulseChange" ref={changeRef}>—</em>
  </button>
})

const MobileMarketPulse = memo(function MobileMarketPulse({markets,onSelect}:{markets:Market[];onSelect:(symbol:string)=>void}) {
  const [isMobile,setIsMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  const [coinRepeatCount,setCoinRepeatCount] = useState(1)
  const quoteCacheRef = useRef<Record<string,PulseQuote>>({})
  const quoteNodesRef = useRef(new Map<string,Set<PulseQuoteNode>>())
  const liveQuotesRef = useRef(new Set<string>())
  const trackRef = useRef<HTMLDivElement>(null)
  const pendingQuotesRef = useRef<Record<string,PulseQuote>>({})
  const quoteFlushTimerRef = useRef<number|undefined>(undefined)
  const repeatedPulseCoins = useMemo(() => Array.from({length:coinRepeatCount},() => MOBILE_PULSE_COINS).flat(),[coinRepeatCount])

  useEffect(() => {
    const mobileQuery = window.matchMedia('(max-width: 700px)')
    const updateMedia = () => setIsMobile(mobileQuery.matches)
    mobileQuery.addEventListener('change',updateMedia)
    return () => mobileQuery.removeEventListener('change',updateMedia)
  },[])

  useEffect(() => {
    const track = trackRef.current
    const group = track?.querySelector<HTMLElement>('.marketPulseGroup')
    if (!track || !group) return
    track.dataset.marqueeReady = 'false'
    const setDurationFromWidth = () => {
      const width = group.getBoundingClientRect().width
      if (width <= 0 || !group.childElementCount) return
      const viewportWidth = Math.max(window.innerWidth,track.parentElement?.clientWidth ?? 0)
      const requiredRepeatCount = Math.max(coinRepeatCount,Math.ceil(coinRepeatCount * viewportWidth / width))
      if (requiredRepeatCount > coinRepeatCount) {
        setCoinRepeatCount(requiredRepeatCount)
        return
      }
      const duration = `${Math.round(width / 24 * 100) / 100}s`
      if (track.style.getPropertyValue('--pulse-marquee-duration') !== duration) track.style.setProperty('--pulse-marquee-duration',duration)
      track.dataset.marqueeReady = 'true'
    }
    const observer = new ResizeObserver(setDurationFromWidth)
    observer.observe(group)
    window.addEventListener('resize',setDurationFromWidth)
    setDurationFromWidth()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize',setDurationFromWidth)
    }
  },[coinRepeatCount,isMobile])

  const fallbackQuotes = useMemo(() => Object.fromEntries(MOBILE_PULSE_COINS.map(coin => {
    const market = markets.find(item => item.symbol.replace('/','').toUpperCase() === coin.symbol)
    return [coin.symbol,market ? {price:market.price,change:market.change} : null]
  })) as Record<string,PulseQuote|null>,[markets])

  useEffect(() => {
    Object.entries(fallbackQuotes).forEach(([symbol,quote]) => {
      if (!quote || liveQuotesRef.current.has(symbol)) return
      const previous = quoteCacheRef.current[symbol]
      if (previous?.price === quote.price && previous.change === quote.change) return
      quoteCacheRef.current[symbol] = quote
      paintPulseQuoteNodes(quoteNodesRef.current,symbol,quote,previous)
    })
  },[fallbackQuotes])

  useEffect(() => {
    let active = true
    let snapshotTimer = 0
    let fallbackRetryTimer = 0
    let fallbackRetryAttempts = 0
    let fallbackSequence = 0
    let fallbackSequenceStarted = false
    let snapshotInFlight = false
    const updateQuote = (symbol:string,price:number,change:number) => {
      if (!active || !Number.isFinite(price) || !Number.isFinite(change)) return
      const pending = pendingQuotesRef.current[symbol]
      if (pending?.price === price && pending.change === change) return
      pendingQuotesRef.current = {...pendingQuotesRef.current,[symbol]:{price,change}}
      if (quoteFlushTimerRef.current !== undefined) return
      quoteFlushTimerRef.current = window.setTimeout(() => {
        quoteFlushTimerRef.current = undefined
        const updates = pendingQuotesRef.current
        pendingQuotesRef.current = {}
        Object.entries(updates).forEach(([updatedSymbol,quote]) => {
          const previous = quoteCacheRef.current[updatedSymbol]
          if (previous?.price === quote.price && previous.change === quote.change) return
          quoteCacheRef.current[updatedSymbol] = quote
          liveQuotesRef.current.add(updatedSymbol)
          paintPulseQuoteNodes(quoteNodesRef.current,updatedSymbol,quote,previous)
        })
      },1000)
    }

    const refreshSnapshot = async (symbolsToRefresh:string[]) => {
      if (snapshotInFlight) return false
      snapshotInFlight = true
      try {
        const symbols = encodeURIComponent(JSON.stringify(symbolsToRefresh))
        const response = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${symbols}`,{cache:'no-store'})
        if (!response.ok) return false
        const snapshots = await response.json() as TickerSnapshot[]
        if (!active || !Array.isArray(snapshots)) return false
        snapshots.forEach(item => updateQuote(item.symbol,Number(item.lastPrice),Number(item.priceChangePercent)))
        return true
      } catch {
        return false
      } finally {
        snapshotInFlight = false
      }
    }

    const refreshQuietSymbols = () => refreshSnapshot(QUIET_PULSE_SYMBOLS)
    const attemptPulseFallback = async (sequence:number) => {
      const refreshed = await refreshSnapshot(MOBILE_PULSE_COINS.map(coin => coin.symbol))
      if (!active || sequence !== fallbackSequence || refreshed) return
      if (!active || fallbackRetryTimer || fallbackRetryAttempts >= PULSE_REST_RETRY_DELAYS_MS.length) return
      const delay = PULSE_REST_RETRY_DELAYS_MS[fallbackRetryAttempts]
      fallbackRetryAttempts += 1
      fallbackRetryTimer = window.setTimeout(() => {
        fallbackRetryTimer = 0
        void attemptPulseFallback(sequence)
      },delay)
    }

    const refreshPulseFallback = () => {
      if (!active || fallbackSequenceStarted) return
      fallbackSequenceStarted = true
      fallbackRetryAttempts = 0
      void attemptPulseFallback(++fallbackSequence)
    }

    // Ortak Spot soketi (market-stream.ts): kopma/yeniden bağlanma orada; burada yalnız veri ve REST yedeği.
    let streamStatus:StreamStatus|null = null
    const unsubscribePulse = spotStream.subscribe(MOBILE_PULSE_COINS.map(coin => `${coin.stream}@ticker`),(_name,payload) => {
      const ticker = payload as TickerMessage['data'] | undefined
      if (ticker?.s && ticker.c && ticker.P) updateQuote(ticker.s,Number(ticker.c),Number(ticker.P))
    },next => {
      if (!active || next === streamStatus) return
      streamStatus = next
      if (next === 'live') {
        fallbackSequence += 1
        fallbackSequenceStarted = false
        window.clearTimeout(fallbackRetryTimer)
        fallbackRetryTimer = 0
        fallbackRetryAttempts = 0
      } else if (next === 'offline') void refreshPulseFallback()
    })
    void refreshQuietSymbols()
    snapshotTimer = window.setInterval(() => void refreshQuietSymbols(),30000)
    return () => {
      active = false
      window.clearTimeout(fallbackRetryTimer)
      window.clearInterval(snapshotTimer)
      if (quoteFlushTimerRef.current !== undefined) window.clearTimeout(quoteFlushTimerRef.current)
      quoteFlushTimerRef.current = undefined
      pendingQuotesRef.current = {}
      unsubscribePulse()
    }
  },[])

  return <>
    {!isMobile && <div className="v26DashboardPulseItems desktopMarketPulseItems">
      {TABLET_PULSE_SYMBOLS.map(symbol => {
        const market = markets.find(item => item.symbol.replace('/','').toUpperCase() === symbol)
        const hasPrice = typeof market?.price === 'number' && Number.isFinite(market.price)
        const hasChange = typeof market?.change === 'number' && Number.isFinite(market.change)
        return <button type="button" key={symbol} onClick={() => onSelect(symbol)}><span><b>{symbol.replace('USDT','/USDT')}</b><small>{hasPrice ? `$${format(market.price)}` : '$—'}</small></span><em className={hasChange ? market.change >= 0 ? 'up' : 'down' : ''}>{hasChange ? `${market.change >= 0 ? '+' : ''}${formatPct(market.change)}%` : '—%'}</em></button>
      })}
    </div>}
    {!isMobile && <div className="marketPulseLine desktopMarketPulseLine">
      <i className="marketPulseLiveDot" role="img" aria-label="Canlı veri" />
      <div className="v26DashboardPulseItems marketPulseScroller">
        <div className="marketPulseTrack" data-marquee-ready="false" ref={trackRef}>
          {[false,true].map(clone => <div className="marketPulseGroup" key={clone ? 'desktop-clone' : 'desktop-primary'} aria-hidden={clone || undefined}>
            {repeatedPulseCoins.map((coin,index) => <MarketPulseChip key={`${coin.symbol}-${index}`} coin={coin} onSelect={onSelect} quoteNodesRef={quoteNodesRef} quoteCacheRef={quoteCacheRef} clone={clone}/>) }
          </div>)}
        </div>
      </div>
    </div>}

    {isMobile && <div className="marketPulseLine mobileMarketPulseLine" key="mobile-market-pulse">
      <i className="marketPulseLiveDot" role="img" aria-label="Canlı veri" />
      <div className="v26DashboardPulseItems marketPulseScroller">
        <div className="marketPulseTrack" key="mobile-market-pulse-track" data-marquee-ready="false" ref={trackRef}>
          {[false,true].map(clone => <div className="marketPulseGroup" key={clone ? 'clone' : 'primary'} aria-hidden={clone || undefined}>
            {repeatedPulseCoins.map((coin,index) => <MarketPulseChip key={`${coin.symbol}-${index}`} coin={coin} onSelect={onSelect} quoteNodesRef={quoteNodesRef} quoteCacheRef={quoteCacheRef} clone={clone}/>) }
          </div>)}
        </div>
      </div>
    </div>}
  </>
})

const gateInteraction = (target:View,eventName?:string) => ({
  role:'button' as const,
  tabIndex:0,
  style:{cursor:'pointer'},
  onClick:() => {window.dispatchEvent(new CustomEvent('protrebot-navigate',{detail:target}));if (eventName) window.setTimeout(() => window.dispatchEvent(new Event(eventName)),0)},
  onKeyDown:(event:KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      window.dispatchEvent(new CustomEvent('protrebot-navigate',{detail:target}))
      if (eventName) window.setTimeout(() => window.dispatchEvent(new Event(eventName)),0)
    }
  },
})

function TestnetMarketChart({symbol,interval,onAnalysis,onAnalysisProgress,showLevels=true,showEma=true,demoPresentation=false}:{symbol:string;interval:string;onAnalysis:(analysis:Analysis|null)=>void;onAnalysisProgress?:(progress:number)=>void;showLevels?:boolean;showEma?:boolean;demoPresentation?:boolean}) {
  const host = useRef<HTMLDivElement>(null)
  const [stream,setStream] = useState<'YÜKLENİYOR'|'CANLI'|'HATA'>('YÜKLENİYOR')
  const [updated,setUpdated] = useState('—')
  // Üst bileşen her çizildiğinde yeni bir işlev verse bile grafik baştan kurulmasın.
  const analysisCallback = useRef(onAnalysis)
  const progressCallback = useRef(onAnalysisProgress)
  analysisCallback.current = onAnalysis
  progressCallback.current = onAnalysisProgress

  useEffect(() => {
    const onAnalysis = (analysis:Analysis|null) => analysisCallback.current(analysis)
    const onAnalysisProgress = (progress:number) => progressCallback.current?.(progress)
    if (!host.current) return
    if (!symbol) {
      setStream('HATA')
      onAnalysis(null)
      return
    }
    let active = true
    let activeController:AbortController|null = null
    let priceLines:IPriceLine[] = []
    const chart = createChart(host.current,{
      autoSize:true,
      layout:{background:{type:ColorType.Solid,color:'#111310'},textColor:'#a49f91'},
      grid:{vertLines:{color:demoPresentation ? 'rgba(39,42,34,.22)' : '#272a22'},horzLines:{color:demoPresentation ? 'rgba(39,42,34,.22)' : '#272a22'}},
      rightPriceScale:{borderColor:'#3c4034'},timeScale:{borderColor:'#3c4034',timeVisible:true,secondsVisible:false},
      crosshair:{vertLine:{color:'#8b8a52'},horzLine:{color:'#8b8a52'}},
    })
    const candles = chart.addSeries(CandlestickSeries,{upColor:'#0caf62',downColor:'#ef594a',wickUpColor:'#0caf62',wickDownColor:'#ef594a',borderVisible:false})
    const volume = chart.addSeries(HistogramSeries,{priceFormat:{type:'volume'},priceScaleId:''})
    volume.priceScale().applyOptions({scaleMargins:{top:.82,bottom:0}})
    const ema20 = chart.addSeries(LineSeries,{color:'#16a560',lineWidth:2,priceLineVisible:false,lastValueVisible:false,title:''})
    const ema50 = chart.addSeries(LineSeries,{color:'#f3a712',lineWidth:2,priceLineVisible:false,lastValueVisible:false,title:''})
    const ema200 = chart.addSeries(LineSeries,{color:'#8063d9',lineWidth:2,priceLineVisible:false,lastValueVisible:false,title:''})

    const applyAnalysis = (analysis:Analysis) => {
      ema20.setData(showEma ? (analysis.series?.ema20 ?? []).map(point => ({time:point.time as never,value:point.value})) : [])
      ema50.setData(showEma ? (analysis.series?.ema50 ?? []).map(point => ({time:point.time as never,value:point.value})) : [])
      ema200.setData(showEma ? (analysis.series?.ema200 ?? []).map(point => ({time:point.time as never,value:point.value})) : [])
      priceLines.forEach(line => candles.removePriceLine(line))
      const line = (price:number,color:string,title:string,width:1|2|3=2,style=2) => Number.isFinite(price) ? candles.createPriceLine({price,color,lineWidth:width,lineStyle:style,axisLabelVisible:!demoPresentation || title === 'STOP' || title === 'DİRENÇ' || title.endsWith(' GİRİŞ'),title}) : null
      priceLines = showLevels && Number.isFinite(analysis.entry) && Number.isFinite(analysis.stop_loss) ? [
        line(analysis.entry,'#078b4c',`${analysis.direction} GİRİŞ`,3,0),
        line(analysis.stop_loss,'#ed4f42','STOP',3,0),
        line(analysis.tp1,'#28a657','TP1'),line(analysis.tp2,'#28a657','TP2'),line(analysis.tp3,'#28a657','TP3'),
        line(analysis.support,'#e96b5f','DESTEK',1,3),line(analysis.resistance,'#228d51','DİRENÇ',1,3),
      ].filter((item): item is IPriceLine => item !== null) : []
      onAnalysis(analysis)
    }

    const load = async () => {
      activeController?.abort()
      const controller = new AbortController()
      activeController = controller
      const timeout = window.setTimeout(() => controller.abort(),ANALYSIS_TIMEOUT_MS)
      onAnalysisProgress?.(5)
      try {
        const [candleResponse,analysisResponse] = await Promise.all([
          fetch(`${API_BASE}/klines/${symbol}?interval=${interval}&limit=500`,{signal:controller.signal}),
          fetch(`${API_BASE}/analysis/${symbol}?interval=${interval}`,{signal:controller.signal}),
        ])
        if (!candleResponse.ok || !analysisResponse.ok) throw new Error('Piyasa verisi alınamadı')
        const rows = await candleResponse.json() as Candle[]
        onAnalysisProgress?.(45)
        const analysis = await analysisResponse.json() as Analysis
        if (!active) return
        candles.setData(rows.map(row => ({time:row.time as never,open:row.open,high:row.high,low:row.low,close:row.close})))
        volume.setData(rows.map(row => ({time:row.time as never,value:row.volume,color:row.close >= row.open ? 'rgba(24,177,100,.32)' : 'rgba(239,89,74,.28)'})))
        onAnalysisProgress?.(85)
        applyAnalysis(analysis)
        onAnalysisProgress?.(100)
        chart.timeScale().fitContent()
        setStream('CANLI')
        setUpdated(new Date().toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}))
      } catch {
        if (active && activeController === controller) {setStream('HATA');onAnalysis(null);onAnalysisProgress?.(-1)}
      } finally {
        window.clearTimeout(timeout)
        if (activeController === controller) activeController = null
      }
    }
    void load()
    const timer = window.setInterval(() => void load(),15000)
    return () => {active=false;activeController?.abort();window.clearInterval(timer);chart.remove();onAnalysis(null)}
  },[symbol,interval,showLevels,showEma,demoPresentation])

  return <div className="v26ChartShell">
    <div className="v26ChartStatus"><span className={stream === 'CANLI' ? 'live' : stream === 'HATA' ? 'error' : ''}><i/>{stream}</span></div>
    {showEma && !demoPresentation && <div className="v26ChartLegend" aria-hidden="true"><span style={{color:'#16a560'}}>EMA20</span><span style={{color:'#f3a712'}}>EMA50</span><span style={{color:'#8063d9'}}>EMA200</span></div>}
    <div className="v26Chart" ref={host}/>
  </div>
}

// Telefon ana sayfası yalnız dar ekranda; CSS :has() yerine JS medya sorgusu (performans).
const PHONE_QUERY = '(max-width: 700px)'
// Ayarlar: telefonda bölümler tek satırlık, dokununca açılan listeye girer; büyük ekranda içerik olduğu gibi görünür.
function SettingsFold({enabled,icon,title,status,tone,children}:{enabled:boolean;icon:ReactNode;title:string;status?:string;tone?:'ok'|'warn';children:ReactNode}) {
  if (!enabled) return <>{children}</>
  return <details className="cwsFold"><summary><span className="cwsFoldIcon">{icon}</span><b>{title}</b>{status && <small data-tone={tone}>{status}</small>}</summary><div className="cwsFoldBody">{children}</div></details>
}

function usePhoneLayout() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(PHONE_QUERY)
    const update = () => setPhone(query.matches)
    update(); query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return phone
}

const INSTAGRAM_URL = 'https://www.instagram.com/kaistrade_/'
// Instagram kamera simgesi (lucide 1.x marka simgelerini içermez); yalnız resmi hesaba bağlantıda kullanılır.
const InstagramGlyph = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor"/></svg>

export default function TestnetFirstApp() {
  const phoneLayout = usePhoneLayout()
  const [masterAssistantHost,setMasterAssistantHost] = useState<HTMLDivElement|null>(null)
  // Telefonda Kais gözü üst menüden alt menünün 3. sırasına taşınır (Analist 'Menü' içine geçer).
  const [navAssistantHost,setNavAssistantHost] = useState<HTMLDivElement|null>(null)
  const [desktopHeader,setDesktopHeader] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)')
    const update = () => setDesktopHeader(media.matches)
    media.addEventListener('change',update)
    return () => media.removeEventListener('change',update)
  },[])
  const initialView = ():View => viewForPath(window.location.pathname)
  const [view,setView] = useState<View>(initialView)
  const [perfMode,setPerfMode] = useState<'live'|'demo'>('live')
  useEffect(() => {applyPageMetadataForPath(`/${view}`,window.location.pathname)},[view])
  // Master Trade kodu ilk girişte indiriliyordu; o sırada araya genel üst çubuk ve "Ana sayfa" butonu giriyordu.
  // Uygulama açılınca boşta kaldığı ilk anda önceden indirilir; geçiş anında bekleme olmaz.
  // Veri tasarrufu açıksa ya da bağlantı yavaşsa (2G/3G) önceden indirme yapılmaz; ekran yine de ilk açıldığında iner.
  useEffect(() => {
    const connection = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection
    if (connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '')) return
    const warm = () => { void import('./MasterTrade').catch(() => undefined) }
    const idle = (window as Window & {requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number}).requestIdleCallback
    if (idle) { const id = idle(warm, {timeout: 4000}); return () => (window as Window & {cancelIdleCallback?: (id: number) => void}).cancelIdleCallback?.(id) }
    const timer = window.setTimeout(warm, 1500)
    return () => window.clearTimeout(timer)
  }, [])
  const [masterTradeAccess,setMasterTradeAccess] = useState<'loading'|'granted'|'locked'|'unauthenticated'|'unavailable'>('loading')
  const [accessAttempt,setAccessAttempt] = useState(0)
  const [accessError,setAccessError] = useState('')
  const [markets,setMarkets] = useState<Market[]>([])
  const [marketsAt,setMarketsAt] = useState<number|null>(null)
  const [demoTab,setDemoTab] = useState<DemoMasterTab>('analiz')  // Demo, Master Trade gibi Analiz ekranıyla açılır
  const [demoConnected,setDemoConnected] = useState<boolean|null>(null)
  const [demoPositions,setDemoPositions] = useState<readonly unknown[]>([])
  const [symbol,setSymbol] = useState(() => readCoinParam() ?? 'BTCUSDT')
  useEffect(() => { stripCoinParam() }, [])
  const [marketQuery,setMarketQuery] = useState('')
  const [marketPickerOpen,setMarketPickerOpen] = useState(false)
  const [interval,setInterval] = useState('15m')
  useKaisScreenContext('demo-chart', `Demo grafiği: ${symbol} ${interval} · sekme: ${demoTab}`)
  const tradingDefaults = useTradingPreferences()
  const defaultsApplied = useRef(false)
  useEffect(() => {
    if (defaultsApplied.current || !tradingDefaults.preferences) return
    defaultsApplied.current = true
    if (!tradingDefaults.untouched()) return
    if (tradingDefaults.preferences.symbols?.[0]) setSymbol(tradingDefaults.preferences.symbols[0])
    if (tradingDefaults.preferences.timeframe) setInterval(tradingDefaults.preferences.timeframe)
  }, [tradingDefaults.preferences, tradingDefaults.untouched])
  const [analysis,setAnalysis] = useState<Analysis|null>(null)
  const [analysisProgress,setAnalysisProgress] = useState(0)
  const [health,setHealth] = useState<Health|null>(null)
  const [loading,setLoading] = useState(false)
  const [marketError,setMarketError] = useState('')
  const marketRefreshController = useRef<AbortController|null>(null)
  const [connectionState,setConnectionState] = useState<'checking'|'offline'|'online'>('checking')
  const [showConnectionNotice,setShowConnectionNotice] = useState(true)
  const [credentials,setCredentials] = useState({demoApiKey:'',demoSecretKey:'',liveApiKey:'',liveSecretKey:''})
  const [demoSaveState,setDemoSaveState] = useState<'idle'|'saving'|'saved'|'error'>('idle')
  const [demoVerifyState,setDemoVerifyState] = useState<'idle'|'verifying'|'verified'|'error'>('idle')
  const [demoVerification,setDemoVerification] = useState({kind:'info',message:''})
  const [connectionStatus,setConnectionStatus] = useState<ConnectionStatus|null>(null)
  const [notifications,setNotifications] = useState<NotificationItem[]>([])
  const [notificationState,setNotificationState] = useState<NotificationPanelState>('loading')
  const [notificationError,setNotificationError] = useState('')
  const [notificationErrorCode,setNotificationErrorCode] = useState('')
  const [notificationReadError,setNotificationReadError] = useState('')
  const [notificationReadBusy,setNotificationReadBusy] = useState(false)
  const [notificationsOpen,setNotificationsOpen] = useState(false)
  const [notificationFilter,setNotificationFilter] = useState<NotificationFilter>('all')
  const [notificationClearArmed,setNotificationClearArmed] = useState(false)
  useEffect(() => {if (!notificationClearArmed) return; const timer = window.setTimeout(() => setNotificationClearArmed(false),4000); return () => window.clearTimeout(timer)},[notificationClearArmed])
  useEffect(() => {if (!notificationsOpen) setNotificationClearArmed(false)},[notificationsOpen])
  const [mobileMenuOpen,setMobileMenuOpen] = useState(false)
  const [headerHidden,setHeaderHidden] = useState(false)
  const [complianceOpen,setComplianceOpen] = useState(false)
  const [complianceTab,setComplianceTab] = useState<'risk'|'privacy'|'terms'|'support'>('risk')
  const notificationRef = useRef<HTMLDivElement>(null)
  const notificationItemsRef = useRef<NotificationItem[]>([])
  const notificationController = useRef<AbortController|null>(null)
  const notificationReadInFlight = useRef(false)
  const notificationLoaded = useRef(false)
  const marketPickerRef = useRef<HTMLDivElement>(null)
  const headerScrollYRef = useRef(0)
  const unreadNotifications = notifications.filter(item => !item.read).length
  const selectedMarket = markets.find(market => market.symbol === symbol)
  const reactionArea = useRef<HTMLElement>(null)
  useKaisWorkspaceReaction(view, reactionArea, view !== 'master-trade' || !desktopHeader || Boolean(masterAssistantHost))
  useKaisErrorReaction(demoVerification)

  const updateConnectionState = (nextState:'checking'|'offline'|'online') => {
    setConnectionState(nextState)
  }

  // Global "server connected" banner auto-hide: this effect's dependency array
  // ([connectionState]) only re-runs on an actual PENDING->CONNECTED (or
  // reverse) transition, never on same-state refetches (e.g. the 60s poll in
  // refresh()) or unrelated re-renders, so the 3s timer is scheduled exactly
  // once per transition. The cleanup clears it on the next transition or
  // unmount, which also makes React StrictMode's dev double-invoke safe (no
  // duplicate/leaked timeouts).
  useEffect(() => {
    if (connectionState !== 'online') {
      setShowConnectionNotice(true)
      return
    }
    const timer = window.setTimeout(() => setShowConnectionNotice(false), 3000)
    return () => window.clearTimeout(timer)
  },[connectionState])

  const navigate = useCallback((target:View) => {
    setMobileMenuOpen(false)
    if (target === 'testnet' as View) target = 'dashboard'
    setView(target)
    const nextPath = VIEW_PATHS[target] ?? '/'
    if (window.location.pathname !== nextPath) window.history.pushState({},'', nextPath)
  },[])

  const memberAccess = useMemberAccess()
  // Abonesi olmayan canlı bağlantı için abonelik sayfasına, abone olan Master Trade > Bağlantı sekmesine gider.
  const connectLiveApi = () => {
    if (!memberAccess.ready) return
    if (!memberAccess.premium) { navigate('billing'); window.scrollTo(0,0); return }
    navigate('master-trade')
    window.history.replaceState({}, '', '/master-trade?tab=baglanti')
    window.dispatchEvent(new PopStateEvent('popstate'))
    window.scrollTo(0,0)
  }

  const selectPulseSymbol = useCallback((nextSymbol:string) => {
    setSymbol(nextSymbol)
    navigate('trading')
    window.scrollTo(0,0)
  },[navigate])

  useEffect(() => {
    const onNavigate = (event:Event) => navigate((event as CustomEvent<View>).detail)
    const onHistory = () => setView(() => initialView())
    window.addEventListener('protrebot-navigate',onNavigate)
    window.addEventListener('popstate',onHistory)
    return () => { window.removeEventListener('protrebot-navigate',onNavigate);window.removeEventListener('popstate',onHistory) }
  },[])

  useEffect(() => {
    if (view !== 'master-trade') return
    const token = userSessionToken()
    if (!token) {
      window.location.assign('/login')
      return
    }
    let active = true
    const controller = new AbortController()
    setMasterTradeAccess('loading')
    setAccessError('')
    const headers = new Headers({Authorization: `Bearer ${token}`})
    withRequestDeadline(async signal => {
        const response = await fetch(`${API_BASE}/v22/profile`, {headers,signal})
        if ([401,403].includes(response.status)) return false
        if (!response.ok) throw new Error('Sunucu erişim bilgisini doğrulayamadı.')
        const payload = await response.json() as { access?: {canAccessMasterTrade?: boolean} }
        if (typeof payload.access?.canAccessMasterTrade !== 'boolean') throw new Error('Sunucu geçerli erişim bilgisi döndürmedi.')
        return payload.access.canAccessMasterTrade
      },{signal:controller.signal})
      .then(granted => {
        if (active) setMasterTradeAccess(granted ? 'granted' : 'locked')
      })
      .catch(error => {
        if (active) {
          setMasterTradeAccess('unavailable')
          setAccessError(error instanceof Error ? error.message : 'Sunucu yanıtı doğrulanamadı.')
        }
      })
    return () => { active = false; controller.abort() }
  }, [view,accessAttempt])

  const refresh = async () => {
    if (marketRefreshController.current) return
    const controller = new AbortController()
    marketRefreshController.current = controller
    setLoading(true)
    try {
      const [marketResult,healthResult] = await Promise.allSettled([
        fetchPublicMarketData(`${API_BASE}/markets?limit=100`,{signal:controller.signal}),
        fetchWithTimeout(`${API_BASE}/health`,{signal:controller.signal}),
      ])
      if (controller.signal.aborted) return
      const marketUnavailable = marketResult.status !== 'fulfilled' || !marketResult.value.ok
      const healthUnavailable = healthResult.status !== 'fulfilled' || !healthResult.value.ok
      updateConnectionState(marketUnavailable && healthUnavailable ? 'offline' : 'online')
      try {
        if (marketResult.status === 'rejected') throw marketResult.reason
        if (!marketResult.value.ok) throw await marketDataResponseError(marketResult.value,'markets')
        setMarkets(parseRequiredMarketQuotes(await marketResult.value.json()))
        setMarketsAt(Date.now())
        setMarketError('')
      } catch (error) {
        if (!controller.signal.aborted) setMarketError(error instanceof Error ? error.message : 'Piyasa veri isteği başarısız.')
      }
      if (healthResult.status === 'fulfilled' && healthResult.value.ok) {
        try { setHealth(await healthResult.value.json() as Health) }
        catch (error) { console.warn('Health response parsing failed:',error instanceof Error ? error.name : 'InvalidResponse') }
      }
    } finally {
      if (marketRefreshController.current === controller) {
        marketRefreshController.current = null
        setLoading(false)
      }
    }
  }

  const refreshConnectionStatus = async () => {
    try {
      const headers = new Headers(); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      const response = await fetch(`${API_BASE}/exchange-connections/status`,{headers})
      if (response.ok) setConnectionStatus(await response.json() as ConnectionStatus)
    } catch {}
  }

  const refreshNotifications = async () => {
    if (notificationController.current || notificationReadInFlight.current) return
    const controller = new AbortController()
    notificationController.current = controller
    setNotificationState('loading')
    try {
      const headers = new Headers(); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      let items: ReturnType<typeof notificationItems> | null = null
      let failCode = ''
      for (let attempt = 0; attempt < 3 && !items; attempt++) {
        try {
          const response = await fetch(`${API_BASE}/v21/notifications?limit=100`,{headers,signal:controller.signal})
          if (response.ok) {
            try { items = notificationItems(await response.json()) } catch (error) { if (controller.signal.aborted) throw error; failCode = 'yanıt' }
            break
          }
          failCode = String(response.status)
          if (response.status < 500 && response.status !== 429) break
        } catch (error) {
          if (controller.signal.aborted) throw error
          failCode = 'ağ'
        }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 900 * (attempt + 1)))
        if (controller.signal.aborted) return
      }
      if (!items) { setNotificationErrorCode(failCode); throw new Error('Bildirimler yüklenemedi.') }
      if (controller.signal.aborted) return
      const cleared = readNotificationCleared()
      items = items.filter(item => !notificationWasCleared(item,cleared))
      notificationItemsRef.current = items
      setNotifications(items)
      notificationLoaded.current = true
      setNotificationError(''); setNotificationErrorCode('')
      setNotificationState(items.length ? 'data' : 'empty')
    } catch {
      if (controller.signal.aborted) return
      setNotificationError(notificationLoaded.current
        ? 'Bildirimler güncellenemedi; önceki liste gösteriliyor.'
        : 'Bildirimler yüklenemedi. Yeniden deneyin.')
      setNotificationState('error')
    } finally {
      if (notificationController.current === controller) notificationController.current = null
    }
  }

  // Sunucunun gönderdiği gerçek sebep ekranda gösterilir; anahtarlar mesajdan gizlenir.
  const demoFailure = (status: number, payload: unknown, keys: string[]) => {
    const detail = (payload as {detail?: unknown} | null)?.detail
    const object = detail && typeof detail === 'object' ? detail as {message?: unknown; detail?: unknown} : null
    const reason = typeof detail === 'string' ? detail : String(object?.message ?? object?.detail ?? 'Sunucu sebep bildirmedi.')
    return new Error(connectionHttpMessage(status, reason, keys))
  }

  const saveDemoCredentials = async () => {
    const apiKey = credentials.demoApiKey.trim()
    const secretKey = credentials.demoSecretKey.trim()
    if (!apiKey || !secretKey) {
      setDemoSaveState('error')
      setDemoVerification({kind:'error',message:'Demo API Key ve Secret Key gerekli.'})
      return
    }
    setDemoSaveState('saving')
    setDemoVerification({kind:'info',message:'Kaydediliyor… Demo anahtarları güvenli kasaya kaydediliyor.'})
    try {
      const headers = new Headers({'Content-Type':'application/json'}); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      const saveResponse = await fetch(`${API_BASE}/exchange-connections/save`,{
        method:'POST',headers,
        body:JSON.stringify(buildDemoSavePayload(apiKey, secretKey)),
      })
      const savePayload = await saveResponse.json().catch(() => null)
      if (!saveResponse.ok) throw demoFailure(saveResponse.status, savePayload, [apiKey, secretKey])
      setCredentials(current => ({...current,demoApiKey:'',demoSecretKey:''}))
      setDemoSaveState('saved')
      setDemoVerification({kind:'ok',message:'Bağlantı bilgileri kaydedildi · Doğrulamaya hazır.'})
      await refreshConnectionStatus()
    } catch (error) {
      setDemoSaveState('error')
      setDemoVerification({kind:'error',message:connectionFailureMessage(error, [apiKey, secretKey])})
    }
  }

  const verifyDemoConnection = async () => {
    setDemoVerifyState('verifying')
    setDemoVerification({kind:'info',message:'Doğrulanıyor… Kayıtlı Demo bağlantı bilgileri kullanılıyor.'})
    try {
      const headers = new Headers({'Content-Type':'application/json'}); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      const testResponse = await fetch(`${API_BASE}/exchange-connections/test`,{method:'POST',headers,body:JSON.stringify({mode:'TESTNET'})})
      const testPayload = await testResponse.json().catch(() => null)
      if (!testResponse.ok) throw demoFailure(testResponse.status, testPayload, [])
      const activateResponse = await fetch(`${API_BASE}/exchange-connections/activate`,{method:'POST',headers,body:JSON.stringify({mode:'TESTNET',confirmation:'TESTNET BAĞLANTIYI AÇ'})})
      const activatePayload = await activateResponse.json().catch(() => null)
      if (!activateResponse.ok) throw demoFailure(activateResponse.status, activatePayload, [])
      setDemoVerifyState('verified')
      setDemoVerification({kind:'ok',message:'DEMO BAĞLANDI · Bağlantı doğrulandı. İşlem kanalı: DEMO.'})
      await refreshConnectionStatus()
      await refresh()
    } catch (error) {
      setDemoVerifyState('error')
      setDemoVerification({kind:'error',message:connectionFailureMessage(error, [])})
      await refreshConnectionStatus()
    }
  }

  useEffect(() => {
    void refresh()
    void refreshConnectionStatus()
    void refreshNotifications()
    const timer = window.setInterval(() => void refresh(),60000)
    const notificationTimer = window.setInterval(() => void refreshNotifications(),10000)
    const openExchangeSettings = () => navigate('setup')
    window.addEventListener('protrebot-open-exchange-settings', openExchangeSettings)
    return () => {
      marketRefreshController.current?.abort()
      marketRefreshController.current = null
      notificationController.current?.abort()
      notificationController.current = null
      window.clearInterval(timer)
      window.clearInterval(notificationTimer)
      window.removeEventListener('protrebot-open-exchange-settings',openExchangeSettings)
    }
  },[])

  const notificationTarget = (target:string):{view:View;selector:string} => {
    const targets:Record<string,{view:View;selector:string}> = {
    'system-health': {view:'dashboard',selector:'#dashboard-title'},
    'execution-status': {view:'trading',selector:'.v26MarketBar'},
    'demo-trading': {view:'trading',selector:'.binanceDemoDeck'},
    'risk-management': {view:'risk',selector:'.binanceDemoDeck'},
    'trade-history': {view:'performance',selector:'.v21PerformanceCenter'},
    subscription: {view:'billing',selector:'.subscriptionPage'},
    settings: {view:'setup',selector:'.connectionCenter'},
    support: {view:'support',selector:'#support-card'},
    }
    return targets[target] || {view:'trading',selector:'.v26MarketBar'}
  }

  const markNotificationsRead = async (path:string,ids:string[]):Promise<boolean> => {
    if (notificationReadInFlight.current) return false
    notificationReadInFlight.current = true
    notificationController.current?.abort()
    notificationController.current = null
    setNotificationReadBusy(true)
    setNotificationReadError('')
    const previous = new Map(notificationItemsRef.current.filter(item => ids.includes(item.id)).map(item => [item.id,item.read]))
    const optimistic = notificationItemsRef.current.map(item => previous.has(item.id) ? {...item,read:true} : item)
    notificationItemsRef.current = optimistic
    setNotifications(optimistic)
    setNotificationState(notificationError ? 'error' : optimistic.length ? 'data' : 'empty')
    try {
      const headers = new Headers(); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      const response = await fetch(`${API_BASE}/v21/notifications/${path}`,{method:'POST',headers})
      if (!response.ok) throw new Error('Okundu bilgisi kaydedilemedi.')
      notificationItems(await response.json())
      return true
    } catch {
      const restored = notificationItemsRef.current.map(item => {
        const read = previous.get(item.id)
        return read === undefined ? item : {...item,read}
      })
      notificationItemsRef.current = restored
      setNotifications(restored)
      setNotificationReadError('Okundu bilgisi kaydedilemedi; değişiklik geri alındı.')
      return false
    } finally {
      notificationReadInFlight.current = false
      setNotificationReadBusy(false)
    }
  }

  const openNotification = async (item:NotificationItem) => {
    if (notificationReadInFlight.current) return
    setNotificationsOpen(false)
    const saved = await markNotificationsRead(`${encodeURIComponent(item.id)}/read`,[item.id])
    if (/^\/admin\?section=binance-payments&payment=[a-f0-9]{32}$/.test(item.target)) {
      window.location.assign(item.target)
      return
    }
    const destination = notificationTarget(item.target === '/billing' ? 'subscription' : item.target)
    navigate(destination.view)
    if (!saved) setNotificationsOpen(true)
    window.setTimeout(() => {
      const target = document.querySelector(destination.selector)
      if (!target) return
      target.scrollIntoView({behavior:'smooth',block:'start'})
      target.classList.add('notificationTargetHighlight')
      window.setTimeout(() => target.classList.remove('notificationTargetHighlight'),1600)
    },120)
  }

  // Aynı bildirimden çok sayıda varsa (ör. 96 tarama bildirimi) hepsini 8'erli gruplarla okundu yapar.
  const markGroupRead = async (ids:string[]):Promise<boolean> => {
    if (notificationReadInFlight.current || !ids.length) return false
    notificationReadInFlight.current = true
    setNotificationReadBusy(true)
    setNotificationReadError('')
    const idSet = new Set(ids)
    const apply = (read:boolean) => { const next = notificationItemsRef.current.map(item => idSet.has(item.id) ? {...item,read} : item); notificationItemsRef.current = next; setNotifications(next) }
    apply(true)
    try {
      const headers = new Headers(); const token = userSessionToken(); if (token) headers.set('Authorization',`Bearer ${token}`)
      for (let index = 0; index < ids.length; index += 8) {
        const results = await Promise.all(ids.slice(index,index + 8).map(id => fetch(`${API_BASE}/v21/notifications/${encodeURIComponent(id)}/read`,{method:'POST',headers})))
        if (results.some(result => !result.ok)) throw new Error('Okundu bilgisi kaydedilemedi.')
      }
      return true
    } catch {
      apply(false)
      setNotificationReadError('Okundu bilgisi kaydedilemedi.')
      return false
    } finally {
      notificationReadInFlight.current = false
      setNotificationReadBusy(false)
    }
  }

  const openNotificationGroup = async (items:NotificationItem[]) => {
    const unreadOthers = items.slice(1).filter(item => !item.read).map(item => item.id)
    if (unreadOthers.length) await markGroupRead(unreadOthers)
    await openNotification(items[0])
  }

  const markAllNotificationsRead = async () => {
    await markNotificationsRead('read-all',notificationItemsRef.current.map(item => item.id))
  }
  // Sunucuda silme yok: temizlenenler okundu yapılır ve bu cihazda gizlenir (yeni gelenler görünmeye devam eder).
  const clearNotifications = async () => {
    const current = notificationItemsRef.current
    if (!current.length) return
    const latest = Math.max(0,...current.map(item => Date.parse(item.timestamp ?? '') || 0))
    try { localStorage.setItem(NOTIFICATION_CLEARED_KEY,JSON.stringify({at:latest,ids:current.map(item => item.id).slice(-500)})) } catch {}
    if (current.some(item => !item.read)) await markAllNotificationsRead()
    notificationItemsRef.current = []
    setNotifications([])
    setNotificationFilter('all')
    setNotificationState('empty')
  }

  useEffect(() => {
    if (!notificationsOpen) return
    const closeOnOutsideClick = (event:MouseEvent) => {
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) setNotificationsOpen(false)
    }
    const closeOnEscape = (event:globalThis.KeyboardEvent) => {if (event.key === 'Escape') setNotificationsOpen(false)}
    document.addEventListener('mousedown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {document.removeEventListener('mousedown', closeOnOutsideClick);document.removeEventListener('keydown', closeOnEscape)}
  },[notificationsOpen])

  useEffect(() => {
    if (!marketPickerOpen) return
    const closeOnOutsideClick = (event:MouseEvent) => {
      if (marketPickerRef.current && !marketPickerRef.current.contains(event.target as Node)) setMarketPickerOpen(false)
    }
    const closeOnEscape = (event:globalThis.KeyboardEvent) => {if (event.key === 'Escape') setMarketPickerOpen(false)}
    document.addEventListener('mousedown',closeOnOutsideClick)
    document.addEventListener('keydown',closeOnEscape)
    return () => {document.removeEventListener('mousedown',closeOnOutsideClick);document.removeEventListener('keydown',closeOnEscape)}
  },[marketPickerOpen])

  useEffect(() => {
    if (view !== 'setup') setComplianceOpen(false)
    if (view !== 'trading') setMarketPickerOpen(false)
  },[view])

  useEffect(() => {
    window.scrollTo(0,0)
    setHeaderHidden(false)
    headerScrollYRef.current = 0
  },[view])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const closeOnEscape = (event:globalThis.KeyboardEvent) => {if (event.key === 'Escape') setMobileMenuOpen(false)}
    document.addEventListener('keydown',closeOnEscape)
    return () => document.removeEventListener('keydown',closeOnEscape)
  },[mobileMenuOpen])

  // Global header visibility: one scroll listener for every route, ref-tracked
  // (no per-render recreation), direction-only (no delta/position threshold -
  // even a 1px move must flip it) and state is only touched when the computed
  // visibility actually differs from the current one, so a held/jittery scroll
  // never triggers redundant renders or re-starts the hide/show transition.
  useEffect(() => {
    watchUserScroll()
    let ticking = false
    const isInteractionActive = () => {
      if (mobileMenuOpen || notificationsOpen || marketPickerOpen || complianceOpen) return true
      const active = document.activeElement as HTMLElement | null
      return !!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)
    }
    const updateScrollState = () => {
      const currentY = window.scrollY
      const previousY = headerScrollYRef.current
      headerScrollYRef.current = currentY
      ticking = false
      if (currentY <= 0 || isInteractionActive()) { setHeaderHidden(hidden => hidden ? false : hidden); return }
      if (Math.abs(currentY - previousY) < 6) { headerScrollYRef.current = previousY; return }
      if (!userIsScrolling()) return  // sayfa kendi kayarsa (içerik güncellenince) üst menü oynamasın
      const scrollingDown = currentY > previousY
      if (userScrollDirection() !== (scrollingDown ? 'down' : 'up')) return  // parmak o yönde kaymıyorsa (dokunma, içerik güncellemesi) menü oynamasın
      setHeaderHidden(hidden => hidden === scrollingDown ? hidden : scrollingDown)
    }
    const onScroll = () => {
      if (!ticking) {ticking=true;window.requestAnimationFrame(updateScrollState)}
    }
    window.addEventListener('scroll',onScroll,{passive:true})
    return () => window.removeEventListener('scroll',onScroll)
  },[mobileMenuOpen,notificationsOpen,marketPickerOpen,complianceOpen])

  return <main ref={reactionArea} className={`v26App ${view === 'dashboard' ? 'homeRoute' : 'workspaceRoute'} ${view === 'master-trade' ? 'masterTradeRoute' : view === 'trading' ? 'masterTradeRoute demoMasterRoute' : ''}${connectionState === 'offline' ? ' backendOffline' : ''}${view === 'dashboard' && phoneLayout ? ' mobileHomeRoute' : ''}`} data-demo-tab={view === 'trading' ? demoTab : undefined}>
    <AppReadyPrompt/>
    <SiteTour/>
    {tradingDefaults.error && <p className="v26MarketError" role="alert">İşlem tercihleri uygulanamadı: {tradingDefaults.error}</p>}
    {showConnectionNotice && <section className={`v26OfflineNotice ${connectionState}`} role="status" aria-live="polite" data-i18n-skip><i/><b>{connectionState === 'offline' ? (currentLang() === 'tr' ? 'Bağlantı yok' : 'No connection') : connectionState === 'checking' ? (currentLang() === 'tr' ? 'Bağlanıyor…' : 'Connecting…') : (currentLang() === 'tr' ? 'Bağlandı' : 'Connected')}</b>{connectionState === 'offline' && <button type="button" onClick={() => void refresh()} disabled={loading}>{currentLang() === 'tr' ? 'Yeniden dene' : 'Retry'}</button>}</section>}
    <header className={`v26Header v26HomeHeader${headerHidden ? ' v26HeaderHidden' : ''}`} data-build-commit={BUILD_COMMIT}>
      <div className="v26Brand" role="button" tabIndex={0} aria-label="Ana sayfaya dön" onClick={() => navigate('dashboard')} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); navigate('dashboard') } }}><span className="v26BrandLogo"><img src="/kaistrade-logo.png" alt="KaisTrade"/></span></div>
      <div className="v26HomeHeaderStatus" aria-label="Sistem durumu"><i className={connectionState === 'online' && health?.status === 'ok' ? 'ok' : connectionState === 'offline' ? 'error' : 'pending'}/>{connectionState === 'offline' ? 'BAĞLANTI BEKLENİYOR' : connectionState === 'checking' ? 'KONTROL EDİLİYOR' : 'ÇEVRİMİÇİ'}</div>
      <div className="v26HeaderActions">
        <AssistantChat pageContext={view} onNavigate={navigate} launcherTarget={phoneLayout ? navAssistantHost : (view === 'master-trade' || view === 'trading') && desktopHeader ? masterAssistantHost : undefined}/>
        <button className="v26Refresh" aria-label="Piyasa verisini yenile" title="Piyasa verisini yenile" onClick={refresh} disabled={loading}><RefreshCw className={loading ? 'spin' : ''}/></button>
        <div className="v26Notifications" ref={notificationRef}>
          <button className={`v26NotificationButton${unreadNotifications ? ' hasUnread' : ''}`} type="button" aria-label={`Bildirimler${unreadNotifications ? `, ${unreadNotifications} okunmamış` : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(open => !open)}><Bell/>{unreadNotifications > 0 && <span className="v26NotificationBadge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>
          {notificationsOpen && <section className="v26NotificationPanel" role="dialog" aria-label="Bildirimler" data-state={notificationState} aria-busy={notificationState === 'loading' || notificationReadBusy}>
            <header><div><small>DURUM MERKEZİ</small><h2>Bildirimler</h2></div><div><span>{unreadNotifications}</span><button type="button" aria-label="Bildirimleri yenile" title="Bildirimleri yenile" disabled={notificationState === 'loading' || notificationReadBusy} onClick={() => void refreshNotifications()}><RefreshCw/></button>{unreadNotifications > 0 && <button type="button" disabled={notificationReadBusy} onClick={() => void markAllNotificationsRead()}>TÜMÜ OKUNDU</button>}{notifications.length > 0 && <button type="button" className={`v26NotificationClear${notificationClearArmed ? ' armed' : ''}`} aria-label="Bildirimleri temizle" disabled={notificationReadBusy} onClick={() => {if (notificationClearArmed) {setNotificationClearArmed(false);void clearNotifications()} else setNotificationClearArmed(true)}}><Trash2/>{notificationClearArmed ? 'Silinsin mi?' : 'Temizle'}</button>}</div></header>
            {notifications.length > 0 && (() => {
              const groups = groupNotifications(notifications)
              const importantCount = groups.filter(group => group.important).length
              const unread = notifications.filter(item => !item.read).length
              const filters:Array<[NotificationFilter,string,number]> = [['all','Hepsi',groups.length],['important','Önemli',importantCount],['unread','Okunmamış',groups.filter(group => group.unread > 0).length]]
              return <div className="v26NotificationTools"><p className="v26NotificationSummary"><span>{`${notifications.length} bildirim`}</span>{importantCount ? <b>{`${importantCount} önemli`}</b> : <span>önemli olan yok</span>}<span>{`${unread} okunmamış`}</span>{groups.length < notifications.length && <span>{`${groups.length} grupta`}</span>}</p><div className="v26NotificationFilters" role="group" aria-label="Bildirim filtresi">{filters.map(([value,label,count]) => <button type="button" key={value} aria-pressed={notificationFilter === value} onClick={() => setNotificationFilter(value)}>{value === 'important' && <Star/>}{label}<em>{count}</em></button>)}</div></div>
            })()}
            {notificationState === 'loading' && <div className="v26NotificationSkeleton" aria-hidden="true"><i/><i/></div>}
            {notificationState === 'loading' && <div className="v26NotificationEmpty" role="status"><RefreshCw className="spin"/><b>{notificationLoaded.current ? 'Bildirimler güncelleniyor…' : 'Bildirimler yükleniyor…'}</b></div>}
            {notificationState === 'error' && <div className="v26NotificationStatus" role="alert"><b>{notificationError}</b><button type="button" onClick={() => void refreshNotifications()}>YENİDEN DENE</button>{notificationErrorCode && <small>Hata kodu: {notificationErrorCode}</small>}</div>}
            {notificationReadError && <div className="v26NotificationStatus" role="alert"><b>{notificationReadError}</b></div>}
            {notifications.length ? <div className="v26NotificationList">{(() => {
              const groups = groupNotifications(notifications).filter(group => notificationFilter === 'important' ? group.important : notificationFilter === 'unread' ? group.unread > 0 : true)
              if (!groups.length) return <p className="v26NotificationNone">Bu filtrede bildirim yok.</p>
              const ordered = [...groups.filter(group => group.important),...groups.filter(group => !group.important)]
              const mixed = ordered.some(group => group.important) && ordered.some(group => !group.important)
              return ordered.map((group,index) => {
                const item = group.items[0]
                const count = group.items.length
                return <Fragment key={group.key}>
                  {mixed && index === 0 && <div className="v26NotificationGroup">ÖNEMLİ</div>}
                  {mixed && !group.important && ordered[index - 1]?.important === true && <div className="v26NotificationGroup">DİĞER</div>}
                  <button type="button" disabled={notificationReadBusy} className={`v26NotificationItem ${item.severity}${group.unread === 0 ? ' isRead' : ''}${group.important ? ' important' : ''}`} onClick={() => void openNotificationGroup(group.items)}><i>{item.severity === 'success' ? <BarChart3/> : <Bell/>}</i><span><b>{item.title}{count > 1 && <em className="v26NotificationCount">{`x${count}`}</em>}</b>{item.severity === 'critical' && <strong className="v26NotificationCritical">KRİTİK</strong>}{item.severity !== 'critical' && <strong className="v26NotificationSeverity">{notificationLevelLabels[item.severity]}</strong>}<p>{item.message}</p><small>{item.timestamp ? new Date(item.timestamp).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '—'}</small>{group.important && <em className="v26NotificationAct">Aç →</em>}</span><time className="v26NotificationAgo">{notificationAgo(item.timestamp)}</time><ChevronRight className="v26NotificationChev"/></button>
                </Fragment>
              })
            })()}</div> : notificationState === 'empty' && <div className="v26NotificationEmpty"><Bell/><b>Hepsi temiz</b><p>Yeni bir şey olunca burada görünecek.</p></div>}
          <footer className="v26NotificationFoot"><button type="button" onClick={() => {setNotificationsOpen(false);navigate('setup')}}><Settings/>Bildirim ayarları →</button></footer>
          </section>}
        </div>
        <div className="v26HeaderProfileSlot" />
      </div>
    </header>
    {view !== 'billing' && <FoundingResume onBilling={() => navigate('billing')}/>}
    {view !== 'dashboard' && <BackButton onClick={() => navigate('dashboard')}/>}

    {view !== 'dashboard' && view !== 'trading' && view !== 'analyst' && view !== 'performance' && <section className="v26ModeBar">
      <div><small>WORKSPACE</small><h1>{view === 'risk' ? 'Risk Kasası' : view === 'scanner' ? 'Scanner' : view === 'performance' ? 'Performance' : view === 'ops' ? 'Bulut Operasyon ve Kanıt Merkezi' : view === 'support' ? 'Destek' : view === 'pricing' ? 'Plans & Pricing' : view === 'billing' ? 'Billing & Subscription' : view === 'master-trade' ? 'Master Trade' : 'Ayarlar ve Bağlantılar'}</h1><p>{view === 'risk' ? 'Risk limiti, pozisyon boyutu ve koruma ayarları.' : view === 'scanner' ? 'Piyasadaki uygun adayları ve sinyalleri tara.' : view === 'performance' ? 'İşlem sonuçlarını, PnL ve risk ölçümlerini incele.' : view === 'ops' ? 'Otonom taramanın son kararı, pozisyonlar ve yeniden başlatmaya dayanıklı PostgreSQL kanıt defteri.' : view === 'support' ? 'Sıkça sorulan sorular, hazır cevaplar ve destek ekibine mesaj.' : view === 'pricing' || view === 'billing' ? 'Planını seç, ödemeni yap, erişimini takip et.' : 'Anahtar değerleri tarayıcıya veya GitHub’a yazılmaz; yalnızca sunucu tarafındaki şifreli kasa veya güvenli geçiş değişkenlerinde tutulur.'}</p></div>
    </section>}

    {view === 'dashboard' && phoneLayout && <MobileHome onNavigate={target => { navigate(target); if (target === 'master-trade') window.history.replaceState({}, '', '/master-trade?tab=canli') }}/>}
    {view === 'dashboard' && !phoneLayout && <section className="v26Dashboard" aria-labelledby="dashboard-title">
      <header className="v26DashboardHero"><div><h1 id="dashboard-title"><span className="dashboardTitlePlain">İşlem</span>{' '}<span className="dashboardTitleGradient">Terminali</span></h1><p>Bir çalışma alanı seçin.</p></div><Greeting/></header>
      <MarketCalendarStrip onOpen={() => navigate('analyst')}/>
      <section className="v26DashboardWorkspaces" aria-label="Çalışma alanları">
        <div className="v26DashboardChoices">
          <button type="button" onClick={() => navigate('trading')}><Activity/><span><b>DEMO İŞLEM</b><small>Demo işlem açın ve yönetin</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('master-trade')}><ShieldCheck/><span><b>MASTER TRADE</b><small>Profesyonel işlem alanı</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('analyst')}><AnalystIcon/><span><b>ANALİST</b><small>Piyasa zekâsı ve sinyaller</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('performance')}><BarChart3/><span><b>PERFORMANS</b><small>Kâr, kazanma oranı ve düşüş</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('support')}><SupportIcon/><span><b>DESTEK</b><small>Sorular, cevaplar, mesaj</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('ops')}><Cloud/><span><b>OPERASYON</b><small>Sistem operasyonları</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('setup')}><CloudCog/><span><b>AYARLAR</b><small>Hesap ve güvenlik</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('billing')}><Sparkles/><span><b>ABONELİK</b><small>Planlar ve abonelik</small></span><em>→</em></button>
          <button type="button" onClick={() => navigate('risk')}><ShieldCheck/><span><b>RİSK</b><small>Pozisyon ve risk kontrolü</small></span><em>→</em></button>
        </div>
      </section>
      <section className="v26DashboardPulse" aria-labelledby="market-pulse-title">
          <header><div><h2 id="market-pulse-title">Piyasa Nabzı</h2><p>{markets.length ? 'Canlı piyasa özeti' : 'Piyasa verisi bekleniyor'}</p></div><small>{markets.length ? 'CANLI VERİ' : 'VERİ BEKLENİYOR'}</small></header>
        <MobileMarketPulse markets={markets} onSelect={selectPulseSymbol}/>
      </section>
    </section>}
    {view === 'dashboard' && !phoneLayout && <footer className="v26Footer"><span><i className={health?.status === 'ok' ? 'ok' : health ? 'error' : 'pending'}/>{health?.status === 'ok' ? 'API bağlı' : health ? 'API bağlantısı kesildi' : 'API kontrol ediliyor'}</span><span><i className={health?.status === 'ok' ? 'ok' : health ? 'error' : 'pending'}/>{health?.status === 'ok' ? 'Sistem çevrimiçi' : health ? 'Sistem çevrimdışı' : 'Sistem kontrol ediliyor'}</span><span><i className="ok"/>Demo ve canlı işlem</span></footer>}

    {view === 'trading' && <>
      {demoTab !== 'analiz' && !phoneLayout && <DemoTopBar tab={demoTab} onTab={setDemoTab} connected={demoConnected} assistantSlotRef={setMasterAssistantHost}/>}
      <DemoMasterShell topBar={demoTab !== 'analiz' && !phoneLayout} tab={demoTab} onTab={setDemoTab} connected={demoConnected} assistantSlotRef={demoTab === 'analiz' || !phoneLayout ? undefined : setMasterAssistantHost} lastUpdate={marketsAt ? new Date(marketsAt).toLocaleTimeString('tr-TR') : '--'} dataHealth={marketError ? 'HATA' : marketsAt ? 'CANLI' : 'BEKLENİYOR'}/>
      {demoTab === 'analiz' && <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Analiz hazırlanıyor…</div>}><MasterTrade embedDemo demoPositions={demoPositions} demoConnected={demoConnected} onDemoTab={setDemoTab} assistantSlotRef={setMasterAssistantHost}/></Suspense>}
      <section className="v26MarketBar">
        <div className="v26MarketTitle"><Activity/><span><small>SEÇİLİ TESTNET PAZARI</small><b>{symbol.replace('USDT','/USDT')}</b></span><strong className={analysis?.direction === 'SHORT' ? 'short' : analysis?.direction === 'LONG' ? 'long' : ''}>{analysis?.direction || (analysisProgress < 0 ? 'ANALİZ HATASI' : 'HESAPLANIYOR')} <em>{analysis ? `%${analysis.confidence}` : analysisProgress < 0 ? 'TEKRAR DENEYİN' : analysisProgress > 0 ? `%${analysisProgress}` : 'BAŞLATILIYOR'}</em></strong></div>
        <div className="v26MarketPicker" ref={marketPickerRef}>
          <button type="button" className="v26MarketTrigger" aria-expanded={marketPickerOpen} onClick={() => setMarketPickerOpen(open => !open)}><span><small>MARKET</small><b>{selectedMarket?.display || symbol.replace('USDT','/USDT')}</b></span><em>▼</em></button>
          {marketPickerOpen && <div className="v26MarketPopover" role="dialog" aria-label="Testnet market selector">
            <input autoFocus aria-label="Testnet market search" placeholder="Sembol ara" value={marketQuery} onChange={event => setMarketQuery(event.target.value)} />
            <div className="v26MarketOptions">{markets.filter(market => `${market.display} ${market.symbol}`.toUpperCase().includes(marketQuery.trim().toUpperCase())).map(market => <button type="button" key={market.symbol} className={market.symbol === symbol ? 'active' : ''} onClick={() => {setSymbol(market.symbol);setMarketPickerOpen(false);setMarketQuery('')}}><b>{market.display}</b><span>{format(market.price)}</span><em className={market.change >= 0 ? 'up' : 'down'}>{market.change >= 0 ? '+' : ''}{market.change.toFixed(2)}%</em></button>)}</div>
          </div>}
        </div>
        <div className="v26Intervals">{Array.from(new Set(['1m','5m','15m','1h','4h',interval])).map(item => <button key={item} className={interval === item ? 'active' : ''} onClick={() => setInterval(item)}>{item}</button>)}</div>
        {marketError && <div className="v26MarketError" role="alert"><span>Market verisi yüklenemedi. {marketError}</span><button className="action-button" type="button" aria-label="Market verisini yeniden dene" title="Market verisini yeniden dene" onClick={() => void refresh()} disabled={loading}>{loading ? <RefreshCw className="spin"/> : 'TEKRAR DENE'}</button></div>}
      </section>
      <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Testnet merkezi hazırlanıyor…</div>}>
        <BinanceDemo active symbol={symbol} markets={markets} onSymbolChange={setSymbol} analysis={analysis} workspace="trade" masterTab={demoTab} onConnectedChange={setDemoConnected} onMasterTab={setDemoTab} onPositionsChange={setDemoPositions} chart={<TestnetMarketChart symbol={symbol} interval={interval} onAnalysis={setAnalysis} onAnalysisProgress={setAnalysisProgress} demoPresentation/>}/>
      </Suspense>
    </>}

    {view === 'risk' && <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Risk Kasası hazırlanıyor…</div>}><BinanceDemo active symbol={symbol} markets={markets} onSymbolChange={setSymbol} analysis={analysis} workspace="risk" onOpenMaster={() => navigate('master-trade')} onOpenDemo={() => navigate('trading')}/></Suspense>}

    {view === 'scanner' && <ScannerCenter
      active markets={markets} symbol={symbol} onSymbolChange={setSymbol} analysis={analysis}
      interval={interval} onIntervalChange={setInterval}
      chart={<TestnetMarketChart symbol={symbol} interval={interval} onAnalysis={setAnalysis} showLevels={false}/>} />}

    {view === 'performance' && <>
      <div className="perfSwitch" role="tablist"><button type="button" role="tab" aria-selected={perfMode === 'live'} className={perfMode === 'live' ? 'on' : ''} onClick={() => setPerfMode('live')}>Canlı işlemler</button><button type="button" role="tab" aria-selected={perfMode === 'demo'} className={perfMode === 'demo' ? 'on' : ''} onClick={() => setPerfMode('demo')}>Demo işlemler</button></div>
      <LivePerformance key={perfMode} active mode={perfMode}/>
    </>}

    {view === 'analyst' && <CoinAnalysisCenter interval={interval} onIntervalChange={setInterval} onOpenTrade={selectPulseSymbol} chart={(selectedSymbol,selectedInterval,showLevels,showEma) => <TestnetMarketChart symbol={selectedSymbol} interval={selectedInterval} showLevels={showLevels} showEma={showEma} onAnalysis={() => undefined}/>}/>}

    {view === 'master-trade' && (
      masterTradeAccess === 'loading' ? <div className="v26Loading"><RefreshCw className="spin"/>Master Trade erişim kontrol ediliyor…</div> :
      masterTradeAccess === 'unavailable' ? <section className="v26MarketError" role="alert"><span>Erişim doğrulanamadı. {accessError}</span><button type="button" onClick={() => setAccessAttempt(attempt => attempt + 1)}>Erişimi yeniden kontrol et</button></section> :
      masterTradeAccess === 'locked' ? <section className="premiumGatePanel" style={{margin:'1.5rem auto',maxWidth:'900px',padding:'2rem',background:'rgba(15,23,42,0.9)',border:'1px solid rgba(148,163,184,0.26)',borderRadius:'18px',boxShadow:'0 18px 45px rgba(15,23,42,0.35)'}}>
        <div style={{display:'grid',gap:'0.75rem',justifyItems:'flex-start'}}>
          <span style={{display:'inline-flex',alignItems:'center',gap:'0.5rem',padding:'0.35rem 0.8rem',borderRadius:'999px',border:'1px solid rgba(251,191,36,0.4)',background:'rgba(251,191,36,0.08)',color:'#fcd34d',fontWeight:700,fontSize:'0.72rem',letterSpacing:'0.12em'}}>PREMIUM</span>
          <h3 style={{margin:0,fontSize:'2rem',lineHeight:1.1}}>MASTER TRADE</h3>
          <p style={{margin:0,maxWidth:'620px',color:'#cbd5e1',fontSize:'1rem'}}>Professional trading workspace</p>
          <p style={{margin:0,maxWidth:'620px',color:'#cbd5e1'}}>Premium members only.</p>
          <button type="button" onClick={() => navigate('billing')} style={{marginTop:'0.5rem',padding:'0.9rem 1.4rem',border:'1px solid rgba(59,130,246,0.35)',background:'linear-gradient(135deg, rgba(59,130,246,0.14), rgba(14,165,233,0.22))',color:'#eff6ff',borderRadius:'12px',fontWeight:700,letterSpacing:'0.06em',cursor:'pointer'}}>UPGRADE TO PREMIUM</button>
        </div>
      </section> :
      <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Master Trade hazırlanıyor…</div>}>
        <MasterTrade onBack={() => navigate('testnet')} assistantSlotRef={setMasterAssistantHost} />
      </Suspense>
    )}

    {(view === 'pricing' || view === 'billing') && <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Subscription workspace hazırlanıyor…</div>}><SubscriptionCenter mode={view} onNavigate={target => navigate(target as View)}/></Suspense>}

    {view === 'support' && <SupportCenter/>}

    {view === 'ops' && <Suspense fallback={<div className="v26Loading"><RefreshCw className="spin"/>Bulut operasyon merkezi hazırlanıyor…</div>}><CloudOpsCenter/></Suspense>}

    {view === 'setup' && <section id="connection-ws" className="cws">
      <header className="cwsHead">
        <p>Binance API anahtarlarını güvenle bağla. Anahtarların şifreli kasada saklanır ve ekranda hiç gösterilmez.</p>
        <button type="button" className="cwsRefresh" onClick={() => void refreshConnectionStatus()} aria-label="Bağlantı durumunu yenile"><RefreshCw/></button>
      </header>
      {phoneLayout && <div className="cwsEmbed cwsHeroLive"><LiveConnectionCard/></div>}
      <div className="cwsChips">
        <span><i className={connectionStatus?.connections?.TESTNET?.configured ? 'ok' : 'pending'}/>Demo anahtarı: {connectionStatus?.connections?.TESTNET?.configured ? 'kayıtlı' : 'kayıtlı değil'}</span>
        <span><i className={connectionStatus?.connections?.TESTNET?.active ? 'ok' : 'pending'}/>Demo bağlantısı: {connectionStatus?.connections?.TESTNET?.active ? 'bağlı' : 'bağlı değil'}</span>
        <span><i className="locked"/>Canlı işlem: kilitli</span>
      </div>
      <div className="cwsGrid">
        <article className="cwsCard cwsLive">
          <span className="cwsTag live">Gerçek para</span>
          <h3><LockKeyhole/>Canlı Binance Futures</h3>
          <p>Gerçek parayla işlem için canlı API anahtarını bağla. Bağlantı, Master Trade içindeki Bağlantı sekmesinden yapılır; güvenlik kapılarından geçmeden işlem açılmaz.</p>
          <button type="button" className="cwsPrimary" onClick={connectLiveApi}><KeyRound/>Canlı API anahtarı bağla</button>
          <small>{memberAccess.premium ? 'Seni Master Trade içindeki Bağlantı sekmesine götürür.' : 'Canlı işlem aboneliğe dahildir. Aboneliğin yoksa seni abonelik sayfasına götürür.'}</small>
        </article>
        <SettingsFold enabled={phoneLayout} icon={<TestTube2/>} title="Demo hesap" status={connectionStatus?.connections?.TESTNET?.active ? 'Bağlı' : connectionStatus?.connections?.TESTNET?.configured ? 'Kayıtlı' : 'Bağlı değil'} tone={connectionStatus?.connections?.TESTNET?.active ? 'ok' : 'warn'}>
        <article className="cwsCard cwsDemo">
          <span className="cwsTag demo">Demo / Testnet</span>
          <h3><TestTube2/>Binance Futures Demo</h3>
          <p>Gerçek para kullanılmaz. Önce burada dene; anahtarlar şifreli sunucu kasasına kaydedilir.</p>
          <div className="cwsSteps"><span><b>1</b>Anahtarları gir</span><span><b>2</b>Kaydet</span><span><b>3</b>Doğrula</span></div>
          <div className="cwsForm">
            <label><span>Demo API anahtarı</span><input data-private="true" type="text" value={credentials.demoApiKey} onChange={event => setCredentials(current => ({...current,demoApiKey:event.target.value}))} autoComplete="off" spellCheck={false} placeholder="Demo API anahtarını yapıştır"/></label>
            <label><span>Demo gizli anahtar</span><input data-private="true" type="password" value={credentials.demoSecretKey} onChange={event => setCredentials(current => ({...current,demoSecretKey:event.target.value}))} autoComplete="new-password" spellCheck={false} placeholder="Demo gizli anahtarı yapıştır"/></label>
          </div>
          {connectionStatus?.connections?.TESTNET?.configured && <div className="cwsSaved"><span><small>Kayıtlı anahtar</small><b>{connectionStatus.connections.TESTNET.api_key_masked || '••••••••'}</b></span><strong><i className={connectionStatus.connections.TESTNET.active ? 'ok' : 'pending'}/>{connectionStatus.connections.TESTNET.active ? 'Hazır' : 'Doğrulama gerekli'}</strong></div>}
          <div className="cwsActions">
            <button type="button" className="cwsPrimary" onClick={() => void saveDemoCredentials()} disabled={demoSaveState === 'saving' || demoVerifyState === 'verifying' || !credentials.demoApiKey.trim() || !credentials.demoSecretKey.trim()}><Save/>{demoSaveState === 'saving' ? 'Kaydediliyor…' : 'Güvenle kaydet'}</button>
            <button type="button" className="cwsGhost" onClick={() => void verifyDemoConnection()} disabled={demoSaveState === 'saving' || demoVerifyState === 'verifying' || !connectionStatus?.connections?.TESTNET?.configured}><ShieldCheck/>{demoVerifyState === 'verifying' ? 'Doğrulanıyor…' : 'Demo bağlantısını doğrula'}</button>
          </div>
          {demoVerification.message && <div className={`cwsFeedback ${demoVerification.kind}`}><i/>{demoVerification.message}</div>}
        </article>
        </SettingsFold>
      </div>
      {!phoneLayout && <div className="cwsEmbed"><LiveConnectionCard/></div>}
      <SettingsFold enabled={phoneLayout} icon={<Bell/>} title="Bildirimler"><div className="cwsEmbed"><NotificationSettings/></div></SettingsFold>
      <SettingsFold enabled={phoneLayout} icon={<LockKeyhole/>} title="Açık oturumlar"><div className="cwsEmbed"><ActiveSessionsCard/></div></SettingsFold>
      <SettingsFold enabled={phoneLayout} icon={<ShieldCheck/>} title="Güvenlik" status="6 / 6" tone="ok">
      <article className="cwsCard cwsSafe">
        <h3><ShieldCheck/>Güvenlik</h3>
        <div>{['Anahtarlar sunucuda şifreli saklanır','Anahtarlar ekranda hiç gösterilmez','Canlı işlem varsayılan olarak kilitlidir','Demo ve canlı anahtarlar ayrı tutulur','Emirler güvenlik kapılarından geçmeden açılmaz','Açılışta otomatik canlı emir verilmez'].map(item => <span key={item}><CheckCircle2/>{item}</span>)}</div>
      </article>
      </SettingsFold>
    </section>}

    <nav className="v26MobileBottomNav" aria-label="Mobil ana navigasyon">
      <button className={view === 'dashboard' ? 'active' : ''} type="button" onClick={() => navigate('dashboard')}><Home/><span>Ana sayfa</span></button>
      {phoneLayout
        ? <button className={view === 'analyst' ? 'active' : ''} type="button" onClick={() => navigate('analyst')}><AnalystIcon/><span>Analist</span></button>
        : <button className={view === 'trading' ? 'active' : ''} type="button" onClick={() => navigate('trading')}><Activity/><span>Demo İşlem</span></button>}
      {phoneLayout ? <div className="v26NavAssistantHost" ref={setNavAssistantHost}><span className="v26NavAssistantLabel">Asistan</span></div> : <button className={view === 'analyst' ? 'active' : ''} type="button" onClick={() => navigate('analyst')}><AnalystIcon/><span>Analist</span></button>}
      {phoneLayout
        ? <button className={view === 'performance' ? 'active' : ''} type="button" onClick={() => navigate('performance')}><BarChart3/><span>Performans</span></button>
        : <button className={view === 'master-trade' ? 'active' : ''} type="button" onClick={() => navigate('master-trade')}><ShieldCheck/><span>Master</span></button>}
      <button className={mobileMenuOpen ? 'active' : ''} type="button" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(open => !open)}><Menu/><span>Menü</span></button>
    </nav>
    {mobileMenuOpen && <div className="v26MobileMenuBackdrop" role="presentation" onClick={event => {if (event.target === event.currentTarget) setMobileMenuOpen(false)}}>
      <section className="v26MobileMenuSheet" role="dialog" aria-modal="true" aria-label="Çalışma alanları">
        <header><div><h2>Çalışma alanları</h2><p className="v26MobileMenuSub">Platformun tüm araçlarına hızlı erişim</p></div><button type="button" aria-label="Menüyü kapat" onClick={() => setMobileMenuOpen(false)}><X/></button></header>
        <a className="v26MobileMenuInsta" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" aria-label="KAISTRADE Instagram hesabını aç: @kaistrade_" onClick={() => setMobileMenuOpen(false)}>
          <span className="v26MobileMenuInstaIcon" aria-hidden="true"><InstagramGlyph/></span>
          <span className="v26MobileMenuInstaText"><b>KAISTRADE <em>dünyasını</em> keşfet.</b></span>
          <span className="v26MobileMenuInstaGo" aria-hidden="true"><ChevronRight/></span>
        </a>
        <div className="v26MobileMenuChoices">
          {!phoneLayout && <button type="button" onClick={() => navigate('performance')}><BarChart3/><span><b>Performans</b><small>Kâr ve kazanma oranı</small></span></button>}
          <button type="button" onClick={() => navigate('support')}><SupportIcon/><span><b>Destek</b><small>Sorular ve mesaj</small></span></button>
          <button type="button" onClick={() => navigate('ops')}><Cloud/><span><b>Operasyon</b><small>Sistem merkezi</small></span></button>
          <button type="button" onClick={() => navigate('setup')}><CloudCog/><span><b>Bağlantılar</b><small>API ve kasa</small></span></button>
          <button type="button" onClick={() => navigate('billing')}><Sparkles/><span><b>Abonelik</b><small>Plan ve faturalama</small></span></button>
          <button type="button" onClick={() => navigate('risk')}><ShieldCheck/><span><b>Risk</b><small>Pozisyon kontrolleri</small></span></button>
        </div>
      </section>
    </div>}
    {view === 'setup' && <footer className="cwsFoot">
      <span>Önce demo, sonra gerçek para. Tüm güvenlik kapıları geçilmeden canlı emir açılmaz.</span>
      <div>
        <button type="button" onClick={() => { setComplianceTab('risk'); setComplianceOpen(true) }}>Risk uyarısı</button>
        <button type="button" onClick={() => { setComplianceTab('privacy'); setComplianceOpen(true) }}>Gizlilik</button>
        <button type="button" onClick={() => { setComplianceTab('terms'); setComplianceOpen(true) }}>Şartlar</button>
        <button type="button" onClick={() => { setComplianceTab('support'); setComplianceOpen(true) }}>Destek</button>
      </div>
    </footer>}
    {complianceOpen && <div className="v26ComplianceBackdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setComplianceOpen(false) }} style={{position:'fixed',inset:0,background:'rgba(2,6,23,0.76)',display:'grid',placeItems:'center',padding:'1rem',zIndex:1000}}>
      <aside className="v26ComplianceModal" role="dialog" aria-modal="true" aria-label="Trust and compliance" style={{width:'min(760px, 100%)',maxHeight:'80vh',overflowY:'auto',background:'#0f172a',border:'1px solid rgba(148,163,184,0.3)',borderRadius:'20px',padding:'1.25rem',boxShadow:'0 30px 80px rgba(2,6,23,0.6)'}} onClick={event => event.stopPropagation()}>
        <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'1rem',marginBottom:'1rem'}}>
          <div>
            <small style={{letterSpacing:'0.12em',color:'#94a3b8'}}>TRUST CENTER</small>
            <h3 style={{margin:'0.25rem 0 0',fontSize:'1.5rem'}}>Risk, privacy and support</h3>
          </div>
          <button type="button" onClick={() => setComplianceOpen(false)} style={{padding:'0.5rem 0.8rem',borderRadius:'10px',border:'1px solid rgba(148,163,184,0.3)',background:'transparent',color:'#e2e8f0',cursor:'pointer'}}>Close</button>
        </header>
        <nav style={{display:'flex',gap:'0.5rem',flexWrap:'wrap',marginBottom:'1rem'}}>
          {(['risk','privacy','terms','support'] as const).map(tab => <button key={tab} type="button" onClick={() => setComplianceTab(tab)} style={{padding:'0.55rem 0.8rem',borderRadius:'999px',border: complianceTab === tab ? '1px solid rgba(96,165,250,0.7)' : '1px solid rgba(148,163,184,0.2)',background: complianceTab === tab ? 'rgba(59,130,246,0.12)' : 'transparent',color: complianceTab === tab ? '#dbeafe' : '#cbd5e1',fontWeight:700,textTransform:'capitalize',cursor:'pointer'}}>{tab}</button>)}
        </nav>
        {complianceTab !== 'support' && <ComplianceContent policy={complianceTab}/>}
        {complianceTab === 'support' && <div style={{display:'grid',gap:'0.8rem',color:'#e2e8f0',lineHeight:1.6}}>
          <p>Support channels should be used for access issues, credentials, billing questions, onboarding, and operational troubleshooting.</p>
          <p>Use the in-app support workflow or your authorized operational contact channel. No public placeholder support email is used on the customer-facing surface.</p>
          <p>Response time: operational requests are reviewed as soon as possible; live trading access issues are handled in priority order with safety review first.</p>
        </div>}
      </aside>
    </div>}
  </main>
}
