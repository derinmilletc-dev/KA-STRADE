import {useEffect, useState} from 'react'
import {CalendarClock} from 'lucide-react'
import {currentLang} from './i18n'
import {countdown, dayLabel, fetchCalendar, kindName, kindWhy, timeLabel, urgency, type CalendarData} from './market-calendar'
import './market-calendar.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr

/** Piyasa takvimi: önümüzdeki büyük haber günleri, saatleriyle ve neden önemli olduklarıyla. */
export default function MarketCalendar() {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const [data, setData] = useState<CalendarData | 'denied' | null | 'loading'>('loading')
  useEffect(() => {
    const controller = new AbortController()
    void fetchCalendar(controller.signal).then(setData)
    const timer = window.setInterval(() => void fetchCalendar(controller.signal).then(result => setData(current => result ?? current)), 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  if (data === 'denied') return null
  const items = data && data !== 'loading' ? data.items : []
  return <section className="marketCalendar" aria-label={L('Piyasa takvimi', 'Market calendar')}>
    <header><span className="mcIcon" aria-hidden="true"><CalendarClock/></span>
      <div><strong>{L('Piyasa takvimi', 'Market calendar')}</strong><small>{L('Büyük haber günleri, senin saatinle', 'Big news days, in your local time')}</small></div></header>
    {data === 'loading' ? <p className="mcEmpty">{L('Yükleniyor…', 'Loading…')}</p>
      : data === null ? <p className="mcEmpty">{L('Takvim şu an yüklenemedi.', 'The calendar could not be loaded right now.')}</p>
      : !data.covered ? <p className="mcEmpty">{L('Takvim bu tarihten sonrası için henüz yok.', 'The calendar does not cover this date yet.')}</p>
      : items.length === 0 ? <p className="mcEmpty">{L('Önümüzdeki 3 haftada büyük bir haber günü yok.', 'No big news days in the next 3 weeks.')}</p>
      : <ol className="mcList">{items.map(item => <li key={`${item.kind}-${item.at}`} data-urgency={urgency(item.minutes)}>
        <div className="mcWhen"><b>{dayLabel(item.at, lang)}</b><span>{timeLabel(item.at, lang)}</span></div>
        <div className="mcBody"><b>{kindName(item.kind, lang)}</b><small>{kindWhy(item.kind, lang)}</small></div>
        <em>{countdown(item.minutes, lang)}</em>
      </li>)}</ol>}
    <small className="mcFoot">{L('Bilgi amaçlıdır; işlem sinyali değildir. Haber saatlerinde fiyat ani oynayabilir.', 'For information only; not a trade signal. Prices can jump around news times.')}</small>
  </section>
}
