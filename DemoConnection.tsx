import {useState} from 'react'
import {createPortal} from 'react-dom'
import {CheckCircle2, Eye, EyeOff, Gauge, LockKeyhole, PlayCircle, RefreshCw, ShieldCheck, Trash2, TriangleAlert, X} from 'lucide-react'
import SafetySummary, {type SafetyItem} from './frontend/src/SafetySummary'
import {FIX_BY_CHECK} from './fix-target'
import {currentLang} from './i18n'
import {resetVirtual, startVirtual, stopVirtual} from './wallet-account'
import './live-ws.css'
import './connection-modern.css'

// Demo hesabın Bağlantı sekmesi: canlıdaki (LiveTradingPanel + MasterTrade) düzenin aynısı; istekler yalnız TESTNET anahtarına gider.
type Event = {kind: string; message: string; created_at: string}
type Props = {
  connected: boolean
  /** Sanal bakiye kullanılıyor (Binance anahtarı yok). */
  virtual?: boolean
  onReload?: () => Promise<unknown>
  configured: boolean
  busy: boolean
  error?: string | null
  lastChecked?: string | null
  events: Event[]
  credentials: {apiKey: string; secretKey: string}
  onCredentials: (next: {apiKey: string; secretKey: string}) => void
  onTest: () => Promise<unknown>
  onSave: () => Promise<unknown>
  onDisconnect: () => Promise<unknown>
  positions: ReadonlyArray<{symbol: string; quantity: number; entry_price: number}>
  plans: ReadonlyArray<{symbol: string; stop_loss?: string | null; status?: string; position_status?: string; protection_status?: string; margin_usdt?: number}>
  wallet?: number
  available?: number
  dailyPnl?: number
  /** Güvenlik maddesine basınca ilgili sekmeye geçer. */
  onTab?: (tab: 'canli' | 'pozisyonlar') => void
}

const INACTIVE = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL']
const numberLocale = () => (globalThis as {ktLang?: string}).ktLang === 'en' ? 'en-US' : 'tr-TR'
const usdt = (value: number) => `${value.toLocaleString(numberLocale(), {maximumFractionDigits: 2, minimumFractionDigits: 2})} USDT`
const date = (value?: string | null) => value ? new Date(value).toLocaleString('tr-TR') : '—'

export default function DemoConnection({virtual, onReload, connected, configured, busy, error, lastChecked, events, credentials, onCredentials, onTest, onSave, onDisconnect, positions, plans, wallet, available, dailyPnl, onTab}: Props) {
  const tx = (tr: string, en: string) => currentLang() === 'tr' ? tr : en
  const [editKey, setEditKey] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [guide, setGuide] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState('')
  const [sure, setSure] = useState(false)
  const run = async (action: () => Promise<unknown>) => {
    setWorking(true); setFailed(''); setSure(false)
    try { await action(); await onReload?.() } catch (failure) {
      setFailed(failure instanceof Error && failure.message === '409' ? 'Önce açık işlem ve emirleri kapat.' : 'İşlem yapılamadı, tekrar dene.')
    } finally { setWorking(false) }
  }
  const filled = Boolean(credentials.apiKey.trim() && credentials.secretKey.trim())

  const open = positions.filter(position => Math.abs(position.quantity) > 0)
  const activePlans = plans.filter(plan => !INACTIVE.includes(String(plan.status ?? '').toUpperCase()))
  const risks = open.map(position => {
    const stop = Number(activePlans.find(plan => plan.symbol === position.symbol)?.stop_loss || 0)
    return stop ? Math.abs(position.entry_price - stop) * Math.abs(position.quantity) : null
  }).filter((value): value is number => value !== null)
  const exposure = activePlans.reduce((sum, plan) => sum + Number(plan.margin_usdt || 0), 0)
  const protectionBad = activePlans.some(plan => /KORUMASIZ|BAŞARISIZ|FAILED|BROKEN/i.test(String(plan.protection_status ?? '')))
  const safety: SafetyItem[] = [
    {key: 'Account', state: connected ? 'ready' : 'blocked', detail: connected ? 'Demo hesap doğrulandı' : 'Demo API anahtarını bağla ve doğrula'},
    {key: 'Risk', state: connected ? 'ready' : 'unknown', detail: 'Risk ayarları demo hesapta sunucuda uygulanır'},
    {key: 'Exposure', state: 'ready', detail: usdt(exposure)},
    {key: 'Protection', state: protectionBad ? 'blocked' : connected ? 'ready' : 'unknown', detail: 'Stop koruması henüz doğrulanmadı.'},
    {key: 'Demo lock', state: connected ? 'ready' : 'blocked', detail: 'Demo hesap bağlanınca emir gönderilebilir'},
    {key: 'Execution', state: connected ? 'ready' : 'blocked', detail: error || 'Demo hesap bağlantısı bekleniyor'},
  ]
  const metrics = [
    dailyPnl === undefined ? null : {label: tx('Bugünkü kâr / zarar', 'Daily PnL'), value: `${dailyPnl >= 0 ? '+' : ''}$${dailyPnl.toFixed(2)}`, tone: dailyPnl >= 0 ? 'positive' : 'negative'},
    connected ? {label: tx('Açık pozisyon', 'Open positions'), value: String(open.length), tone: 'muted'} : null,
    risks.length ? {label: tx('Riskteki para', 'Open risk'), value: usdt(risks.reduce((sum, value) => sum + value, 0)), tone: 'warning'} : null,
    connected && wallet !== undefined && available !== undefined ? {label: tx('Kullanılan teminat', 'Margin used'), value: usdt(wallet - available), tone: 'muted'} : null,
  ].filter((metric): metric is {label: string; value: string; tone: string} => metric !== null)

  const openFix = (key: string) => {
    const target = key === 'Execution' ? 'connect' : FIX_BY_CHECK[key] ?? 'connect'
    if (target === 'positions') return onTab?.('pozisyonlar')
    if (target === 'limits' && connected) return onTab?.('canli')
    if (configured) setEditKey(true)
    window.setTimeout(() => { const field = document.querySelector<HTMLInputElement>('.demoMasterConnection input[data-private]'); field?.scrollIntoView({block: 'center', behavior: 'smooth'}); field?.focus({preventScroll: true}) }, 80)
  }
  const disconnect = async () => { setConfirm(false); setConfirmText(''); await onDisconnect(); setEditKey(false); setAccepted(false) }

  return <section className="masterTradePage masterTrade masterLayoutV2 demoMasterConnection" data-layout-tab="baglanti" aria-label="Demo bağlantı">
    <section id="master-trade-live-terminal" className="liveWs">
      {virtual && <section className="liveWsCard open">
        <div className="liveWsCardHead static"><span className="liveWsBadge done"><CheckCircle2/></span><span><b>Sanal hesap</b><small>10.000 USDT sanal bakiyeyle işlem</small></span></div>
        <div className="liveWsBody"><p className="liveWsHint">Gerçek para kullanılmaz; fiyatlar canlı piyasadan gelir. İşlem, Pozisyonlar ve geçmiş bu bakiyeyle çalışır.</p>
          <div className="liveWsRow">
            <button type="button" className="liveWsGhost" disabled={working || busy} onClick={() => { if (sure) void run(resetVirtual); else setSure(true) }}><RefreshCw aria-hidden="true"/> {sure ? 'Emin misin? Sıfırla' : 'Bakiyeyi sıfırla'}</button>
            <button type="button" className="liveWsGhost" disabled={working || busy} onClick={() => void run(stopVirtual)}><LockKeyhole aria-hidden="true"/> Binance anahtarı bağla</button>
          </div>
          {failed && <p className="liveWsWarn">{failed}</p>}
        </div>
      </section>}
      {!virtual && !configured && <section className="liveWsCard open">
        <div className="liveWsCardHead static"><span className="liveWsBadge current"><PlayCircle/></span><span><b>Anahtarsız dene</b><small>10.000 USDT sanal bakiyeyle hemen başla</small></span></div>
        <div className="liveWsBody"><div className="liveWsRow"><button type="button" className="liveWsPrimary" disabled={working || busy} onClick={() => void run(startVirtual)}>Sanal bakiyeyle başla</button></div>
          {failed && <p className="liveWsWarn">Açılamadı, tekrar dene.</p>}
        </div>
      </section>}
      {!virtual && <section className="liveWsCard open">
        <div className="liveWsCardHead static"><span className={`liveWsBadge ${connected ? 'done' : 'current'}`}>{connected ? <CheckCircle2/> : '1'}</span><span><b>Binance bağlantısı</b><small>{connected ? 'Binance hesabın bağlı' : 'API anahtarını bağla'}</small></span></div>
        <div className="liveWsBody"><div className="liveWsConnect"><div className="liveWsConnectMain">
          <div className="liveWsConnectHead"><span className={`liveWsDot ${connected ? 'on' : ''}`}/><div><b>{connected ? 'Hesap bağlı' : 'Hesap bağlı değil'}</b><small>Binance · USDT-M Futures Demo · Son kontrol: {date(lastChecked)}</small></div>
            <div className="liveWsConnectActions">
              <button type="button" className="liveWsGhost liveWsGuideBtn" onClick={() => setGuide(true)}><PlayCircle aria-hidden="true"/> Nasıl bağlarım?</button>
              {connected && <button type="button" className="liveWsGhost" onClick={() => setEditKey(value => !value)} aria-expanded={editKey}>{editKey ? 'Vazgeç' : 'Anahtarı değiştir'}</button>}
              {configured && <button type="button" className="liveWsGhost liveWsDisconnect" disabled={busy} onClick={() => setConfirm(true)}><Trash2 aria-hidden="true"/> Bağlantıyı kes</button>}
            </div>
          </div>
          {error && !connected && <p className="liveWsWarn">Bağlantı hatası: {error}</p>}
          {(!connected || editKey) && <>
            <div className="liveWsFields">
              <label>API anahtarı<input data-private="true" type="password" autoComplete="new-password" value={credentials.apiKey} onChange={event => onCredentials({...credentials, apiKey: event.target.value})} placeholder="API anahtarını yapıştır"/></label>
              <label>Gizli anahtar<div className="masterTradeLiveSecretField"><input data-private="true" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={credentials.secretKey} onChange={event => onCredentials({...credentials, secretKey: event.target.value})} placeholder="Gizli anahtarı yapıştır"/><button type="button" aria-label={showSecret ? 'Gizli anahtarı gizle' : 'Gizli anahtarı göster'} onClick={() => setShowSecret(value => !value)}>{showSecret ? <EyeOff/> : <Eye/>}</button></div></label>
            </div>
            <label className="liveWsCheck masterTradeLiveCheck"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)}/><span>Anahtarlarımın şifreli sunucu kasasında saklanmasını kabul ediyorum.</span></label>
            <div className="liveWsRow"><button type="button" className="liveWsGhost" onClick={() => void onTest()} disabled={busy || !filled}>{busy ? <RefreshCw className="spin"/> : <ShieldCheck/>} Bağlantıyı test et</button><button type="button" className="liveWsPrimary" onClick={() => void onSave()} disabled={busy || !filled || !accepted}>{busy ? <RefreshCw className="spin"/> : <LockKeyhole/>} Kaydet ve bağlan</button></div>
            <p className="liveWsHint">Binance Futures Demo anahtarı kullan. Bu adım emir açmaz.</p>
          </>}
        </div></div></div>
      </section>}
      <section className="liveWsSection liveWsActivity">
        <h3>Son olaylar</h3>
        {events.length ? <ol>{events.slice(0, 8).map((event, index) => <li key={`${event.created_at}-${event.kind}-${index}`} className={/FAIL|BLOCK|LOCK|STALE|RATE|ERROR|UNKNOWN|EMERGENCY/i.test(String(event.kind)) ? 'warn' : ''}><time>{date(event.created_at)}</time><span>{String(event.message || event.kind).replaceAll('_', ' ')}</span></li>)}</ol> : <p className="liveWsHint">Henüz demo olayı yok.</p>}
      </section>
      <section className="liveWsSection masterTradeLiveSafety"><SafetySummary items={safety} onFix={openFix}/></section>
    </section>
    {guide && createPortal(<div className="positionActionBackdrop" role="presentation" onClick={() => setGuide(false)}>
      <section className="positionActionModal" role="dialog" aria-modal="true" aria-label="Demo bağlantı rehberi" onClick={event => event.stopPropagation()}>
        <header><div><span>DEMO</span><h2>Nasıl bağlarım?</h2></div><button type="button" aria-label="Kapat" onClick={() => setGuide(false)}><X aria-hidden="true"/></button></header>
        <ol className="demoGuideSteps">
          <li>demo.binance.com adresinde Binance hesabınla giriş yap.</li>
          <li>Demo işlem ekranında API yönetimini aç ve yeni bir anahtar oluştur.</li>
          <li>API anahtarını ve gizli anahtarı kopyalayıp bu ekrana yapıştır.</li>
          <li>“Kaydet ve bağlan” düğmesine bas. Gerçek hesabının anahtarını buraya girme.</li>
        </ol>
      </section>
    </div>, document.body)}
    {confirm && createPortal(<div className="positionActionBackdrop" role="presentation" onClick={() => setConfirm(false)}>
      <section className="positionActionModal" role="dialog" aria-modal="true" aria-label="Binance bağlantısını kes" onClick={event => event.stopPropagation()}>
        <header><div><span>DEMO</span><h2>Binance bağlantısını kes</h2></div><button type="button" aria-label="Kapat" onClick={() => setConfirm(false)}><X aria-hidden="true"/></button></header>
        <p className="positionActionWarning"><TriangleAlert aria-hidden="true"/> Kayıtlı demo anahtarı sunucudan silinir. Açık pozisyonlar kapatılmaz; açık pozisyon varsa sunucu silmeyi reddeder.</p>
        <label className="demoConfirmField">Onay için <b>BAĞLANTIYI KES</b> yaz<input value={confirmText} onChange={event => setConfirmText(event.target.value)} autoCapitalize="characters"/></label>
        <footer><button type="button" onClick={() => setConfirm(false)}>Vazgeç</button><button type="button" className="dangerAction" disabled={confirmText.trim().toLocaleUpperCase('tr-TR') !== 'BAĞLANTIYI KES'} onClick={() => void disconnect()}>Bağlantıyı kes</button></footer>
      </section>
    </div>, document.body)}
  </section>
}
