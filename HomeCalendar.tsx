import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronRight, X} from 'lucide-react'
import {currentLang} from './i18n'
import MarketCalendar from './MarketCalendar'
import {countdown, fetchCalendar, kindName, urgency, type CalendarItem} from './market-calendar'
import {homeCache} from './home-cache'

/** Ana sayfada tek satır: sıradaki büyük açıklama. Basınca detaylı takvim açılır. Veri ya da erişim yoksa hiç görünmez. */
export default function HomeCalendar() {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const [next, setNext] = useState((homeCache.calendar ?? null) as CalendarItem | null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchCalendar(controller.signal).then(result => {
      if (!result || result === 'denied') return
      const first = result.items.filter(item => item.minutes >= -30).sort((a, b) => a.minutes - b.minutes)[0] ?? null
      homeCache.calendar = first
      setNext(first)
    })
    load()
    const timer = window.setInterval(load, 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  if (!next) return null
  const title = lang === 'en' ? 'Economic calendar' : 'Ekonomi takvimi'
  return <>
    <button type="button" className="hmCal" data-urgency={urgency(next.minutes)} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <span><small>{title}</small><b>{kindName(next.kind, lang)}</b></span>
      <em>{countdown(next.minutes, lang)}<ChevronRight aria-hidden="true"/></em>
    </button>
    {open && createPortal(<div className="hmSheet" role="dialog" aria-modal="true" aria-label={title} data-i18n-skip="" onClick={event => { if (event.target === event.currentTarget) setOpen(false) }}>
      <div>
        <button type="button" className="hmSheetClose" aria-label={lang === 'en' ? 'Close' : 'Kapat'} onClick={() => setOpen(false)}><X aria-hidden="true"/></button>
        <MarketCalendar/>
      </div>
    </div>, document.getElementById('root') ?? document.body)}
  </>
}
