import {useCallback, useEffect, useMemo, useState} from 'react'
import {SlidersHorizontal} from 'lucide-react'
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
    const curve = [0, ...[...list].reverse().map(r => { eq += r.realized_pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); return eq })]
    return {list, total: list.length, wins: wins.length, losses: losses.length, profit, loss, net: profit + loss, avgWin: wins.length ? profit / wins.length : 0, avgLoss: losses.length ? loss / losses.length : 0, winRate: list.length ? wins.length / list.length * 100 : 0,
      pf: loss < 0 ? profit / Math.abs(loss) : null, avg: list.length ? (profit + loss) / list.length : 0, best: pnl.length ? Math.max(...pnl) : 0, worst: pnl.length ? Math.min(...pnl) : 0, dd, curve}
  }, [rows, range, dir, result, symbol])
  const filtered = range.kind !== 'all' || dir !== 'all' || result !== 'all' || symbol !== 'all'
  const reset = () => { setRange({kind: 'all'}); setDir('all'); setResult('all'); setSymbol('all'); setPop('') }
  const rangeText = range.kind === 'month' && range.month ? monthLabel(range.month)
    : range.kind === 'custom' ? `${range.from || '…'} → ${range.to || '…'}` : ''

  // Toplam kâr/zararın zaman içindeki çizgisi (sıfır çizgisiyle).
  const low = Math.min(...view.curve), high = Math.max(...view.curve), span = high - low || 1
  const y = (value: number) => 2 + (high - value) / span * 56
  const line = view.curve.map((value, i) => `${(i / Math.max(1, view.curve.length - 1) * 300).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const extra = (range.kind === 'month' || range.kind === 'custom' ? 1 : 0) + (dir !== 'all' ? 1 : 0) + (result !== 'all' ? 1 : 0) + (symbol !== 'all' ? 1 : 0)
  const seg = <T extends string>(label: string, value: T, options: [T, string][], pick: (id: T) => void) =>
    <div className="pfField"><span>{label}</span><div className="pfSeg" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => pick(id)}>{text}</button>)}</div></div>
  const stat = (label: string, value: string, tone = '') => <div><dt>{label}</dt><dd className={tone}>{value}</dd></div>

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
      {view.total > 0 && <>
        <div className="pfCard">
          <span className="pfLabel">Net kâr / zarar</span>
          <b className={`pfNet ${view.net >= 0 ? 'win' : 'loss'}`}>{sign(view.net)} <small>USDT</small></b>
          {view.curve.length > 2 && <svg className={`pfLine ${view.net >= 0 ? 'win' : 'loss'}`} viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-label="Toplam kâr zarar grafiği">
            <line x1="0" x2="300" y1={y(0)} y2={y(0)}/><polyline points={line}/>
          </svg>}
          <div className="pfRatio" aria-hidden="true"><i className="win" style={{flexGrow: view.wins}}/><i className="loss" style={{flexGrow: view.losses}}/></div>
          <p className="pfRatioText"><span>{en ? `${view.wins} won` : `${view.wins} kazanç`}</span><span>{en ? `${fmt(view.winRate, 1)}% win rate` : `Kazanma oranı %${fmt(view.winRate, 1)}`}</span><span>{en ? `${view.losses} lost` : `${view.losses} kayıp`}</span></p>
          {view.net < 0 && view.winRate > 50 && <p className="pfHint">İşlemlerin çoğu kazançlı, ama kayıpların kazançlarından büyük.</p>}
        </div>
        <dl className="pfCard pfStats">
          {stat('Toplam kazanç', sign(view.profit), 'win')}
          {stat('Toplam kayıp', fmt(view.loss), 'loss')}
          {stat('Ortalama kazanç', sign(view.avgWin), 'win')}
          {stat('Ortalama kayıp', fmt(view.avgLoss), 'loss')}
          {stat('En iyi işlem', sign(view.best), view.best >= 0 ? 'win' : 'loss')}
          {stat('En kötü işlem', sign(view.worst), view.worst >= 0 ? 'win' : 'loss')}
          {stat('En büyük düşüş', fmt(view.dd), view.dd > 0 ? 'loss' : '')}
          {stat('Kâr faktörü', view.pf === null ? '—' : fmt(view.pf))}
        </dl>
      </>}
      <h3 className="pfTitle">Kapanan işlemler{view.total > 0 && <span>{view.total}</span>}</h3>
      {view.total === 0 && <div className="pfCard pfEmpty">
        {filtered && rows.length > 0 ? <><b>Bu filtrede işlem yok</b><p>Filtreleri değiştir veya temizle.</p><button type="button" className="pfText" onClick={reset}>Filtreleri temizle</button></>
          : <><b>{demo ? 'Henüz kapanmış demo işlem yok' : 'Henüz kapanmış canlı işlem yok'}</b><p>{demo ? 'Bir demo işlem kapandığında sonucu burada görünür.' : 'Bir canlı işlem kapandığında sonucu burada görünür.'}</p></>}
      </div>}
      {view.total > 0 && <ul className="pfCard pfList">
        {view.list.slice(0, shown).map(r => <li key={r.id}>
          <div><b>{r.symbol.replace('USDT', '')}</b><em className={String(r.direction).toUpperCase() === 'LONG' ? 'win' : 'loss'}>{String(r.direction || '—').toUpperCase() === 'LONG' ? 'Long' : String(r.direction || '').toUpperCase() === 'SHORT' ? 'Short' : '—'}</em></div>
          <strong className={r.realized_pnl >= 0 ? 'win' : 'loss'}>{sign(r.realized_pnl)}</strong>
          <small>{when(r.created_at)}{r.reason ? <> · {r.reason === 'MANUAL' ? (en ? 'Manual' : 'Elle') : r.reason}</> : ''}{typeof r.r_multiple === 'number' ? ` · ${fmt(r.r_multiple)}R` : ''}</small>
        </li>)}
      </ul>}
      {view.total > shown && <button type="button" className="pfMore" onClick={() => setShown(shown + PAGE)}>Daha fazla göster</button>}
      {!demo && <JournalCard history={rows.map(r => ({id: r.id, symbol: r.symbol, side: String(r.direction || ''), openTime: r.opened_at || r.created_at || '', closeTime: '', realizedPnl: r.realized_pnl, closeReason: r.reason || null}))}/>}
      {updated && <p className="pfFoot">{en ? `Updated ${updated.toLocaleTimeString('en-US')}` : `Son güncelleme ${updated.toLocaleTimeString('tr-TR')}`}</p>}
    </>}
  </section>
}
