import {useEffect, useState} from 'react'
import {Bell, BellRing, Info, Smartphone, Volume2} from 'lucide-react'
import {NOTIFY_KINDS, browserNotificationState, fireNotification, loadNotifyPrefs, saveNotifyPrefs, type NotifyKind, type NotifyPrefs} from './notification-prefs'
import {disablePush, enablePush, pushState, sendTestPush, syncPushKinds, type PushState} from './push-client'
import AnalysisNotifications from './AnalysisNotifications'
import './notify-settings.css'
import {currentLang} from './i18n'

// Cümle içinde vurgulu kelime olan adımlar sözlükle parça parça çevrilemez; iki dilde ayrı yazılır.
const en = currentLang() === 'en'

function Switch({checked, onChange, label}: {checked: boolean; onChange: (value: boolean) => void; label: string}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`nsSwitch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}><i/></button>
}

export default function NotificationSettings() {
  const [prefs, setPrefs] = useState<NotifyPrefs>(() => loadNotifyPrefs())
  const [permission, setPermission] = useState(() => browserNotificationState())
  const [message, setMessage] = useState('')
  const [phone, setPhone] = useState<PushState | 'loading'>('loading')
  useEffect(() => { void pushState().then(setPhone) }, [])
  const update = (next: NotifyPrefs) => { setPrefs(next); saveNotifyPrefs(next); if (phone === 'on') void syncPushKinds(next) }
  const togglePhone = async (value: boolean) => {
    setMessage('')
    if (!value) { await disablePush(); setPhone('off'); return }
    const error = await enablePush(prefs)
    if (error) { setMessage(error); setPhone(await pushState()); return }
    setPhone('on')
  }
  const testPhone = async () => { const error = await sendTestPush(); setMessage(error ?? '') }
  const phoneHint = phone === 'loading' ? 'Kontrol ediliyor…' : phone === 'on' ? 'Site kapalıyken de bu cihaza haber gelir'
    : phone === 'denied' ? 'Bu cihazda engelli; ayarlardan izin ver' : phone === 'ios-install' ? 'iPhone: önce Paylaş → Ana Ekrana Ekle, sonra oradan aç'
    : phone === 'unsupported' ? 'Bu tarayıcıda desteklenmiyor' : phone === 'not-ready' ? 'Sunucuda henüz hazır değil' : 'Site kapalıyken de telefonuna haber gelsin'
  const toggleKind = (id: NotifyKind, value: boolean) => update({...prefs, enabled: {...prefs.enabled, [id]: value}})
  const toggleBrowser = async (value: boolean) => {
    if (!value) { update({...prefs, browser: false}); setMessage(''); return }
    if (typeof Notification === 'undefined') { setMessage('Bu tarayıcı bildirimleri desteklemiyor.'); return }
    let state = Notification.permission
    if (state === 'default') { try { state = await Notification.requestPermission() } catch { /* eski tarayıcı */ } }
    setPermission(state)
    if (state === 'granted') { update({...prefs, browser: true}); setMessage('') }
    else { update({...prefs, browser: false}); setMessage(state === 'denied' ? 'Tarayıcı bildirimleri engellenmiş. Adres çubuğundaki kilit simgesinden izin ver.' : 'İzin verilmedi.') }
  }
  const sendTest = () => fireNotification('Test bildirimi', 'Bildirimler bu cihazda çalışıyor.', 'ok', prefs, 'test')
  const activeCount = NOTIFY_KINDS.filter(item => prefs.enabled[item.id]).length
  return <section className="accountCard nsCard" id="notify-settings">
    <h2>Bildirim merkezi</h2>
    <p className="nsLead">Sabah özeti, akıllı alarmlar ve canlı işlem olayları tek yerden yönetilir. Telefona bildirimi açarsan site kapalıyken de haber gelir; hangi bildirimlerin geleceğini aşağıdaki anahtarlar belirler.</p>
    <AnalysisNotifications phone={phone} onPhoneChange={setPhone}/>
    <div className="nsList">
      {NOTIFY_KINDS.map(item => <div className="nsRow" key={item.id}>
        <span><b>{item.title}</b><small>{item.hint}</small></span>
        <Switch checked={prefs.enabled[item.id]} onChange={value => toggleKind(item.id, value)} label={item.title}/>
      </div>)}
    </div>
    <div className="nsChannels">
      <div className="nsRow">
        <span><b><BellRing/>Tarayıcı bildirimi</b><small>{permission === 'unsupported' ? 'Bu tarayıcıda desteklenmiyor' : permission === 'denied' ? 'Tarayıcıda engelli' : 'Başka sekmedeyken de haber verir'}</small></span>
        <Switch checked={prefs.browser && permission === 'granted'} onChange={value => void toggleBrowser(value)} label="Tarayıcı bildirimi"/>
      </div>
      <div className="nsRow">
        <span><b><Smartphone/>Telefona bildirim</b><small>{phoneHint}</small></span>
        <Switch checked={phone === 'on'} onChange={value => void togglePhone(value)} label="Telefona bildirim"/>
      </div>
      {(permission === 'denied' || phone === 'denied') && <details className="nsHelp" open>
        <summary><Info/>Bildirimler engelli, nasıl açarım?</summary>
        <ol>
          <li translate="no">{en ? <>Tap the <b>lock</b> (or settings) icon to the left of the address bar.</> : <>Adres çubuğunun solundaki <b>kilit</b> (veya ayar) simgesine bas.</>}</li>
          <li translate="no">{en ? <>Set <b>Notifications</b> to <b>Allow</b>.</> : <><b>Bildirimler</b> satırını <b>İzin ver</b> yap.</>}</li>
          <li translate="no">{en ? <>Reload the page and turn the switch above on again.</> : <>Sayfayı yenile ve yukarıdaki anahtarı tekrar aç.</>}</li>
        </ol>
        <button type="button" className="nsReload" onClick={() => window.location.reload()}>Sayfayı yenile</button>
      </details>}
      <details className="nsHelp">
        <summary><Info/>iPhone'da nasıl açılır?</summary>
        <ol>
          <li translate="no">{en ? <>Open the site in <b>Safari</b> on your iPhone (not Chrome).</> : <>Siteyi iPhone'da <b>Safari</b> ile aç (Chrome olmaz).</>}</li>
          <li translate="no">{en ? <>Tap <b>Share</b> at the bottom and choose <b>Add to Home Screen</b>.</> : <>Alttaki <b>Paylaş</b> düğmesine bas, <b>Ana Ekrana Ekle</b>'yi seç.</>}</li>
          <li translate="no">{en ? <>Open the app from the <b>KaisTrade</b> icon on your home screen and sign in.</> : <>Ana ekrandaki <b>KaisTrade</b> simgesinden uygulamayı aç ve giriş yap.</>}</li>
          <li translate="no">{en ? <>Come back here, turn on <b>Phone notifications</b> and tap <b>Allow</b> when asked.</> : <>Buraya gel, <b>Telefona bildirim</b>'i aç ve gelen soruda <b>İzin ver</b>'e bas.</>}</li>
        </ol>
        <small>iPhone'un iOS 16.4 veya daha yeni olmalı. Samsung/Android'de ek bir şey gerekmez, Chrome'dan doğrudan açılır.</small>
      </details>
      <div className="nsRow">
        <span><b><Volume2/>Ses</b><small>Bildirimle birlikte kısa bir ses çalar</small></span>
        <Switch checked={prefs.sound} onChange={value => update({...prefs, sound: value})} label="Ses"/>
      </div>
    </div>
    {message && <p className="nsWarn" role="alert">{message}</p>}
    <div className="nsFoot">
      <small>{activeCount} bildirim türü açık</small>
      <button type="button" className="nsTest" onClick={sendTest}><Bell/>Test bildirimi gönder</button>
      {phone === 'on' && <button type="button" className="nsTest" onClick={() => void testPhone()}><Smartphone/>Telefona test gönder</button>}
    </div>
  </section>
}
