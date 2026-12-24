import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {CandlestickChart, ChevronLeft, Search, SlidersHorizontal, Star} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import './analyst-phone.css'

// Telefonda analist: tek coin listesi; coine basınca o coinle ilgili her şey tam ekran açılır.
type Market = {symbol: string; display: string; price: number; change: number; volume: number}
type Signal = [string, number | null]
type Fallback = {symbol: string; display: string; price: number; change: number; volume: number; direction: string; confidence: number}
type Filter = 'all' | 'fav' | 'long' | 'short'
type Sort = 'volume' | 'up' | 'down' | 'score'
const FILTERS = [['all', 'Tümü'], ['fav', 'Takip'], ['long', 'Long'], ['short', 'Short']] as const
const SORTS = [['volume', 'Hacim'], ['up', 'Yükselenler'], ['down', 'Düşenler'], ['score', 'Sinyal puanı']] as const
type Props = {
  fallback: Fallback[]; favorites: string[]; canFavorite: boolean; onToggleFavorite: (symbol: string) => void
  onOpen: (symbol: string) => void; current: string; onStudio: (symbol: string) => void
  detail: (symbol: string) => ReactNode; watchExtra: ReactNode; initialSymbol: string | null
}

const PAGE = 60
const price = (value: number) => value.toLocaleString('tr-TR', {maximumFractionDigits: value >= 100 ? 2 : value >= 1 ? 4 : 8})
const compact = (value: number) => value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {notation: 'compact', maximumFractionDigits: 1})
const percent = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}%${Math.abs(value).toLocaleString('tr-TR', {maximumFractionDigits: 2})}`

export default function AnalystPhone({fallback, favorites, canFavorite, onToggleFavorite, onOpen, current, onStudio, detail, watchExtra, initialSymbol}: Props) {
  const [markets, setMarkets] = useState<Market[]>([])
  const [signals, setSignals] = useState<Record<string, Signal>>({})
  const [query, setQuery] = useState('')
  const [updated, setUpdated] = useState<number | null>(null)
  const [scan, setScan] = useState<{done: number; total: number} | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('volume')
  const [shown, setShown] = useState(PAGE)
  const [panel, setPanel] = useState(false)
  const [open, setOpen] = useState<string | null>(initialSymbol)
  const scrollBack = useRef(0)

  useEffect(() => {
    let alive = true
    const get = async (path: string) => { const response = await fetch(`${API_BASE}${path}`, {credentials: 'include'}); return response.ok ? response.json() : null }
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      const [list, found] = await Promise.all([get('/markets?limit=500').catch(() => null), get('/market-signals').catch(() => null)])
      if (!alive) return
      if (Array.isArray(list) && list.length) setMarkets(list)
      if (found?.signals) {
        setSignals(found.signals); setUpdated(found.updated_at ?? null)
        setScan({done: found.progress ?? 0, total: found.progress_total ?? 0})
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 20000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])

  // Sunucunun tam taraması henüz yoksa eldeki güçlü coinlerin sonucu kullanılır.
  const all = useMemo(() => {
    const known = new Map(fallback.map(row => [row.symbol, row]))
    const base: Market[] = markets.length ? markets : fallback
    return base.map(market => {
      const row = known.get(market.symbol)
      // İlk tarama bitmeden yedek liste kullanılmaz: yarım veri sonuç gibi görünmesin.
      const signal = signals[market.symbol] ?? (row && updated ? [row.direction, row.confidence] as Signal : null)
      // Puansız "Bekle", analizin hesaplanamadığı anlamına gelir; sonuç gibi gösterilmez.
      const missing = !signal || (signal[0] === 'BEKLE' && signal[1] === null)
      return {...market, direction: missing ? '' : signal[0], score: missing ? null : signal[1]}
    })
  }, [markets, signals, fallback, updated])

  const rows = useMemo(() => {
    const term = query.trim().toUpperCase()
    const list = all.filter(row => (!term || row.display.toUpperCase().includes(term) || row.symbol.includes(term))
      && (filter === 'all' || (filter === 'fav' ? favorites.includes(row.symbol) : row.direction === filter.toUpperCase())))
    return list.sort((a, b) => sort === 'up' ? b.change - a.change : sort === 'down' ? a.change - b.change
      : sort === 'score' ? (b.score ?? -1) - (a.score ?? -1) || b.volume - a.volume : b.volume - a.volume)
  }, [all, query, filter, sort, favorites])

  useEffect(() => { setShown(PAGE) }, [query, filter, sort])

  const mood = useMemo(() => {
    const long = all.filter(row => row.direction === 'LONG').length, short = all.filter(row => row.direction === 'SHORT').length
    const wait = all.filter(row => row.direction === 'BEKLE').length
    return {long, short, wait, total: long + short + wait}
  }, [all])
  // Elde hiç sinyal yokken (ilk tur bitmedi ya da sunucu henüz üretemiyor) yükleniyor gösterilir.
  const preparing = updated === null || (all.length > 0 && mood.total === 0)
  // Varsayılandan farklı seçim varsa Filtre düğmesinin altında yazar.
  const chosen = [filter !== 'all' && FILTERS.find(item => item[0] === filter)?.[1], sort !== 'volume' && SORTS.find(item => item[0] === sort)?.[1]].filter(Boolean) as string[]
  const reset = () => { setFilter('all'); setSort('volume') }

  const show = (symbol: string) => { scrollBack.current = window.scrollY; setOpen(symbol); onOpen(symbol) }
  const back = () => { setOpen(null); window.requestAnimationFrame(() => window.scrollTo(0, scrollBack.current)) }
  useEffect(() => { if (initialSymbol) onOpen(initialSymbol) }, [])
  useEffect(() => { if (open && current !== open) setOpen(current) }, [current])
  useEffect(() => { if (open) window.scrollTo(0, 0) }, [open])

  if (open) {
    const row = all.find(item => item.symbol === open)
    const favorite = favorites.includes(open)
    return <section className="apPage">
      <header className="apDetailHead">
        <button type="button" className="apIcon" onClick={back} aria-label="Listeye dön"><ChevronLeft aria-hidden="true"/></button>
        <div><b>{row?.display ?? open}</b>{row && <p><span>{price(row.price)}</span><em data-tone={row.change >= 0 ? 'up' : 'down'}>{percent(row.change)}</em></p>}</div>
        <button type="button" className="apStudioMini" onClick={() => onStudio(open)}><CandlestickChart aria-hidden="true"/>Stüdyo</button>
        {canFavorite && <button type="button" className="apIcon" aria-pressed={favorite} onClick={() => onToggleFavorite(open)} aria-label={favorite ? 'Takip listesinden çıkar' : 'Takip listesine ekle'}><Star aria-hidden="true" fill={favorite ? 'currentColor' : 'none'}/></button>}
      </header>
      {detail(open)}
    </section>
  }

  return <section className="apPage">
    <div className="apTools">
      <button type="button" className="apFilter" aria-expanded={panel} data-on={chosen.length > 0} onClick={() => setPanel(value => !value)}><SlidersHorizontal aria-hidden="true"/><span>Filtre</span>{chosen.length > 0 && <i aria-hidden="true">{chosen.length}</i>}</button>
      <label className="apSearch"><Search aria-hidden="true"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Coin ara" aria-label="Coin ara" autoCapitalize="characters" autoCorrect="off"/></label>
    </div>
    {panel && <div className="apPanel">
      <div role="group" aria-label="Göster"><small>Göster</small><div>{FILTERS.map(([key, label]) =>
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</div></div>
      <div role="group" aria-label="Sırala"><small>Sırala</small><div>{SORTS.map(([key, label]) =>
        <button type="button" key={key} aria-pressed={sort === key} onClick={() => setSort(key)}>{label}</button>)}</div></div>
      <footer><button type="button" disabled={!chosen.length} onClick={reset}>Sıfırla</button><button type="button" className="apDone" onClick={() => setPanel(false)}>Tamam</button></footer>
    </div>}
    {!panel && chosen.length > 0 && <p className="apChosen">{chosen.map(label => <span key={label}>{label}</span>)}<button type="button" onClick={reset}>Sıfırla</button></p>}
    {preparing && <div className="apMood" role="status">
      <p><span><i className="apSpin" aria-hidden="true"/>Sinyaller hazırlanıyor…</span>{updated === null && scan && scan.total > 0 && <span data-i18n-skip="">{scan.done} / {scan.total}</span>}</p>
    </div>}
    {!preparing && mood.total > 0 && <div className="apMood">
      <p><span data-tone="up">{mood.long} Long</span><span>{mood.wait} Bekle</span><span data-tone="down">{mood.short} Short</span></p>
      <div aria-hidden="true"><i data-side="long" style={{flexGrow: mood.long}}/><i style={{flexGrow: mood.wait}}/><i data-side="short" style={{flexGrow: mood.short}}/></div>
      {updated && <small>Sinyaller 15 dk’lık grafikten · {new Date(updated * 1000).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'})}</small>}
    </div>}
    {filter === 'fav' && watchExtra}
    <div className="apCols" aria-hidden="true"><span>Coin · Hacim</span><span>Fiyat · 24s</span><span>Sinyal</span></div>
    <ul className="apList">
      {rows.slice(0, shown).map(row => {
        const tone = row.direction === 'LONG' ? 'up' : row.direction === 'SHORT' ? 'down' : undefined
        const name = row.display.replace('/USDT', '')
        return <li key={row.symbol}>
          <button type="button" className="apRow" onClick={() => show(row.symbol)}>
            <span className="apName"><b>{name}{favorites.includes(row.symbol) && <Star aria-hidden="true" fill="currentColor"/>}</b><small>{compact(row.volume)}</small></span>
            <span className="apNums"><b>{price(row.price)}</b><em data-tone={row.change >= 0 ? 'up' : 'down'}>{percent(row.change)}</em></span>
            <span className="apSignal" data-side={tone ?? 'flat'}>{!row.direction ? (preparing ? <i className="apSpin" role="img" aria-label="Yükleniyor…"/> : <b>—</b>) : <><b>{row.direction === 'LONG' ? 'Long' : row.direction === 'SHORT' ? 'Short' : 'Bekle'}</b>{row.score !== null && tone && <em>{Math.round(row.score)}</em>}</>}</span>
          </button>
          <button type="button" className="apIcon" onClick={() => onStudio(row.symbol)} aria-label={`${row.display} · Analiz Stüdyosu`}><CandlestickChart aria-hidden="true"/></button>
        </li>
      })}
    </ul>
    {!rows.length && <p className="apEmpty">{preparing && (filter === 'long' || filter === 'short') ? 'Sinyaller hazırlanıyor…' : filter === 'fav' ? 'Takip listen boş. Bir coini açıp yıldıza bas.' : all.length ? 'Sonuç yok.' : 'Yükleniyor…'}</p>}
    {rows.length > shown && <button type="button" className="apMore" onClick={() => setShown(shown + PAGE)}>Daha fazla göster ({rows.length - shown})</button>}
  </section>
}
