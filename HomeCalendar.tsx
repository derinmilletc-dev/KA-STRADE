import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronDown, ChevronRight, X} from 'lucide-react'
import {currentLang} from './i18n'
import {useEventAlert} from './MarketCalendar'
import {countdown, dayLabel, downloadIcs, expectations, fetchCalendar, kindName, kindWhy, timeLabel, urgency, type CalendarItem} from './market-calendar'
import {homeCache} from './home-cache'

/** Ana sayfada tek satır: sıradaki büyük açıklama. Basınca detaylı takvim açılır. Veri ya da erişim yoksa hiç görünmez. */
export default function HomeCalendar() {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const [items, setItems] = useState((homeCache.calendar ?? []) as CalendarItem[])
  const next = items[0]
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchCalendar(controller.signal).then(result => {
      if (!result || result === 'denied') return
      const upcoming = result.items.filter(item => item.minutes >= -30).sort((a, b) => a.minutes - b.minutes)
      homeCache.calendar = upcoming
      setItems(upcoming)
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
  // Takvimde yalnız piyasayı en çok oynatan üç ABD açıklaması var; üçü de yüksek önemli.
  const name = {
    fomc: {tr: 'Fed faiz kararı', en: 'Fed interest rate decision'},
    cpi: {tr: 'ABD enflasyon verisi (TÜFE)', en: 'US inflation data (CPI)'},
    jobs: {tr: 'ABD tarım dışı istihdam', en: 'US jobs report (payrolls)'},
  }[next.kind][lang]
  return <>
    <button type="button" className="hmCal khCard" data-urgency={urgency(next.minutes)} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <span className="khEvent">
        <span className="khPlanHead"><small>{title}</small><em className="khImpact">{lang === 'en' ? 'High impact' : 'Yüksek önem'}</em></span>
        <b>{name}</b>
        <small>{dayLabel(next.at, lang)} · {timeLabel(next.at, lang)} · <span className="khWhen">{countdown(next.minutes, lang)}</span></small>
      </span>
      <ChevronRight aria-hidden="true"/>
    </button>
    {open && createPortal(<CalendarSheet items={items} lang={lang} title={title} onClose={() => setOpen(false)}/>, document.getElementById('root') ?? document.body)}
  </>
}

function CalendarSheet({items, lang, title, onClose}: {items: CalendarItem[]; lang: 'tr' | 'en'; title: string; onClose: () => void}) {
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const key = (item: CalendarItem) => item.kind + item.at
  const [expanded, setExpanded] = useState(() => key(items[0]))
  const {digest, busy, notice, toggleAlert} = useEventAlert()
  return <div className="hmSheet" role="dialog" aria-modal="true" aria-label={title} data-i18n-skip="" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div>
      <header>
        <span><b>{title}</b><small>{L('Saatler senin saatine göre', 'Times are in your local time')}</small></span>
        <button type="button" className="hmSheetClose" aria-label={L('Kapat', 'Close')} onClick={onClose}><X aria-hidden="true"/></button>
      </header>
      {digest && <button type="button" role="switch" aria-checked={!!digest.event_alert} disabled={busy} className="hmAlert" onClick={() => void toggleAlert()}>
        <span>{L('1 saat önce haber ver', 'Notify me 1 hour before')}</span><i aria-hidden="true"/>
      </button>}
      {notice && <p className="hmSheetNote" role="status">{notice}</p>}
      <ol>{items.map(item => {
        const shown = expanded === key(item)
        return <li key={key(item)} data-urgency={urgency(item.minutes)}>
          <button type="button" aria-expanded={shown} onClick={() => setExpanded(shown ? '' : key(item))}>
            <span><b>{kindName(item.kind, lang)}</b><small>{dayLabel(item.at, lang)} · {timeLabel(item.at, lang)}</small></span>
            <em>{countdown(item.minutes, lang)}</em><ChevronDown aria-hidden="true"/>
          </button>
          {shown && <div>
            <p>{kindWhy(item.kind, lang)}</p>
            {expectations(item.kind, lang).map(line => <p key={line} className="hmExpect">{line}</p>)}
            <button type="button" onClick={() => downloadIcs(item, lang)}>{L('Telefon takvimine ekle', 'Add to phone calendar')}</button>
          </div>}
        </li>
      })}</ol>
      <p className="hmSheetNote">{L('Bilgi amaçlıdır, işlem sinyali değildir.', 'For information only, not a trade signal.')}</p>
    </div>
  </div>
}
