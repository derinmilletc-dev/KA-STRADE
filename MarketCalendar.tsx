import {useEffect, useState} from 'react'
import {BellRing, CalendarClock, CalendarPlus, ShieldAlert} from 'lucide-react'
import {currentLang} from './i18n'
import {loadNotifyPrefs} from './notification-prefs'
import {deviceZone, fetchDigest, saveDigest, type DigestSettings} from './morning-digest'
import {enablePush, pushState} from './push-client'
import {countdown, dayLabel, downloadIcs, expectations, fetchCalendar, kindName, kindWhy, progress24h, remaining, timeLabel, urgency, type CalendarData, type CalendarItem} from './market-calendar'
import './market-calendar.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
const two = (value: number) => String(value).padStart(2, '0')

function useNow(interval: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), interval); return () => window.clearInterval(timer) }, [interval])
  return now
}

/** Sıradaki haber: canlı geri sayım, yaklaşma çubuğu, ne olabileceği ve tek dokunuşla takvime ekleme. */
function NextEvent({item, lang, alertOn, alertBusy, onToggleAlert, notice}: {item: CalendarItem; lang: 'tr' | 'en'; alertOn: boolean | null; alertBusy: boolean; onToggleAlert: () => void; notice: string}) {
  const now = useNow(1000)
  const left = remaining(item.at, now)
  const minutes = (new Date(item.at).getTime() - now) / 60000
  const level = urgency(minutes)
  const clock = left.days > 0 ? `${left.days} ${L('gün', 'd')} ${two(left.hours)}:${two(left.minutes)}` : `${two(left.hours)}:${two(left.minutes)}:${two(left.seconds)}`
  return <article className="mcHero" data-urgency={level}>
    <div className="mcHeroTop"><span className="mcBadge"><ShieldAlert aria-hidden="true"/>{L('Yüksek etki', 'High impact')}</span><span className="mcHeroWhen">{dayLabel(item.at, lang)} · {timeLabel(item.at, lang)}</span></div>
    <h3>{kindName(item.kind, lang)}</h3>
    <p className="mcHeroWhy">{kindWhy(item.kind, lang)}</p>
    <div className="mcClock" role="timer" aria-label={countdown(minutes, lang) ?? ''}><b>{left.past ? L('Açıklandı', 'Released') : clock}</b><small>{left.past ? L('az önce', 'just now') : L('kaldı', 'left')}</small></div>
    <div className="mcBar" aria-hidden="true"><i style={{width: `${Math.round(progress24h(minutes) * 100)}%`}}/></div>
    <ul className="mcExpect">{expectations(item.kind, lang).map(line => <li key={line}>{line}</li>)}</ul>
    <div className="mcActions">
      <button type="button" className="mcBtn" onClick={() => downloadIcs(item, lang)}><CalendarPlus aria-hidden="true"/>{L('Takvime ekle', 'Add to calendar')}</button>
      <button type="button" className="mcBtn" data-on={alertOn ? 'true' : 'false'} aria-pressed={!!alertOn} disabled={alertBusy || alertOn === null} onClick={onToggleAlert}><BellRing aria-hidden="true"/>{alertOn ? L('1 saat önce haber verilecek', 'Reminder on (1 hour before)') : L('1 saat önce haber ver', 'Remind me 1 hour before')}</button>
    </div>
    {notice && <p className="mcNotice" role="status">{notice}</p>}
  </article>
}

/** Büyük haberlerden 1 saat önce telefona bildirim ayarı (takvim kartı ve ana sayfa takvimi ortak kullanır). */
export function useEventAlert() {
  const [digest, setDigest] = useState<DigestSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => { void fetchDigest().then(result => setDigest(result && result !== 'denied' ? result : null)) }, [])
  async function toggleAlert() {
    if (busy || !digest) return
    setBusy(true); setNotice('')
    const next = !digest.event_alert
    if (next && (await pushState()) !== 'on') {
      const error = await enablePush(loadNotifyPrefs())
      if (error || (await pushState()) !== 'on') { setBusy(false); setNotice(error || L('Telefon bildirimi açılamadı. Biraz sonra tekrar dene.', 'Could not turn on phone notifications. Try again shortly.')); return }
    }
    const saved = await saveDigest({...digest, tz: deviceZone(), event_alert: next})
    setBusy(false)
    if (saved.ok) { setDigest(saved.settings); setNotice(next ? L('Tamam: büyük haberlerden 1 saat önce telefona haber vereceğim.', 'Done: I will notify your phone 1 hour before big news.') : L('Hatırlatma kapatıldı.', 'Reminder turned off.')) }
    else setNotice(saved.message || L('Kaydedilemedi. Biraz sonra dene.', 'Could not save. Try again shortly.'))
  }
  return {digest, busy, notice, toggleAlert}
}

/** Piyasa takvimi: önümüzdeki büyük haber günleri, saatleriyle ve ne olabileceğiyle. */
export default function MarketCalendar() {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const [data, setData] = useState<CalendarData | 'denied' | null | 'loading'>('loading')
  const {digest, busy, notice, toggleAlert} = useEventAlert()
  useEffect(() => {
    const controller = new AbortController()
    void fetchCalendar(controller.signal).then(setData)
    const timer = window.setInterval(() => void fetchCalendar(controller.signal).then(result => setData(current => result ?? current)), 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])

  if (data === 'denied') return null
  const items = data && data !== 'loading' ? data.items : []
  const [first, ...rest] = items
  return <section className="marketCalendar" aria-label={L('Piyasa takvimi', 'Market calendar')}>
    <header><span className="mcIcon" aria-hidden="true"><CalendarClock/></span>
      <div><strong>{L('Piyasa takvimi', 'Market calendar')}</strong><small>{L('Büyük haber günleri, senin saatinle', 'Big news days, in your local time')}</small></div></header>
    {data === 'loading' ? <p className="mcEmpty">{L('Yükleniyor…', 'Loading…')}</p>
      : data === null ? <p className="mcEmpty">{L('Takvim şu an yüklenemedi.', 'The calendar could not be loaded right now.')}</p>
      : !data.covered ? <p className="mcEmpty">{L('Takvim bu tarihten sonrası için henüz yok.', 'The calendar does not cover this date yet.')}</p>
      : !first ? <p className="mcEmpty">{L('Önümüzdeki 3 haftada büyük bir haber günü yok.', 'No big news days in the next 3 weeks.')}</p>
      : <>
        <NextEvent item={first} lang={lang} alertOn={digest ? !!digest.event_alert : null} alertBusy={busy} onToggleAlert={() => void toggleAlert()} notice={notice}/>
        {rest.length > 0 && <>
          <h4 className="mcLater">{L('Sonrası', 'Coming up')}</h4>
          <ol className="mcList">{rest.map(item => <li key={`${item.kind}-${item.at}`} data-urgency={urgency(item.minutes)}>
            <div className="mcWhen"><b>{dayLabel(item.at, lang)}</b><span>{timeLabel(item.at, lang)}</span></div>
            <div className="mcBody"><b>{kindName(item.kind, lang)}</b><em>{countdown(item.minutes, lang)}</em></div>
            <button type="button" className="mcMini" aria-label={L('Takvime ekle', 'Add to calendar')} onClick={() => downloadIcs(item, lang)}><CalendarPlus aria-hidden="true"/></button>
          </li>)}</ol></>}
      </>}
    <small className="mcFoot">{L('Bilgi amaçlıdır; işlem sinyali değildir. Haber saatlerinde fiyat ani oynayabilir.', 'For information only; not a trade signal. Prices can jump around news times.')}</small>
  </section>
}
