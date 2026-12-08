import {useCallback, useEffect, useState, type ReactElement} from 'react'
import {BellRing, CalendarClock, CalendarDays, Moon, MoonStar, Repeat2, Sunrise, Trash2} from 'lucide-react'
import {currentLang} from './i18n'
import {DIGEST_HOURS, EVENING_HOURS, WEEKLY_HOURS, deviceZone, fetchDigest, hourLabel, quietSummary, saveDigest, testDigest, type DigestKind, type DigestSettings} from './morning-digest'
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
  const base = (): DigestSettings => ({enabled: on, hour, tz: deviceZone(), symbols: settings?.symbols ?? [],
    evening_enabled: settings?.evening_enabled, evening_hour: settings?.evening_hour, weekly_enabled: settings?.weekly_enabled, weekly_hour: settings?.weekly_hour,
    event_alert: settings?.event_alert, signal_alert: settings?.signal_alert,
    quiet_enabled: settings?.quiet_enabled, quiet_start: settings?.quiet_start, quiet_end: settings?.quiet_end})

  const FIELDS = {morning: ['enabled', 'hour'], evening: ['evening_enabled', 'evening_hour'], weekly: ['weekly_enabled', 'weekly_hour']} as const
  const NAMES: Record<DigestKind, [string, string]> = {morning: ['Sabah özeti', 'Morning summary'], evening: ['Akşam özeti', 'Evening summary'], weekly: ['Haftalık özet', 'Weekly summary']}
  const isOn = (kind: DigestKind) => !!settings?.[FIELDS[kind][0]]
  const hourOf = (kind: DigestKind) => Number(settings?.[FIELDS[kind][1]] ?? (kind === 'morning' ? 8 : kind === 'evening' ? 20 : 18))

  async function toggle(kind: DigestKind, value: boolean) {
    if (busy) return
    setNotice(null)
    if (value && phone !== 'on') {
      setBusy(true)
      const error = await enablePush(loadNotifyPrefs())
      const next = await pushState()
      onPhoneChange(next); setBusy(false)
      if (error || next !== 'on') { setNotice({tone: 'error', text: error || L('Telefon bildirimi açılamadı. Biraz sonra tekrar dene.', 'Could not turn on phone notifications. Try again shortly.')}); return }
    }
    const name = L(...NAMES[kind])
    await save({...base(), [FIELDS[kind][0]]: value}, value ? L(`${name} açıldı.`, `${name} on.`) : L(`${name} kapatıldı.`, `${name} turned off.`))
  }
  async function toggleFlag(field: 'event_alert' | 'signal_alert', value: boolean, name: string) {
    if (busy) return
    setNotice(null)
    if (value && phone !== 'on') {
      setBusy(true)
      const error = await enablePush(loadNotifyPrefs())
      const next = await pushState()
      onPhoneChange(next); setBusy(false)
      if (error || next !== 'on') { setNotice({tone: 'error', text: error || L('Telefon bildirimi açılamadı. Biraz sonra tekrar dene.', 'Could not turn on phone notifications. Try again shortly.')}); return }
    }
    await save({...base(), [field]: value}, value ? L(`${name} açıldı.`, `${name} on.`) : L(`${name} kapatıldı.`, `${name} turned off.`))
  }
  async function toggleQuiet(value: boolean) {
    if (!busy) await save({...base(), quiet_enabled: value}, value ? L('Sessiz saatler açıldı.', 'Quiet hours on.') : L('Sessiz saatler kapatıldı.', 'Quiet hours off.'))
  }
  async function pickQuiet(field: 'quiet_start' | 'quiet_end', value: number) { if (!busy) await save({...base(), [field]: value}) }
  async function pickHour(kind: DigestKind, value: number) { if (!busy) await save({...base(), [FIELDS[kind][1]]: value}) }
  async function tryNow(kind: DigestKind) {
    if (busy) return
    setBusy(true); setNotice(null)
    const result = await testDigest(kind)
    setBusy(false)
    setNotice({tone: result.ok ? 'ok' : 'error', text: result.message || (result.ok ? L('Özet gönderildi.', 'Summary sent.') : L('Gönderilemedi. Biraz sonra dene.', 'Could not send. Try again shortly.'))})
  }
  async function removeAlert(id: number) { await deleteSmart(id); await loadAlerts() }

  return <div className="nsGroup">
    <h3 className="nsGroupTitle">{L('Analiz ve takip', 'Analysis and watchlist')}</h3>
    <div className="nsList">
      {([['morning', <Sunrise key="m"/>, DIGEST_HOURS, 'Her sabah takip listenin kısa özeti telefona gelir', 'A short watchlist summary arrives on your phone each morning'],
         ['evening', <Moon key="e"/>, EVENING_HOURS, 'Gün sonunda bugün ne olduğunu özetler: en çok yükselen ve düşen', 'Wraps up the day: biggest riser and faller'],
         ['weekly', <CalendarDays key="w"/>, WEEKLY_HOURS, 'Her pazar haftanın nasıl geçtiğini özetler (7 günlük değişim)', 'Every Sunday: how your coins did over the past 7 days']] as [DigestKind, ReactElement, number[], string, string][]).map(([kind, icon, hours, trHint, enHint]) => <div key={kind} className="nsBlock">
        <div className="nsRow">
          <span><b>{icon}{L(...NAMES[kind])}</b>
            <small>{digest === 'loading' ? L('Kontrol ediliyor…', 'Checking…') : digest === null ? L('Şu an yüklenemedi', 'Could not load right now') : digest === 'denied' ? L('Giriş gerekli', 'Sign-in required')
              : isOn(kind) ? (kind === 'weekly' ? L(`Her pazar ${hourLabel(hourOf(kind))} · takip listen`, `Every Sunday at ${hourLabel(hourOf(kind))} · your watchlist`) : L(`Her gün ${hourLabel(hourOf(kind))} · takip listen`, `Every day at ${hourLabel(hourOf(kind))} · your watchlist`)) : L(trHint, enHint)}</small></span>
          <Switch checked={isOn(kind)} disabled={busy || !settings} onChange={value => void toggle(kind, value)} label={L(...NAMES[kind])}/>
        </div>
        {isOn(kind) && <div className="nsSub">
          <div className="nsHours" role="group" aria-label={L('Gönderim saati', 'Send time')}>
            {hours.map(item => <button key={item} type="button" aria-pressed={item === hourOf(kind)} disabled={busy} onClick={() => void pickHour(kind, item)}>{hourLabel(item)}</button>)}
          </div>
          <button type="button" className="nsTest" disabled={busy} onClick={() => void tryNow(kind)}>{L('Şimdi dene', 'Try now')}</button>
        </div>}
      </div>)}
      {([['signal_alert', <Repeat2 key="s"/>, ['Sinyal değişimi', 'Signal change'], 'Takip listendeki coin LONG’dan SHORT’a (ya da tersine) dönünce haber verir', 'Tells you when a watchlist coin flips from LONG to SHORT (or back)'],
         ['event_alert', <CalendarClock key="h"/>, ['Haber hatırlatması', 'News reminder'], 'Büyük haberden (faiz, enflasyon, istihdam) 1 saat önce haber verir, 15 dakika sonra da ne olduğunu söyler', 'Notifies you 1 hour before big news (rates, inflation, jobs) and tells you what happened 15 minutes after']] as ['signal_alert' | 'event_alert', ReactElement, [string, string], string, string][]).map(([field, icon, names, trHint, enHint]) => <div key={field} className="nsBlock">
        <div className="nsRow">
          <span><b>{icon}{L(...names)}</b>
            <small>{digest === 'loading' ? L('Kontrol ediliyor…', 'Checking…') : digest === null ? L('Şu an yüklenemedi', 'Could not load right now') : digest === 'denied' ? L('Giriş gerekli', 'Sign-in required') : L(trHint, enHint)}</small></span>
          <Switch checked={!!settings?.[field]} disabled={busy || !settings} onChange={value => void toggleFlag(field, value, L(...names))} label={L(...names)}/>
        </div>
      </div>)}
      <div className="nsBlock">
        <div className="nsRow">
          <span><b><MoonStar/>{L('Sessiz saatler', 'Quiet hours')}</b>
            <small>{digest === 'loading' ? L('Kontrol ediliyor…', 'Checking…') : digest === null ? L('Şu an yüklenemedi', 'Could not load right now') : digest === 'denied' ? L('Giriş gerekli', 'Sign-in required')
              : settings?.quiet_enabled ? quietSummary(settings.quiet_start ?? 23, settings.quiet_end ?? 7, currentLang() === 'en' ? 'en' : 'tr') : L('Gece ani bildirimler (sinyal, haber) gelmesin', 'No sudden alerts (signals, news) at night')}</small></span>
          <Switch checked={!!settings?.quiet_enabled} disabled={busy || !settings} onChange={value => void toggleQuiet(value)} label={L('Sessiz saatler', 'Quiet hours')}/>
        </div>
        {settings?.quiet_enabled && <div className="nsSub">
          <div className="nsQuiet">
            <label>{L('Başla', 'From')}<select value={settings.quiet_start ?? 23} disabled={busy} onChange={event => void pickQuiet('quiet_start', Number(event.target.value))}>
              {Array.from({length: 24}, (_, hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}</select></label>
            <label>{L('Bitir', 'Until')}<select value={settings.quiet_end ?? 7} disabled={busy} onChange={event => void pickQuiet('quiet_end', Number(event.target.value))}>
              {Array.from({length: 24}, (_, hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}</select></label>
          </div>
          <small className="nsQuietNote">{L('Seçtiğin saatte gelen özetler, kurduğun akıllı alarmlar ve canlı işlem uyarıları sessize alınmaz.', 'Summaries at your chosen time, your smart alerts and live trading warnings are not silenced.')}</small>
        </div>}
      </div>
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
