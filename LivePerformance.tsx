import {useCallback, useEffect, useMemo, useState, type PointerEvent} from 'react'
import {ChevronLeft, ChevronRight, SlidersHorizontal} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import {fetchWithTimeout} from './master-trade-request'
import JournalCard from './JournalCard'
import './performance-live.css'

type Row = {id: string; symbol: string; direction?: string; created_at?: string; opened_at?: string; reason?: string; realized_pnl: number; r_multiple?: number | null; price?: number | null; quantity?: number | null}
type Range = {kind: 'all' | 'today' | '7d' | '30d' | 'month' | 'custom'; month?: string; from?: string; to?: string}
type Dir = 'all' | 'LONG' | 'SHORT'
type Result = 'all' | 'win' | 'loss'
const PRESETS: {kind: Range['kind']; label: string}[] = [
  {kind: 'all', label: 'Tümü'}, {kind: 'today', label: 'Bugün'}, {kind: '7d', label: '7 gün'}, {kind: '30d', label: '30 gün'},
]
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const dayKey = (d: Date) => `${monthKey(d)}-${String(d.getDate()).padStart(2, '0')}`
const PAGE = 15
const monthLabel = (key: string) => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {month: 'long', year: 'numeric'}) }
const fmt = (n: number | null | undefined, d = 2) => typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d}) : '—'
const sign = (n: number) => `${n >= 0 ? '+' : ''}${fmt(n)}`
const when = (v?: string) => { const t = v ? new Date(v) : null; return t && !Number.isNaN(t.getTime()) ? t.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—' }

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
const locale = () => currentLang() === 'en' ? 'en-US' : 'tr-TR'
const REASONS: Record<string, [string, string]> = {MANUAL: ['Elle', 'Manual'], TARGET: ['Hedef', 'Target'], STOP: ['Stop', 'Stop']}
const reasonText = (reason?: string) => reason ? (REASONS[reason] ? L(...REASONS[reason]) : reason.replace(/_/g, ' ')) : '—'
const side = (direction?: string) => String(direction).toUpperCase() === 'LONG' ? 'Long' : String(direction).toUpperCase() === 'SHORT' ? 'Short' : '—'
const coin = (symbol: string) => symbol.replace(/USD[TC]$/, '')
const tone = (value: number) => value > 0 ? 'win' : value < 0 ? 'loss' : ''
const short = (value: number) => `${value > 0 ? '+' : ''}${Math.abs(value) >= 1000 ? `${fmt(value / 1000, 1)}k` : fmt(value, Math.abs(value) >= 100 ? 0 : 1)}`
const dayText = (time: number) => new Date(time).toLocaleDateString(locale(), {day: 'numeric', month: 'short'})

// Toplam kâr/zarar çizgisi. Üstüne basınca ya da üzerinde gezinince o işlem anındaki toplam görünür.
function Curve({points}: {points: {time: number; value: number}[]}) {
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => setAt(null), [points.length])
  const values = [0, ...points.map(point => point.value)]
  const low = Math.min(...values), high = Math.max(...values), span = high - low || 1
  const x = (i: number) => i / Math.max(1, values.length - 1) * 300
  const y = (value: number) => 4 + (high - value) / span * 92
  const line = values.map((value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setAt(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (values.length - 1)))
  }
  const final = values[values.length - 1]
  const picked = at !== null && at > 0 ? points[at - 1] : null
  return <div className="pfChart">
    <p className="pfReadout">{picked ? <>{dayText(picked.time)} · <b className={tone(picked.value)}>{sign(picked.value)}</b></> : <>{L('En yüksek', 'High')} <b>{fmt(high)}</b> · {L('En düşük', 'Low')} <b>{fmt(low)}</b></>}</p>
    <div className="pfPlot" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
      <svg className={tone(final) || 'win'} viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={L('Toplam kâr zarar grafiği', 'Cumulative profit and loss chart')}>
        <polygon points={`0,${y(0)} ${line} 300,${y(0)}`}/>
        <line x1="0" x2="300" y1={y(0)} y2={y(0)}/>
        <polyline points={line}/>
        {at !== null && <line className="pfCross" x1={x(at)} x2={x(at)} y1="0" y2="100"/>}
      </svg>
    </div>
    <p className="pfAxis"><span>{dayText(points[0].time)}</span><span>{dayText(points[points.length - 1].time)}</span></p>
  </div>
}

// Günlük net sonuç takvimi. Güne basınca o günün işlemleri listelenir.
function Calendar({rows, onDay}: {rows: Row[]; onDay: (day: string) => void}) {
  const days = new Map<string, {n: number; net: number}>()
  for (const row of rows) {
    const time = new Date(row.created_at ?? 0); if (!row.created_at || Number.isNaN(time.getTime())) continue
    const key = dayKey(time), current = days.get(key) ?? {n: 0, net: 0}
    days.set(key, {n: current.n + 1, net: current.net + row.realized_pnl})
  }
  const months = [...new Set([...days.keys()].map(key => key.slice(0, 7)))].sort()
  const [wanted, setWanted] = useState('')
  const month = months.includes(wanted) ? wanted : months[months.length - 1]
  if (!month) return null
  const index = months.indexOf(month)
  const [year, number] = month.split('-').map(Number)
  const blank = (new Date(year, number - 1, 1).getDay() + 6) % 7
  const length = new Date(year, number, 0).getDate()
  const inMonth = [...days.entries()].filter(([key]) => key.startsWith(month))
  const total = inMonth.reduce((sum, [, day]) => sum + day.net, 0)
  const green = inMonth.filter(([, day]) => day.net > 0).length, red = inMonth.filter(([, day]) => day.net < 0).length
  const weekdays = Array.from({length: 7}, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), {weekday: 'short'}))
  return <div className="pfCard pfCal">
    <div className="pfCalHead">
      <button type="button" aria-label={L('Önceki ay', 'Previous month')} disabled={index === 0} onClick={() => setWanted(months[index - 1])}><ChevronLeft aria-hidden="true"/></button>
      <b>{monthLabel(month)}</b>
      <button type="button" aria-label={L('Sonraki ay', 'Next month')} disabled={index === months.length - 1} onClick={() => setWanted(months[index + 1])}><ChevronRight aria-hidden="true"/></button>
    </div>
    <p className="pfCalSum"><b className={tone(total)}>{sign(total)} USDT</b><span>{L(`${green} kârlı gün · ${red} zararlı gün`, `${green} winning · ${red} losing days`)}</span></p>
    <div className="pfGrid">
      {weekdays.map((name, i) => <small key={i}>{name}</small>)}
      {Array.from({length: blank}, (_, i) => <i key={`b${i}`}/>)}
      {Array.from({length}, (_, i) => {
        const key = `${month}-${String(i + 1).padStart(2, '0')}`, day = days.get(key)
        return day ? <button key={key} type="button" className={day.net >= 0 ? 'up' : 'down'} aria-label={`${key}: ${sign(day.net)} USDT`} onClick={() => onDay(key)}><span>{i + 1}</span><em>{short(day.net)}</em></button>
          : <i key={key}><span>{i + 1}</span></i>
      })}
    </div>
  </div>
}

export default function LivePerformance({active, mode = 'live'}: {active: boolean; mode?: 'live' | 'demo'}) {
  const demo = mode === 'demo'
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [range, setRange] = useState<Range>({kind: 'all'})
  const [dir, setDir] = useState<Dir>('all')
  const [result, setResult] = useState<Result>('all')
  const [symbol, setSymbol] = useState('all')
  const [pop, setPop] = useState<'' | 'month' | 'custom'>('')
  const en = currentLang() === 'en'
  const [updated, setUpdated] = useState<Date | null>(null)
  const [panel, setPanel] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [tab, setTab] = useState<'summary' | 'calendar' | 'trades'>('summary')
  useEffect(() => { setShown(PAGE) }, [range, dir, result, symbol])

  const load = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(demo ? `${API_BASE}/v21/summary` : `${API_BASE}/v25/status`, {cache: 'no-store'})
      if (!res.ok) throw new Error(String(res.status))
      const body = await res.json() as {journal?: (Row & {side?: string; verified_realized?: boolean})[]}
      const list = (body.journal ?? [])
        .filter(item => (!demo || item.verified_realized === true) && typeof item.realized_pnl === 'number' && Number.isFinite(item.realized_pnl))
        .map(item => ({...item, direction: item.direction || (String(item.side).toUpperCase() === 'BUY' ? 'LONG' : String(item.side).toUpperCase() === 'SELL' ? 'SHORT' : undefined)}))
      setRows(list); setError(''); setUpdated(new Date())
    } catch {
      setError('İşlem sonuçları şu an okunamadı. Birazdan otomatik olarak tekrar denenecek.')
    }
  }, [demo])
  useEffect(() => {
    if (!active) return
    void load()
    const timer = window.setInterval(() => void load(), 15000)
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [active, load])

  const months = useMemo(() => {
    const map = new Map<string, {n: number; net: number}>()
    for (const r of rows ?? []) {
      const t = new Date(r.created_at ?? 0); if (Number.isNaN(t.getTime())) continue
      const k = monthKey(t); const cur = map.get(k) ?? {n: 0, net: 0}
      map.set(k, {n: cur.n + 1, net: cur.net + r.realized_pnl})
    }
    return [...map.entries()].sort((x, y) => y[0].localeCompare(x[0])).map(([key, v]) => ({key, ...v}))
  }, [rows])
  const symbols = useMemo(() => [...new Set((rows ?? []).map(r => r.symbol))].sort(), [rows])

  const view = useMemo(() => {
    const now = new Date()
    const list = (rows ?? []).filter(r => {
      const t = new Date(r.created_at ?? 0)
      if (Number.isNaN(t.getTime())) return range.kind === 'all'
      if (range.kind === 'today' && dayKey(t) !== dayKey(now)) return false
      if (range.kind === '7d' && now.getTime() - t.getTime() > 7 * 86400000) return false
      if (range.kind === '30d' && now.getTime() - t.getTime() > 30 * 86400000) return false
      if (range.kind === 'month' && monthKey(t) !== range.month) return false
      if (range.kind === 'custom') {
        const d = dayKey(t)
        if (range.from && d < range.from) return false
        if (range.to && d > range.to) return false
      }
      if (symbol !== 'all' && r.symbol !== symbol) return false
      if (dir !== 'all' && String(r.direction).toUpperCase() !== dir) return false
      if (result === 'win' && !(r.realized_pnl > 0)) return false
      if (result === 'loss' && !(r.realized_pnl < 0)) return false
      return true
    }).sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())
    const pnl = list.map(r => r.realized_pnl)
    const wins = pnl.filter(v => v > 0), losses = pnl.filter(v => v < 0)
    const profit = wins.reduce((a, b) => a + b, 0), loss = losses.reduce((a, b) => a + b, 0)
    let eq = 0, peak = 0, dd = 0
    const curve = [...list].reverse().map(r => { eq += r.realized_pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); return {time: new Date(r.created_at ?? 0).getTime() || 0, value: eq} })
    const group = (key: (row: Row) => string) => {
      const map = new Map<string, {name: string; n: number; wins: number; net: number}>()
      for (const row of list) {
        const name = key(row), current = map.get(name) ?? {name, n: 0, wins: 0, net: 0}
        map.set(name, {name, n: current.n + 1, wins: current.wins + (row.realized_pnl > 0 ? 1 : 0), net: current.net + row.realized_pnl})
      }
      return [...map.values()].sort((a, b) => b.net - a.net)
    }
    const coins = group(row => coin(row.symbol)), sides = group(row => side(row.direction)).filter(item => item.name !== '—')
    return {list, total: list.length, wins: wins.length, losses: losses.length, profit, loss, net: profit + loss, avgWin: wins.length ? profit / wins.length : 0, avgLoss: losses.length ? loss / losses.length : 0, winRate: list.length ? wins.length / list.length * 100 : 0,
      pf: loss < 0 ? profit / Math.abs(loss) : null, avg: list.length ? (profit + loss) / list.length : 0, best: pnl.length ? Math.max(...pnl) : 0, worst: pnl.length ? Math.min(...pnl) : 0, dd, curve, coins, sides}
  }, [rows, range, dir, result, symbol])
  const filtered = range.kind !== 'all' || dir !== 'all' || result !== 'all' || symbol !== 'all'
  const reset = () => { setRange({kind: 'all'}); setDir('all'); setResult('all'); setSymbol('all'); setPop('') }
  const rangeText = range.kind === 'month' && range.month ? monthLabel(range.month)
    : range.kind === 'custom' ? `${range.from || '…'} → ${range.to || '…'}` : ''

  const extra = (range.kind === 'month' || range.kind === 'custom' ? 1 : 0) + (dir !== 'all' ? 1 : 0) + (result !== 'all' ? 1 : 0) + (symbol !== 'all' ? 1 : 0)
  const seg = <T extends string>(label: string, value: T, options: [T, string][], pick: (id: T) => void) =>
    <div className="pfField"><span>{label}</span><div className="pfSeg" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => pick(id)}>{text}</button>)}</div></div>
  const stat = (label: string, value: string, tone = '') => <div><dt>{label}</dt><dd className={tone}>{value}</dd></div>
  const breakdown = (title: string, items: {name: string; n: number; wins: number; net: number}[]) => {
    const top = Math.max(...items.map(item => Math.abs(item.net)), 1)
    return <div className="pfCard pfTable">
      <p className="pfRowHead"><span>{title}</span><span>{L('İşlem', 'Trades')}</span><span>{L('Kazanma', 'Win rate')}</span><span>Net</span></p>
      {items.map(item => <p key={item.name}><b>{item.name}</b><span>{item.n}</span><span>%{fmt(item.wins / item.n * 100, 0)}</span><strong className={tone(item.net)}>{sign(item.net)}</strong>
        <i aria-hidden="true" className={tone(item.net)} style={{width: `${Math.abs(item.net) / top * 100}%`}}/></p>)}
    </div>
  }
  const pickDay = (day: string) => { setRange({kind: 'custom', from: day, to: day}); setTab('trades') }
  // Takvim dönem süzgecinden bağımsızdır (kendi ayını gösterir); coin, yön ve sonuç süzgeçleri geçerlidir.
  const calendarRows = (rows ?? []).filter(r => (symbol === 'all' || r.symbol === symbol) && (dir === 'all' || String(r.direction).toUpperCase() === dir) && (result === 'all' || (result === 'win' ? r.realized_pnl > 0 : r.realized_pnl < 0)))
  const day = range.kind === 'custom' && range.from && range.from === range.to ? range.from : ''

  return <section className="pf">
    <div className="pfPeriod" role="group" aria-label="Dönem">
      {PRESETS.map(p => <button key={p.kind} type="button" aria-pressed={range.kind === p.kind} onClick={() => { setRange({kind: p.kind}); setPop('') }}>{p.label}</button>)}
      <button type="button" className="pfFilterBtn" aria-expanded={panel} aria-pressed={extra > 0} onClick={() => setPanel(!panel)}><SlidersHorizontal aria-hidden="true"/><span>Filtre</span>{extra > 0 && <em>{extra}</em>}</button>
    </div>
    {panel && <div className="pfCard pfPanel">
      <div className="pfField"><span>Dönem</span><div className="pfSeg">
        <button type="button" aria-pressed={range.kind === 'month'} aria-expanded={pop === 'month'} onClick={() => setPop(pop === 'month' ? '' : 'month')}>{range.kind === 'month' && range.month ? monthLabel(range.month) : 'Ay seç'}</button>
        <button type="button" aria-pressed={range.kind === 'custom'} aria-expanded={pop === 'custom'} onClick={() => setPop(pop === 'custom' ? '' : 'custom')}>{range.kind === 'custom' ? rangeText : 'Tarih aralığı'}</button>
      </div></div>
      {pop === 'month' && <div className="pfMonths">
        {months.length === 0 && <p>Henüz kapanmış işlem olan bir ay yok.</p>}
        {months.map(m => <button key={m.key} type="button" aria-pressed={range.kind === 'month' && range.month === m.key} onClick={() => { setRange({kind: 'month', month: m.key}); setPop('') }}><b>{monthLabel(m.key)}</b><small>{en ? `${m.n} trades` : `${m.n} işlem`}</small><em className={m.net >= 0 ? 'win' : 'loss'}>{sign(m.net)}</em></button>)}
      </div>}
      {pop === 'custom' && <div className="pfDates">
        <label><span>Başlangıç</span><input type="date" value={range.from ?? ''} max={range.to || undefined} onChange={e => setRange({kind: 'custom', from: e.target.value, to: range.to})}/></label>
        <label><span>Bitiş</span><input type="date" value={range.to ?? ''} min={range.from || undefined} onChange={e => setRange({kind: 'custom', from: range.from, to: e.target.value})}/></label>
      </div>}
      {seg('Yön', dir, [['all', 'Hepsi'], ['LONG', 'Long'], ['SHORT', 'Short']], setDir)}
      {seg('Sonuç', result, [['all', 'Hepsi'], ['win', 'Kazanan'], ['loss', 'Kaybeden']], setResult)}
      <div className="pfField"><span>Coin</span><select value={symbol} onChange={e => setSymbol(e.target.value)} aria-label="Parite"><option value="all">Tüm pariteler</option>{symbols.map(sym => <option key={sym} value={sym}>{sym.replace('USDT', '/USDT')}</option>)}</select></div>
      {filtered && <button type="button" className="pfText" onClick={reset}>Filtreleri temizle</button>}
    </div>}
    {error && <p className="pfCard pfMuted">{error}</p>}
    {rows === null && !error && <p className="pfCard pfMuted">Sonuçlar yükleniyor…</p>}
    {rows !== null && <>
      {view.total > 0 && <div className="pfCard pfHero">
        <span className="pfLabel">{L('Net kâr / zarar', 'Net profit / loss')}</span>
        <b className={`pfNet ${tone(view.net)}`}>{sign(view.net)} <small>USDT</small></b>
        <Curve points={view.curve}/>
      </div>}
      {rows.length > 0 && <div className="pfTabs" role="tablist">
        {([['summary', L('Özet', 'Summary')], ['calendar', L('Takvim', 'Calendar')], ['trades', L('İşlemler', 'Trades')]] as const).map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{text}{id === 'trades' && <span>{view.total}</span>}</button>)}
      </div>}
      {view.total === 0 && (tab !== 'calendar' || rows.length === 0) && <div className="pfCard pfEmpty">
        {filtered && rows.length > 0 ? <><b>{L('Bu filtrede işlem yok', 'No trades for this filter')}</b><p>{L('Filtreleri değiştir veya temizle.', 'Change or clear the filters.')}</p><button type="button" className="pfText" onClick={reset}>{L('Filtreleri temizle', 'Clear filters')}</button></>
          : <><b>{demo ? L('Henüz kapanmış demo işlem yok', 'No closed demo trades yet') : L('Henüz kapanmış canlı işlem yok', 'No closed live trades yet')}</b><p>{demo ? L('Bir demo işlem kapandığında sonucu burada görünür.', 'Results appear here when a demo trade closes.') : L('Bir canlı işlem kapandığında sonucu burada görünür.', 'Results appear here when a live trade closes.')}</p></>}
      </div>}
      {tab === 'summary' && view.total > 0 && <>
        <div className="pfCard pfRate">
          <div className="pfRatio" aria-hidden="true"><i className="win" style={{flexGrow: view.wins}}/><i className="loss" style={{flexGrow: view.losses}}/></div>
          <p className="pfRatioText"><span>{L(`${view.wins} kazanç`, `${view.wins} won`)}</span><span>{L(`Kazanma oranı %${fmt(view.winRate, 1)}`, `${fmt(view.winRate, 1)}% win rate`)}</span><span>{L(`${view.losses} kayıp`, `${view.losses} lost`)}</span></p>
          {view.net < 0 && view.winRate > 50 && <p className="pfHint">{L('İşlemlerin çoğu kazançlı, ama kayıpların kazançlarından büyük.', 'Most trades win, but your losses are larger than your wins.')}</p>}
        </div>
        <dl className="pfCard pfStats">
          {stat(L('Kâr faktörü', 'Profit factor'), view.pf === null ? '—' : fmt(view.pf))}
          {stat(L('İşlem başı', 'Per trade'), sign(view.avg), tone(view.avg))}
          {stat(L('En büyük düşüş', 'Max drawdown'), fmt(view.dd), view.dd > 0 ? 'loss' : '')}
          {stat(L('Toplam kazanç', 'Gross profit'), sign(view.profit), tone(view.profit))}
          {stat(L('Ort. kazanç', 'Avg win'), sign(view.avgWin), tone(view.avgWin))}
          {stat(L('En iyi işlem', 'Best trade'), sign(view.best), tone(view.best))}
          {stat(L('Toplam kayıp', 'Gross loss'), fmt(view.loss), tone(view.loss))}
          {stat(L('Ort. kayıp', 'Avg loss'), fmt(view.avgLoss), tone(view.avgLoss))}
          {stat(L('En kötü işlem', 'Worst trade'), sign(view.worst), tone(view.worst))}
        </dl>
        {breakdown('Coin', view.coins)}
        {view.sides.length > 0 && breakdown(L('Yön', 'Side'), view.sides)}
      </>}
      {tab === 'calendar' && <Calendar rows={calendarRows} onDay={pickDay}/>}
      {tab === 'trades' && <>
        {day && <p className="pfDay"><span>{new Date(`${day}T12:00:00`).toLocaleDateString(locale(), {day: 'numeric', month: 'long', year: 'numeric'})}</span><button type="button" className="pfText" onClick={() => setRange({kind: 'all'})}>{L('Tümünü göster', 'Show all')}</button></p>}
        {view.total > 0 && <div className="pfCard pfList">
          <p className="pfRowHead" aria-hidden="true"><span>Coin</span><span>{L('Yön', 'Side')}</span><span>{L('Tarih', 'Date')}</span><span>{L('Kapanış', 'Closed by')}</span><span>R</span><span>{L('Sonuç', 'Result')}</span></p>
          <ul>{view.list.slice(0, shown).map(r => <li key={r.id}>
            <b>{coin(r.symbol)}</b>
            <em className={side(r.direction) === 'Long' ? 'win' : 'loss'}>{side(r.direction)}</em>
            <time>{when(r.created_at)}</time>
            <span>{reasonText(r.reason)}</span>
            <span className="pfR">{typeof r.r_multiple === 'number' ? `${fmt(r.r_multiple)}R` : '—'}</span>
            <strong className={tone(r.realized_pnl)}>{sign(r.realized_pnl)}</strong>
          </li>)}</ul>
        </div>}
        {view.total > shown && <button type="button" className="pfMore" onClick={() => setShown(shown + PAGE)}>{L('Daha fazla göster', 'Show more')}</button>}
        {!demo && <JournalCard history={rows.map(r => ({id: r.id, symbol: r.symbol, side: String(r.direction || ''), openTime: r.opened_at || r.created_at || '', closeTime: '', realizedPnl: r.realized_pnl, closeReason: r.reason || null}))}/>}
      </>}
      {updated && <p className="pfFoot">{L('Son güncelleme', 'Updated')} {updated.toLocaleTimeString(locale())}</p>}
    </>}
  </section>
}
