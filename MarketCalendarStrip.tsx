import {useEffect, useState} from 'react'
import {CalendarClock, ChevronRight} from 'lucide-react'
import {currentLang} from './i18n'
import {countdown, fetchCalendar, kindName, timeLabel, urgency, type CalendarItem} from './market-calendar'
import './market-calendar.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr

/** Ana sayfa şeridi: 24 saat içinde büyük bir haber varsa tek satır gösterir; yoksa hiç görünmez. */
export default function MarketCalendarStrip({onOpen}: {onOpen: () => void}) {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const [next, setNext] = useState<CalendarItem | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchCalendar(controller.signal).then(result => {
      if (result && result !== 'denied') setNext(result.items.find(item => item.minutes >= -30 && item.minutes <= 1440) ?? null)
    })
    load()
    const timer = window.setInterval(load, 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  if (!next) return null
  return <button type="button" className="mcStrip" data-urgency={urgency(next.minutes)} onClick={onOpen}>
    <CalendarClock aria-hidden="true"/>
    <span><b>{kindName(next.kind, lang)}</b> · {timeLabel(next.at, lang)} · {countdown(next.minutes, lang)}</span>
    <small>{L('Takvim', 'Calendar')}</small><ChevronRight aria-hidden="true"/>
  </button>
}
