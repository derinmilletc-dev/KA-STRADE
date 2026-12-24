import {useEffect, useState} from 'react'
import {ChevronRight} from 'lucide-react'
import {currentLang} from './i18n'
import {countdown, fetchCalendar, kindName, timeLabel, urgency, type CalendarItem} from './market-calendar'
import {homeCache} from './home-cache'

/** Ana sayfa takvimi: yaklaşan en fazla 3 büyük açıklama. Veri ya da erişim yoksa hiç görünmez. */
export default function HomeCalendar({onOpen}: {onOpen: () => void}) {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const locale = lang === 'en' ? 'en-GB' : 'tr-TR'
  const [items, setItems] = useState((homeCache.calendar ?? []) as CalendarItem[])
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchCalendar(controller.signal).then(result => {
      if (!result || result === 'denied') return
      const next = result.items.filter(item => item.minutes >= -30).sort((a, b) => a.minutes - b.minutes).slice(0, 3)
      homeCache.calendar = next
      setItems(next)
    })
    load()
    const timer = window.setInterval(load, 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  if (!items.length) return null
  return <button type="button" className="hmCal" onClick={onOpen}>
    <span className="hmRow"><small>{lang === 'en' ? 'Economic calendar' : 'Ekonomi takvimi'}</small><ChevronRight aria-hidden="true"/></span>
    {items.map(item => {
      const at = new Date(item.at)
      return <span className="hmEvent" key={item.kind + item.at} data-urgency={urgency(item.minutes)}>
        <span className="hmDate"><b>{at.getDate()}</b><small>{at.toLocaleDateString(locale, {month: 'short'})}</small></span>
        <span className="hmEventText"><b>{kindName(item.kind, lang)}</b><small>{timeLabel(item.at, lang)} · {countdown(item.minutes, lang)}</small></span>
      </span>
    })}
  </button>
}
