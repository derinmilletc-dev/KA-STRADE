import {useState} from 'react'
import {ChevronDown, Minus, Plus, Search, X} from 'lucide-react'
import './fullscreen-pro.css'

export type CoinRow = {symbol: string; price: number; change: number; display?: string}
type Words = (tr: string, en: string) => string

/** En çok tercih edilen semboller: liste her zaman bunlarla başlar (sonra kalan coinler mevcut sırasıyla). */
const POPULAR = ['BTCUSDT', 'XAUUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'XAGUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT']
const popularRank = (symbol: string) => { const index = POPULAR.indexOf(symbol); return index === -1 ? POPULAR.length : index }

/** Coin listesi: arama + Tümü / Yükselen / Düşen. Uzun adlar kısalır, fiyat ve yüzde sütunu kaymaz. */
export function CoinList({rows, symbol, query, onQuery, onPick, onClose, name, priceText, tx}: {
  rows: CoinRow[]; symbol: string; query: string; onQuery: (value: string) => void; onPick: (symbol: string) => void; onClose: () => void
  name: (symbol: string) => string; priceText: (row: CoinRow) => string; tx: Words
}) {
  const [sort, setSort] = useState<'all' | 'up' | 'down'>('all')
  const q = query.trim().toUpperCase().replace('/', '')
  const found = q ? rows.filter(item => item.symbol.includes(q) || (item.display || '').toUpperCase().replace('/', '').includes(q)) : [...rows]
  if (sort !== 'all') found.sort((a, b) => sort === 'up' ? b.change - a.change : a.change - b.change)
  else found.sort((a, b) => popularRank(a.symbol) - popularRank(b.symbol))   // kararlı sıralama: popüler olmayanlar kendi sırasını korur
  const list = found.slice(0, 60)
  return <>
    <div className="fsCoinTop">
      <label className="mmtSearch"><Search aria-hidden="true"/><input autoFocus={window.matchMedia?.('(pointer: fine)').matches} value={query} enterKeyHint="go" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
        onChange={event => onQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') { event.currentTarget.blur(); onClose() }
          else if (event.key === 'Enter' && list.length) { event.preventDefault(); event.currentTarget.blur(); onPick(list[0].symbol) }
        }} placeholder={tx('Ara', 'Search')} aria-label="Coin ara"/></label>
      <button type="button" className="fsClose" aria-label={tx('Listeyi kapat', 'Close list')} onClick={onClose}><X aria-hidden="true"/></button>
    </div>
    <div className="fsSeg" role="group" aria-label={tx('Sıralama', 'Sort')} data-i18n-skip>
      {([['all', tx('Tümü', 'All')], ['up', tx('Yükselen', 'Gainers')], ['down', tx('Düşen', 'Losers')]] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={sort === id} onClick={() => setSort(id)}>{label}</button>)}
    </div>
    <ul>{list.map(item => <li key={item.symbol}><button type="button" role="option" aria-selected={item.symbol === symbol} onClick={() => onPick(item.symbol)}>
      <b data-i18n-skip>{name(item.symbol)}<small>/USDT</small></b><span data-i18n-skip>{priceText(item)}</span>
      <em data-i18n-skip data-tone={item.change >= 0 ? 'up' : 'down'}>{item.change >= 0 ? '+' : ''}{Number(item.change).toFixed(2)}%</em>
    </button></li>)}{list.length === 0 && <li className="mmtEmpty">{tx('Eşleşen coin yok.', 'No matching coin.')}</li>}</ul>
  </>
}

/** Tam ekranda tutar, kaldıraç ve emir türü. */
export function SizeSheet({margin, leverage, margins, leverages, maxLeverage, lockLeverage, limit, limitText, minMargin, onMargin, onLeverage, onStep, onMarket, onLimit, onLimitText, onClose, tx}: {
  margin: string; leverage: string; margins: readonly number[]; leverages: readonly number[]; maxLeverage: number; lockLeverage: number | null
  limit: boolean; limitText: string; minMargin: number | null
  onMargin: (value: string) => void; onLeverage: (value: string) => void; onStep: (direction: 1 | -1) => void
  onMarket: () => void; onLimit: () => void; onLimitText: (value: string) => void; onClose: () => void; tx: Words
}) {
  const level = Number(leverage)
  return <div className="fsSheet" role="dialog" aria-label={tx('Emir ayarı', 'Order settings')} data-i18n-skip>
    <header><b>{tx('Emir ayarı', 'Order settings')}</b><button type="button" className="fsClose" aria-label={tx('Ayarı kapat', 'Close settings')} onClick={onClose}><X aria-hidden="true"/></button></header>
    <div className="fsField">
      <span>{tx('Teminat (USDT)', 'Margin (USDT)')}</span>
      <div className="fsStep">
        <button type="button" aria-label={tx('Teminatı azalt', 'Decrease margin')} onClick={() => onStep(-1)}><Minus aria-hidden="true"/></button>
        <input inputMode="decimal" value={margin} aria-label={tx('Teminat', 'Margin')} onChange={event => onMargin(event.target.value.replace(',', '.'))}/>
        <button type="button" aria-label={tx('Teminatı artır', 'Increase margin')} onClick={() => onStep(1)}><Plus aria-hidden="true"/></button>
      </div>
      <div className="fsChips">{margins.map(value => <button type="button" key={value} aria-pressed={margin === String(value)} onClick={() => onMargin(String(value))}>{value}</button>)}</div>
      {minMargin !== null && <button type="button" className="fsMin" onClick={() => onMargin(String(minMargin))}>{tx(`En az tutarı yap: ${minMargin} USDT`, `Use the minimum: ${minMargin} USDT`)}</button>}
    </div>
    <div className="fsField">
      <span>{tx('Kaldıraç', 'Leverage')}</span>
      {lockLeverage !== null ? <p>{tx(`Açık işlem ${lockLeverage}x; ek işlem aynı kaldıraçla açılır.`, `The open trade is ${lockLeverage}x; new ones use the same leverage.`)}</p> : <>
        <div className="fsStep">
          <button type="button" aria-label={tx('Kaldıracı düşür', 'Decrease leverage')} disabled={!(level > 1)} onClick={() => onLeverage(String(Math.max(1, Math.round(level) - 1)))}><Minus aria-hidden="true"/></button>
          <output>{leverage || '—'}x</output>
          <button type="button" aria-label={tx('Kaldıracı yükselt', 'Increase leverage')} disabled={!(level < maxLeverage)} onClick={() => onLeverage(String(Math.min(maxLeverage, Math.round(level || 0) + 1)))}><Plus aria-hidden="true"/></button>
        </div>
        <div className="fsChips">{leverages.map(value => <button type="button" key={value} aria-pressed={leverage === String(value)} onClick={() => onLeverage(String(value))}>{value}x</button>)}</div>
      </>}
    </div>
    {lockLeverage === null && <div className="fsField">
      <span>{tx('Emir türü', 'Order type')}</span>
      <div className="fsSeg"><button type="button" aria-pressed={!limit} onClick={onMarket}>{tx('Piyasa', 'Market')}</button><button type="button" aria-pressed={limit} onClick={onLimit}>Limit</button></div>
      {limit && <input className="fsInput" inputMode="decimal" value={limitText} aria-label={tx('Limit fiyatı', 'Limit price')} onChange={event => onLimitText(event.target.value.replace(',', '.'))}/>}
    </div>}
    <button type="button" className="fsDone" onClick={onClose}>{tx('Tamam', 'Done')}</button>
  </div>
}

export type FullPosition = {key: string; side: 'LONG' | 'SHORT'; pnl: number}

/** Bu coindeki açık işlemler; diğer coinler için tek geçiş düğmesi. */
export function PositionStrip({items, others, money, busy, onClose, onOther, tx}: {
  items: FullPosition[]; others: {count: number; pnl: number; symbol: string} | null; money: (value: number) => string; busy: boolean
  onClose: (key: string) => void; onOther: (symbol: string) => void; tx: Words
}) {
  if (!items.length && !others) return null
  const signed = (value: number) => Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${money(value)}` : '—'
  return <div className="fsPositions" data-i18n-skip>
    {items.map(item => <div key={item.key} className="fsPos">
      <i data-side={item.side}>{item.side === 'LONG' ? tx('AL', 'BUY') : tx('SAT', 'SELL')}</i>
      <b data-tone={item.pnl >= 0 ? 'up' : 'down'}>{signed(item.pnl)} <small>USDT</small></b>
      <button type="button" disabled={busy} onClick={() => onClose(item.key)}>{tx('Kapat', 'Close')}</button>
    </div>)}
    {others && <button type="button" className="fsOthers" onClick={() => onOther(others.symbol)}>
      <span>{tx(`Diğer açık işlem: ${others.count}`, `Other open trades: ${others.count}`)}</span><b data-tone={others.pnl >= 0 ? 'up' : 'down'}>{signed(others.pnl)}</b><ChevronDown aria-hidden="true"/>
    </button>}
  </div>
}

export type MenuAction = {key: string; label: string; tone?: 'buy' | 'sell' | 'stop' | 'target'; run: () => void}

/** Grafiğe basılı tutunca (bilgisayarda sağ tık) o fiyat için yapılabilecekler. */
export function ChartMenu({price, actions, empty, onClose, tx}: {price: string; actions: MenuAction[]; empty: string; onClose: () => void; tx: Words}) {
  return <div className="fsSheet fsMenu" role="menu" aria-label={tx('Fiyat işlemleri', 'Price actions')} data-i18n-skip>
    <header><b>{price}</b><button type="button" className="fsClose" aria-label={tx('Menüyü kapat', 'Close menu')} onClick={onClose}><X aria-hidden="true"/></button></header>
    {actions.map(action => <button type="button" role="menuitem" key={action.key} data-tone={action.tone} onClick={() => { onClose(); action.run() }}>{action.label}</button>)}
    {!actions.length && <p>{empty}</p>}
  </div>
}
