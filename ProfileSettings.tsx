import {useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react'
import {Activity, ArrowRight, CalendarDays, Check, ChevronDown, Copy, KeyRound, LoaderCircle, LockKeyhole, LogOut, Mail, Monitor, Pencil, Save, ShieldCheck, Trash2, UserRound, X, ChevronLeft, Cable, ChevronRight} from 'lucide-react'
import TwoFactorSetup, {type EnrollmentResult} from './TwoFactorSetup'
import TwoFactorStatus, {TwoFactorStatusHeader} from './TwoFactorStatus'
import {RecoveryCodes, VerificationSymbol} from './verification-ui'
import {accountDate, accountInitials, accountRequest, TRADING_TIMEFRAMES, type AccountMutation, type AccountOverview, type SensitiveProof, type TradingPreferences} from './account-settings-api'
import './profile-settings.css'
import './settings-modern.css'
import {accountRoleLabel} from './account-role'
import NotificationSettings from './NotificationSettings'
import KaisAccessSetting from './KaisAccessSetting'
import LiveConnectionCard from './LiveConnectionCard'
import {passwordPolicyError} from './password-policy'
import PasswordChangeForm, {PasswordDialogHeader} from './PasswordChangeForm'
import EmailChangeForm, {EmailDialogHeader} from './EmailChangeForm'
import {MARKETING_CONSENT_TEXT} from './compliance-content'
import LanguagePicker from './LanguagePicker'
import {currentLang, setLang, type Lang} from './i18n'
import BrandLogo from './BrandLogo'

/** Hesap hareketi türleri (sunucu kodu) → okunur etiket. */
const ACTIVITY_LABEL:Record<string,string> = {LOGIN:'Oturum açma',SESSION_REVOKED:'Oturum kapatma',OTHER_SESSIONS_REVOKED:'Diğer oturumlar',PASSWORD_CHANGED:'Parola',EMAIL_CHANGED:'E-posta',EMAIL_CHANGE_REQUESTED:'E-posta değişikliği',PREFERENCES_CHANGED:'Tercihler',PROFILE_CHANGED:'Profil',TWO_FACTOR_ENABLED:'2FA açıldı',TWO_FACTOR_DISABLED:'2FA kapatıldı',ACCOUNT_CLOSED:'Hesap kapatma',LOGOUT:'Çıkış'}

type DialogKind = 'profile' | 'email' | 'password' | 'two-factor' | 'sessions' | 'activity' | 'close' | 'delete'
type Notice = {kind: 'success' | 'error'; text: string}
const failureMessage = (error: unknown) => error instanceof Error ? error.message : 'Hesap işlemi tamamlanamadı.'

function SettingsDialog({title, children, onClose, busy, header, className}: {title: string; children: ReactNode; onClose: () => void; busy: boolean; header?: ReactNode; className?: string}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    const element = ref.current
    element?.showModal()
    return () => {element?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus()}
  }, [])
  return <dialog ref={ref} className={`accountDialog${className ? ` ${className}` : ''}`} aria-labelledby="account-dialog-title" onCancel={event => {event.preventDefault(); if (!busy) onClose()}}>
    <header>{header ?? <h2 id="account-dialog-title">{title}</h2>}<button type="button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X/></button></header>{children}
  </dialog>
}

export function AccountRecoveryScreen({codes, onSaved}: {codes: string[]; onSaved: () => void}) {
  const [complete, setComplete] = useState(false)
  return <main className="accountSettings"><div className="accountWorkspace"><section className="accountCard accountRecovery">
    {complete ? <div className="verificationFlow"><VerificationSymbol success/><h1 role="status">İki aşamalı doğrulama başarıyla etkinleştirildi.</h1><button className="verificationPrimary" onClick={onSaved}>Giriş yap</button></div>
      : <><p>Diğer oturumlar kapatıldı. Devam etmek için yeniden giriş yap. Kurulumda kullandığın kod yerine uygulamadaki sonraki kodu veya bir yedek kodu kullan.</p><RecoveryCodes codes={codes} onSaved={() => setComplete(true)}/></>}
  </section></div></main>
}

export default function ProfileSettings({onLogout, onSessionEnded, onEnrollmentComplete}: {onLogout: () => void; onSessionEnded: () => void; onEnrollmentComplete: (codes: string[]) => void}) {
  const [data, setData] = useState<AccountOverview | null>(null)
  const [preferences, setPreferences] = useState<TradingPreferences | null>(null)
  const [marketingChoice, setMarketingChoice] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const actionInFlight = useRef(false)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [name, setName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [proof, setProof] = useState<SensitiveProof>({})
  const [enrollment, setEnrollment] = useState<{secret: string; otpauth_uri: string} | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [confirmation, setConfirmation] = useState('')
  const [symbolInput, setSymbolInput] = useState('')
  const [emailToken, setEmailToken] = useState(() => new URLSearchParams(location.search).get('email_token') || '')
  const [emailTokenVisible, setEmailTokenVisible] = useState(Boolean(emailToken))
  const refresh = useCallback(async (signal?: AbortSignal, replacePreferences = false) => {
    const overview = await accountRequest<AccountOverview>('/account/overview', {signal})
    if (signal?.aborted) return
    setData(overview)
    setMarketingChoice(overview.marketing_consent?.accepted === true)
    setName(overview.user.display_name)
    setPreferences(current => current === null || replacePreferences ? overview.preferences : current)
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal).catch(error => {if (!controller.signal.aborted) setNotice({kind: 'error', text: failureMessage(error)})}).finally(() => {if (!controller.signal.aborted) setLoading(false)})
    return () => controller.abort()
  }, [refresh])
  useEffect(() => {
    if (!emailToken) return
    const url = new URL(location.href)
    url.searchParams.delete('email_token')
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [emailToken])
  const closeDialog = () => {
    setDialog(null); setProof({}); setNewPassword(''); setConfirmPassword('')
    setEnrollment(null); setRecoveryCodes([]); setConfirmation('')
  }
  const openDialog = (kind: DialogKind) => {
    closeDialog(); setDialog(kind); setNotice(null)
    setName(data?.user.display_name || ''); setNewEmail('')
  }
  const run = async (work: () => Promise<void>) => {
    if (actionInFlight.current) return
    actionInFlight.current = true
    setBusy(true); setNotice(null)
    try {await work()} catch (error) {setNotice({kind: 'error', text: failureMessage(error)})}
    finally {actionInFlight.current = false; setBusy(false)}
  }
  const mutate = async (path: string, body: object, message: string, method = 'POST') => {
    const result = await accountRequest<AccountMutation>(path, {method, body: JSON.stringify(body)})
    if (result.reauthenticate) {closeDialog(); onSessionEnded(); return}
    await refresh(undefined, path === '/account/preferences')
    setNotice({kind: result.notification_sent === false ? 'error' : 'success', text: result.notification_sent === false
      ? `${message} Bilgilendirme e-postasının gönderimi doğrulanamadı.` : message})
  }
  const changeMarketingChoice = (accepted: boolean) => {
    if (actionInFlight.current || !data?.marketing_consent) return
    const previous = marketingChoice
    const revision = data.marketing_consent.revision
    const operationId = crypto.randomUUID().replaceAll('-', '')
    setMarketingChoice(accepted)
    void run(async () => {
      try {
        const result = await accountRequest<{ok: boolean; marketing_consent: NonNullable<AccountOverview['marketing_consent']>}>(
          '/account/marketing-consent', {method:'PATCH', body:JSON.stringify({accepted, revision, operation_id:operationId})},
        )
        if (result.ok !== true || result.marketing_consent?.accepted !== accepted
            || !/^[a-f0-9]{32}$/.test(result.marketing_consent?.revision || '')) {
          throw new Error('Ticari ileti tercihi sunucudan doğrulanamadı. Sayfayı yenileyin.')
        }
        setMarketingChoice(result.marketing_consent.accepted)
        setData(current => current ? {...current, marketing_consent:result.marketing_consent} : current)
        setNotice({kind:'success', text:accepted ? 'Ticari ileti onayı kaydedildi.' : 'Ticari ileti onayı geri çekildi.'})
      } catch (error) {
        setMarketingChoice(previous)
        throw error
      }
    })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      if (dialog === 'profile') {await mutate('/account/profile', {display_name: name}, 'Profil kaydedildi.', 'PATCH'); closeDialog()}
      else if (dialog === 'email') {await mutate('/account/email/request', {new_email: newEmail, ...proof}, 'Yeni adres için doğrulama e-postası gönderildi. Mevcut adresiniz henüz değişmedi.'); closeDialog()}
      else if (dialog === 'password') {
        const error = passwordPolicyError(newPassword)
        if (error) throw new Error(error)
        if (newPassword !== confirmPassword) throw new Error('Yeni parolalar eşleşmiyor.')
        await mutate('/account/password', {...proof, new_password: newPassword, confirm_password: confirmPassword}, 'Parola güncellendi; diğer cihazlardaki oturumlar kapatıldı.')
        closeDialog()
      } else if (dialog === 'delete') {
        await accountRequest<unknown>('/account/delete', {method: 'POST', body: JSON.stringify({...proof, confirmation})})
        closeDialog(); onSessionEnded()
      } else if (dialog === 'close') {
        await mutate('/account/close', {...proof, confirmation}, 'Hesap kapatıldı.')
      } else if (dialog === 'two-factor') {
        // 2FA zorunlu: etkin hesapta kapatma yolu yoktur (durum ekranı yalnız gösterir).
        if (data?.security.two_factor_enabled) closeDialog()
        else if (!enrollment) {
          setEnrollment(await accountRequest<{secret: string; otpauth_uri: string}>('/account/2fa/setup', {method: 'POST', body: JSON.stringify(proof)}))
          setProof({})
        }
      }
    })
  }
  const enabledEnrollment = (result: EnrollmentResult) => {
    if (result.reauthenticate) {onEnrollmentComplete(result.recovery_codes); return}
    setRecoveryCodes(result.recovery_codes); setEnrollment(null)
    if (result.notification_sent === false) setNotice({kind: 'error', text: 'İki aşamalı doğrulama etkin. Bilgilendirme e-postasının gönderimi doğrulanamadı.'})
    void refresh().catch(error => setNotice({kind: 'error', text: failureMessage(error)}))
  }
  const requestReauthEmail = () => void run(async () => {
    const result = await accountRequest<{challenge_id: string}>('/account/reauth/email', {method: 'POST', body: '{}'})
    setProof(current => ({...current, challenge_id: result.challenge_id, email_code: ''}))
    setNotice({kind: 'success', text: 'Mevcut doğrulanmış adresinize doğrulama kodu gönderildi.'})
  })
  const proofFields = () => <fieldset className="accountProof"><legend>Kimliğinizi doğrulayın</legend>
    {data?.user.auth_methods.includes('password') ? <label>Mevcut parola<input data-private="true" type="password" autoComplete="current-password" required value={proof.current_password || ''} onChange={event => setProof({...proof, current_password: event.target.value})}/></label>
      : <><p>Google hesabınız için mevcut doğrulanmış e-posta adresine kod göndererek devam edin.</p><button type="button" disabled={busy || !data?.security.email_delivery_available} onClick={requestReauthEmail}>Doğrulama kodu gönder</button><label>E-posta kodu<input data-private="true" autoComplete="one-time-code" required value={proof.email_code || ''} onChange={event => setProof({...proof, email_code: event.target.value})}/></label></>}
    {data?.security.two_factor_enabled && <label>2FA veya kurtarma kodu<input data-private="true" autoComplete="one-time-code" required value={proof.totp_code || ''} onChange={event => setProof({...proof, totp_code: event.target.value})}/></label>}
  </fieldset>
  const changeLanguage = (lang: Lang) => void run(async () => {
    await accountRequest<{ok: boolean}>('/account/language', {method: 'PATCH', body: JSON.stringify({language: lang})})
    setLang(lang)
  })
  const savePreferences = (event: FormEvent) => {
    event.preventDefault()
    if (!preferences) return
    void run(async () => {
      await mutate('/account/preferences', preferences, 'İşlem tercihleri kaydedildi. Açık işlemler ve canlı güvenlik ayarları değiştirilmedi.', 'PATCH')
      window.dispatchEvent(new Event('protrebot-preferences-refresh'))
    })
  }
  const addSymbol = () => {
    const symbol = symbolInput.trim().toUpperCase()
    if (!/^[A-Z0-9]{1,30}USDT$/.test(symbol)) {setNotice({kind: 'error', text: 'BTCUSDT gibi bir USDT sembolü yazın.'}); return}
    if (preferences && !preferences.symbols.includes(symbol)) setPreferences({...preferences, symbols: [...preferences.symbols, symbol]})
    setSymbolInput('')
  }
  const titles: Record<DialogKind, string> = {profile: 'Profili düzenle', email: 'E-posta adresini değiştir', password: 'Parolayı değiştir', 'two-factor': 'İki aşamalı doğrulama', sessions: 'Aktif oturumlar', activity: 'Son aktiviteler', close: 'Hesabı kapat', delete: 'Hesabımı kalıcı olarak sil'}
  const activity = (all = false) => <ol className="accountActivities">{(all ? data?.activity : data?.activity.slice(0, 5))?.map(item => <li key={item.id}><Activity/><div><b>{item.message}</b><small>{ACTIVITY_LABEL[item.kind] ?? item.kind}</small></div><time dateTime={item.created_at}>{accountDate(item.created_at)}</time></li>)}</ol>
  const isOwner = data?.user.role === 'OWNER'
  const ownerNoPlan = isOwner && !data?.subscription.expires_at && data?.subscription.plan === 'FREE'
  const twoFactorStatus = dialog === 'two-factor' && Boolean(data?.security.two_factor_enabled) && recoveryCodes.length === 0
  return <main className="accountSettings">
    <header className="accountTopbar"><a href="/" className="accountBrand" aria-label="KaisTrade ana sayfa"><BrandLogo height={26}/></a><button type="button" className="accountTopIdentity" aria-label="Profil bilgilerini düzenle" aria-haspopup="dialog" aria-expanded={dialog === 'profile'} disabled={busy || !data} onClick={() => openDialog('profile')}><i>{accountInitials(data?.user.display_name || '')}</i><span>{data?.user.display_name || '—'}</span><ChevronDown/></button><button type="button" onClick={onLogout} aria-label="Çıkış"><LogOut/></button></header>
    <div className="accountWorkspace"><a href="/" className="accountBack" aria-label="Ana sayfaya dön"><ChevronLeft/>Ana sayfa</a>
      <div className="accountHeading"><div><h1>Profil &amp; Ayarlar</h1><p>Hesabınızı, güvenliğinizi ve işlem tercihlerinizi yönetin.</p></div>{data && <span className={`accountBadge ${data.user.active ? 'positive' : 'muted'}`}><i/>{data.user.active ? 'Hesap aktif' : 'Hesap kapalı'}</span>}</div>
      {notice && !dialog && <p className={`accountNotice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
      {loading && <p role="status"><LoaderCircle className="spin"/>Hesap bilgileri yükleniyor...</p>}
      {!loading && !data && <button type="button" disabled={busy} onClick={() => void run(() => refresh())}>Yeniden dene</button>}
      {data && preferences && <>
        {emailTokenVisible && <section className="accountCard accountEmailConfirm"><h2>Yeni e-posta adresini doğrula</h2><p>Bu bağlantı yeni adresinizi onaylar; doğrulamadan sonra yeniden giriş gerekir.</p><button disabled={busy || !emailToken} onClick={() => void run(async () => {await mutate('/account/email/confirm', {token: emailToken}, 'E-posta doğrulandı.'); setEmailToken(''); setEmailTokenVisible(false)})}>E-posta değişikliğini onayla</button></section>}
        <nav className="accountJump" aria-label="Bölümler">{([['acc-hesap','Hesap'],['acc-guvenlik','Güvenlik'],['acc-tercih','Tercihler']] as const).map(([id, label]) => <button key={id} type="button" onClick={() => document.getElementById(id)?.scrollIntoView({behavior: 'smooth', block: 'start'})}>{label}</button>)}</nav>
        <div className="accountGrid">
          <section id="acc-hesap" className="accountCard accountOverview"><h2>Hesap özeti</h2><div className="accountIdentity"><i className="accountAvatar">{accountInitials(data.user.display_name)}</i><div><h3>{data.user.display_name}</h3><p>{data.user.email}</p><span className={`accountBadge ${data.user.email_verified ? 'positive' : 'muted'}`}>{data.user.email_verified ? <Check/> : <Mail/>}{data.user.email_verified ? 'E-posta doğrulandı' : 'Doğrulama bekleniyor'}</span></div><button disabled={busy} onClick={() => openDialog('profile')}><Pencil/>Profili düzenle</button></div>
            <dl className="accountFacts"><div><dt><LockKeyhole/>Hesap kimliği</dt><dd>{data.user.id.slice(0, 12)}<button aria-label="Hesap kimliğini kopyala" onClick={() => void run(async () => {await navigator.clipboard.writeText(data.user.id); setNotice({kind: 'success', text: 'Hesap kimliği kopyalandı.'})})}><Copy/></button></dd></div><div><dt><CalendarDays/>Üyelik tarihi</dt><dd>{accountDate(data.user.created_at)}</dd></div><div><dt><Activity/>Son giriş</dt><dd>{accountDate(data.user.last_login)}</dd></div><div><dt><UserRound/>Hesap rolü</dt><dd>{accountRoleLabel(data.user.role)}</dd></div></dl>
          </section>
          <section className="accountCard accountPlan"><h2>Mevcut paket <span className={`accountBadge ${ownerNoPlan ? 'positive' : 'muted'}`}>{ownerNoPlan ? 'Sahip' : data.subscription.status}</span></h2><div><div><strong>{ownerNoPlan ? 'Sahip hesabı · tam erişim' : data.subscription.plan}</strong><p>{data.subscription.is_premium || isOwner ? 'Premium erişimi mevcut' : 'Premium erişimi yok'}</p>{!ownerNoPlan && <small>Bitiş: {accountDate(data.subscription.expires_at)}</small>}</div><ul>{data.subscription.features.map(feature => {const included = feature.included || isOwner; return <li key={feature.key}>{included ? <Check/> : <LockKeyhole/>}<span>{feature.label}</span><small>{included ? 'Dahil' : 'Yükselt'}</small></li>})}</ul></div><a className="accountPrimary" href="/pricing">Paketleri görüntüle<ArrowRight/></a></section>
          <section id="acc-guvenlik" className="accountCard accountSecurity"><h2>Güvenlik</h2><div className="accountSecurityRows">
            <div><i><KeyRound/></i><span><b>Parola</b><small>{data.user.auth_methods.includes('password') ? `Son değişiklik: ${accountDate(data.user.password_changed_at)}` : 'Google hesabı · yerel parola yok'}</small></span><button disabled={busy} aria-label={data.user.auth_methods.includes('password') ? 'Parolayı değiştir' : 'Parola oluştur'} onClick={() => openDialog('password')}>{data.user.auth_methods.includes('password') ? 'Değiştir' : 'Oluştur'}</button></div>
            <div><i><ShieldCheck/></i><span><b>İki aşamalı doğrulama</b><small>{data.security.two_factor_enabled ? <span className="tfaBadge"><i aria-hidden="true"/>Etkin · zorunlu koruma</span> : 'Her hesap için zorunlu · şimdi kur'}</small></span><button disabled={busy} aria-label={data.security.two_factor_enabled ? undefined : '2FA etkinleştir'} onClick={() => openDialog('two-factor')}>{data.security.two_factor_enabled ? 'Ayrıntılar' : 'Etkinleştir'}</button></div>
            <div><i><Mail/></i><span><b>E-posta adresi</b><small>{data.user.email_verified ? 'Doğrulandı' : 'Doğrulama gerekli'}</small></span><button disabled={busy || !data.security.email_delivery_available} onClick={() => openDialog('email')} aria-label="E-postayı değiştir">Değiştir</button></div>
            {!data.user.email_verified && <button disabled={busy || !data.security.email_delivery_available} onClick={() => void run(() => mutate('/account/verification/resend', {}, 'Doğrulama e-postası gönderildi.'))}>Doğrulama e-postasını tekrar gönder</button>}
            <div><i><Monitor/></i><span><b>Aktif oturumlar</b><small>{data.security.active_sessions} oturum</small></span><button disabled={busy} onClick={() => openDialog('sessions')} aria-label="Oturumları yönet">Yönet</button></div>
          </div>{!data.security.email_delivery_available && <p className="accountMuted">E-posta hizmeti kullanılamıyor. E-posta değişikliği ve e-posta ile doğrulama şu anda yapılamaz.</p>}
            {data.pending_email && <div className="accountPending"><b>Doğrulama bekleyen yeni adres</b><span>{data.pending_email.email}</span><small>Son geçerlilik: {accountDate(data.pending_email.expires_at)}</small><div><button disabled={busy || !data.security.email_delivery_available} onClick={() => void run(() => mutate('/account/email/resend', {}, 'Yeni adrese doğrulama tekrar gönderildi.'))}>Tekrar gönder</button><button disabled={busy} onClick={() => void run(() => mutate('/account/email/cancel', {}, 'E-posta değişikliği iptal edildi.'))}>İptal et</button></div></div>}
          </section>
          <a className="accountCard accountExchange" href="/ayarlar"><Cable aria-hidden="true"/><span><b>Borsa bağlantıları</b><small>Canlı ve demo hesap</small></span><ChevronRight aria-hidden="true"/></a>
          <section className="accountCard accountLanguage"><h2>Dil</h2><p className="accountMuted">Site ve Kais AI bu dilde konuşur. Seçtiğin dil hesabına kaydedilir; hangi cihazdan girersen gir site bu dilde açılır.</p><LanguagePicker value={currentLang()} onChange={changeLanguage} disabled={busy}/></section>
          <section id="acc-tercih" className="accountCard"><h2>İşlem tercihleri</h2><form className="accountPreferences" onSubmit={savePreferences}>
            <label>Varsayılan işlem bölümü<select value={preferences.trading_mode} onChange={event => setPreferences({...preferences, trading_mode: event.target.value === 'AUTO' ? 'AUTO' : 'MANUAL'})}><option value="MANUAL">Manuel işlem</option><option value="AUTO">Auto Trade bölümü</option></select></label>
            <label>Varsayılan zaman dilimi<select value={preferences.timeframe} onChange={event => setPreferences({...preferences, timeframe: event.target.value})}>{TRADING_TIMEFRAMES.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Varsayılan borsa<select value={preferences.exchange} onChange={() => undefined}><option value="BINANCE">Binance</option></select></label>
            <label>Tercih edilen işlem riski (%)<input type="number" min="0.1" max="1" step="0.1" required value={preferences.risk_per_trade} onChange={event => setPreferences({...preferences, risk_per_trade: event.target.valueAsNumber})}/></label>
            <label className="accountSymbolsLabel">Varsayılan semboller<div className="accountSymbols">{preferences.symbols.map(symbol => <span key={symbol}>{symbol}<button type="button" aria-label={`${symbol} kaldır`} disabled={busy} onClick={() => setPreferences({...preferences, symbols: preferences.symbols.filter(value => value !== symbol)})}><X/></button></span>)}</div></label>
            <div className="accountSymbolInput"><input aria-label="Sembol ekle" placeholder="BTCUSDT" value={symbolInput} maxLength={34} onChange={event => setSymbolInput(event.target.value)}/><button type="button" disabled={busy} onClick={addSymbol}>Ekle</button></div>
            <p>Yalnızca yeni ekranların başlangıç tercihleri. Auto Trade açılmaz; açık işlemler, risk politikası ve onay kapıları değişmez.</p><button className="accountPrimary" disabled={busy}><Save/>Tercihleri kaydet</button>
          </form></section>
          {data.marketing_consent && <section className="accountCard"><h2>Ticari ileti tercihi</h2><label className="accountMarketingConsent"><input type="checkbox" checked={marketingChoice} disabled={busy} onChange={event => changeMarketingChoice(event.target.checked)}/>{MARKETING_CONSENT_TEXT}</label><p className="accountMuted">Bu tercih üyeliğinizi, güvenlik iletilerini ve işlem izinlerini etkilemez. Son onay: {accountDate(data.marketing_consent.accepted_at)} · Geri çekilme: {accountDate(data.marketing_consent.withdrawn_at)}</p></section>}
          <LiveConnectionCard/>
          <NotificationSettings/>
          <KaisAccessSetting/>
          <section className="accountCard"><h2>Son aktiviteler<button onClick={() => openDialog('activity')}>Tümünü görüntüle<ArrowRight/></button></h2>{data.activity.length ? activity() : <p className="accountMuted">Kayıtlı hesap aktivitesi yok.</p>}</section>
          <section className="accountCard accountDanger"><h2>Tehlikeli işlemler</h2><div><Trash2/><span><b>Hesabı kapat</b><p>Giriş ve erişim hakkınız sonlandırılır. Kayıtlarınız yetkili yönetici panelinde saklanmaya devam eder; borsadaki emirler otomatik kapatılmaz.</p></span><button disabled={busy || !data.security.can_close_account} onClick={() => openDialog('close')}>Hesabı kapat</button></div>{data.security.close_blocker && data.user.role !== 'OWNER' && <p className="accountMuted">{data.security.close_blocker}</p>}<div><Trash2/><span><b>Hesabımı kalıcı olarak sil</b><p>Kişisel verileriniz kalıcı olarak silinir ve bu işlem geri alınamaz. Açık borsa pozisyonu veya emri varsa silme yapılmaz.</p></span><button disabled={busy} onClick={() => openDialog('delete')}>Hesabımı sil</button></div></section>
        </div>
      </>}
    </div>
    {dialog && data && <SettingsDialog className={dialog === 'password' || dialog === 'email' ? 'pwDialog' : twoFactorStatus ? 'tfaDialog' : undefined} header={dialog === 'password' ? <PasswordDialogHeader/> : dialog === 'email' ? <EmailDialogHeader/> : twoFactorStatus ? <TwoFactorStatusHeader/> : undefined} title={dialog === 'two-factor' && (!data.security.two_factor_enabled || recoveryCodes.length > 0) ? 'Hesabını koru' : titles[dialog]} busy={busy || recoveryCodes.length > 0} onClose={closeDialog}>
      {notice && <p className={`accountNotice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
      {dialog === 'sessions' ? <><p>Diğer oturumları kapatmak bu cihazdaki oturumunuzu korur.</p><button disabled={busy} onClick={() => void run(() => mutate('/account/sessions/revoke-others', {}, 'Diğer oturumlar kapatıldı.'))}>Diğer oturumları kapat</button><ul className="accountSessions">{data.sessions.map(session => <li key={session.id}><Monitor/><div><b>{session.device} · {session.browser}{session.current && ' · Bu cihaz'}</b><small>Son etkinlik: {accountDate(session.last_seen_at)}</small><small>Başlangıç: {accountDate(session.created_at)} · Bitiş: {accountDate(session.expires_at)}</small></div><button disabled={busy} onClick={() => void run(() => mutate('/account/sessions/revoke', {session_id: session.id}, 'Oturum kapatıldı.'))}>Oturumu kapat</button></li>)}</ul>{!data.sessions.length && <p>Kayıtlı aktif oturum yok.</p>}</>
        : dialog === 'activity' ? <>{data.activity.length ? activity(true) : <p>Kayıtlı hesap aktivitesi yok.</p>}</>
        : recoveryCodes.length ? <RecoveryCodes codes={recoveryCodes} onSaved={() => {closeDialog(); setNotice({kind: 'success', text: 'İki aşamalı doğrulama başarıyla etkinleştirildi.'})}}/>
        : twoFactorStatus ? <TwoFactorStatus onDone={closeDialog}/>
        : dialog === 'two-factor' && !data.security.two_factor_enabled ? <TwoFactorSetup enrollment={enrollment} onBusyChange={setBusy} onEnabled={enabledEnrollment}
          setupForm={<form onSubmit={submit} className="accountForm">{proofFields()}<button className="verificationPrimary" disabled={busy}>{busy ? <LoaderCircle/> : <ShieldCheck/>}Kurulumu başlat</button></form>}/>
        : dialog === 'email' ? <EmailChangeForm newEmail={newEmail} setNewEmail={setNewEmail} currentEmail={data.user.email} proof={proof} setProof={setProof}
          hasPassword={Boolean(data.user.auth_methods.includes('password'))} twoFactor={data.security.two_factor_enabled} emailDelivery={data.security.email_delivery_available} busy={busy} onRequestEmailCode={requestReauthEmail} onSubmit={submit}/>
        : dialog === 'password' ? <PasswordChangeForm newPassword={newPassword} setNewPassword={setNewPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} proof={proof} setProof={setProof}
          hasPassword={Boolean(data.user.auth_methods.includes('password'))} twoFactor={data.security.two_factor_enabled} emailDelivery={data.security.email_delivery_available} busy={busy} onRequestEmailCode={requestReauthEmail} onSubmit={submit}/>
        : <form onSubmit={submit} className="accountForm">
          {dialog === 'profile' && <label>Ad soyad<input autoComplete="name" minLength={2} maxLength={80} required value={name} onChange={event => setName(event.target.value)}/></label>}
          {dialog === 'delete' && <><div className="accountWarning" role="note"><b>Bu işlem geri alınamaz.</b><ul><li>Profiliniz, oturumlarınız, bildirim ve kişisel ayarlarınız silinir.</li><li>Açık borsa pozisyonu veya emri varsa silme başlamaz; önce kapatın.</li><li>Finansal ve işlem kayıtları kimliksizleştirilerek saklanabilir.</li></ul></div><label>Onay için HESABIMI SIL yazın<input required pattern="HESABIMI SIL" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)}/></label></>}
          {dialog === 'close' && <><p>Hesabınız kapatılacak; verileriniz yönetici panelinde kalacaktır.</p><label>Onay için HESABI KAPAT yazın<input required pattern="HESABI KAPAT" value={confirmation} onChange={event => setConfirmation(event.target.value)}/></label></>}
          {dialog !== 'profile' && proofFields()}
          <button className="accountPrimary" disabled={busy}>{busy ? <LoaderCircle className="spin"/> : <Check/>}{dialog === 'close' ? 'Hesabı kapat' : dialog === 'delete' ? 'Kalıcı olarak sil' : 'Kaydet'}</button>
        </form>}
    </SettingsDialog>}
  </main>
}
