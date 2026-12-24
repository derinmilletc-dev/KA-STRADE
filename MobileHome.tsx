import HomeCalendar from './HomeCalendar'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Eye, EyeOff } from 'lucide-react'
import { API_BASE } from './api'
import { useMemberAccess } from './premium-access'
import { currentLang } from './i18n'
import { accountNetPnl } from './net-pnl'
import {useCoinbaseVisible} from './frontend/src/useCoinbaseVisible'
import {netOpenPnl} from './frontend/src/coinbase-position'
import {readNetBalance, todayText} from './frontend/src/coinbase-net-balance'
import {readExchange, writeExchange, COINBASE_FROZEN, notifyCoinbaseSoon} from './frontend/src/exchange-pref'
import type {Exchange} from './frontend/src/CoinbaseExchangeSwitch'
import './mobile-home.css'
import './home-simple.css'
import {homeTips} from './home-tips'
import {homeCache} from './home-cache'

// Telefon ana sayfası (<=700px). Tek ekran, kaydırma yok: selam, canlı/demo bakiye, abonelik durumu,
// piyasa ve öne çıkan fırsat. Sayfalar arası geçiş alttaki menüden yapılır.

type Target = 'setup' | 'billing' | 'analyst' | 'trading' | 'master-trade' | 'performance'
type Account = {wallet_balance?: number | null; available_balance?: number | null; unrealized_pnl?: number | null; positions?: unknown[]; net?: boolean; today?: string | null}
type CbPnlRow = {product_id?: unknown; unrealized_pnl?: unknown}
type Trade = {created_at?: string; realized_pnl?: number; verified_realized?: boolean}
type LiveStatus = {connected?: boolean; credentials?: {configured?: boolean}; account?: Account; journal?: Trade[]; auto?: {enabled?: boolean}; live_auto_trade?: boolean}
type DemoSummary = {journal?: Trade[]; auto?: {enabled?: boolean}}
type Real = {up: number; down: number; btc: number | null}
type DemoAccount = Account & {configured?: boolean}
type Subscription = {status?: string; plan?: string; current_period_end?: string | null; trial_end?: string | null; cancel_at_period_end?: boolean; master_trade_access?: boolean}
type Breadth = {scanned: number; long: number; short: number; updated_at: number | null; scanning: boolean; progress: number; progress_total: number; interval_minutes: number}

// Metinler bileşende iki dilli tutulur: tarihli cümleler sözlük çevirisiyle doğru kurulamaz.
const COPY = {
  tr: {greet: (h: number) => h < 5 ? 'İyi geceler' : h < 12 ? 'Günaydın' : h < 18 ? 'İyi günler' : 'İyi akşamlar', home: 'Ana sayfa',
    liveTitle: 'Toplam bakiye · Binance Futures', coinbaseTitle: 'Bakiye · Coinbase (vadeli + spot)', exchange: 'Borsa', demoTitle: 'Demo hesap bakiyesi', account: 'Hesap', live: 'Canlı', demo: 'Demo',
    unrealized: 'Gerçekleşmemiş', open: (n: number) => `${n} açık işlem`, liveOff: 'Canlı hesap bağlı değil', demoOff: 'Demo hesap bağlı değil',
    total: 'Toplam bakiye', show: 'Bakiyeyi göster', hide: 'Bakiyeyi gizle', openLabel: 'Açık işlem', available: 'Kullanılabilir', openPnl: 'Açık K/Z', netPnl: 'Net K/Z',
    connect: 'Bağla', portfolio: 'Portföyüm', setupSub: 'Bakiyeni ve işlemlerini takip et.', aiTag: 'AI FIRSATI', setupTitle: 'Hesabını bağla', setupText: 'Binance hesabını ya da demo hesabını bağla; bakiyen ve işlemlerin burada görünsün.', setupLive: 'Binance bağla', setupDemo: 'Demo hesap', notConnectedLink: 'Bağla', selectedOff: 'Bu hesap henüz bağlı değil.', demoAcc: 'Demo hesap', liveAcc: 'Canlı hesap', notConnected: 'Bağlı değil',
    trial: 'Deneme', trialEnds: (d: string) => `${d} tarihinde sona erer`, trialOn: 'Deneme süresi devam ediyor',
    master: 'Master Mode', renews: (d: string) => `${d} tarihinde yenilenir`, ends: (d: string) => `${d} tarihinde sona erer`, active: 'Aktif',
    free: 'Ücretsiz plan', freeDetail: 'AI sinyalleri ve piyasa analizi', upgrade: 'Yükselt', days: (n: number) => `${n}g`,
    market: 'Piyasa', direction: 'Genel yön', up: 'Yükseliş', down: 'Düşüş', flat: 'Dengeli', waiting: 'Piyasa verisi bekleniyor…',
    featured: 'Öne çıkan fırsat', scanning: 'Tarama yapılıyor…', change24: '24s', locale: 'tr-TR',
    subscriptionLabel: 'Abonelik', daysLeft: (n: number) => `${n} gün kaldı`, mood: 'Piyasa durumu', noDirection: 'Belirgin yön yok', share: (p: number, side: string) => `%${p} ${side}`, pctText: (p: number) => `%${p}`,
    moodNote: (all: number, l: number, sh: number) => `Taranan ${all} coin: ${l} long, ${sh} short sinyali`,
    updated: (at: string, every: number) => `Son güncelleme ${at} · ${every} dakikada bir yenilenir`, progress: (d: number, n: number) => `${n} coinden ${d} tanesi tarandı`, tip: 'Sana öneri',
    activity: 'Son 24 saat', closed: 'Kapanan', won: 'Kazanan', result: 'Net sonuç', winRate: 'Kazanma oranı', none: 'Yok', membership: 'Üyelik', move: (u: number, d: number) => `24 saat: ${u} yükselen · ${d} düşen`, auto: 'Otomatik işlem', autoOn: 'Açık', autoOff: 'Kapalı',
    signals: 'Sinyal dağılımı', signalsSub: '15 dk’lık grafik', wait: 'Bekle', realTitle: 'Gerçek hareket · 24 saat', real: (u: number, d: number) => `${u} coin yükseldi, ${d} coin düştü`,
    stamp: (n: number, at: string) => `${n} coin${at ? ` · güncelleme ${at}` : ''}`, masterDetail: 'Master üyeliğin açık',
    goLive: 'Canlı işlem', goLiveSub: (n: number | null) => n === null ? 'Gerçek hesap' : `Gerçek hesap · ${n} açık işlem`, goDemo: 'Demo işlem', goDemoSub: 'Gerçek para kullanmadan dene',
    emptyWallet: 'Bakiyen boş. Binance Futures hesabına para aktar.', emptyCoinbase: 'Bakiyen boş. Coinbase hesabına para aktar.', score: 'puan / 100'},
  en: {greet: (h: number) => h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening', home: 'Home',
    liveTitle: 'Total balance · Binance Futures', coinbaseTitle: 'Balance · Coinbase (futures + spot)', exchange: 'Exchange', demoTitle: 'Demo account balance', account: 'Account', live: 'Live', demo: 'Demo',
    unrealized: 'Unrealized', open: (n: number) => `${n} open ${n === 1 ? 'trade' : 'trades'}`, liveOff: 'Live account not connected', demoOff: 'Demo account not connected',
    total: 'Total balance', show: 'Show balance', hide: 'Hide balance', openLabel: 'Open trades', available: 'Available', openPnl: 'Open PnL', netPnl: 'Net PnL',
    connect: 'Connect', portfolio: 'Portfolio', setupSub: 'Track your balance and trades.', aiTag: 'AI SETUP', setupTitle: 'Connect your account', setupText: 'Connect your Binance or demo account to see your balance and trades here.', setupLive: 'Connect Binance', setupDemo: 'Demo account', notConnectedLink: 'Connect', selectedOff: 'This account is not connected yet.', demoAcc: 'Demo account', liveAcc: 'Live account', notConnected: 'Not connected',
    trial: 'Trial', trialEnds: (d: string) => `Ends on ${d}`, trialOn: 'Trial in progress',
    master: 'Master Mode', renews: (d: string) => `Renews on ${d}`, ends: (d: string) => `Ends on ${d}`, active: 'Active',
    free: 'Free plan', freeDetail: 'AI signals and market analysis', upgrade: 'Upgrade', days: (n: number) => `${n}d`,
    market: 'Market', direction: 'Trend', up: 'Bullish', down: 'Bearish', flat: 'Neutral', waiting: 'Waiting for market data…',
    featured: 'Top opportunity', scanning: 'Scanning…', change24: '24h', locale: 'en-US',
    subscriptionLabel: 'Subscription', daysLeft: (n: number) => `${n} days left`, mood: 'Market outlook', noDirection: 'No clear direction', share: (p: number, side: string) => `${p}% ${side}`, pctText: (p: number) => `${p}%`,
    moodNote: (all: number, l: number, sh: number) => `${all} coins scanned: ${l} long, ${sh} short signals`,
    updated: (at: string, every: number) => `Updated ${at} · refreshes every ${every} minutes`, progress: (d: number, n: number) => `${d} of ${n} coins scanned`, tip: 'Tip for you',
    activity: 'Last 24 hours', closed: 'Closed', won: 'Won', result: 'Net result', winRate: 'Win rate', none: 'N/A', membership: 'Membership', move: (u: number, d: number) => `24h: ${u} up · ${d} down`, auto: 'Auto trading', autoOn: 'On', autoOff: 'Off',
    signals: 'Signal spread', signalsSub: '15m chart', wait: 'Wait', realTitle: 'Actual move · 24 hours', real: (u: number, d: number) => `${u} coins up, ${d} down`,
    stamp: (n: number, at: string) => `${n} coins${at ? ` · updated ${at}` : ''}`, masterDetail: 'Your Master membership is on',
    goLive: 'Live trade', goLiveSub: (n: number | null) => n === null ? 'Real account' : `Real account · ${n} open ${n === 1 ? 'trade' : 'trades'}`, goDemo: 'Demo trade', goDemoSub: 'Practice without real money',
    emptyWallet: 'Your balance is empty. Transfer funds to Binance Futures.', emptyCoinbase: 'Your balance is empty. Add funds to Coinbase.', score: 'score / 100'},
}
const money = (value: number) => value.toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const daysUntil = (iso?: string | null) => { const at = iso ? Date.parse(iso) : NaN; return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 86_400_000)) : null }
const longDate = (iso: string | null | undefined, locale: string) => { const at = iso ? new Date(iso) : null; return at && Number.isFinite(at.getTime()) ? at.toLocaleDateString(locale, {day: 'numeric', month: 'long', year: 'numeric'}) : '' }

async function getJson<T>(path: string, signal: AbortSignal): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE}${path}`, {signal})
    return response.ok ? await response.json() as T : null
  } catch { return null }
}

export default function MobileHome({onNavigate}: {onNavigate: (target: Target) => void}) {
  const {premium, freeTrial, ready} = useMemberAccess()
  const t = COPY[currentLang() === 'en' ? 'en' : 'tr']
  const [name, setName] = useState((homeCache.name ?? '') as string)
  const [subscription, setSubscription] = useState((homeCache.subscription ?? null) as Subscription | null)
  const [live, setLive] = useState((homeCache.live ?? null) as LiveStatus | null)
  const [demo, setDemo] = useState((homeCache.demo ?? null) as DemoAccount | null)
  const [breadth, setBreadth] = useState((homeCache.breadth ?? null) as Breadth | null)
  const [demoSummary, setDemoSummary] = useState((homeCache.demoSummary ?? null) as DemoSummary | null)
  const [real, setReal] = useState((homeCache.real ?? null) as Real | null)
  const [tipIndex, setTipIndex] = useState(0)
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('kt_hide_balance') === '1' } catch { return false } })
  const toggleHidden = () => setHidden(value => { try { localStorage.setItem('kt_hide_balance', value ? '0' : '1') } catch { /* depolama kapalı */ } return !value })
  const [tab, setTab] = useState<'live' | 'demo' | null>(null)
  const coinbaseVisible = useCoinbaseVisible()
  const [coinbase, setCoinbase] = useState((homeCache.coinbase ?? null) as Account | null)
  const cbFees = useRef<Record<string, string | null>>({})
  const cbOpen = useRef(false)
  useEffect(() => { cbOpen.current = (coinbase?.positions?.length ?? 0) > 0 }, [coinbase])
  const [exchangePick, setExchangePick] = useState<Exchange | null>(() => { const saved = readExchange(); return COINBASE_FROZEN && saved === 'coinbase' ? 'binance' : saved })
  // İlk yanıtlar gelene kadar yanlış durum (ör. bağlı hesap için "Hesabını bağla", premium için "Ücretsiz plan") göstermeyiz.
  const [loaded, setLoaded] = useState({session: false, subscription: false, live: false, demo: false})
  const [timedOut, setTimedOut] = useState(false)
  const settled = homeCache.ready === true || timedOut || (ready && loaded.session && loaded.subscription && loaded.live && loaded.demo)
  const markLoaded = (key: keyof typeof loaded) => setLoaded(current => current[key] ? current : {...current, [key]: true})

  useEffect(() => {
    if (settled) Object.assign(homeCache, {ready: true, name, subscription, live, demo, breadth, coinbase, demoSummary, real})
  }, [settled, name, subscription, live, demo, breadth, coinbase, demoSummary, real])

  useEffect(() => {
    const controller = new AbortController()
    void getJson<{user?: {display_name?: string; email?: string}}>('/v22/session', controller.signal).then(payload => {
      const user = payload?.user
      setName((user?.display_name || user?.email?.split('@')[0] || '').trim().split(/\s+/)[0] || '')
      markLoaded('session')
    })
    void getJson<Subscription>('/v22/subscription', controller.signal).then(value => { setSubscription(value); markLoaded('subscription') })
    const balances = () => {
      void getJson<LiveStatus>('/v25/status', controller.signal).then(value => { setLive(value); markLoaded('live') })
      void getJson<DemoAccount>('/binance-demo/account', controller.signal).then(value => { setDemo(value); markLoaded('demo') })
      void getJson<DemoSummary>('/v21/summary', controller.signal).then(value => { if (value) setDemoSummary(value) })
    }
    // Sinyallerden ayrı, gerçek fiyat hareketi: son 24 saatte kaç coin yükseldi/düştü.
    const moves = () => void getJson<{symbol: string; change: number}[]>('/markets?limit=500', controller.signal).then(rows => {
      if (!Array.isArray(rows) || !rows.length) return
      const btc = rows.find(row => row.symbol === 'BTCUSDT')?.change
      setReal({up: rows.filter(row => row.change > 0).length, down: rows.filter(row => row.change < 0).length, btc: finite(btc) ? btc : null})
    })
    // Sunucu henüz güncellenmediyse (market-breadth yok) eski analiz listesine düşülür; kaç coin olduğu ekranda yazar.
    const scan = () => void getJson<Breadth>('/market-breadth', controller.signal).then(async value => {
      if (value && typeof value.scanning === 'boolean') return setBreadth(value)
      const old = await getJson<{results?: {direction: string}[]}>('/analysis-universe?interval=15m&limit=100', controller.signal)
      if (!old?.results?.length) return
      const count = (side: string) => old.results!.filter(row => row.direction === side).length
      setBreadth({scanned: old.results.length, long: count('LONG'), short: count('SHORT'), updated_at: null, scanning: false, progress: 0, progress_total: 0, interval_minutes: 15})
    })
    // Coinbase (yalnız izinli hesaplarda): anahtar kayıtlı değilse ya da okunamazsa istek null döner, kart Binance'te kalır.
    const coinbaseBalance = () => void Promise.all([
      getJson<{balance?: {cfm_usd_balance?: {value?: string | null} | null; total_usd_balance?: {value?: string | null} | null; unrealized_pnl?: {value?: string | null} | null}}>('/coinbase/account', controller.signal),
      getJson<{positions?: unknown[]}>('/coinbase/positions', controller.signal),
      getJson<unknown>('/coinbase/net-balance', controller.signal),
    ]).then(([account, positions, netRaw]) => {
      const balance = account?.balance
      // Para çoğu zaman spot hesapta durur ve işlem açılınca vadeliye geçer: vadeli hesap (cfm) 0 görünse de toplam (cbi + cfm) doludur.
      const total = Number(balance?.total_usd_balance?.value)
      const futuresOnly = Number(balance?.cfm_usd_balance?.value)
      const settled = Number.isFinite(total) && total > 0 ? Math.max(total, Number.isFinite(futuresOnly) ? futuresOnly : 0) : futuresOnly
      // Tek Net bakiye (hesap kartıyla aynı sunucu rakamı); sunucu henüz güncel değilse eski bakiye.
      const netBal = readNetBalance(netRaw)
      const wallet = netBal ? netBal.netBalance : settled
      const pnl = Number(balance?.unrealized_pnl?.value)
      const rows = Array.isArray(positions?.positions) ? positions.positions as CbPnlRow[] : []
      // K/Z pozisyon ekranıyla aynı hesap: Coinbase pozisyon K/Z'si − ödenen komisyon (netOpenPnl).
      const net = netOpenPnl(rows, cbFees.current)
      setCoinbase(balance && Number.isFinite(wallet) ? {wallet_balance: wallet, unrealized_pnl: net ? net.value : Number.isFinite(pnl) ? pnl : null, positions: rows, net: net?.withFees ?? false, today: netBal ? todayText(netBal) : null} : null)
    })
    const coinbaseFees = () => void getJson<{fees?: Record<string, string | null>}>('/coinbase/positions/fees', controller.signal)
      .then(value => { if (value?.fees && typeof value.fees === 'object') cbFees.current = value.fees })
    // Açık pozisyon K/Z'si saniyede bir (pozisyon ekranıyla aynı hız ve aynı kaynak).
    const coinbasePnl = () => void getJson<{positions?: unknown[]}>('/coinbase/positions', controller.signal).then(value => {
      if (!Array.isArray(value?.positions)) return
      const rows = value.positions as CbPnlRow[]
      const net = netOpenPnl(rows, cbFees.current)
      setCoinbase(current => current ? {...current, positions: rows, unrealized_pnl: net ? net.value : rows.length === 0 ? 0 : current.unrealized_pnl, net: net?.withFees ?? false} : current)
    })
    if (coinbaseVisible) { coinbaseFees(); coinbaseBalance() }
    const pnlTimer = window.setInterval(() => { if (coinbaseVisible && document.visibilityState === 'visible' && cbOpen.current) coinbasePnl() }, 1000)
    const feeTimer = window.setInterval(() => { if (coinbaseVisible && cbOpen.current) coinbaseFees() }, 30_000)
    balances(); scan(); moves()
    const moveTimer = window.setInterval(moves, 60_000)
    const balanceTimer = window.setInterval(() => { balances(); if (coinbaseVisible) coinbaseBalance() }, 30_000)
    const scanTimer = window.setInterval(scan, 20_000)
    const tipTimer = window.setInterval(() => setTipIndex(index => index + 1), 20_000)
    // Yavaş/asılı istekte sayfa sonsuza dek iskelette kalmasın.
    const settleTimer = window.setTimeout(() => setTimedOut(true), 4000)
    return () => { controller.abort(); window.clearInterval(pnlTimer); window.clearInterval(feeTimer); window.clearInterval(balanceTimer); window.clearInterval(scanTimer); window.clearInterval(moveTimer); window.clearInterval(tipTimer); window.clearTimeout(settleTimer) }
  }, [coinbaseVisible])

  const liveReady = Boolean(live && (live.connected || live.credentials?.configured) && finite(live.account?.wallet_balance))
  const demoReady = Boolean(demo && demo.configured !== false && finite(demo.wallet_balance))
  const coinbaseReady = coinbaseVisible && Boolean(coinbase && finite(coinbase.wallet_balance))
  // Seçili borsa: kayıtlı tercih; tercih yoksa Binance bağlı değil ama Coinbase bağlıysa Coinbase.
  const exchange: Exchange = !coinbaseVisible || COINBASE_FROZEN ? 'binance' : exchangePick ?? (!liveReady && coinbaseReady ? 'coinbase' : 'binance')
  const onCoinbase = exchange === 'coinbase'
  const pickExchange = (next: Exchange) => { if (next === 'coinbase' && COINBASE_FROZEN) { notifyCoinbaseSoon(); return } writeExchange(next); setExchangePick(next) }
  const liveShownReady = onCoinbase ? coinbaseReady : liveReady
  const active = tab ?? (liveShownReady || !demoReady ? 'live' : 'demo')
  const shown = active === 'live' ? (onCoinbase ? coinbase : live?.account) : demo
  const shownReady = active === 'live' ? liveShownReady : demoReady
  const other = active === 'live' ? demo : (onCoinbase ? coinbase : live?.account)
  const otherReady = active === 'live' ? demoReady : liveShownReady

  const plan = (() => {
    const status = subscription?.status
    if (status === 'TRIALING' || (!subscription && freeTrial)) {
      const days = daysUntil(subscription?.trial_end)
      return {kind: 'trial', title: t.trial, detail: subscription?.trial_end ? t.trialEnds(longDate(subscription.trial_end, t.locale)) : t.trialOn, days, progress: days === null ? 0 : Math.min(1, days / 7)}
    }
    if ((subscription?.plan === 'MASTER_MODE' && (status === 'ACTIVE' || status === 'PAST_DUE')) || premium) {
      const days = daysUntil(subscription?.current_period_end)
      const end = longDate(subscription?.current_period_end, t.locale)
      return {kind: 'master', title: t.master, detail: end ? (subscription?.cancel_at_period_end ? t.ends(end) : t.renews(end)) : t.active, days, progress: days === null ? 1 : Math.min(1, days / 30)}
    }
    return {kind: 'free', title: t.free, detail: t.freeDetail, days: null, progress: 0}
  })()

  const longs = breadth?.long ?? 0
  const shorts = breadth?.short ?? 0
  // Genel piyasa: taranan coinlerde yön veren sinyallerin long/short payı (yön yoksa yüzde gösterilmez).
  const directional = longs + shorts
  const longPct = directional ? Math.round(longs / directional * 100) : null

  const liveAccount = onCoinbase ? coinbase : live?.account
  const openCount = Array.isArray(liveAccount?.positions) ? liveAccount.positions.length : 0
  const tips = homeTips(currentLang() === 'en' ? 'en' : 'tr', {open: openCount, pnl: finite(liveAccount?.unrealized_pnl) ? liveAccount.unrealized_pnl : 0,
    balance: liveShownReady ? liveAccount?.wallet_balance ?? 0 : 0,
    emptyBalance: liveShownReady && (liveAccount?.wallet_balance ?? 0) <= 0, longPct})
  const updatedAt = breadth?.updated_at ? new Date(breadth.updated_at * 1000).toLocaleTimeString(t.locale, {hour: '2-digit', minute: '2-digit'}) : ''

  // Dağılım taranan tüm coinler üzerinden: long + bekle + short = 100.
  const scanned = breadth?.scanned ?? 0
  const spread = scanned && directional ? (() => { const long = Math.round(longs / scanned * 100), short = Math.round(shorts / scanned * 100); return {long, short, wait: Math.max(0, 100 - long - short)} })() : null
  // Son 24 saatin gerçek kayıtları; Coinbase'de kayıt bu listede olmadığı için gösterilmez.
  const journal = active === 'demo' ? demoSummary?.journal?.filter(item => item.verified_realized === true) : onCoinbase ? undefined : live?.journal
  const day = shownReady && journal ? journal.filter(item => finite(item.realized_pnl) && Date.now() - Date.parse(item.created_at ?? '') < 86_400_000) : null
  const dayNet = day?.reduce((sum, item) => sum + (item.realized_pnl as number), 0) ?? 0
  const won = day?.filter(item => (item.realized_pnl as number) > 0).length ?? 0
  const autoOn = active === 'demo' ? Boolean(demoSummary?.auto?.enabled) : Boolean(live?.auto?.enabled || live?.live_auto_trade)

    return <section className="mobileHome" aria-label={t.home} data-i18n-skip="">
    <p className="mhHello">{t.greet(new Date().getHours())}{name ? <>, <b>{name}</b></> : null}</p>

    {!settled ? <div className="mhCard mhSkel" aria-busy="true" aria-hidden="true"><i className="w40"/><i className="big"/><i className="w60"/></div>
    : <div className="mhCard khCard">
      {!liveReady && !demoReady && !coinbaseReady ? <>
        <b className="khTitle">{t.setupTitle}</b>
        <p className="khMuted">{t.setupText}</p>
        <button type="button" className="khPrimary" onClick={() => onNavigate('setup')}>{t.setupLive}</button>
      </> : <>
        <div className="khRow">
          <div className="khSeg" role="tablist" aria-label={t.account}>
            <button type="button" role="tab" aria-selected={active === 'live'} onClick={() => setTab('live')}>{t.live}</button>
            <button type="button" role="tab" aria-selected={active === 'demo'} onClick={() => setTab('demo')}>{t.demo}</button>
          </div>
          <span className="khMuted">{active === 'demo' ? 'Demo' : onCoinbase ? 'Coinbase' : 'Binance Futures'}</span>
        </div>
        {coinbaseVisible && !COINBASE_FROZEN && active === 'live' && <div className="khSeg" role="tablist" aria-label={t.exchange}>
          <button type="button" role="tab" aria-selected={!onCoinbase} onClick={() => pickExchange('binance')}>Binance</button>
          <button type="button" role="tab" aria-selected={onCoinbase} onClick={() => pickExchange('coinbase')}>Coinbase</button>
        </div>}
        {shownReady && shown ? <>
          <div className="khBalance">
            <div className="khLabel"><span>{t.total}</span>
              <button type="button" aria-pressed={hidden} aria-label={hidden ? t.show : t.hide} onClick={toggleHidden}>{hidden ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}</button>
            </div>
            <div className="khAmount">{hidden ? '••••••' : money(shown.wallet_balance as number)}<span>{active === 'live' && onCoinbase ? 'USD' : 'USDT'}</span></div>
          </div>
          <div className="khFigures">
            {finite((shown as Account).available_balance) && <span><small>{t.available}</small><b>{hidden ? '••••' : money((shown as Account).available_balance as number)}</b></span>}
            {finite(shown.unrealized_pnl) && (() => { const open = active === 'live' && onCoinbase ? {value: null, net: Boolean(shown.net)} : accountNetPnl(shown.positions, shown.unrealized_pnl); const value = open.value ?? shown.unrealized_pnl; return <span><small>{open.net ? t.netPnl : t.openPnl}</small><b className={hidden ? '' : value > 0 ? 'up' : value < 0 ? 'down' : ''}>{hidden ? '••••' : signed(value)}</b></span> })()}
            <span><small>{t.openLabel}</small><b>{Array.isArray(shown.positions) ? shown.positions.length : 0}</b></span>
          </div>
          {active === 'live' && onCoinbase && (shown as Account).today && !hidden ? <p className="khMuted">{(shown as Account).today}</p> : null}
          {active === 'live' && (shown.wallet_balance as number) <= 0 && <p className="khMuted">{onCoinbase ? t.emptyCoinbase : t.emptyWallet}</p>}
        </> : <div className="khRow">
          <span className="khMuted">{t.selectedOff}</span>
          <button type="button" className="khLink" onClick={() => onNavigate('setup')}>{t.connect}</button>
        </div>}
      </>}
      <div className="khActions">
        <button type="button" className={liveReady || demoReady || coinbaseReady ? 'khPrimary' : ''} onClick={() => onNavigate('master-trade')}>{t.goLive}</button>
        <button type="button" onClick={() => onNavigate('trading')}>{t.goDemo}</button>
      </div>
    </div>}

    {settled && day && <button type="button" className="mhOpp khCard khActivity" onClick={() => onNavigate('performance')}>
      <span className="khRow"><b className="khTitle">{t.activity}</b><ChevronRight aria-hidden="true"/></span>
      <span className="khCols khStats">
        <span><small>{t.closed}</small><b>{day.length}</b></span>
        <span><small>{t.won}</small><b>{won}</b></span>
        <span><small>{t.winRate}</small><b>{day.length ? t.pctText(Math.round(won / day.length * 100)) : t.none}</b></span>
        <span><small>{t.result}</small><b className={hidden ? '' : dayNet > 0 ? 'up' : dayNet < 0 ? 'down' : ''}>{hidden ? '••••' : signed(dayNet)}</b></span>
      </span>
      <span className="khRow khFoot"><small>{t.auto}</small><span className="khState" data-on={autoOn}>{autoOn ? t.autoOn : t.autoOff}</span></span>
    </button>}

    {!settled ? <div className="mhPlan mhSkel mhSkelPlan" aria-hidden="true"><i className="big"/><i className="w60"/></div> : <button type="button" className="mhPlan khCard khPlan" onClick={() => onNavigate('billing')}>
      <span className="khRow"><small>{t.membership}</small><em className="khBadge" data-on={plan.kind !== 'free'}>{plan.kind === 'master' ? t.active : plan.kind === 'trial' && plan.days !== null ? t.daysLeft(plan.days) : t.upgrade}</em></span>
      <span className="khRow"><span className="khPlanText"><b className="khTitle">{plan.title}</b><small>{plan.kind === 'master' && plan.detail === t.active ? t.masterDetail : plan.detail}</small></span><ChevronRight aria-hidden="true"/></span>
    </button>}

    <button type="button" className="mhOpp khCard khMarket" onClick={() => onNavigate('analyst')}>
      <span className="khRow"><span><b className="khTitle">{t.signals}</b><small>{t.signalsSub}</small></span><ChevronRight aria-hidden="true"/></span>
      {spread ? <>
        <span className="khCols">
          <span><small>Long</small><b className="up">{t.pctText(spread.long)}</b></span>
          <span><small>{t.wait}</small><b>{t.pctText(spread.wait)}</b></span>
          <span><small>Short</small><b className="down">{t.pctText(spread.short)}</b></span>
        </span>
        <span className="khBar" aria-hidden="true"><i data-side="long" style={{flexGrow: spread.long}}/><i style={{flexGrow: spread.wait}}/><i data-side="short" style={{flexGrow: spread.short}}/></span>
      </> : <><small>{breadth?.scanned && !breadth.scanning ? t.noDirection : t.scanning}</small>
        {breadth?.scanning && breadth.progress_total > 0 && <small>{t.progress(breadth.progress, breadth.progress_total)}</small>}
      </>}
      {real && <span className="khReal khRow"><small>{t.move(real.up, real.down)}</small>{real.btc !== null && <small className={real.btc >= 0 ? 'up' : 'down'}>BTC {real.btc >= 0 ? '+' : '−'}{t.pctText(Math.abs(real.btc).toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {maximumFractionDigits: 1}) as unknown as number)}</small>}</span>}
      {spread && <small className="khFoot">{t.stamp(scanned, updatedAt)}</small>}
    </button>

    <div className="khList">
    <HomeCalendar/>
    </div>

    <p className="khTip">{tips[tipIndex % tips.length]}</p>
  </section>
}
