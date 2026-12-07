import {useCallback, useEffect, useRef, useState} from 'react'
import {Sunrise} from 'lucide-react'
import {currentLang} from './i18n'
import {loadNotifyPrefs} from './notification-prefs'
import {enablePush, pushState, type PushState} from './push-client'
import {DIGEST_HOURS, DIGEST_MAX, deviceZone, digestSummary, digestSymbols, fetchDigest, hourLabel, sameList, saveDigest, testDigest, type DigestSettings} from './morning-digest'
import './morning-digest.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
type Notice = {tone: 'ok' | 'error'; text: string} | null

/** Sabah özeti: takip listesi her sabah seçtiğin saatte telefona kısa bir özet olarak gelir. */
export default function MorningDigest({favorites, signedIn}: {favorites: string[]; signedIn: boolean}) {
  const lang = currentLang()
  const wanted = digestSymbols(favorites)
  const [state, setState] = useState<DigestSettings | 'denied' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const loaded = useRef(false)
  const [push, setPush] = useState<PushState | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => { if (signedIn) void pushState().then(setPush) }, [signedIn])

  useEffect(() => {
    if (!signedIn) return
    let alive = true
    void fetchDigest().then(result => { if (alive) { setState(result); loaded.current = true } })
    return () => { alive = false }
  }, [signedIn, retry])

  const settings = state && state !== 'denied' ? state : null
  const save = useCallback(async (next: DigestSettings, okText?: string) => {
    setBusy(true); setNotice(null)
    const result = await saveDigest(next)
    setBusy(false)
    if (result.ok) { setState(result.settings); if (okText) setNotice({tone: 'ok', text: okText}) }
    else setNotice({tone: 'error', text: result.message || L('Kaydedilemedi. Biraz sonra dene.', 'Could not save. Try again shortly.')})
  }, [])

  // Açıkken takip listesi değişirse sunucudaki liste sessizce güncellenir.
  useEffect(() => {
    if (!settings || !settings.enabled || !loaded.current || wanted.length === 0 || sameList(settings.symbols, wanted)) return
    const timer = window.setTimeout(() => void save({...settings, symbols: wanted}), 1200)
    return () => window.clearTimeout(timer)
  }, [settings, wanted.join(','), save]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!signedIn || state === 'denied') return null
  const enabled = !!settings?.enabled
  const hour = settings?.hour ?? 8
  const base: DigestSettings = {enabled, hour, tz: deviceZone(), symbols: wanted}

  async function toggle() {
    try { await toggleInner() } catch { setBusy(false); setNotice({tone: 'error', text: L('Bir hata oldu. Sayfayı yenileyip tekrar dene.', 'Something went wrong. Reload the page and try again.')}) }
  }
  async function toggleInner() {
    if (busy) return
    setNotice(null)
    if (enabled) { await save({...base, enabled: false}, L('Sabah özeti kapatıldı.', 'Morning summary turned off.')); return }
    if (wanted.length === 0) { setNotice({tone: 'error', text: L('Önce takip listene en az bir coin ekle (yıldız).', 'First add at least one coin to your watchlist (star).')}); return }
    setBusy(true)
    // İzin penceresi, bu dokunuşun hemen içinde istenir (tarayıcı başka türlü göstermez).
    if (push !== 'on') {
      const error = await enablePush(loadNotifyPrefs())
      const next = await pushState()
      setPush(next)
      if (error || next !== 'on') { setBusy(false); setNotice({tone: 'error', text: next === 'ios-install' || next === 'unsupported' ? L('Önce yukarıdaki sarı kutudaki adımı yap.', 'First do the step in the yellow box above.') : error || L('Telefon bildirimi açılamadı. Biraz sonra tekrar dene.', 'Could not turn on phone notifications. Try again shortly.')}); return }
    }
    setBusy(false)
    await save({...base, enabled: true}, L('Sabah özeti açıldı. “Şimdi dene” ile örneğini görebilirsin.', 'Morning summary on. Tap “Try now” to see a sample.'))
  }
  async function pickHour(next: number) { if (!busy) await save({...base, hour: next}) }
  async function tryNow() {
    if (busy) return
    setBusy(true); setNotice(null)
    const saved = await saveDigest({...base, enabled: true})
    if (!saved.ok) { setBusy(false); setNotice({tone: 'error', text: saved.message || L('Kaydedilemedi.', 'Could not save.')}); return }
    setState(saved.settings)
    const result = await testDigest()
    setBusy(false)
    setNotice({tone: result.ok ? 'ok' : 'error', text: result.message || (result.ok ? L('Özet gönderildi.', 'Summary sent.') : L('Gönderilemedi. Biraz sonra dene.', 'Could not send. Try again shortly.'))})
  }
  async function allowPush() {
    setBusy(true)
    const error = await enablePush(loadNotifyPrefs())
    setPush(await pushState()); setBusy(false)
    setNotice(error ? {tone: 'error', text: error} : {tone: 'ok', text: L('Telefon bildirimi açıldı.', 'Phone notifications turned on.')})
  }

  return <section className="morningDigest" aria-label={L('Sabah özeti', 'Morning summary')}>
    <div className="morningHead">
      <span className="morningIcon" aria-hidden="true"><Sunrise/></span>
      <div className="morningText"><strong>{L('Sabah özeti', 'Morning summary')}</strong><small>{digestSummary({enabled, hour}, settings?.symbols.length || wanted.length, lang)}</small></div>
      <button type="button" role="switch" aria-checked={enabled} aria-label={L('Sabah özetini aç/kapat', 'Turn morning summary on/off')} className="morningSwitch" disabled={busy} onClick={() => void toggle()}><i/></button>
    </div>
    {enabled && <div className="morningBody">
      <div className="morningRow"><span>{L('Saat', 'Time')}</span>
        <div className="morningHours" role="group" aria-label={L('Gönderim saati', 'Send time')}>
          {DIGEST_HOURS.map(item => <button key={item} type="button" aria-pressed={item === hour} disabled={busy} onClick={() => void pickHour(item)}>{hourLabel(item)}</button>)}
        </div>
      </div>
      <p className="morningHelp">{L(`İlk ${DIGEST_MAX} coinin 24 saatlik değişimi, RSI’ı ve gün içindeki önemli haberler. Saat, telefonunun saat dilimine göre.`, `24h change and RSI of your first ${DIGEST_MAX} coins plus key events today. Time follows your device time zone.`)}</p>
      <button type="button" className="morningTry" disabled={busy} onClick={() => void tryNow()}>{busy ? L('Bekle…', 'Wait…') : L('Şimdi dene', 'Try now')}</button>
    </div>}
    {state === null && <p className="morningNote" data-tone="error" role="status">{L('Sabah özeti şu an yüklenemedi. Sunucu güncelleniyor olabilir.', 'Could not load the morning summary. The server may be updating.')} <button type="button" className="morningLink" onClick={() => { setState(null); setRetry(count => count + 1) }}>{L('Tekrar dene', 'Retry')}</button></p>}
    {wanted.length === 0 && <div className="morningWarn" data-strong="true" role="alert">
      <p><strong>{L('Önce takip listene coin ekle', 'First add a coin to your watchlist')}</strong><br/>{L('Aşağıdaki coin listelerinde bir coini aç ve yıldız ⭐ simgesine bas. Özet bu coinleri anlatır.', 'Open a coin in the lists below and tap the star ⭐. The summary covers these coins.')}</p>
    </div>}
    {push && push !== 'on' && <div className="morningWarn" role="status">
      <p>{push === 'denied' ? L('Bildirimler bu site için engellenmiş. Tarayıcı ya da telefon ayarlarından izin ver, yoksa özet gelmez.', 'Notifications are blocked for this site. Allow them in browser or phone settings, or the summary will not arrive.')
        : push === 'ios-install' ? L('iPhone’da bildirim, siteyi Ana Ekrana ekleyince çalışır: Safari’de alttaki Paylaş düğmesi → “Ana Ekrana Ekle”. Sonra KaisTrade’i Ana Ekrandaki simgesinden aç ve burada tekrar dene.', 'On iPhone, notifications only work after adding the site to the Home Screen: tap Share in Safari → “Add to Home Screen”. Then open KaisTrade from that icon and try again here.')
        : push === 'unsupported' ? L('Bu tarayıcı telefon bildirimini desteklemiyor.', 'This browser does not support phone notifications.')
        : push === 'not-ready' ? L('Telefon bildirimi sunucuda henüz hazır değil.', 'Phone notifications are not ready on the server yet.')
        : L('Özetin gelmesi için bu cihazda telefon bildirimini aç.', 'Turn on phone notifications on this device so the summary can arrive.')}</p>
      {push === 'off' && <button type="button" className="morningTry" disabled={busy} onClick={() => void allowPush()}>{L('Bildirimi aç', 'Turn on notifications')}</button>}
    </div>}
    {notice && <p className="morningNote" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    <small className="morningFoot">{L('Bilgi amaçlıdır; işlem sinyali değildir, emir göndermez. Bildirim izni gerekir.', 'For information only; not a trade signal and sends no orders. Needs notification permission.')}</small>
  </section>
}
