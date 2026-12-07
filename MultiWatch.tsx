import {useEffect, useMemo, useState} from 'react'
import {LayoutGrid} from 'lucide-react'
import {currentLang} from './i18n'
import {useKlines} from './StudioSplitReplay'
import {changePct, fillSlots, MULTI_KEY, parseMulti, sparkPath, type SlotCount} from './multi-watch'
import './multi-watch.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
const INTERVALS = ['5m', '15m', '1h', '4h'] as const

function Slot({symbol, interval, options, onChange, onOpen}: {symbol: string; interval: string; options: readonly string[]; onChange: (symbol: string) => void; onOpen: (symbol: string) => void}) {
  const data = useKlines(symbol, interval, true, 60, 30000)
  const closes = useMemo(() => data.candles.map(item => item.close), [data.candles])
  const change = changePct(closes)
  const last = closes[closes.length - 1]
  const path = sparkPath(closes, 200, 56)
  const tone = change === null ? 'neutral' : change >= 0 ? 'up' : 'down'
  return <article className="mwSlot" data-tone={tone}>
    <header>
      <select aria-label={L('Coin seç', 'Pick coin')} value={symbol} onChange={event => onChange(event.target.value)}>{options.map(item => <option key={item} value={item}>{item.replace(/USDT$/, '')}</option>)}</select>
      <button type="button" className="mwOpen" onClick={() => onOpen(symbol)}>{L('Büyük grafikte aç', 'Open large')}</button>
    </header>
    {data.error && !closes.length ? <p className="mwError" role="status">{data.error}</p>
      : !closes.length ? <div className="mwSkeleton" aria-label={L('Yükleniyor', 'Loading')}/>
      : <>
        <svg viewBox="0 0 200 56" preserveAspectRatio="none" role="img" aria-label={L(`${symbol} son mumlar`, `${symbol} recent candles`)}><path d={`${path} L200,56 L0,56 Z`} className="mwFill"/><path d={path} className="mwLine" vectorEffect="non-scaling-stroke"/></svg>
        <footer><b>{Number.isFinite(last) ? last.toLocaleString('tr-TR', {maximumFractionDigits: last < 10 ? 4 : 2}) : '—'}</b><span>{change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`}</span></footer>
      </>}
  </article>
}

/** Çoklu bakış: 2 ya da 4 coin yan yana. Açılmadıkça veri çekmez. */
export default function MultiWatch({favorites, volumeRank, current, onOpen}: {favorites: readonly string[]; volumeRank: readonly string[]; current: string; onOpen: (symbol: string) => void}) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState<SlotCount>(() => { try { return parseMulti(localStorage.getItem(MULTI_KEY))?.count ?? 4 } catch { return 4 } })
  const [interval, setIntervalValue] = useState<string>('15m')
  const [picked, setPicked] = useState<string[]>(() => { try { return parseMulti(localStorage.getItem(MULTI_KEY))?.symbols ?? [] } catch { return [] } })
  const symbols = useMemo(() => fillSlots(picked.length ? picked : [current], favorites, volumeRank, count), [picked, current, favorites, volumeRank, count])
  const options = useMemo(() => [...new Set([...symbols, ...favorites, ...volumeRank.slice(0, 40)])], [symbols, favorites, volumeRank])
  useEffect(() => { try { localStorage.setItem(MULTI_KEY, JSON.stringify({count, symbols: picked})) } catch { /* kayıt kapalı */ } }, [count, picked])
  const change = (index: number, symbol: string) => setPicked(() => { const next = [...symbols]; next[index] = symbol; return fillSlots(next, [], [], count) })
  return <details className="multiWatch" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><LayoutGrid aria-hidden="true"/><b>{L('Çoklu bakış', 'Multi-view')}</b><small>{L('2 ya da 4 coini yan yana izle', 'Watch 2 or 4 coins side by side')}</small></summary>
    {open && <>
      <div className="mwBar">
        <div role="group" aria-label={L('Grafik sayısı', 'Chart count')}>{([2, 4] as const).map(item => <button type="button" key={item} aria-pressed={count === item} onClick={() => setCount(item)}>{item}</button>)}</div>
        <div role="group" aria-label={L('Zaman dilimi', 'Timeframe')}>{INTERVALS.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => setIntervalValue(item)}>{item}</button>)}</div>
      </div>
      <div className="mwGrid" data-count={count}>{symbols.map((symbol, index) => <Slot key={`${index}`} symbol={symbol} interval={interval} options={options} onChange={next => change(index, next)} onOpen={onOpen}/>)}</div>
    </>}
  </details>
}
