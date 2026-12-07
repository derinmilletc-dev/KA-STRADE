import {useCallback, useEffect, useState} from 'react'
import {BellRing, Sunrise, Trash2} from 'lucide-react'
import {currentLang} from './i18n'
import {DIGEST_HOURS, deviceZone, fetchDigest, hourLabel, saveDigest, testDigest, type DigestSettings} from './morning-digest'
import {deleteSmart, describeAlert, fetchSmart, type SmartAlert} from './smart-alerts'
import {enablePush, pushState, type PushState} from './push-client'
import {loadNotifyPrefs} from './notification-prefs'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
type Notice = {tone: 'ok' | 'error'; text: string} | null

function Switch({checked, onChange, label, disabled}: {checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`nsSwitch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}><i/></button>
}

/** Bildirim merkezinin "Analiz ve takip" bölümü: sabah özeti ve akıllı alarmlar tek yerde yönetilir. */
export default function AnalysisNotifications({phone, onPhoneChange}: {phone: PushState | 'loading'; onPhoneChange: (state: PushState) => void}) {
  const [digest, setDigest] = useState<DigestSettings | 'denied' | null | 'loading'>('loading')
  const [alerts, setAlerts] = useState<SmartAlert[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  useEffect(() => { void fetchDigest().then(setDigest) }, [])
  const loadAlerts = useCallback(async () => { const result = await fetchSmart(); setAlerts(result && result !== 'denied' ? result.alerts : null) }, [])
  useEffect(() => { void loadAlerts() }, [loadAlerts])

  const settings = digest && digest !== 'denied' && digest !== 'loading' ? digest : null
  const on = !!settings?.enabled
  const hour = settings?.hour ?? 8

  async function save(next: DigestSettings, okText?: string) {
    setBusy(true); setNotice(null)
    const result = await saveDigest(next)
    setBusy(false)
    if (result.ok) { setDigest(result.settings); if (okText) setNotice({tone: 'ok', text: okText}) }
    else setNotice({tone: 'error', text: result.message || L('Kaydedilemedi. Biraz sonra dene.', 'Could not save. Try again shortly.')})
  }
  const base = (): DigestSettings => ({enabled: on, hour, tz: deviceZone(), symbols: settings?.symbols ?? []})

  async function toggleDigest(value: boolean) {
    if (busy) return
    setNotice(null)
    if (value && phone !== 'on') {
      setBusy(true)
      const error = await enablePush(loadNotifyPrefs())
      const next = await pushState()
      onPhoneChange(next); setBusy(false)
      if (error || next !== 'on') { setNotice({tone: 'error', text: error || L('Telefon bildirimi açılamadı. Biraz sonra tekrar dene.', 'Could not turn on phone notifications. Try again shortly.')}); return }
    }
    await save({...base(), enabled: value}, value ? L('Sabah özeti açıldı.', 'Morning summary on.') : L('Sabah özeti kapatıldı.', 'Morning summary turned off.'))
  }
  async function tryNow() {
    if (busy) return
    setBusy(true); setNotice(null)
    const result = await testDigest()
    setBusy(false)
    setNotice({tone: result.ok ? 'ok' : 'error', text: result.message || (result.ok ? L('Özet gönderildi.', 'Summary sent.') : L('Gönderilemedi. Biraz sonra dene.', 'Could not send. Try again shortly.'))})
  }
  async function removeAlert(id: number) { await deleteSmart(id); await loadAlerts() }

  return <div className="nsGroup">
    <h3 className="nsGroupTitle">{L('Analiz ve takip', 'Analysis and watchlist')}</h3>
    <div className="nsList">
      <div className="nsRow">
        <span><b><Sunrise/>{L('Sabah özeti', 'Morning summary')}</b>
          <small>{digest === 'loading' ? L('Kontrol ediliyor…', 'Checking…') : digest === null ? L('Şu an yüklenemedi', 'Could not load right now') : digest === 'denied' ? L('Giriş gerekli', 'Sign-in required') : on ? L(`Her gün ${hourLabel(hour)} · takip listen`, `Every day at ${hourLabel(hour)} · your watchlist`) : L('Her sabah takip listenin kısa özeti telefona gelir', 'A short watchlist summary arrives on your phone each morning')}</small></span>
        <Switch checked={on} disabled={busy || !settings} onChange={value => void toggleDigest(value)} label={L('Sabah özeti', 'Morning summary')}/>
      </div>
      {on && <div className="nsSub">
        <div className="nsHours" role="group" aria-label={L('Gönderim saati', 'Send time')}>
          {DIGEST_HOURS.map(item => <button key={item} type="button" aria-pressed={item === hour} disabled={busy} onClick={() => void save({...base(), hour: item})}>{hourLabel(item)}</button>)}
        </div>
        <button type="button" className="nsTest" disabled={busy} onClick={() => void tryNow()}>{L('Şimdi dene', 'Try now')}</button>
      </div>}
      <div className="nsRow">
        <span><b><BellRing/>{L('Akıllı alarmlar', 'Smart alerts')}</b>
          <small>{alerts === null ? L('Şu an yüklenemedi', 'Could not load right now') : alerts.length === 0 ? L('Alarm yok. Master Trade grafiğinde “Akıllı alarm” ile kurarsın.', 'No alerts. Set one with “Smart alert” on the Master Trade chart.') : L(`${alerts.length} alarm kurulu`, `${alerts.length} alert${alerts.length === 1 ? '' : 's'} set`)}</small></span>
      </div>
      {alerts && alerts.length > 0 && <ul className="nsAlertList">
        {alerts.map(alert => <li key={alert.id}><span>{describeAlert(alert, currentLang() === 'en' ? 'en' : 'tr')}</span>
          <button type="button" aria-label={L('Alarmı sil', 'Delete alert')} onClick={() => void removeAlert(alert.id)}><Trash2/></button></li>)}
      </ul>}
    </div>
    {notice && <p className="nsWarn" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    <h3 className="nsGroupTitle">{L('Canlı işlem', 'Live trading')}</h3>
  </div>
}
