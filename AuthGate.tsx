import SnowFall from './SnowFall'
import MfaScreen from './MfaScreen'
import AuthFocus from './AuthFocus'
import RegisterScreen from './RegisterScreen'
import './account-menu.css'
import {clearHomeCache} from './home-cache'
import {useGreeting} from './Greeting'
import './greeting.css'
import { createPortal } from 'react-dom'
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, Suspense, lazy, useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, Bitcoin, ChevronDown, ChevronUp, CircleDollarSign, Coins, Eye, EyeOff, FileText, Flag, LoaderCircle, LockKeyhole, ChevronRight, KeyRound, LogOut, Mail, MailCheck, Play, ShieldAlert, ShieldCheck, Ticket, UserPlus, UserRound, Users, Wrench, X, Zap } from 'lucide-react'
import { API_BASE, COOKIE_SESSION_PREFIX, USER_SESSION_KEY, clearDemoCredentials, clearUserSessionToken, saveUserSessionToken, userSessionToken } from './api'
import {withRequestDeadline} from './browser-request'
import {applyPageMetadataForPath} from './public-page-metadata'
import {PASSWORD_MAX_LENGTH, passwordPolicyError, passwordRules} from './password-policy'
import {MARKETING_CONSENT_TEXT} from './compliance-content'
import LanguagePicker from './LanguagePicker'
import AccountLanguageSync from './AccountLanguageSync'
import {currentLang, setLang} from './i18n'
import {CUSTOMER_ORIGIN, redirectStaffPathToAdminOrigin, staffSurfacePath, staffUrl, type Surface} from './account-surface'
import {authenticatedPath, type AccountRole} from './account-role'
import ProfileSettings, {AccountRecoveryScreen} from './ProfileSettings'
import { AUTH_PANEL_MARKETS, LIVE_MARKET_CONFIG } from './live-market-config'
import {checkEmail} from './email-check'
import {takeReturn} from './guest-mode'
import TickerTape from './TickerTape'
import { useShowcaseVisible } from './instagram-showcase-visibility'
import TopMovers from './TopMovers'
import MaintenanceCountdown from './MaintenanceCountdown'
import { type LiveTickerData, type LiveTickerStatus, useLiveTickers } from './use-live-tickers'
import { useTopMovers } from './use-top-movers'
import '@fontsource-variable/plus-jakarta-sans'
import './auth.css'
import './login-clean.css'

// Yönetim panelleri tembel yüklenir: müşteri paketine girmez, yalnızca ilgili yol açılınca indirilir.
const AdminPanel = lazy(() => import('./AdminPanel'))
const InstagramShowcasePhone = lazy(() => import('./InstagramShowcasePhone'))
const ModeratorPanel = lazy(() => import('./ModeratorPanel'))
const RequiredTwoFactor = lazy(() => import('./RequiredTwoFactor'))
const staffFallback = <main className="authLoading"><div className="authLoader"><LoaderCircle className="spin"/><b>Yükleniyor…</b></div></main>
// Yönetim girişinin solundaki sabit günlük hatırlatmalar (herkese açık sayfa: gerçek görev sayısı veya sistem durumu içermez).
const STAFF_REMINDERS = [
  {icon: Mail, title: 'Check your emails', detail: 'Review and respond to important messages.'},
  {icon: FileText, title: 'Review payment requests', detail: 'Verify uploaded receipts and check pending payments.'},
  {icon: ShieldCheck, title: 'Check the approval queue', detail: 'Ensure no important requests are overlooked.'},
  {icon: Activity, title: 'Monitor system health', detail: 'Check system status, APIs and recent errors.'},
  {icon: Users, title: 'Review user reports', detail: 'Handle support cases and account issues.'},
  {icon: Flag, title: 'Report issues', detail: 'Report bugs or unusual activity to the administrator.'},
]

type User = { id:string; email:string; display_name:string; role:AccountRole; active:boolean; email_verified?:boolean }
type Session = { user:User; maintenance?:{mode:string}; two_factor_setup_required?:boolean }
type Mode = 'login'|'register'|'bootstrap'|'forgot'|'reset'|'verify'|'google-consent'|'mfa'
type AuthResult = {token: string; user: User; remember?: boolean; email_verification_v2_enabled?: boolean; two_factor_setup_required?: boolean} | {mfa_required: true; challenge_id: string}


// Only Playwright's dedicated `--mode test` run bypasses login (it mocks every API response).
// Regular local dev must go through the real login/register flow so a genuine session token exists.
const PLAYWRIGHT_TEST_MODE_AUTO_ACCESS = import.meta.env.MODE === 'test'
const LOCAL_OWNER_SETUP_PAGE = import.meta.env.DEV && API_BASE === '/api' && ['localhost','127.0.0.1','[::1]'].includes(window.location.hostname) && window.location.pathname === '/local-owner-setup'

function AuthSparkline({points,positive}:{points:number[];positive:boolean}) {
  const coordinates = points.map((point,index) => `${4 + index * 10},${point}`).join(' ')
  return <svg className={`authSparkline ${positive ? 'isPositive' : 'isNegative'}`} viewBox="0 0 98 40" role="img" aria-label="Piyasa eğilim grafiği"><polyline points={coordinates} fill="none" vectorEffect="non-scaling-stroke"/></svg>
}

function formatPanelPrice(symbol:string,price:number) {
  return symbol === 'USDTTRY' ? `₺${price.toFixed(4)}` : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(price)
}

function AuthMarketCards({data,status}:{data:LiveTickerData;status:LiveTickerStatus}) {
  return <div className="authMarketGrid">{AUTH_PANEL_MARKETS.map(config => { const ticker = data[config.symbol]; const history = ticker?.history.slice(-10) || []; const low = Math.min(...history); const high = Math.max(...history); const range = high - low || 1; const points = history.map(value => 8 + ((high - value) / range) * 24); return <article className={`authMarketCard ${ticker?.flash ? `isFlash-${ticker.flash}` : ''}`} key={config.symbol} aria-label={`${config.displaySymbol} ${config.name} piyasa kartı`}><div className="authMarketTop"><div><b>{config.displaySymbol}</b><small>{config.name}</small></div><div className="authMarketQuoteStatus">{ticker && <span className={ticker.changePercent >= 0 ? 'isPositive' : 'isNegative'}>{ticker.changePercent >= 0 ? '▲' : '▼'} {Math.abs(ticker.changePercent).toFixed(2)}%</span>}<i className={`authMarketStatus status-${status}`}><i/> {status === 'live' ? 'CANLI' : status === 'offline' ? 'ÇEVRİMDIŞI' : 'BAĞLANIYOR'}</i></div></div><div className="authMarketBottom">{ticker ? <strong aria-live="off">{formatPanelPrice(config.symbol,ticker.price)}</strong> : <i className="authMarketSkeleton"/>}{ticker ? <AuthSparkline points={points} positive={ticker.changePercent >= 0}/> : <i className="authSparklineSkeleton"/>}</div><small className="authMarketNote">Veriler Binance'ten alınır, bilgi amaçlıdır, yatırım tavsiyesi değildir.</small></article> })}</div>
}

// Açılış ekranı: siyah zemin, işaretin etrafında dönen ince halka. 250 ms'den kısa sürerse görünmez (CSS gecikmesi);
// uzarsa altta "Bağlanıyor…", takılırsa "Yeniden dene" çıkar.
function AuthBootScreen({onRetry}:{onRetry?:() => void}) {
  const [elapsed,setElapsed] = useState(0)
  useEffect(() => {
    const started = performance.now()
    const timer = window.setInterval(() => setElapsed(performance.now() - started),400)
    return () => window.clearInterval(timer)
  },[])
  const waiting = elapsed >= 3000
  const slow = elapsed >= 8000
  return <main className="authLoading authBoot" role="status" aria-live="polite" aria-busy="true">
    <div className="authBootInner">
      {/* İşaret ve yazı sitedeki logonun kendisinden kesilir; halka işaretin etrafında döner. */}
      <div className="authBootEmblem" aria-hidden="true">
        <svg className="authBootRing" viewBox="0 0 120 120"><circle className="track" cx="60" cy="60" r="56"/><circle className="arc" cx="60" cy="60" r="56"/></svg>
        <svg className="authBootMark" viewBox="6 3 211 211"><image href="/kaistrade-logo-trim.png" width="896" height="216"/></svg>
      </div>
      <svg className="authBootName" viewBox="258 42 636 122" role="img" aria-label="KaisTrade"><image href="/kaistrade-logo-trim.png" width="896" height="216"/></svg>
      {waiting && <div className="authBootFoot">
        <span>{slow ? 'Sunucu geç yanıt veriyor, bağlantı yeniden deneniyor…' : 'Bağlanıyor…'}</span>
        {slow && onRetry && <button type="button" onClick={onRetry}>Yeniden dene</button>}
      </div>}
    </div>
  </main>
}

function EthGlyph(props:{'aria-hidden'?:'true'}) {
  return <svg viewBox="0 0 24 24" {...props}><path fill="#d9e2ee" d="M12 1.5 5.2 12.2 12 16.1l6.8-3.9z"/><path fill="#f4f7fb" d="M12 1.5v14.6l6.8-3.9z"/><path fill="#aebccd" d="M12 17.5 5.2 13.6 12 22.5l6.8-8.9z"/><path fill="#d9e2ee" d="M12 17.5v5l6.8-8.9z"/></svg>
}

function BnbGlyph(props:{'aria-hidden'?:'true'}) {
  return <svg viewBox="0 0 24 24" fill="#fff" {...props}><path d="M12 3.2 9.6 5.6 12 8l2.4-2.4zM6.2 8.6 3.8 11 6.2 13.4 8.6 11zM17.8 8.6 15.4 11l2.4 2.4 2.4-2.4zM12 10l-1.2 1.2L12 12.4l1.2-1.2zM9.6 13.6 12 16l2.4-2.4 2.4 2.4L12 20.8 7.2 16z" fillRule="evenodd"/></svg>
}

function AuthCoinScreen({data:liveData,status}:{data:LiveTickerData;status:LiveTickerStatus}) {
  const [paused,setPaused] = useState(false)
  // Kayan şerit her fiyat değişiminde yeniden çizilirse iPhone'da takılıyor; fiyatları 3 sn'de bir yenile.
  const latestRef = useRef(liveData)
  useEffect(() => { latestRef.current = liveData }, [liveData])
  const [snapshot,setSnapshot] = useState(liveData)
  useEffect(() => { const timer = window.setInterval(() => setSnapshot(latestRef.current), 3000); return () => window.clearInterval(timer) }, [])
  const data = Object.keys(snapshot).length ? snapshot : liveData
  // iPhone Safari çok geniş, CSS ile kayan katmanı eksik çiziyor (şeridin bir kısmı boş/silik kalıyor).
  // Bunun yerine görünür alanı kaydırıyoruz: yalnızca küçük pencere yeniden çizilir.
  const viewportRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || paused) return
    const speed = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 30 : 60
    let frame = 0
    let last = performance.now()
    let position = viewport.scrollLeft
    const step = (now:number) => {
      const elapsed = Math.min(64, now - last)
      last = now
      const group = viewport.querySelector<HTMLElement>('.authCoinGroup')?.offsetWidth || 0
      position += speed * elapsed / 1000
      if (group > 0 && position >= group) position -= group
      viewport.scrollLeft = position
      frame = window.requestAnimationFrame(step)
    }
    frame = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(frame)
  }, [paused])
  return <div className="authCoinScreen">
    <header><div><span className={`authCoinLive status-${status}`}/><h2>Canlı piyasa</h2><small>{status === 'live' ? 'CANLI' : status === 'offline' ? 'ÇEVRİMDIŞI' : 'BAĞLANIYOR'}</small></div><button type="button" onClick={() => setPaused(value => !value)} aria-label={paused ? 'Coin akışını devam ettir' : 'Coin akışını duraklat'} title={paused ? 'Devam et' : 'Duraklat'} aria-pressed={paused}>{paused ? <Play/> : <svg className="authPauseGlyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="2.5" width="6.5" height="19" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2"/><rect x="14" y="2.5" width="6.5" height="19" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2"/></svg>}</button></header>
    <div className="authCoinViewport" ref={viewportRef}><div className="authCoinTrack" data-paused={paused}>{[false,true].map(duplicate => <div className="authCoinGroup" key={String(duplicate)} aria-hidden={duplicate || undefined}>{LIVE_MARKET_CONFIG.map(config => { const ticker = data[config.symbol]; const Icon = config.symbol === 'BTCUSDT' ? Bitcoin : config.symbol === 'ETHUSDT' ? EthGlyph : config.symbol === 'BNBUSDT' ? BnbGlyph : config.kind === 'fiat' ? CircleDollarSign : Coins; return <div className="authCoinQuote" key={config.symbol}><span className="authCoinAvatar" data-symbol={config.symbol}><Icon aria-hidden="true"/></span><div><b>{config.displaySymbol}</b><small>{config.name}</small></div><div className="authCoinNumbers">{ticker ? <><strong>{formatPanelPrice(config.symbol,ticker.price)}</strong><span className={ticker.changePercent >= 0 ? 'isPositive' : 'isNegative'}>{ticker.changePercent >= 0 ? '+' : ''}{ticker.changePercent.toFixed(2)}%</span></> : <span className="authCoinPending">—</span>}</div></div> })}</div>)}</div></div>
  </div>
}

function AuthIntroPanel({data,status,movers,premium = false,onBrand}:{data:LiveTickerData;status:LiveTickerStatus;movers:ReturnType<typeof useTopMovers>;premium?:boolean;onBrand?:() => void}) {
  return <section className="authIntro">
    <div className="authIntroCopy"><h1 className="authLogoHeading"><span className="authBrandMark" role="link" tabIndex={0} aria-label="Ana sayfaya git" onClick={() => onBrand ? onBrand() : window.location.assign('/')} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (onBrand) onBrand(); else window.location.assign('/') } }}><img src="/kaistrade-logo.png" alt="KaisTrade"/></span></h1>{premium && <h2 className="authPremiumTitle"><span className="authWordmark" aria-label="KaisTrade" translate="no" data-i18n-skip><b>Kais</b><i>Trade</i></span><span>Piyasanın ritmini yakalayın.</span></h2>}<p>Hızlı kararlar, berrak analiz ve güvenli işlem akışı için ihtiyacınız olan her şey tek çalışma alanında.</p></div>
    {!premium && <div className="authFeatureList"><span><Zap/> Hızlı işlem</span><span><BarChart3/> Gelişmiş analiz</span><span><ShieldCheck/> Güvenli altyapı</span></div>}
    <AuthMarketCards data={data} status={status}/>
    <TopMovers movers={movers} autoScroll={premium}/>
    {premium && <div className="authFeatureList"><span><Zap/> Hızlı işlem</span><span><BarChart3/> Gelişmiş analiz</span><span><ShieldCheck/> Güvenli altyapı</span></div>}
    <div className="authTrustBadges"><span><ShieldCheck/> Hesap yönetimi</span><span><KeyRound/> E-posta ile giriş</span><span><Activity/> Risk bilgilendirmesi</span></div>
    <div className="authCandlePattern" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/></div>
  </section>
}

/** 18:00–06:00 arası gece teması. */
function isNightNow() { const hour = new Date().getHours(); return hour >= 18 || hour < 6 }

function LoginMarketShell({children}:{children:(market:{data:LiveTickerData;status:LiveTickerStatus;movers:ReturnType<typeof useTopMovers>}) => ReactNode}) {
  const live = useLiveTickers(LIVE_MARKET_CONFIG.map(config => config.symbol))
  const movers = useTopMovers()
  const [night,setNight] = useState(() => isNightNow())
  useEffect(() => { const timer = window.setInterval(() => setNight(isNightNow()),60_000); return () => window.clearInterval(timer) },[])
  return <div className={`authRoot${night ? ' authNight' : ''}`}><TickerTape data={live.data} status={live.status}/>{children({data:live.data,status:live.status,movers})}<footer className="authFooter"><span>© 2026 KaisTrade. Tüm hakları saklıdır.</span><a href="/privacy">Gizlilik Politikası</a><a href="/terms">Kullanım Şartları</a><a href="/risk">Risk Uyarısı</a></footer></div>
}

function detail(payload:unknown):string {
  if (payload && typeof payload === 'object' && 'detail' in payload) {
    const value = (payload as {detail:unknown}).detail
    if (typeof value === 'string') return value
  }
  return 'İşlem tamamlanamadı. Bilgilerinizi kontrol edip tekrar deneyin.'
}

class AuthRequestError extends Error {
  constructor(message:string, readonly status:number, readonly retryAfter = 0, readonly emailDelivery = false) { super(message) }
}

const EMPTY_REGISTRATION = {display_name:'',email:'',password:'',confirm_password:'',terms_accepted:false,marketing_accepted:false}

function TermsConsent({accepted,marketingAccepted,error,onChange,onMarketingChange}:{accepted:boolean;marketingAccepted:boolean;error:string;onChange:(value:boolean)=>void;onMarketingChange:(value:boolean)=>void}) {
  return <div className="authConsentGroup"><label className={`authCheck authConsent ${error ? 'authCheckError' : ''}`}><input type="checkbox" checked={accepted} aria-invalid={Boolean(error)} aria-describedby={error ? 'auth-terms-error' : undefined} onChange={event => onChange(event.target.checked)}/>{/* Cümle içinde bağlantı olduğu için sözlükle parça parça çevrilemez; iki dilde ayrı yazılır. */}
<span translate="no">{currentLang() === 'en'
  ? <>I have read and accept the KaisTrade <a href="/terms" target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>User Agreement</a>. I have been informed about the <a href="/privacy" target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>Privacy Policy</a>.</>
  : <>KaisTrade <a href="/terms" target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>Kullanıcı Sözleşmesi</a>'ni okudum ve kabul ediyorum. <a href="/privacy" target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>Gizlilik Politikası</a> hakkında bilgilendirildim.</>}</span></label>{error && <p id="auth-terms-error" className="authInlineError" role="alert">{error}</p>}<label className="authCheck authConsent authMarketingConsent"><input type="checkbox" checked={marketingAccepted} onChange={event => onMarketingChange(event.target.checked)}/><span>{MARKETING_CONSENT_TEXT}<small>İsteğe bağlı · Üyelik erişiminizi etkilemez.</small></span></label></div>
}

async function request<T>(path:string, options:RequestInit = {}):Promise<T> {
  return withRequestDeadline(async signal => {
    const headers = new Headers(options.headers)
    if (options.body) headers.set('Content-Type','application/json')
    const response = await fetch(`${API_BASE}/v22${path}`, {...options, headers, signal})
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const retryHeader = Number(response.headers.get('Retry-After'))
      const retryAfter = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.min(Math.ceil(retryHeader),86400) : 0
      if (response.headers.get('X-Email-Delivery-Error') === '1') throw new AuthRequestError(detail(payload), response.status, retryAfter, true)
      if (response.status === 409) throw new AuthRequestError('Bu e-posta adresiyle zaten bir hesap bulunuyor.', response.status)
      if (response.status >= 500) throw new AuthRequestError('Sunucuda geçici bir sorun oluştu. Lütfen biraz sonra tekrar deneyin.', response.status)
      throw new AuthRequestError(detail(payload), response.status, retryAfter)
    }
    return payload as T
  },{signal:options.signal ?? undefined})
}

const GoogleMark = () => <svg className="authGoogleMark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>

function strength(password:string):{label:string;score:number} {
  const score = passwordRules(password).filter(([,passed]) => passed).length
  return {score, label:score < 3 ? 'Zayıf' : score < 5 ? 'Orta' : 'Güçlü'}
}

function MaintenanceScreen({mode}:{mode:string}) {
  const emergency = mode === 'EMERGENCY'
  return <main className={`authMaintenance${emergency ? ' emergency' : ''}`}>
    <section className="authMaintenancePanel" role="status" aria-live="polite">
      <img className="authMaintenanceLogo" src="/kaistrade-logo-trim.png" alt="KaisTrade" width={896} height={216}/>
      <div className="authMaintenanceMark" aria-hidden="true">{emergency ? <ShieldAlert/> : <Wrench/>}</div>
      <h1>{emergency ? 'SİSTEM GEÇİCİ OLARAK KULLANILAMIYOR' : 'SİSTEM BAKIMDA'}</h1>
      <p>{emergency ? 'Sistem şu anda korunuyor.' : 'Kısa bir sistem bakımı yapıyoruz.'}</p>
      <div className="authMaintenanceStatus"><i/>{emergency ? 'Koruma modu aktif' : 'Bakım devam ediyor'}</div>
      <p className="authMaintenanceNote">{emergency ? 'Yeni işlem girişleri geçici olarak kapalı. Mevcut pozisyonlar ve koruma mekanizmaları aktif çalışmaya devam ediyor.' : 'Yeni işlem girişleri geçici olarak kapalı. Mevcut pozisyonlar ve risk korumaları aktif.'}</p>
      <p className="authMaintenanceHint">Lütfen kısa süre sonra tekrar deneyin.</p>
    </section>
  </main>
}



export default function AuthGate({children,surface='customer'}:{children:ReactNode;surface?:Surface}) {
  const greeting = useGreeting()
  const [token,setToken] = useState(userSessionToken())
  const [session,setSession] = useState<Session|null>(null)
  const [mode,setMode] = useState<Mode>(() => new URLSearchParams(location.search).has('mfa_challenge') ? 'mfa' : surface === 'admin' ? 'login' : window.location.pathname === '/register' || window.location.pathname === '/davet' ? 'register' : window.location.pathname === '/forgot-password' ? 'forgot' : window.location.pathname === '/reset-password' ? 'reset' : window.location.pathname === '/verify-email' ? 'verify' : 'login')
  const showcaseVisible = useShowcaseVisible() && surface === 'customer'
  useEffect(() => {
    // Yönetim yüzeyi müşteri sayfa başlıklarını/arama motoru etiketlerini almaz (admin.html noindex kalır).
    if (surface === 'admin') document.title = 'KaisTrade Yönetim'
    else applyPageMetadataForPath(window.location.pathname)
  })
  const isRegistration = mode === 'register' || mode === 'bootstrap'
  const isGoogleConsent = mode === 'google-consent'
  const [ownerSetupAvailable,setOwnerSetupAvailable] = useState(false)
  const [busy,setBusy] = useState(true)
  const [sessionLoading,setSessionLoading] = useState(true)
  const [sessionUnavailable,setSessionUnavailable] = useState(false)
  const sessionRequest = useRef<AbortController|null>(null)
  const sessionSequence = useRef(0)
  const [submitFailed,setSubmitFailed] = useState(false)
  const [message,setMessage] = useState('Oturum doğrulanıyor…')
  const [showPassword,setShowPassword] = useState(false)
  const [showConfirmPassword,setShowConfirmPassword] = useState(false)
  const [remember,setRemember] = useState(true)
  // Yönetim girişi: günlük kontrol listesi masaüstünde açık, telefonda (<768px) varsayılan kapalı ve açılıp kapanabilir.
  const [checklistOpen,setChecklistOpen] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(min-width: 768px)').matches)
  useEffect(() => {
    if (surface !== 'admin' || !window.matchMedia) return
    const query = window.matchMedia('(min-width: 768px)')
    const sync = () => { if (query.matches) setChecklistOpen(true) }
    query.addEventListener?.('change', sync)
    return () => query.removeEventListener?.('change', sync)
  }, [surface])
  const [googleReturn] = useState(() => {
    const parameters = new URLSearchParams(window.location.search)
    return {result:parameters.get('google_login'),remember:parameters.get('google_remember') === '1'}
  })
  const [login,setLogin] = useState(() => {
    const email = sessionStorage.getItem('kaistrade-verification-login-email') || ''
    return {email,password:''}
  })
  useEffect(() => {sessionStorage.removeItem('kaistrade-verification-login-email')}, [])
  const [mfaChallenge,setMfaChallenge] = useState(() => new URLSearchParams(location.search).get('mfa_challenge') || '')
  const [mfaCode,setMfaCode] = useState('')
  const [enrollmentRecoveryCodes,setEnrollmentRecoveryCodes] = useState<string[]>([])
  const [register,setRegister] = useState({...EMPTY_REGISTRATION})
  const [email,setEmail] = useState('')
  const queryToken = new URLSearchParams(window.location.search).get('token') || ''
  const [resetToken,setResetToken] = useState(window.location.pathname === '/reset-password' ? queryToken : '')
  const [verificationLinkToken,setVerificationLinkToken] = useState(window.location.pathname === '/verify-email' ? queryToken : '')
  const [verificationStatusToken,setVerificationStatusToken] = useState('')
  const [verificationInput,setVerificationInput] = useState('')
  const [resetPassword,setResetPassword] = useState({password:'',confirm_password:'',totp_code:''})
  const [fieldErrors,setFieldErrors] = useState<Record<string,string>>({})
  const [termsError,setTermsError] = useState('')
  const [verificationNotice,setVerificationNotice] = useState(false)
  const [verificationMailFailed,setVerificationMailFailed] = useState(false)
  const [resendSeconds,setResendSeconds] = useState(0)
  const registrationFormRef = useRef<HTMLFormElement>(null)
  const autoVerificationStarted = useRef(false)
  const [autoVerifying,setAutoVerifying] = useState(false)
  const sessionRoleRef = useRef<string|null>(null)
  const sessionMaintenanceRef = useRef<string|null>(null)
  const [expiredMemberMaintenance,setExpiredMemberMaintenance] = useState<string|null>(null)
  const [memberMenuOpen,setMemberMenuOpen] = useState(false)
  const memberTriggerRef = useRef<HTMLButtonElement>(null)
  const memberMenuRef = useRef<HTMLDivElement>(null)
  const [memberMenuPosition,setMemberMenuPosition] = useState({top:0,left:12,center:0,scrim:56})
  const [profileHeaderSlot,setProfileHeaderSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    if (resendSeconds <= 0) return
    const timer = window.setInterval(() => setResendSeconds(seconds => Math.max(0,seconds - 1)),1000)
    return () => window.clearInterval(timer)
  },[resendSeconds])

  const resendVerification = async () => {
    if (busy || resendSeconds > 0 || !verificationStatusToken) return
    setBusy(true); setSubmitFailed(false); setResendSeconds(60)
    try {
      const result = await request<{message:string;retry_after:number}>('/auth/resend-verification',{method:'POST',body:JSON.stringify({token:verificationStatusToken,language:currentLang()})})
      if (!result || typeof result.message !== 'string' || !Number.isFinite(result.retry_after) || result.retry_after < 0) throw new AuthRequestError('Doğrulama mailinin sonucu doğrulanamadı. Lütfen tekrar dene.',502)
      setMessage(result.message); setVerificationNotice(true); setVerificationMailFailed(false); setResendSeconds(Math.max(60,result.retry_after))
    } catch (error) {
      setSubmitFailed(true); setVerificationNotice(false); setVerificationMailFailed(true)
      setMessage(error instanceof Error ? error.message : 'Doğrulama maili gönderilemedi.')
      if (error instanceof AuthRequestError && error.retryAfter) setResendSeconds(Math.max(60,error.retryAfter))
    } finally { setBusy(false) }
  }

  useEffect(() => {
    if (!LOCAL_OWNER_SETUP_PAGE) {
      setOwnerSetupAvailable(false)
      setMode(current => current === 'bootstrap' ? 'login' : current)
      return
    }
    let active = true
    request<{setup_required:boolean;auth_available:boolean}>('/public')
      .then(result => { if (active) setOwnerSetupAvailable(result.setup_required && result.auth_available) })
      .catch(() => { if (active) setOwnerSetupAvailable(false) })
    return () => { active = false }
  },[])

  useEffect(() => {
    let currentApp:HTMLElement|null = null
    let appObserver:MutationObserver|undefined
    const updateProfileHeaderSlot = () => {
      const slot = currentApp?.querySelector<HTMLElement>('.masterReferenceAnalysis .masterTradeProfileSlot')
        || currentApp?.querySelector<HTMLElement>('.v26HomeHeader .v26HeaderProfileSlot')
        || null
      setProfileHeaderSlot(current => current === slot ? current : slot)
    }
    const observeApp = () => {
      const app = document.querySelector<HTMLElement>('#root > main.v26App')
      if (app !== currentApp) {
        appObserver?.disconnect()
        currentApp = app
        if (app) {
          appObserver = new MutationObserver(updateProfileHeaderSlot)
          appObserver.observe(app,{childList:true,subtree:true})
        }
      }
      updateProfileHeaderSlot()
    }
    const root = document.getElementById('root')
    const rootObserver = new MutationObserver(observeApp)
    if (root) rootObserver.observe(root,{childList:true})
    observeApp()
    window.addEventListener('resize',observeApp)
    return () => {
      rootObserver.disconnect()
      appObserver?.disconnect()
      window.removeEventListener('resize',observeApp)
    }
  },[busy])

  useEffect(() => {
    if (!memberMenuOpen) return
    const updateMenuPosition = () => {
      const trigger = memberTriggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const menuWidth = window.innerWidth <= 600 ? 300 : 276
      // Telefon paneli: ok tetikleyicinin merkezine, bulanık perde ise üst menünün altından başlar (üst menü net kalır).
      const header = document.querySelector('.v26Header')
      setMemberMenuPosition({top:rect.bottom + 9,left:Math.min(Math.max(12,rect.right - menuWidth),Math.max(12,window.innerWidth - menuWidth - 12)),center:rect.left + rect.width / 2,scrim:Math.max(0,Math.round(header?.getBoundingClientRect().bottom ?? rect.bottom))})
    }
    const closeMenu = (event:MouseEvent) => {
      const target = event.target as Node
      if (!memberTriggerRef.current?.contains(target) && !memberMenuRef.current?.contains(target)) setMemberMenuOpen(false)
    }
    const closeOnEscape = (event:KeyboardEvent) => { if (event.key === 'Escape') setMemberMenuOpen(false) }
    updateMenuPosition()
    document.addEventListener('mousedown',closeMenu)
    document.addEventListener('keydown',closeOnEscape)
    window.addEventListener('resize',updateMenuPosition)
    window.addEventListener('scroll',updateMenuPosition,true)
    return () => { document.removeEventListener('mousedown',closeMenu); document.removeEventListener('keydown',closeOnEscape); window.removeEventListener('resize',updateMenuPosition); window.removeEventListener('scroll',updateMenuPosition,true) }
  },[memberMenuOpen])

  const loadSession = async (value:string, persist?:boolean) => {
    sessionRequest.current?.abort()
    const controller = new AbortController()
    sessionRequest.current = controller
    const sequence = ++sessionSequence.current
    setBusy(true); setSessionUnavailable(false)
    try {
      const current = await request<Session>('/session', {...(value ? {headers:{Authorization:`Bearer ${value}`}} : {}),signal:controller.signal})
      if (controller.signal.aborted || sequence !== sessionSequence.current) return
      const marker = `${COOKIE_SESSION_PREFIX}${current.user.id}`
      saveUserSessionToken(marker, persist ?? Boolean(localStorage.getItem(USER_SESSION_KEY)))
      setToken(marker)
      setSession(current); setMessage('')
    } catch (error) {
      if (controller.signal.aborted || sequence !== sessionSequence.current) return
      const unavailable = !(error instanceof AuthRequestError && [401,403].includes(error.status))
      if (!unavailable) { clearUserSessionToken(); setToken('') }
      setSession(null); setSessionUnavailable(unavailable); setSubmitFailed(unavailable)
      setMessage(!unavailable && !value ? '' : error instanceof Error ? error.message : 'Oturum açmak için devam edin.')
    } finally {
      if (!controller.signal.aborted && sequence === sessionSequence.current) { setBusy(false); setSessionLoading(false) }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const parameters = new URLSearchParams(window.location.search)
    const googleResult = googleReturn.result
    const googleRemember = googleReturn.remember
    if (googleResult || mfaChallenge) {
      parameters.delete('google_login'); parameters.delete('google_remember')
      parameters.delete('mfa_challenge')
      const query = parameters.toString()
      history.replaceState(null,'',`${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
    }
    const restore = async () => {
      if (mfaChallenge) {setMode('mfa'); setRemember(googleRemember); setBusy(false); setSessionLoading(false); return}
      if (googleResult === 'consent') {
        try {
          const pending = await request<{email:string;display_name:string}>('/auth/google/pending',{signal:controller.signal})
          if (controller.signal.aborted) return
          setRegister({...EMPTY_REGISTRATION,display_name:pending.display_name,email:pending.email})
          setMode('google-consent'); setMessage('Google hesabınız doğrulandı. Kaydı tamamlamak için koşulları kabul edin.')
        } catch (error) {
          if (controller.signal.aborted) return
          setSubmitFailed(true); setMessage(error instanceof Error ? error.message : 'Google kayıt isteği doğrulanamadı.')
        } finally { if (!controller.signal.aborted) { setBusy(false); setSessionLoading(false) } }
        return
      }
      await loadSession(token,googleResult === 'success' ? googleRemember : undefined)
      if (!controller.signal.aborted && googleResult && googleResult !== 'success') {
        const errors:Record<string,string> = {
          invalid_attempt:'Google giriş isteği geçersiz, kullanılmış veya süresi dolmuş. Yeniden deneyin.',
          cancelled:'Google girişi iptal edildi.',
          account_link_required:'Bu e-postayla mevcut hesabınız var. E-posta/parola ile giriş yapın; Google hesabı otomatik bağlanmaz.',
          account_unavailable:'Bu hesap Google girişi için kullanılamıyor.',
          service_unavailable:'Google giriş servisi şu anda kullanılamıyor.',
        }
        setSubmitFailed(true); setMessage(errors[googleResult] || 'Google kimliği doğrulanamadı. Yeniden deneyin.')
      }
    }
    void restore()
    return () => { controller.abort(); sessionRequest.current?.abort() }
  }, [])

  useEffect(() => { sessionRoleRef.current = session?.user.role ?? null; sessionMaintenanceRef.current = session?.maintenance?.mode ?? null }, [session])

  // An expired member can keep the maintenance screen, but never the private session.
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    let polling = false
    const pollMaintenance = async () => {
      if (document.visibilityState === 'hidden') return
      if (polling) return
      polling = true
      const sequence = sessionSequence.current
      try {
        const {response,current} = await withRequestDeadline(async signal => {
          const response = await fetch(`${API_BASE}/v22/session`,{headers:{Authorization:`Bearer ${token}`},signal})
          const current = response.ok ? await response.json() as Session : null
          return {response,current}
        },{signal:controller.signal})
        if (controller.signal.aborted || sequence !== sessionSequence.current) return
        if (response.status === 401) {
          const mode = sessionMaintenanceRef.current
          if (sessionRoleRef.current !== 'OWNER' && (mode === 'MAINTENANCE' || mode === 'EMERGENCY')) setExpiredMemberMaintenance(mode)
          finishSession()
          return
        }
        if (!response.ok) { console.warn('Session refresh failed:', response.status); return }
        if (current) setSession(previous => previous ? {...previous,maintenance:current.maintenance} : previous)
      } catch (error) {
        if (controller.signal.aborted || sequence !== sessionSequence.current) return
        console.warn('Session refresh failed:', error instanceof Error ? error.name : 'SessionRefreshError')
      } finally {
        polling = false
      }
    }
    const timer = window.setInterval(() => void pollMaintenance(),45000)
    return () => { controller.abort(); window.clearInterval(timer) }
  },[token])

  useEffect(() => {
    if (mode !== 'verify' || autoVerificationStarted.current) return
    if (!verificationLinkToken && !verificationStatusToken) return
    autoVerificationStarted.current = true
    setAutoVerifying(true)
    let active = true
    let checkingStatus = false
    const verifyEmailLink = async () => {
      try {
        await request('/auth/verify-email',{method:'POST',body:JSON.stringify({token:verificationLinkToken})})
        if (active) { setVerificationLinkToken(''); setMessage('E-posta doğrulandı. Şimdi giriş yapabilirsiniz.'); setMode('login') }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'İşlem başarısız.')
      }
      if (active) setAutoVerifying(false)
    }
    const checkStatus = async () => {
      if (checkingStatus) return
      checkingStatus = true
      try {
        const result = await request<{verified:boolean}>(`/auth/verification-status?token=${encodeURIComponent(verificationStatusToken)}`)
        if (active && result.verified) {
          setVerificationStatusToken(''); setMessage('E-posta doğrulandı. Şimdi giriş yapabilirsiniz.'); setMode('login')
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'İşlem başarısız.')
      } finally {
        checkingStatus = false
        if (active) setAutoVerifying(false)
      }
    }
    if (verificationLinkToken) void verifyEmailLink()
    else {
      void checkStatus()
      const interval = window.setInterval(() => void checkStatus(),4000)
      return () => { active = false; window.clearInterval(interval) }
    }
    return () => { active = false }
  },[mode,verificationLinkToken,verificationStatusToken])

  const validateForm = ():boolean => {
    const errors:Record<string,string> = {}
    const emailValue = mode === 'login' ? login.email : isRegistration || mode === 'forgot' ? (isRegistration ? register.email : email) : ''
    if (mode === 'login' || isRegistration || mode === 'forgot') {
      if (!emailValue.trim()) errors.email = 'E-posta girin.'
      else if (!/^\S+@\S+\.\S+$/.test(emailValue)) errors.email = 'E-posta geçersiz.'
      else if (isRegistration) {
        // Kayıtta yazım hatalı adresi (ör. gmail.con, ıcloud.com) baştan reddet: doğrulama maili hiç ulaşmaz.
        const check = checkEmail(emailValue)
        if (check.status !== 'ok' && check.status !== 'maybe') errors.email = check.status === 'disposable' ? 'Geçici e-posta adresleri kabul edilmiyor.' : check.suggestion ? `E-posta hatalı görünüyor. Bunu mu demek istedin: ${check.suggestion}` : 'E-posta geçersiz.'
      }
    }
    if (mode === 'login' && !login.password) errors.password = 'Parola girin.'
    if (mode === 'mfa' && !mfaCode.trim()) errors.mfa = 'Authenticator veya kurtarma kodunu girin.'
    if (isRegistration) {
      const missingPasswordRules = passwordRules(register.password).filter(([,passed]) => !passed).map(([label]) => label)
      if (!register.password) errors.password = 'Şifrenizi girin.'
      else if (!passwordRules(register.password).every(([,passed]) => passed)) errors.password = `Eksik parola şartları: ${missingPasswordRules.join(', ')}.`
      if (!register.confirm_password) errors.confirm_password = 'Şifrenizi tekrar girin.'
      else if (register.password !== register.confirm_password) errors.confirm_password = 'Şifreler eşleşmiyor.'
      if (!register.terms_accepted) setTermsError("Devam etmek için Kullanıcı Sözleşmesi'ni kabul etmelisiniz.")
      else setTermsError('')
    }
    if (isGoogleConsent) setTermsError(register.terms_accepted ? '' : "Devam etmek için Kullanıcı Sözleşmesi'ni kabul etmelisiniz.")
    if (mode === 'reset') {
      const error = passwordPolicyError(resetPassword.password)
      if (error) errors.password = error
      if (!resetPassword.confirm_password) errors.confirm_password = 'Şifrenizi tekrar girin.'
      else if (resetPassword.password !== resetPassword.confirm_password) errors.confirm_password = 'Şifreler eşleşmiyor.'
    }
    if (mode === 'verify' && !verificationInput && !verificationStatusToken && !verificationLinkToken) errors.verification = 'Doğrulama kodunu girin.'
    setFieldErrors(errors)
    return !Object.keys(errors).length && (!(isRegistration || isGoogleConsent) || register.terms_accepted)
  }

  const startGoogle = async () => {
    if (busy) return
    setBusy(true); setSubmitFailed(false); setMessage('')
    try {
      const result = await request<{authorization_url:string}>('/auth/google/start',{method:'POST',body:JSON.stringify({remember})})
      const target = new URL(result.authorization_url)
      if (target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth' || target.username || target.password) throw new Error('Google giriş yönlendirmesi doğrulanamadı.')
      window.location.assign(target.href)
    } catch (error) {
      setBusy(false); setSubmitFailed(true); setMessage(error instanceof Error ? error.message : 'Google girişi başlatılamadı.')
    }
  }

  const submit = async (event:FormEvent) => {
    event.preventDefault()
    if (busy) return
    setSubmitFailed(false)
    if (!validateForm()) return
    setBusy(true); setMessage('')
    try {
      if (mode === 'login') {
        const result = await request<AuthResult>('/auth/login',{method:'POST',body:JSON.stringify({...login,remember})})
        setLogin({email:'',password:''})
        if ('mfa_required' in result) {
          setMfaChallenge(result.challenge_id); setMfaCode(''); setMode('mfa'); setMessage('Girişi tamamlamak için iki aşamalı doğrulama kodunuzu girin.')
        } else if (result.user.role !== 'OWNER' && result.user.email_verified === false) {
          if (result.email_verification_v2_enabled) {
            history.pushState(null,'','/verify-email')
            window.dispatchEvent(new Event('protrebot-email-verification'))
            return
          }
          setEmail(result.user.email); setResetToken(''); setMode('verify'); setMessage('Önce e-posta adresinizi doğrulayın. Doğrulama kodunu e-postanızdan alın.')
        } else {
          saveUserSessionToken(result.token,remember); setMemberMenuOpen(false); setToken(result.token); setSession({user:result.user,two_factor_setup_required:result.two_factor_setup_required})
        }
      } else if (mode === 'mfa') {
        const result = await request<{token:string;user:User;remember?:boolean}>('/auth/2fa/login',{method:'POST',body:JSON.stringify({challenge_id:mfaChallenge,code:mfaCode})})
        saveUserSessionToken(result.token,result.remember ?? remember)
        setMfaChallenge(''); setMfaCode(''); setMode('login')
        await loadSession(result.token,result.remember ?? remember)
      } else if (isGoogleConsent) {
        const result = await request<AuthResult>('/auth/google/complete',{method:'POST',body:JSON.stringify({terms_accepted:register.terms_accepted,marketing_accepted:register.marketing_accepted})})
        if ('mfa_required' in result) {setMfaChallenge(result.challenge_id); setMfaCode(''); setMode('mfa')}
        else {saveUserSessionToken(result.token,result.remember ?? remember); await loadSession(result.token,result.remember)}
        setRegister({...EMPTY_REGISTRATION})
        if (!('mfa_required' in result)) setMode('login')
      } else if (mode === 'bootstrap') {
        if (!ownerSetupAvailable) throw new Error('Yerel yönetici kurulumu kullanılamıyor.')
        const result = await request<{token:string;user:User;two_factor_setup_required?:boolean}>('/bootstrap',{method:'POST',body:JSON.stringify({...register,remember})})
        saveUserSessionToken(result.token,remember); setMemberMenuOpen(false); setToken(result.token); setSession({user:result.user,two_factor_setup_required:result.two_factor_setup_required}); setOwnerSetupAvailable(false)
        setRegister({...EMPTY_REGISTRATION})
      } else if (mode === 'register') {
        const result = await request<{verification_status_token?:string;message:string;email_verification_v2_enabled?:boolean}>('/auth/register',{method:'POST',body:JSON.stringify({...register,language:currentLang(),})})
        if (result.email_verification_v2_enabled) {
          setRegister({...EMPTY_REGISTRATION})
          history.pushState(null,'','/verify-email')
          window.dispatchEvent(new Event('protrebot-email-verification'))
          return
        }
        setEmail(register.email); setVerificationStatusToken(result.verification_status_token || ''); setVerificationInput(''); setVerificationNotice(true); setVerificationMailFailed(false); setResendSeconds(60); setMode('verify'); setMessage(result.message)
        setRegister({...EMPTY_REGISTRATION})
      } else if (mode === 'forgot') {
        const result = await request<{development_reset_token?:string;message:string}>('/auth/forgot-password',{method:'POST',body:JSON.stringify({email,language:currentLang()})})
        if (result.development_reset_token) setResetToken(result.development_reset_token)
        setMessage(result.message); if (result.development_reset_token) setMode('reset')
      } else if (mode === 'reset') {
        await request('/auth/reset-password',{method:'POST',body:JSON.stringify({token:resetToken,password:resetPassword.password,confirm_password:resetPassword.confirm_password,...(resetPassword.totp_code ? {totp_code:resetPassword.totp_code} : {})})})
        setMessage('Parolanız güncellendi. Giriş yapabilirsiniz.'); setMode('login')
      } else {
        await request('/auth/verify-email',{method:'POST',body:JSON.stringify({token:verificationInput})})
        setVerificationNotice(false); setMessage('E-posta doğrulandı. Şimdi giriş yapabilirsiniz.'); setMode('login')
      }
    } catch (error) {
      setSubmitFailed(true); setMessage(error instanceof Error ? error.message : 'İşlem başarısız.')
      if (mode === 'register' && error instanceof AuthRequestError && error.emailDelivery) {
        setVerificationMailFailed(true); setResendSeconds(Math.max(60,error.retryAfter))
      } else if (verificationMailFailed && error instanceof AuthRequestError && error.retryAfter) {
        setResendSeconds(error.retryAfter)
      }
    }
    finally { setBusy(false) }
  }

  const finishSession = () => {
    sessionSequence.current++
    sessionRequest.current?.abort()
    setSessionUnavailable(false)
    clearDemoCredentials(token)
    clearHomeCache()
    setLogin({email:'',password:''}); setRegister({...EMPTY_REGISTRATION})
    setEmail(''); setResetToken(''); setResetPassword({password:'',confirm_password:'',totp_code:''}); setMfaChallenge(''); setMfaCode('')
    setVerificationLinkToken(''); setVerificationStatusToken(''); setVerificationInput('')
    clearUserSessionToken(); setMemberMenuOpen(false); setToken(''); setSession(null); setMode('login'); setMessage('Oturum sonlandırıldı.')
  }
  const logout = async () => {
    const sessionToken = token
    let vaultProblem = ''
    if (sessionToken) {
      try {
        const response = await withRequestDeadline(signal => fetch(`${API_BASE}/exchange-connections/session`,{method:'DELETE',headers:{Authorization:`Bearer ${sessionToken}`},signal}))
        if (!response.ok) vaultProblem = 'Borsa oturumunun temizlenmesi doğrulanamadı.'
      } catch (error) {
        vaultProblem = 'Borsa oturumunun temizlenmesi doğrulanamadı.'
        console.warn('Exchange session logout failed:', error instanceof Error ? error.name : 'LogoutError')
      }
    }
    clearDemoCredentials(sessionToken)
    try { if (token) await request('/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${token}`}}) }
    catch (error) {
      if (error instanceof AuthRequestError && error.status === 401) { finishSession(); return }
      setMessage(error instanceof Error ? error.message : 'Sunucu oturumu kapatılamadı; yeniden deneyin.')
      console.warn('Server logout failed:', error instanceof Error ? error.message : 'LogoutError')
      return
    }
    finishSession(); setMessage(vaultProblem || 'Oturum kapatıldı.')
  }

  if (enrollmentRecoveryCodes.length) return <AccountRecoveryScreen codes={enrollmentRecoveryCodes} onSaved={() => setEnrollmentRecoveryCodes([])}/>
  if (PLAYWRIGHT_TEST_MODE_AUTO_ACCESS) return <>{children}</>
  if (!session && expiredMemberMaintenance) return <MaintenanceScreen mode={expiredMemberMaintenance}/>
  if (sessionLoading && !session) return <AuthBootScreen onRetry={() => void loadSession(token)}/>
  if (autoVerifying) return <main className="authLoading"><div className="authLoader"><MailCheck/><b>E-POSTA DOĞRULANIYOR</b><span>E-posta doğrulanıyor...</span></div></main>
  if (surface === 'admin' && !session) {
    // Yönetim girişi (admin.kaistrade.com): solda sabit günlük hatırlatmalar, sağda yalnızca e-posta + parola (+ 2FA).
    // Hatırlatmalar herkese açık sayfada olduğu için gerçek sayı/durum göstermez. Giriş, 2FA ve oturum mantığı müşteri girişiyle aynıdır;
    // parola sıfırlama ana sitedeki mevcut akışa gider. Yetki her zaman backend'de denetlenir.
    const staffMode = mode === 'mfa' ? 'mfa' : 'login'
    // data-i18n-skip: sayfa çevirmeni bu ekranın İngilizce metinlerini karışık dile çevirmesin (ör. "Sign In" → "Giriş yap").
    return <main className="staffLogin" data-i18n-skip="">
      <div className="staffLoginInner">
        <section className="staffPanel" aria-labelledby="staff-login-title">
          <div className="staffForm">
            <img className="staffFormLogo" src="/kaistrade-logo-trim.png" alt="KaisTrade" width={896} height={216}/>
            <h2 id="staff-login-title">{staffMode === 'mfa' ? 'Two-step verification' : 'Welcome Back'}</h2>
            <p className="staffFormLead">{staffMode === 'mfa' ? 'Enter the 6-digit code from your authenticator app, or a recovery code.' : 'Sign in to access the management panel.'}</p>
            <form onSubmit={event => { if (mode !== staffMode) { event.preventDefault(); setMode(staffMode); return } void submit(event) }} noValidate={staffMode === 'login'} aria-busy={busy}>
              {staffMode === 'login' && <>
                <label className={`staffField${fieldErrors.email ? ' hasError' : ''}`}><span>Email Address</span>
                  <span className="staffInput"><Mail aria-hidden="true"/><input type="email" required autoComplete="username" placeholder="Enter your email address" aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'staff-email-error' : undefined} value={login.email} onChange={event => {setLogin({...login,email:event.target.value});setFieldErrors(current => ({...current,email:''}))}}/></span>
                  {fieldErrors.email && <em id="staff-email-error" role="alert">{fieldErrors.email}</em>}</label>
                <label className={`staffField${fieldErrors.password ? ' hasError' : ''}`}><span>Password</span>
                  <span className="staffInput"><LockKeyhole aria-hidden="true"/><input data-private="true" required type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'staff-password-error' : undefined} value={login.password} onChange={event => {setLogin({...login,password:event.target.value});setFieldErrors(current => ({...current,password:''}))}}/>
                    <button type="button" className="staffReveal" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff/> : <Eye/>}</button></span>
                  {fieldErrors.password && <em id="staff-password-error" role="alert">{fieldErrors.password}</em>}</label>
                <div className="staffOptions">
                  <label className="staffCheck"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/><span>Keep me signed in on this device</span></label>
                  <a href={`${CUSTOMER_ORIGIN}/forgot-password`}>Forgot password?</a>
                </div>
              </>}
              {staffMode === 'mfa' && <label className={`staffField${fieldErrors.mfa ? ' hasError' : ''}`}><span>Verification code</span>
                <span className="staffInput"><ShieldCheck aria-hidden="true"/><input data-private="true" required autoComplete="one-time-code" inputMode="text" placeholder="Authenticator or recovery code" value={mfaCode} onChange={event => setMfaCode(event.target.value)}/></span>
                {fieldErrors.mfa && <em role="alert">{fieldErrors.mfa}</em>}</label>}
              <button type="submit" className="staffSubmit" disabled={busy} aria-busy={busy}>{busy ? 'Signing in…' : staffMode === 'mfa' ? 'Verify and Sign In' : <>Sign In <ArrowRight aria-hidden="true"/></>}</button>
            </form>
            {message && message !== 'Oturum doğrulanıyor…' && <p className={`staffMessage${submitFailed ? ' isError' : ''}`} role={submitFailed ? 'alert' : 'status'}>{message}</p>}
            {sessionUnavailable && <button type="button" className="staffSecondary" disabled={busy} onClick={() => void loadSession(token)}>Check session again</button>}
            <p className="staffNote"><LockKeyhole aria-hidden="true"/><span>Access is monitored. Never share your password or verification codes with anyone.</span></p>
          </div>
        </section>
        <section className="staffBrief" aria-labelledby="staff-brief-title">
          <div className="staffBriefBody">
            <img className="staffLogo" src="/kaistrade-logo-trim.png" alt="KaisTrade" width={896} height={216}/>
            <p className="staffEyebrow">Management panel</p>
            <h1 id="staff-brief-title">Keep everything running smoothly</h1>
            <p className="staffLead">A quick reminder of key responsibilities for administrators and moderators.</p>
            {/* Telefonda açılır-kapanır başlık; masaüstünde gizli ve liste her zaman açık (CSS). */}
            <button type="button" className="staffChecklistToggle" aria-expanded={checklistOpen} aria-controls="staff-checklist" onClick={() => setChecklistOpen(value => !value)}>
              <span>Daily Management Checklist</span>{checklistOpen ? <ChevronUp aria-hidden="true"/> : <ChevronDown aria-hidden="true"/>}
            </button>
            <ol id="staff-checklist" className="staffTasks" data-open={checklistOpen}>{STAFF_REMINDERS.map(({icon: Icon, title, detail}) => <li key={title}>
              <span className="staffTaskIcon" aria-hidden="true"><Icon/></span>
              <span className="staffTaskText"><b>{title}</b><span>{detail}</span></span>
            </li>)}</ol>
          </div>
        </section>
      </div>
      <footer className="staffFooter">© 2026 KaisTrade</footer>
    </main>
  }
  if (!session || (mode === 'reset' && resetToken) || (mode === 'forgot' && window.location.pathname === '/forgot-password')) {
    const registrationStrength = strength(register.password)
    const loginGreeting = greeting
    if (mode === 'mfa') return <><MaintenanceCountdown variant="login"/><MfaScreen code={mfaCode} onCode={value => {setMfaCode(value);setFieldErrors(current => ({...current,mfa:''}));if (submitFailed) {setSubmitFailed(false);setMessage('')}}}
      onSubmit={submit} onBack={() => {setMfaChallenge('');setMfaCode('');setMessage('');setSubmitFailed(false);setMode('login')}} busy={busy} error={fieldErrors.mfa || (submitFailed ? message : '')}/></>
    if (mode === 'forgot' || mode === 'reset' || mode === 'verify') {
      const toLogin = () => {setMessage('');setSubmitFailed(false);setMode('login')}
      const action = mode === 'forgot' ? 'Bağlantı gönder' : mode === 'reset' ? 'Parolayı güncelle' : 'E-postayı doğrula'
      return <><MaintenanceCountdown variant="login"/><AuthFocus
        title={mode === 'forgot' ? 'Parolanızı yenileyin' : mode === 'reset' ? 'Yeni parola belirleyin' : 'E-postanızı kontrol edin'}
        sub={mode === 'forgot' ? 'E-postanıza yenileme bağlantısı gönderelim' : mode === 'verify' ? 'Bağlantıya dokunun ya da kodu girin' : undefined} onBack={toLogin}>
        <form onSubmit={submit} noValidate={false} aria-busy={busy}>
          {mode === 'forgot' && <label className="mfaLabel">E-posta<input required type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="siz@ornek.com"/></label>}
          {mode === 'verify' && <label className="mfaLabel">Doğrulama kodu<input required value={verificationInput} onChange={event => {setVerificationInput(event.target.value);setFieldErrors(current => ({...current,verification:''}))}} autoComplete="one-time-code" autoCapitalize="off" spellCheck={false}/>{fieldErrors.verification && <em className="mfaError" role="alert">{fieldErrors.verification}</em>}</label>}
          {mode === 'reset' && <>
            <label className="mfaLabel">Doğrulama kodu<input required value={resetToken} onChange={event => setResetToken(event.target.value)}/></label>
            <label className="mfaLabel">Yeni parola<input data-private="true" required type="password" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} aria-invalid={Boolean(fieldErrors.password)} value={resetPassword.password} onChange={event => {setResetPassword({...resetPassword,password:event.target.value});setFieldErrors(current => ({...current,password:''}))}}/></label>
            {resetPassword.password && <div className="passwordRules mfaRules">{passwordRules(resetPassword.password).map(([label,passed]) => <span className={passed ? 'passed' : 'missing'} key={label}>{passed ? '✓' : '•'} {label}</span>)}</div>}
            {fieldErrors.password && <em className="mfaError" role="alert">{fieldErrors.password}</em>}
            <label className="mfaLabel">Yeni parola tekrar<input data-private="true" required type="password" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} aria-invalid={Boolean(fieldErrors.confirm_password)} value={resetPassword.confirm_password} onChange={event => {setResetPassword({...resetPassword,confirm_password:event.target.value});setFieldErrors(current => ({...current,confirm_password:''}))}}/></label>
            {fieldErrors.confirm_password && <em className="mfaError" role="alert">{fieldErrors.confirm_password}</em>}
            <label className="mfaLabel">2FA veya kurtarma kodu (etkinse)<input data-private="true" autoComplete="one-time-code" value={resetPassword.totp_code} onChange={event => setResetPassword({...resetPassword,totp_code:event.target.value})}/></label>
          </>}
          <button className="mfaSubmit" disabled={busy} aria-busy={busy}>{busy ? <LoaderCircle className="spin" aria-label="İşleniyor"/> : action}</button>
        </form>
        {message && message !== 'Oturum doğrulanıyor…' && <p className={`mfaNote${submitFailed ? ' mfaError' : ''}`} role={submitFailed ? 'alert' : 'status'}>{message}</p>}
        {mode === 'verify' && <div className="authVerificationPanel mfaPanel">
          <b>{verificationNotice ? 'E-posta kayıt için uygunsa doğrulama bağlantısı gönderildi.' : verificationMailFailed ? 'Doğrulama maili gönderilemedi.' : 'E-posta doğrulaması bekleniyor.'}</b>
          <span>Gelmediyse spam klasörüne bakın.</span>
          {verificationStatusToken && <button type="button" className="mfaGhost" disabled={busy || resendSeconds > 0} onClick={() => void resendVerification()}>Doğrulama mailini tekrar gönder{resendSeconds > 0 ? ` (${resendSeconds} sn)` : ''}</button>}
          <button type="button" className="mfaGhost" disabled={busy} onClick={() => void startGoogle()}>Google ile devam et</button>
        </div>}
        {sessionUnavailable && <button type="button" className="mfaGhost" disabled={busy} onClick={() => void loadSession(token)}>Oturumu yeniden kontrol et</button>}
      </AuthFocus></>
    }
    if (mode === 'register') return <><MaintenanceCountdown variant="login"/><RegisterScreen
      value={register} onChange={setRegister} errors={fieldErrors} clearError={key => setFieldErrors(current => ({...current,[key]:''}))}
      showPassword={showPassword} onTogglePassword={() => setShowPassword(value => !value)}
      formRef={registrationFormRef} onSubmit={submit} onGoogle={() => void startGoogle()} onLogin={() => setMode('login')} busy={busy}
      consent={<TermsConsent accepted={register.terms_accepted} marketingAccepted={register.marketing_accepted} error={termsError} onChange={value => {setRegister(current => ({...current,terms_accepted:value}));setTermsError('')}} onMarketingChange={value => setRegister(current => ({...current,marketing_accepted:value}))}/>}
      status={<>
        {verificationMailFailed && <div className="authVerificationPanel mfaPanel">
          <b>Doğrulama maili gönderilemedi.</b>
          <span>Spam klasörünü kontrol et. Gereksiz / Tanıtımlar klasörüne de bakabilirsin.</span>
          <button type="button" className="mfaGhost" disabled={busy || resendSeconds > 0} onClick={() => registrationFormRef.current?.requestSubmit()}>Doğrulama mailini tekrar gönder{resendSeconds > 0 ? ` (${resendSeconds} sn)` : ''}</button>
        </div>}
        {message && message !== 'Oturum doğrulanıyor…' && <p className={`mfaNote${submitFailed ? ' mfaError' : ''}`} role={submitFailed ? 'alert' : 'status'}>{message}</p>}
        {sessionUnavailable && <button type="button" className="mfaGhost" disabled={busy} onClick={() => void loadSession(token)}>Oturumu yeniden kontrol et</button>}
      </>}/></>
    return <LoginMarketShell>{market => <><MaintenanceCountdown variant="login"/><main className={`authPage${isRegistration ? ' authPageRegister' : ''}${mode === 'login' ? ' authPageLogin' : ''}`}>
      {mode !== 'login' && <p className="authMobileSlogan">KaisTrade piyasayı tek yerden yönetin</p>}
      {mode === 'login' && <header className="authMobileIdentity"><img src="/kaistrade-logo-trim.png" alt="KaisTrade"/><p className="authTagline"><span>TRADING INTELLIGENCE</span></p></header>}
      <AuthIntroPanel data={market.data} status={market.status} movers={market.movers} premium={mode === 'login'} onBrand={mode !== 'login' ? () => setMode('login') : undefined}/>
      <section className={`authCard ${mode === 'verify' ? 'authCardVerify' : ''}${isRegistration ? ' authCardRegister' : ''}${mode === 'login' ? ' authCardLogin' : ''}`}>
        {mode === 'login' && <><div className="authWinterDeco" aria-hidden="true"><i className="snow"/><i className="icicles"/><i className="lights a"/><i className="lights b"/></div><div className="authWinterDeco bottom" aria-hidden="true"/><div className="authLantern" aria-hidden="true"><svg viewBox="0 0 40 80"><defs><radialGradient id="ktHalo" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#ffc46b" stopOpacity=".75"/><stop offset=".45" stopColor="#ff9a3c" stopOpacity=".28"/><stop offset="1" stopColor="#ff9a3c" stopOpacity="0"/></radialGradient><linearGradient id="ktGlass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe3a8"/><stop offset=".55" stopColor="#ffb14a"/><stop offset="1" stopColor="#e9801f"/></linearGradient><linearGradient id="ktMetal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#1b1612"/><stop offset=".5" stopColor="#4a3d31"/><stop offset="1" stopColor="#1b1612"/></linearGradient></defs><circle className="halo" cx="20" cy="52" r="34" fill="url(#ktHalo)"/><path d="M20 0V13" stroke="#2a221b" strokeWidth="1.6"/><circle cx="20" cy="14" r="2.6" fill="none" stroke="#3a2f26" strokeWidth="1.5"/><path d="M12 24Q20 15 28 24Z" fill="url(#ktMetal)"/><path d="M11 24Q20 12 29 24Q25 19.5 20 19Q15 19.5 11 24Z" fill="#f4f9ff"/><rect x="10.5" y="24" width="19" height="3" rx="1" fill="url(#ktMetal)"/><rect x="12" y="27" width="16" height="30" rx="2" fill="url(#ktGlass)"/><ellipse cx="20" cy="45" rx="3.2" ry="6.5" fill="#fff6d6" opacity=".92"/><path d="M12 27V57M20 27V57M28 27V57" stroke="#2a221b" strokeWidth="1.5" opacity=".85"/><rect x="10.5" y="57" width="19" height="3.5" rx="1" fill="url(#ktMetal)"/><path d="M14 60.5L20 66L26 60.5Z" fill="#2a221b"/></svg></div></>}
        <div className={`authLoginBrand${mode !== 'login' ? ' isLink' : ''}`} {...(mode !== 'login' ? {role:'link',tabIndex:0,'aria-label':'Giriş ekranına dön',onClick:() => setMode('login'),onKeyDown:(event:ReactKeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setMode('login') } }} : {})}><img src="/kaistrade-logo.png" alt="KaisTrade"/></div>
        <div className="authCardHead"><div className="authMark">{mode === 'verify' ? <MailCheck/> : mode === 'mfa' ? <ShieldCheck/> : <UserRound/>}</div><div><span>{mode === 'bootstrap' ? 'YEREL YÖNETİCİ' : mode === 'register' || isGoogleConsent ? 'HESAP OLUŞTUR' : 'ÜYE GİRİŞİ'}</span><h2 data-mobile-copy={mode === 'login' ? 'Tekrar hoş geldin.' : undefined}>{mode === 'mfa' ? 'İki aşamalı doğrulama' : mode === 'login' ? 'Hesabınıza giriş yapın' : mode === 'bootstrap' ? 'İlk yönetici hesabı' : mode === 'register' || isGoogleConsent ? 'Hesabını oluştur' : mode === 'forgot' ? 'Parolanızı yenileyin' : mode === 'reset' ? 'Yeni parola belirleyin' : 'E-postanızı kontrol edin'}</h2></div></div>
        <p className="authCardLead" {...(mode === 'login' ? {'data-i18n-skip':'true',translate:'no' as const} : {})} data-mobile-copy={mode === 'login' ? loginGreeting : undefined}>{mode === 'mfa' ? 'Authenticator uygulamasındaki kodu veya tek kullanımlık kurtarma kodunuzu girin.' : mode === 'login' ? loginGreeting : mode === 'bootstrap' ? 'Yerel yönetici hesabınız için güçlü bir parola belirleyin.' : mode === 'register' || isGoogleConsent ? 'KaisTrade hesabını oluştur ve piyasaları tek bir yerden takip et.' : mode === 'forgot' ? 'Hesabınıza yeniden erişmek için güvenli bir bağlantı gönderelim.' : mode === 'reset' ? 'Yeni ve güçlü bir parola belirleyin.' : 'Gelen kutunuzdaki bağlantıyla hesabınızı güvenle etkinleştirin.'}</p>
        {<>
        {mode === 'register' && <div className="authRegQuick"><button type="button" className="authGoogle authRegGoogle" disabled={busy} aria-busy={busy} onClick={() => void startGoogle()}><GoogleMark/><span>Google ile hızlı kayıt</span></button><div className="authRegDivider"><span>veya e-posta ile kayıt ol</span></div></div>}
        <form ref={registrationFormRef} onSubmit={submit} noValidate={mode === 'login'} aria-busy={busy}>
          {mode === 'register' && <div className="authLangField"><span translate="no">{currentLang() === 'tr' ? 'Dil' : 'Language'}</span><LanguagePicker value={currentLang()} onChange={setLang}/></div>}
          {mode === 'login' && <><label className={fieldErrors.email ? 'authFieldError' : ''}>E-posta<div className="authInputWithIcon"><Mail aria-hidden="true"/><input type="email" required autoComplete="email" aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'login-email-error' : undefined} value={login.email} onChange={event => {setLogin({...login,email:event.target.value});setFieldErrors(current => ({...current,email:''}))}} placeholder="E-posta"/></div>{fieldErrors.email && <em id="login-email-error" role="alert">{fieldErrors.email}</em>}</label><label className={fieldErrors.password ? 'authFieldError' : ''}>Parola<div className="authPassword authInputWithIcon"><LockKeyhole aria-hidden="true"/><input data-private="true" required type={showPassword ? 'text' : 'password'} autoComplete="current-password" aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'login-password-error' : undefined} placeholder="Parola" value={login.password} onChange={event => {setLogin({...login,password:event.target.value});setFieldErrors(current => ({...current,password:''}))}}/><button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Parolayı gizle' : 'Parolayı göster'} aria-pressed={showPassword}>{showPassword ? <EyeOff/> : <Eye/>}</button></div>{fieldErrors.password && <em id="login-password-error" role="alert">{fieldErrors.password}</em>}</label><div className="authLoginOptions"><label className="authCheck"><input type="checkbox" aria-label="Oturumu açık tut" checked={remember} onChange={event => setRemember(event.target.checked)}/><span data-mobile-copy="Oturumu açık tut">Bu cihazda oturumu hatırla</span></label><button type="button" className="authLoginForgot" onClick={() => setMode('forgot')}>Parolamı unuttum?</button></div></>}
          {isRegistration && <>
            <label>Ad soyad<div className="authRegInput"><UserRound aria-hidden="true"/><input required autoComplete="name" autoCapitalize="words" enterKeyHint="next" value={register.display_name} onChange={event => setRegister({...register,display_name:event.target.value})} placeholder="Ada Yılmaz"/></div></label>
            <label className={fieldErrors.email ? 'authFieldError' : ''}>E-posta<div className="authRegInput"><Mail aria-hidden="true"/><input type="email" inputMode="email" autoComplete="email" autoCapitalize="off" enterKeyHint="next" value={register.email} onChange={event => {setRegister({...register,email:event.target.value});setFieldErrors(current => ({...current,email:''}))}} placeholder="siz@ornek.com"/></div>{fieldErrors.email && <em role="alert">{fieldErrors.email}</em>}</label>
            <label className={fieldErrors.password ? 'authFieldError' : ''}>Parola<div className="authPassword authRegInput"><LockKeyhole aria-hidden="true"/><input data-private="true" type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="En az 10 karakter" value={register.password} onChange={event => {setRegister({...register,password:event.target.value});setFieldErrors(current => ({...current,password:''}))}}/><button type="button" onClick={() => setShowPassword(value => !value)} aria-label="Parolayı göster veya gizle">{showPassword ? <EyeOff/> : <Eye/>}</button></div>{register.password && <><div className={`passwordMeter strength${registrationStrength.score}`}><i style={{width:`${registrationStrength.score * 20}%`}}/><span>{registrationStrength.label}</span></div><div className="passwordRules">{passwordRules(register.password).map(([label,passed]) => <span className={passed ? 'passed' : 'missing'} key={label}>{passed ? '✓' : '•'} {label}</span>)}</div></>}{fieldErrors.password && <em role="alert">{fieldErrors.password}</em>}</label>
            <label className={fieldErrors.confirm_password ? 'authFieldError' : ''}>Parola tekrar<div className="authPassword authRegInput"><LockKeyhole aria-hidden="true"/><input data-private="true" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" value={register.confirm_password} onChange={event => {setRegister({...register,confirm_password:event.target.value});setFieldErrors(current => ({...current,confirm_password:''}))}}/><button type="button" onClick={() => setShowConfirmPassword(value => !value)} aria-label="Parola tekrarını göster veya gizle">{showConfirmPassword ? <EyeOff/> : <Eye/>}</button></div>{register.confirm_password && <small className={`authMatch ${register.confirm_password === register.password ? 'ok' : 'bad'}`}>{register.confirm_password === register.password ? '✓ Parolalar eşleşiyor' : 'Parolalar henüz eşleşmiyor'}</small>}{fieldErrors.confirm_password && <em role="alert">{fieldErrors.confirm_password}</em>}</label>
            <TermsConsent accepted={register.terms_accepted} marketingAccepted={register.marketing_accepted} error={termsError} onChange={value => {setRegister({...register,terms_accepted:value});setTermsError('')}} onMarketingChange={value => setRegister({...register,marketing_accepted:value})}/>
          </>}
          {isGoogleConsent && <><label>Ad soyad<input value={register.display_name} readOnly/></label><label>E-posta<input type="email" value={register.email} readOnly/></label><TermsConsent accepted={register.terms_accepted} marketingAccepted={register.marketing_accepted} error={termsError} onChange={value => {setRegister({...register,terms_accepted:value});setTermsError('')}} onMarketingChange={value => setRegister({...register,marketing_accepted:value})}/></>}
          {mode === 'forgot' && <label>E-posta<input required type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="siz@ornek.com"/><small>Kayıtlıysa yenileme bağlantısı hazırlanır.</small></label>}
          {mode === 'verify' && <label className={fieldErrors.verification ? 'authFieldError' : ''}>Doğrulama kodu<input required value={verificationInput} onChange={event => {setVerificationInput(event.target.value);setFieldErrors(current => ({...current,verification:''}))}} placeholder="E-posta doğrulama kodu"/><small>{message || 'Kayıt sonrası e-postanızdaki kodu girin.'}</small>{fieldErrors.verification && <em>{fieldErrors.verification}</em>}</label>}
          {mode === 'reset' && <><label>Doğrulama kodu<input required value={resetToken} onChange={event => setResetToken(event.target.value)}/></label><label className={fieldErrors.password ? 'authFieldError' : ''}>Yeni parola<input data-private="true" required type="password" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} aria-invalid={Boolean(fieldErrors.password)} value={resetPassword.password} onChange={event => {setResetPassword({...resetPassword,password:event.target.value});setFieldErrors(current => ({...current,password:''}))}}/><div className="passwordRules">{passwordRules(resetPassword.password).map(([label,passed]) => <span className={passed ? 'passed' : 'missing'} key={label}>{passed ? '✓' : '•'} {label}</span>)}</div>{fieldErrors.password && <em role="alert">{fieldErrors.password}</em>}</label><label className={fieldErrors.confirm_password ? 'authFieldError' : ''}>Yeni parola tekrar<input data-private="true" required type="password" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} aria-invalid={Boolean(fieldErrors.confirm_password)} value={resetPassword.confirm_password} onChange={event => {setResetPassword({...resetPassword,confirm_password:event.target.value});setFieldErrors(current => ({...current,confirm_password:''}))}}/>{fieldErrors.confirm_password && <em role="alert">{fieldErrors.confirm_password}</em>}</label></>}
          {mode === 'reset' && <label>2FA veya kurtarma kodu (etkinse)<input data-private="true" autoComplete="one-time-code" value={resetPassword.totp_code} onChange={event => setResetPassword({...resetPassword,totp_code:event.target.value})}/></label>}
          <button className="authSubmit" disabled={busy} aria-busy={busy}>{busy ? 'İŞLENİYOR…' : mode === 'mfa' ? 'DOĞRULA VE GİRİŞ YAP' : mode === 'login' ? 'Giriş yap' : mode === 'bootstrap' ? 'YÖNETİCİ HESABINI OLUŞTUR' : mode === 'register' || isGoogleConsent ? 'HESAP OLUŞTUR' : mode === 'forgot' ? 'YENİLEME BAĞLANTISI GÖNDER' : mode === 'reset' ? 'PAROLAYI GÜNCELLE' : 'E-POSTAYI DOĞRULA'}{busy ? <LoaderCircle className="spin"/> : <ArrowRight/>}</button>
        </form>
        </>}
        {mode === 'login' && <div className="authSocial"><span>veya</span><button type="button" className="authGoogle" aria-label="Google ile devam et" disabled={busy} aria-busy={busy} onClick={() => void startGoogle()}><svg className="authGoogleMark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>Google ile devam et</button></div>}
        {(mode === 'verify' || (mode === 'register' && verificationMailFailed)) && <div className="authVerificationPanel">
          <b>{verificationNotice && mode === 'verify' ? 'E-posta kayıt için uygunsa doğrulama bağlantısı gönderildi.' : verificationMailFailed ? 'Doğrulama maili gönderilemedi.' : 'E-posta doğrulaması bekleniyor.'}</b>
          <span>Spam klasörünü kontrol et. Gereksiz / Tanıtımlar klasörüne de bakabilirsin.</span>
          {mode === 'verify' && <small>Doğrulama bekleniyor... Bu sayfa başka cihazdan yapılan doğrulamayı otomatik algılar.</small>}
          {(mode === 'register' || verificationStatusToken) && <button type="button" className="authSubmit" disabled={busy || resendSeconds > 0} onClick={() => mode === 'register' ? registrationFormRef.current?.requestSubmit() : void resendVerification()}>Doğrulama mailini tekrar gönder{resendSeconds > 0 ? ` (${resendSeconds} sn)` : ''}</button>}
          {mode === 'verify' && <button type="button" className="authGoogle" disabled={busy} onClick={() => void startGoogle()}>Google ile devam et</button>}
        </div>}
        {message && message !== 'Oturum doğrulanıyor…' && <p className={`authMessage${submitFailed ? ' authMessageError' : ''}`} role={submitFailed ? 'alert' : 'status'}>{message}</p>}
        {sessionUnavailable && <button type="button" className="authGoogle" disabled={busy} onClick={() => void loadSession(token)}>Oturumu yeniden kontrol et</button>}
        {mode === 'login' && <div className="authAltActions">
          <button type="button" className="authAltBtn" onClick={() => setMode('register')}><UserPlus aria-hidden="true"/><span>Hesap oluştur</span><ChevronRight className="authAltChev" aria-hidden="true"/></button>
        </div>}
        <div className={`authLinks${mode === 'register' ? ' authRegisterLinks' : ''}`}>{mode === 'login' && <><button className="authDesktopForgot" onClick={() => setMode('forgot')}>Parolamı unuttum</button></>}{mode === 'register' ? <><span>Zaten hesabın var mı?</span><button type="button" onClick={() => setMode('login')}>Giriş yap</button></> : mode !== 'login' && <button onClick={() => setMode('login')}>Giriş ekranına dön</button>}</div>
        {mode === 'login' && LOCAL_OWNER_SETUP_PAGE && ownerSetupAvailable && <div className="authLinks"><button type="button" onClick={() => {setRegister(current => ({...current,email:login.email,password:'',confirm_password:''}));setMessage('');setFieldErrors({});setTermsError('');setMode('bootstrap')}}><ShieldCheck aria-hidden="true"/> İlk yönetici kurulumu</button></div>}
        {mode === 'login' && <a className="authInstagramFollow" href="https://www.instagram.com/kaistrade_/" target="_blank" rel="noopener noreferrer">
          <svg className="authInstagramGlyph" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="authIgGradient" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#feda75"/><stop offset=".3" stopColor="#fa7e1e"/><stop offset=".6" stopColor="#d62976"/><stop offset="1" stopColor="#4f5bd5"/></linearGradient></defs><g fill="none" stroke="url(#authIgGradient)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/></g><circle cx="17.5" cy="6.5" r="1.1" fill="url(#authIgGradient)"/></svg>
          <span>Instagram'da bizi takip et</span>
          <ArrowUpRight className="authInstagramArrow" aria-hidden="true"/>
        </a>}
        {mode === 'login' && <section className="authMobileMarkets" aria-label="Canlı fiyatlar"><AuthCoinScreen data={market.data} status={market.status}/></section>}
      </section>
      {mode === 'login' && showcaseVisible && <Suspense fallback={null}><InstagramShowcasePhone/></Suspense>}
    </main>{mode === 'login' && <SnowFall/>}</>}</LoginMarketShell>
  }

  if (session.two_factor_setup_required) return <Suspense fallback={<AuthBootScreen/>}><RequiredTwoFactor onDone={() => void loadSession(token)} onLogout={() => void logout()}/></Suspense>
  if (surface === 'admin' && session.user.role !== 'OWNER' && session.user.role !== 'MODERATOR') {
    return <main className="authLoading"><div className="authLoader"><ShieldCheck/><b>403 · ERİŞİM YOK</b><span>Bu adres yalnızca yönetici ve moderatör hesaplarına açıktır.</span><button onClick={() => void logout()}>Çıkış yap</button><button onClick={() => window.location.assign(CUSTOMER_ORIGIN)}>KaisTrade'e dön</button></div></main>
  }
  // Ziyaretçiyken bakılan ekrana giriş sonrası dönülür.
  const wanted = surface === 'customer' ? takeReturn(window.location.pathname) : null
  if (wanted) history.replaceState(null, '', wanted)
  const rolePath = authenticatedPath(session.user.role, window.location.pathname)
  const path = surface === 'admin' ? staffSurfacePath(session.user.role, rolePath) : rolePath
  if (path !== window.location.pathname) history.replaceState(null, '', path)
  if (surface === 'customer' && (path.startsWith('/admin') || path.startsWith('/moderator')) && redirectStaffPathToAdminOrigin(path)) return staffFallback
  const sessionNotice = message ? createPortal(<p className="profileNotice" role="alert" style={{position:'fixed',bottom:12,left:12,right:12,zIndex:10000}}>{message}</p>,document.body) : null
  if (path.startsWith('/admin') && session.user.role !== 'OWNER') return <main className="authLoading"><div className="authLoader"><ShieldCheck/><b>403 · ERİŞİM YOK</b><span>Bu alan yalnızca yönetici hesaplarına açıktır.</span><button onClick={() => {history.replaceState(null,'','/dashboard'); location.reload()}}>Dashboard'a dön</button></div></main>
  if (path.startsWith('/admin')) return <>{sessionNotice}<div className="authSessionBar"><span><ShieldCheck/> {session.user.display_name} <b>ADMIN</b></span><button onClick={() => void logout()}><LogOut/> Çıkış</button></div><Suspense fallback={staffFallback}><AdminPanel token={token} onBack={() => {if (surface === 'admin') {void logout()} else {history.replaceState(null,'','/dashboard');location.reload()}}}/></Suspense></>
  if (path.startsWith('/settings') || path === '/profile') return <>{sessionNotice}<ProfileSettings onLogout={() => void logout()} onSessionEnded={finishSession} onEnrollmentComplete={codes => {setEnrollmentRecoveryCodes(codes); finishSession()}}/></>
  const maintenanceMode = session.maintenance?.mode
  if (session.user.role !== 'OWNER' && (maintenanceMode === 'MAINTENANCE' || maintenanceMode === 'EMERGENCY')) {
    return <MaintenanceScreen mode={maintenanceMode as string}/>
  }
  if (path.startsWith('/moderator')) return <>{sessionNotice}<Suspense fallback={staffFallback}><ModeratorPanel onLogout={() => void logout()}/></Suspense></>
  const chevron = <ChevronRight className="authMemberChevron" aria-hidden="true"/>
  const memberMenu = memberMenuOpen ? createPortal(<><div className="authMemberScrim" aria-hidden="true" style={{top:memberMenuPosition.scrim}}/><i className="authMemberArrow" aria-hidden="true" style={{top:memberMenuPosition.top - 6,left:memberMenuPosition.center - 6}}/><div ref={memberMenuRef} className="authMemberMenu authMemberPortalMenu" role="menu" style={{top:memberMenuPosition.top,left:memberMenuPosition.left}}><div className="authMemberMenuHead"><span className="authMemberAvatar" aria-hidden="true" data-i18n-skip="">{String(session.user.display_name || session.user.email || '?').trim().split(/\s+/).slice(0,2).map(part => part[0]).join('').toLocaleUpperCase('tr-TR')}</span><b className="authMemberName" data-i18n-skip="">{session.user.display_name}</b><small>HESABIM</small><strong>{session.user.email}</strong><button type="button" className="authMemberClose" aria-label="Menüyü kapat" onClick={() => setMemberMenuOpen(false)}><X/></button></div>{session.user.role === 'OWNER' && <button type="button" role="menuitem" onClick={() => {setMemberMenuOpen(false);location.assign(staffUrl('/admin'))}}><ShieldCheck/><span><b>Admin Dashboard</b><small>Control center</small></span>{chevron}</button>}{session.user.role === 'MODERATOR' && <button type="button" role="menuitem" onClick={() => {setMemberMenuOpen(false);location.assign(staffUrl('/moderator'))}}><ShieldCheck/><span><b>Moderatör paneli</b><small>Destek ve onaylar</small></span>{chevron}</button>}<button type="button" role="menuitem" onClick={() => {setMemberMenuOpen(false);location.assign('/settings')}}><UserRound/><span><b>Profile &amp; Settings</b><small>Identity and security</small></span>{chevron}</button><button className="authMemberLogout" type="button" role="menuitem" onClick={() => void logout()}><LogOut/><span><b>Çıkış<span className="authMemberMore"> yap</span></b><small>End secure session</small></span>{chevron}</button></div></>,document.body) : null
  const profileControl = <div className="authSessionBar"><button ref={memberTriggerRef} className="authMemberTrigger" type="button" aria-label="Profil menüsünü aç" aria-expanded={memberMenuOpen} aria-haspopup="menu" onClick={() => setMemberMenuOpen(value => !value)}><svg className="authProfileGlyph" viewBox="3.5 3.8 17 17.9" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><circle cx="12" cy="8" r="3.15"/><path d="M4.7 20.1c.55-3.55 3.35-5.55 7.3-5.55s6.75 2 7.3 5.55c.05.32-.2.6-.52.6H5.22c-.32 0-.57-.28-.52-.6Z"/></svg></button></div>
  const adminMaintenanceBanner = session.user.role === 'OWNER' && (maintenanceMode === 'MAINTENANCE' || maintenanceMode === 'EMERGENCY') ? <div className="authAdminMaintenanceBar" role="status"><span>{maintenanceMode === 'EMERGENCY' ? 'Acil durum modu aktif.' : 'Bakım modu aktif.'} Üyeler bakım ekranını görüyor.</span><button type="button" onClick={() => location.assign(staffUrl('/admin'))}>Admin Panel</button></div> : null
  const maintenanceCountdown = <MaintenanceCountdown variant="app" onActivated={mode => setSession(previous => previous && previous.maintenance?.mode !== mode ? {...previous, maintenance: {mode}} : previous)}/>
  return <>{sessionNotice}{maintenanceCountdown}{adminMaintenanceBanner}{profileHeaderSlot ? createPortal(profileControl,profileHeaderSlot) : profileControl}{memberMenu}<AccountLanguageSync/>{children}</>
}
