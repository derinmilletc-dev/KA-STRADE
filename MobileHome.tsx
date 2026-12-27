import HomeCalendar from './HomeCalendar'
import HomeCoins from './HomeCoins'
import BalanceTrend, {profitTrend, type ClosedRow} from './BalanceTrend'
import {homeTips} from './home-tips'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {Check, ChevronRight, Eye, EyeOff} from 'lucide-react'
import { API_BASE } from './api'
import { useMemberAccess } from './premium-access'
import { currentLang } from './i18n'
import { accountNetPnl, positionNetPnl } from './net-pnl'
import {account as virtualAccount, practicing, startPractice, WALLET_EVENT} from './wallet-account'
const WalletPicker = lazy(() => import('./WalletPicker'))
import {useCoinbaseVisible} from './frontend/src/useCoinbaseVisible'
import {netOpenPnl} from './frontend/src/coinbase-position'
import {readNetBalance, todayText} from './frontend/src/coinbase-net-balance'
import {readExchange, writeExchange, COINBASE_FROZEN, notifyCoinbaseSoon} from './frontend/src/exchange-pref'
import type {Exchange} from './frontend/src/CoinbaseExchangeSwitch'
import './mobile-home.css'
import './home-simple.css'
import {homeCache} from './home-cache'

// Telefon ana sayfası (<=700px). Tek ekran, kaydırma yok: selam, canlı/demo bakiye, abonelik durumu,
// piyasa ve öne çıkan fırsat. Sayfalar arası geçiş alttaki menüden yapılır.

type Target = 'demo-connect' | 'setup' | 'billing' | 'trading'|'wallet' | 'master-trade' 
type Account = {wallet_balance?: number | null; available_balance?: number | null; unrealized_pnl?: number | null; positions?: unknown[]; net?: boolean; today?: string | null}
type CbPnlRow = {product_id?: unknown; unrealized_pnl?: unknown}
type LiveStatus = {connected?: boolean; credentials?: {configured?: boolean}; account?: Account; journal?: ClosedRow[]}
type DemoAccount = Account & {configured?: boolean}
type Subscription = {status?: string; plan?: string; current_period_end?: string | null; trial_end?: string | null; cancel_at_period_end?: boolean; master_trade_access?: boolean}

// Metinler bileşende iki dilli tutulur: tarihli cümleler sözlük çevirisiyle doğru kurulamaz.
const COPY = {
  tr: {greet: (h: number) => h < 5 ? 'İyi geceler' : h < 12 ? 'Günaydın' : h < 18 ? 'İyi günler' : 'İyi akşamlar', home: 'Ana sayfa',
    liveTitle: 'Toplam bakiye · Binance Futures', coinbaseTitle: 'Bakiye · Coinbase (vadeli + spot)', exchange: 'Borsa', demoTitle: 'Demo hesap bakiyesi', account: 'Hesap', live: 'Canlı', demo: 'Demo',
    unrealized: 'Gerçekleşmemiş', open: (n: number) => `${n} açık işlem`, liveOff: 'Canlı hesap bağlı değil', demoOff: 'Demo hesap bağlı değil',
    total: 'Toplam bakiye', show: 'Bakiyeyi göster', hide: 'Bakiyeyi gizle', openLabel: 'Açık işlem', available: 'Kullanılabilir', openPnl: 'Açık K/Z', netPnl: 'Net K/Z',
    connect: 'Bağla', portfolio: 'Portföyüm', setupSub: 'Bakiyeni ve işlemlerini takip et.', aiTag: 'AI FIRSATI', setupTitle: 'Hesabını bağla', setupText: 'Binance hesabını ya da demo hesabını bağla; bakiyen ve işlemlerin burada görünsün.', setupLive: 'Binance bağla', setupDemo: 'Demo hesap', notConnectedLink: 'Bağla', selectedOff: 'Bu hesap henüz bağlı değil.', demoAcc: 'Demo hesap', liveAcc: 'Canlı hesap', notConnected: 'Bağlı değil',
    trial: 'Deneme', trialEnds: (d: string) => `${d} tarihinde sona erer`, trialOn: 'Deneme süresi devam ediyor',
    master: 'Master Trade', renews: (d: string) => `${d} tarihinde yenilenir`, ends: (d: string) => `${d} tarihinde sona erer`, active: 'Aktif',
    free: 'Ücretsiz plan', freeDetail: 'AI sinyalleri ve piyasa analizi', upgrade: 'Yükselt', days: (n: number) => `${n}g`,
    market: 'Piyasa', direction: 'Genel yön', up: 'Yükseliş', down: 'Düşüş', flat: 'Dengeli', waiting: 'Piyasa verisi bekleniyor…',
    featured: 'Öne çıkan fırsat', scanning: 'Tarama yapılıyor…', change24: '24s', locale: 'tr-TR',
    subscriptionLabel: 'Abonelik', daysLeft: (n: number) => `${n} gün kaldı`, mood: 'Piyasa durumu', noDirection: 'Belirgin yön yok', share: (p: number, side: string) => `%${p} ${side}`, pctText: (p: number) => `%${p}`,
    moodNote: (all: number, l: number, sh: number) => `Taranan ${all} coin: ${l} long, ${sh} short sinyali`,
    updated: (at: string, every: number) => `Son güncelleme ${at} · ${every} dakikada bir yenilenir`, progress: (d: number, n: number) => `${n} coinden ${d} tanesi tarandı`, tip: 'Sana öneri',
    activity: 'Son 24 saat', closed: 'Kapanan', won: 'Kazanan', result: 'Net sonuç', winRate: 'Başarı', none: 'Yok', rising: 'Yükselen', falling: 'Düşen', moveTitle: (n: number) => `Fiyat hareketi · son 24 saat · ${n} coin`,
    signals: 'Sinyal dağılımı', signalsSub: '15 dk’lık grafik', wait: 'Bekle', realTitle: 'Gerçek hareket · 24 saat', real: (u: number, d: number) => `${u} coin yükseldi, ${d} coin düştü`,
    stamp: (n: number, at: string) => `15 dk · ${n} coin${at ? ` · ${at}` : ''}`, masterDetail: 'Tam erişim',
    goLive: 'Canlı işlem', goLiveSub: (n: number | null) => n === null ? 'Gerçek hesap' : `Gerçek hesap · ${n} açık işlem`, goDemo: 'Demo işlem', goDemoSub: 'Gerçek para kullanmadan dene',
    emptyCoinbase: 'Bakiyen boş. Coinbase hesabına para aktar.', score: 'puan / 100', platforms: 'Platform bağla', wallet: 'Cüzdan', walletNote: 'Sanal para', walletTip: 'Sanal hesap: gerçek para kullanılmaz.', soon: 'Çok yakında', offTip: (demoTab: boolean) => demoTab ? 'Demoda gerçek para kullanmadan deneyebilirsin.' : 'Canlıya geçmeden planını demoda dene.', today: 'bugün', week: '7 gün', fund: 'Para ekle'},
  en: {greet: (h: number) => h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening', home: 'Home',
    liveTitle: 'Total balance · Binance Futures', coinbaseTitle: 'Balance · Coinbase (futures + spot)', exchange: 'Exchange', demoTitle: 'Demo account balance', account: 'Account', live: 'Live', demo: 'Demo',
    unrealized: 'Unrealized', open: (n: number) => `${n} open ${n === 1 ? 'trade' : 'trades'}`, liveOff: 'Live account not connected', demoOff: 'Demo account not connected',
    total: 'Total balance', show: 'Show balance', hide: 'Hide balance', openLabel: 'Open trades', available: 'Available', openPnl: 'Open PnL', netPnl: 'Net PnL',
    connect: 'Connect', portfolio: 'Portfolio', setupSub: 'Track your balance and trades.', aiTag: 'AI SETUP', setupTitle: 'Connect your account', setupText: 'Connect your Binance or demo account to see your balance and trades here.', setupLive: 'Connect Binance', setupDemo: 'Demo account', notConnectedLink: 'Connect', selectedOff: 'This account is not connected yet.', demoAcc: 'Demo account', liveAcc: 'Live account', notConnected: 'Not connected',
    trial: 'Trial', trialEnds: (d: string) => `Ends on ${d}`, trialOn: 'Trial in progress',
    master: 'Master Trade', renews: (d: string) => `Renews on ${d}`, ends: (d: string) => `Ends on ${d}`, active: 'Active',
    free: 'Free plan', freeDetail: 'AI signals and market analysis', upgrade: 'Upgrade', days: (n: number) => `${n}d`,
    market: 'Market', direction: 'Trend', up: 'Bullish', down: 'Bearish', flat: 'Neutral', waiting: 'Waiting for market data…',
    featured: 'Top opportunity', scanning: 'Scanning…', change24: '24h', locale: 'en-US',
    subscriptionLabel: 'Subscription', daysLeft: (n: number) => `${n} days left`, mood: 'Market outlook', noDirection: 'No clear direction', share: (p: number, side: string) => `${p}% ${side}`, pctText: (p: number) => `${p}%`,
    moodNote: (all: number, l: number, sh: number) => `${all} coins scanned: ${l} long, ${sh} short signals`,
    updated: (at: string, every: number) => `Updated ${at} · refreshes every ${every} minutes`, progress: (d: number, n: number) => `${d} of ${n} coins scanned`, tip: 'Tip for you',
    activity: 'Last 24 hours', closed: 'Closed', won: 'Won', result: 'Net result', winRate: 'Win rate', none: 'N/A', rising: 'Rising', falling: 'Falling', moveTitle: (n: number) => `Price move · last 24h · ${n} coins`,
    signals: 'Signal spread', signalsSub: '15m chart', wait: 'Wait', realTitle: 'Actual move · 24 hours', real: (u: number, d: number) => `${u} coins up, ${d} down`,
    stamp: (n: number, at: string) => `15m · ${n} coins${at ? ` · ${at}` : ''}`, masterDetail: 'Full access',
    goLive: 'Live trade', goLiveSub: (n: number | null) => n === null ? 'Real account' : `Real account · ${n} open ${n === 1 ? 'trade' : 'trades'}`, goDemo: 'Demo trade', goDemoSub: 'Practice without real money',
    emptyCoinbase: 'Your balance is empty. Add funds to Coinbase.', score: 'score / 100', platforms: 'Connect a platform', wallet: 'Wallet', walletNote: 'Virtual money', walletTip: 'Virtual account: no real money is used.', soon: 'Coming soon', offTip: (demoTab: boolean) => demoTab ? 'Demo lets you practise without real money.' : 'Try your plan in demo before going live.', today: 'today', week: '7 days', fund: 'Add funds'},
}
const EVENT_NAMES = {fomc: {tr: 'Fed faiz kararı', en: 'Fed rate decision'}, cpi: {tr: 'ABD enflasyon verisi', en: 'US inflation data'}, jobs: {tr: 'ABD istihdam verisi', en: 'US jobs report'}}
const money = (value: number) => value.toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const daysUntil = (iso?: string | null) => { const at = iso ? Date.parse(iso) : NaN; return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 86_400_000)) : null }
const longDate = (iso: string | null | undefined, locale: string) => { const at = iso ? new Date(iso) : null; return at && Number.isFinite(at.getTime()) ? at.toLocaleDateString(locale, {day: 'numeric', month: 'short', year: 'numeric'}) : '' }

async function getJson<T>(path: string, signal: AbortSignal): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE}${path}`, {signal})
    return response.ok ? await response.json() as T : null
  } catch { return null }
}

export default function MobileHome({onNavigate, onCoin}: {onNavigate: (target: Target) => void; onCoin: (symbol?: string) => void}) {
  const {premium, freeTrial, ready} = useMemberAccess()
  const t = COPY[currentLang() === 'en' ? 'en' : 'tr']
  const [name, setName] = useState((homeCache.name ?? '') as string)
  const [subscription, setSubscription] = useState((homeCache.subscription ?? null) as Subscription | null)
  const [live, setLive] = useState((homeCache.live ?? null) as LiveStatus | null)
  const [demo, setDemo] = useState((homeCache.demo ?? null) as DemoAccount | null)
  const [demoClosed, setDemoClosed] = useState((homeCache.demoClosed ?? []) as ClosedRow[])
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
  const [tipIndex, setTipIndex] = useState(0)
  const [soon, setSoon] = useState(false)
  const [walletPick, setWalletPick] = useState<boolean | null>(null)
  // Sanal hesap (cüzdanlı ya da cüzdansız): bakiye ve açık işlemler Binance'teki gibi ana sayfada görünür.
  const [picking, setPicking] = useState(false)
  const [linked, setLinked] = useState(practicing)
  const [purse, setPurse] = useState(null as Account | null)
  useEffect(() => {
    const update = () => setLinked(practicing())
    window.addEventListener(WALLET_EVENT, update)
    return () => window.removeEventListener(WALLET_EVENT, update)
  }, [])
  useEffect(() => {
    setPurse(null)
    if (!linked) return
    let on = true
    const load = () => void virtualAccount().then(value => { if (on) setPurse({
      wallet_balance: value.balance, available_balance: value.available, unrealized_pnl: value.open_pnl,
      positions: value.positions.map(p => ({symbol: p.symbol, side: p.side === 'long' ? 'LONG' : 'SHORT', unrealized_pnl: p.pnl})),
    } as unknown as Account) }).catch(() => undefined)
    load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, 10_000)
    return () => { on = false; window.clearInterval(timer) }
  }, [linked])
  useEffect(() => { if (!soon) return; const timer = window.setTimeout(() => setSoon(false), 2500); return () => window.clearTimeout(timer) }, [soon])
  // Sayfa tek ekrana sığmıyorsa en az önemli bölüm (en çok yükselenler) gizlenir; yer varsa görünür.
  const page = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = page.current
    if (!element) return
    const fit = () => { element.removeAttribute('data-tight'); if (element.scrollHeight > element.clientHeight + 1) element.setAttribute('data-tight', '') }
    const resize = new ResizeObserver(fit), content = new MutationObserver(fit)
    resize.observe(element); content.observe(element, {childList: true, subtree: true})
    fit()
    return () => { resize.disconnect(); content.disconnect() }
  }, [])
  useEffect(() => { const timer = window.setInterval(() => setTipIndex(index => index + 1), 20_000); return () => window.clearInterval(timer) }, [])
  const settled = homeCache.ready === true || timedOut || (ready && loaded.session && loaded.subscription && loaded.live && loaded.demo)
  const markLoaded = (key: keyof typeof loaded) => setLoaded(current => current[key] ? current : {...current, [key]: true})

  useEffect(() => {
    if (settled) Object.assign(homeCache, {ready: true, name, subscription, live, demo, coinbase})
  }, [settled, name, subscription, live, demo, coinbase])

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
      void getJson<{journal?: ClosedRow[]}>('/v21/summary', controller.signal).then(value => {
        if (!Array.isArray(value?.journal)) return
        const rows = value.journal.filter(row => row.verified_realized === true)
        homeCache.demoClosed = rows
        setDemoClosed(rows)
      })
    }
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
    balances()
    const balanceTimer = window.setInterval(() => { balances(); if (coinbaseVisible) coinbaseBalance() }, 30_000)
    // Yavaş/asılı istekte sayfa sonsuza dek iskelette kalmasın.
    const settleTimer = window.setTimeout(() => setTimedOut(true), 4000)
    return () => { controller.abort(); window.clearInterval(pnlTimer); window.clearInterval(feeTimer); window.clearInterval(balanceTimer); window.clearTimeout(settleTimer) }
  }, [coinbaseVisible])

  const liveReady = Boolean(live && (live.connected || live.credentials?.configured) && finite(live.account?.wallet_balance))
  const demoReady = Boolean(demo && demo.configured !== false && finite(demo.wallet_balance))
  const coinbaseReady = coinbaseVisible && Boolean(coinbase && finite(coinbase.wallet_balance))
  // Seçili borsa: kayıtlı tercih; tercih yoksa Binance bağlı değil ama Coinbase bağlıysa Coinbase.
  const exchange: Exchange = !coinbaseVisible || COINBASE_FROZEN ? 'binance' : exchangePick ?? (!liveReady && coinbaseReady ? 'coinbase' : 'binance')
  const onCoinbase = exchange === 'coinbase'
  const pickExchange = (next: Exchange) => { if (next === 'coinbase' && COINBASE_FROZEN) { notifyCoinbaseSoon(); return } writeExchange(next); setExchangePick(next) }
  // Sanal hesap yalnız Demo sekmesindedir; Canlı sekmesi yalnız gerçek borsa hesaplarını gösterir.
  const onWallet = linked && (walletPick ?? !demoReady)
  const liveShownReady = onCoinbase ? coinbaseReady : liveReady
  const demoShownReady = onWallet ? Boolean(purse) : demoReady
  const active = tab ?? (liveShownReady || !(demoReady || linked) ? 'live' : 'demo')
  const shown = active === 'live' ? (onCoinbase ? coinbase : live?.account) : onWallet ? purse : demo
  const shownReady = active === 'live' ? liveShownReady : demoShownReady
  const other = active === 'live' ? (onWallet ? purse : demo) : (onCoinbase ? coinbase : live?.account)
  const otherReady = active === 'live' ? demoShownReady : liveShownReady

  const plan = (() => {
    const status = subscription?.status
    if (status === 'TRIALING' || (!subscription && freeTrial)) {
      const days = daysUntil(subscription?.trial_end)
      return {kind: 'trial', title: t.trial, detail: subscription?.trial_end ? t.trialEnds(longDate(subscription.trial_end, t.locale)) : t.trialOn, days, progress: days === null ? 0 : Math.min(1, days / 7)}
    }
    if (premium || subscription?.master_trade_access) {
      const days = daysUntil(subscription?.current_period_end)
      const end = longDate(subscription?.current_period_end, t.locale)
      return {kind: 'master', title: subscription?.plan === 'SMART_TRADE' ? 'Smart Trade' : t.master, detail: end ? (subscription?.cancel_at_period_end ? t.ends(end) : t.renews(end)) : t.active, days, progress: days === null ? 1 : Math.min(1, days / 30)}
    }
    return {kind: 'free', title: t.free, detail: t.freeDetail, days: null, progress: 0}
  })()

  // Duruma göre değişen öneri: ekrandaki hesabın işlemleri, stopları ve bakiyesi; piyasa ve takvim.
  const account = (shownReady ? shown : null) as (Account & {open_orders?: unknown; open_algo_orders?: unknown}) | null
  const openCount = Array.isArray(account?.positions) ? account.positions.length : 0
  const next = (homeCache.calendar as {kind: keyof typeof EVENT_NAMES; minutes: number}[] | undefined)?.find(item => item.minutes > 0)
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const walletShown = onWallet && active === 'demo'
  const tips = walletShown ? [t.walletTip] : account && finite(account.wallet_balance) ? homeTips(lang, {
    positions: (account.positions ?? []) as Record<string, unknown>[],
    orders: Array.isArray(account.open_algo_orders) ? [...(Array.isArray(account.open_orders) ? account.open_orders : []), ...account.open_algo_orders] as Record<string, unknown>[] : null,
    balance: account.wallet_balance, available: finite(account.available_balance) ? account.available_balance : null, demo: active === 'demo',
    coins: (homeCache.coins ?? []) as {display: string; change: number; direction: string; score: number | null}[],
    event: next && EVENT_NAMES[next.kind] ? {name: EVENT_NAMES[next.kind][lang], minutes: next.minutes} : null,
    trialDays: plan.kind === 'trial' ? plan.days : null,
  }) : shownReady ? [] : [t.offTip(active === 'demo')]

  const idle = openCount === 0 && shownReady && (shown?.wallet_balance ?? 1) <= 0

  // Coinbase için kapanan işlem kaydı burada yok: çizgi gösterilmez.
  const trend = active === 'demo' ? (onWallet ? null : profitTrend(demoClosed)) : onCoinbase ? null : profitTrend(live?.journal)

  const platforms = (target: 'live' | 'demo') => <div className="khPlatforms">
    <b>{t.platforms}</b>
    <button type="button" onClick={() => onNavigate(target === 'demo' ? 'demo-connect' : 'setup')}><span>Binance</span><em><ChevronRight aria-hidden="true"/></em></button>
    {target === 'live' && <button type="button" onClick={() => setSoon(true)}><span>Coinbase</span><em aria-live="polite">{soon ? t.soon : <ChevronRight aria-hidden="true"/>}</em></button>}
    {<button type="button" onClick={() => { if (linked) { setWalletPick(true); setTab('demo'); onNavigate('wallet') } else setPicking(true) }}><span>{t.wallet}</span><em>{t.walletNote}<ChevronRight aria-hidden="true"/></em></button>}
  </div>

  return <section ref={page} className="mobileHome" aria-label={t.home} data-i18n-skip="">
    <div className="khTop">
      <p className="mhHello">{t.greet(new Date().getHours())}{name ? <>, <b>{name}</b></> : null}</p>
      {settled && <button type="button" className="khBadge" data-on={plan.kind !== 'free' || undefined} aria-label={`${t.subscriptionLabel}: ${plan.title}`} onClick={() => onNavigate('billing')}>
        {plan.title}{plan.kind !== 'free' ? <Check aria-hidden="true"/> : <ChevronRight aria-hidden="true"/>}
      </button>}
    </div>

    {!settled ? <div className="mhCard mhSkel" aria-busy="true" aria-hidden="true"><i className="w40"/><i className="big"/><i className="w60"/></div>
    : <div className="mhCard khCard">
      {!liveReady && !demoReady && !coinbaseReady && !linked ? <>
        {platforms('live')}
        <button type="button" className="khLink" onClick={() => onNavigate('demo-connect')}>{t.setupDemo}</button>
      </> : <>
        <div className="khRow">
          <div className="khSeg" role="tablist" aria-label={t.account}>
            <button type="button" role="tab" aria-selected={active === 'live'} onClick={() => setTab('live')}>{t.live}</button>
            <button type="button" role="tab" aria-selected={active === 'demo'} onClick={() => setTab('demo')}>{t.demo}</button>
          </div>
          {active === 'live' && onCoinbase && <span className="khMuted">Coinbase</span>}
          {walletShown && <button type="button" className="khLink" onClick={() => onNavigate('wallet')}>{t.wallet} · {t.walletNote}</button>}
        </div>
        {linked && demoReady && active === 'demo' && <div className="khSeg" role="tablist" aria-label={t.exchange}>
          <button type="button" role="tab" aria-selected={!onWallet} onClick={() => setWalletPick(false)}>Binance</button>
          <button type="button" role="tab" aria-selected={onWallet} onClick={() => setWalletPick(true)}>{t.wallet}</button>
        </div>}
        {coinbaseVisible && !COINBASE_FROZEN && active === 'live' && <div className="khSeg" role="tablist" aria-label={t.exchange}>
          <button type="button" role="tab" aria-selected={!onCoinbase} onClick={() => pickExchange('binance')}>Binance</button>
          <button type="button" role="tab" aria-selected={onCoinbase} onClick={() => pickExchange('coinbase')}>Coinbase</button>
        </div>}
        {shownReady && shown ? <>
          <div className="khBalance">
            <div className="khMain">
              <div className="khLabel"><span>{t.total}</span>
                <button type="button" aria-pressed={hidden} aria-label={hidden ? t.show : t.hide} onClick={toggleHidden}>{hidden ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}</button>
              </div>
              <div className="khAmount">{hidden ? '••••••' : money(shown.wallet_balance as number)}<span>{walletShown ? 'USD' : active === 'live' && onCoinbase ? 'USD' : 'USDT'}</span></div>
              {trend && !hidden && <p className={`khToday ${trend.today > 0 ? 'up' : trend.today < 0 ? 'down' : ''}`}>{signed(trend.today)} {t.today}</p>}
            </div>
            {trend && !hidden && <BalanceTrend line={trend.line} total={signed(trend.total)} label={t.week}/>}
          </div>
          {!idle && <div className="khFigures">
            {finite((shown as Account).available_balance) && <span><small>{t.available}</small><b>{hidden ? '••••' : money((shown as Account).available_balance as number)}</b></span>}
            {finite(shown.unrealized_pnl) && (() => { const open = active === 'live' && onCoinbase ? {value: null, net: Boolean(shown.net)} : accountNetPnl(shown.positions, shown.unrealized_pnl); const value = open.value ?? shown.unrealized_pnl; return <span><small>{open.net ? t.netPnl : t.openPnl}</small><b className={hidden ? '' : value > 0 ? 'up' : value < 0 ? 'down' : ''}>{hidden ? '••••' : signed(value)}</b></span> })()}
            <span><small>{t.openLabel}</small><b>{openCount}</b></span>
          </div>}
          {active === 'live' && onCoinbase && (shown as Account).today && !hidden ? <p className="khMuted">{(shown as Account).today}</p> : null}
          {active === 'live' && (shown.wallet_balance as number) <= 0 && onCoinbase && <p className="khMuted khEmpty">{t.emptyCoinbase}</p>}
          {active === 'live' && !onCoinbase && (shown.wallet_balance as number) <= 0 && <a className="khFund" href="https://www.binance.com" target="_blank" rel="noopener noreferrer">{t.fund}</a>}
        </> : walletShown ? <p className="khMuted">…</p> : platforms(active)}
      </>}
    </div>}

    {settled && <nav className="khActions" aria-label={t.home}>
      <button type="button" data-main="" onClick={() => onNavigate('master-trade')}>{t.goLive}</button>
      <button type="button" onClick={() => onNavigate(onWallet ? 'wallet' : 'trading')}>{t.goDemo}</button>
    </nav>}

    {settled && tips.length > 0 && <p className="khTip"><b>{t.tip}</b><span key={tipIndex % tips.length}>{tips[tipIndex % tips.length]}</span></p>}

    {settled && openCount > 0 && <ul className="khOpen" aria-label={t.openLabel}>
      {(shown?.positions as Record<string, unknown>[]).slice(0, 3).map((row, index) => {
        const value = positionNetPnl(row) ?? Number(row.unrealized_pnl)
        return <li key={index}><button type="button" onClick={() => onNavigate(active === 'live' ? 'master-trade' : onWallet ? 'wallet' : 'trading')}>
          <b>{String(row.symbol ?? row.product_id ?? '')}</b><small>{String(row.side ?? '')}</small>
          <em className={hidden || !Number.isFinite(value) ? '' : value > 0 ? 'up' : value < 0 ? 'down' : ''}>{hidden ? '••••' : Number.isFinite(value) ? signed(value) : '—'}</em>
        </button></li>
      })}
    </ul>}

    {settled && <HomeCoins onOpen={onCoin} onAll={() => onCoin()}/>}

    {settled && <HomeCalendar onUpgrade={() => onNavigate('billing')}/>}
    {picking && <Suspense fallback={null}><WalletPicker onClose={() => setPicking(false)} onLinked={() => { setWalletPick(true); setTab('demo') }} onTry={() => { startPractice(); setWalletPick(true); setTab('demo'); onNavigate('wallet') }}/></Suspense>}
  </section>
}
