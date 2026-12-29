import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronDown, ChevronRight, X} from 'lucide-react'
import {currentLang} from './i18n'
import {useEventAlert} from './MarketCalendar'
import {countdown, dayLabel, downloadIcs, expectations, fetchCalendar, kindName, kindWhy, timeLabel, urgency, type CalendarItem} from './market-calendar'
import {homeCache} from './home-cache'
import {isGuest} from './guest-mode'

const NAMES = {
  fomc: {tr: 'Fed faiz kararı', en: 'Fed interest rate decision'},
  cpi: {tr: 'ABD enflasyon verisi (TÜFE)', en: 'US inflation data (CPI)'},
  jobs: {tr: 'ABD tarım dışı istihdam', en: 'US jobs report (payrolls)'},
}
const key = (item: CalendarItem) => item.kind + item.at

/** Ana sayfadaki takvim: sıradaki büyük açıklamalar. Satıra basınca ayrıntılı takvim açılır. */
export default function HomeCalendar({onUpgrade}: {onUpgrade: () => void}) {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const [items, setItems] = useState((homeCache.calendar ?? []) as CalendarItem[])
  const [state, setState] = useState<'loading' | 'ok' | 'denied' | 'error'>(homeCache.calendar ? 'ok' : 'loading')
  const [open, setOpen] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const load = () => void fetchCalendar(controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result === 'denied') return setState('denied')
      if (!result) return setState(current => current === 'ok' ? current : 'error')
      const upcoming = result.items.filter(item => item.minutes >= -30).sort((a, b) => a.minutes - b.minutes)
      homeCache.calendar = upcoming
      setItems(upcoming)
      setState('ok')
    })
    load()
    const timer = window.setInterval(load, 300_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen('') }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  const title = L('Ekonomi takvimi', 'Economic calendar')
  const note = state === 'denied' ? L('Takvim üyelikle açılır.', 'The calendar unlocks with a membership.')
    : state === 'error' ? L('Takvim şu an alınamıyor.', 'The calendar is unavailable right now.')
    : state === 'loading' ? L('Takvim yükleniyor…', 'Loading calendar…')
    : items.length ? '' : L('Yaklaşan önemli açıklama yok.', 'No major releases coming up.')
  // Sunucu ziyaretçiye takvim vermiyorsa (henüz güncellenmemiş kurulum) boş kart ya da hata yazısı gösterilmez.
  if (isGuest() && state !== 'ok') return null
  return <>
    <section className="mhOpp khCard hmCal" aria-label={title}>
      <header><b>{title}</b>
        {!note && <button type="button" className="hmAll" aria-haspopup="dialog" onClick={() => setOpen(key(items[0]))}>{L('Tümü', 'All')}<ChevronRight aria-hidden="true"/></button>}
      </header>
      {note ? (state === 'denied' ? <button type="button" className="hmNote" onClick={onUpgrade}>{note}<ChevronRight aria-hidden="true"/></button> : <p className="hmNote">{note}</p>)
        : <ol>{items.slice(0, 1).map(item => <li key={key(item)}>
          <button type="button" className="hmRow" data-urgency={urgency(item.minutes)} aria-haspopup="dialog" onClick={() => setOpen(key(item))}>
            <span className="hmDate" aria-hidden="true"><b>{new Date(item.at).getDate()}</b><small>{new Date(item.at).toLocaleDateString(lang === 'en' ? 'en-US' : 'tr-TR', {month: 'short'})}</small></span>
            <span className="hmWhat"><span className="hmKicker">{title}</span><b>{NAMES[item.kind][lang]}</b><small>{dayLabel(item.at, lang)} · {timeLabel(item.at, lang)}</small></span>
            <em>{countdown(item.minutes, lang)}</em>
            <ChevronRight className="hmGo" aria-hidden="true"/>
          </button>
        </li>)}</ol>}
    </section>
    {open && createPortal(<CalendarSheet items={items} initial={open} lang={lang} title={title} onClose={() => setOpen('')}/>, document.getElementById('root') ?? document.body)}
  </>
}

function CalendarSheet({items, initial, lang, title, onClose}: {items: CalendarItem[]; initial: string; lang: 'tr' | 'en'; title: string; onClose: () => void}) {
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const [expanded, setExpanded] = useState(initial)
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
