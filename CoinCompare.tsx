import {useMemo, useState} from 'react'
import {Plus, X} from 'lucide-react'
import {currentLang} from './i18n'
import {buildCompare, COMPARE_MAX, pickCompare, toggleCompare, type CompareInput} from './coin-compare'
import './analyst-upgrades.css'
import './coin-compare.css'

/** Coin karşılaştırma: en çok üç coini aynı satırlarda yan yana gösterir; her satırda üstün olan yeşil yazılır. */
export default function CoinCompare({rows, selected, onOpen}: {rows: CompareInput[]; selected: string; onOpen: (symbol: string) => void}) {
  const lang = currentLang()
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const [picked, setPicks] = useState<string[] | null>(null)
  const [adding, setAdding] = useState(false)
  const candidates = useMemo(() => [...rows].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 24), [rows])
  // Kullanıcı seçim yapana kadar: açık coin + en güçlü diğeri.
  const picks = picked ?? pickCompare([selected, ...candidates.map(row => row.symbol).filter(symbol => symbol !== selected)].slice(0, 2), selected)
  const chosen = picks.map(symbol => rows.find(row => row.symbol === symbol)).filter((row): row is CompareInput => Boolean(row))
  const table = chosen.length >= 2 ? buildCompare(chosen, lang).filter(line => line.values.some(value => value !== '—')) : []
  const others = candidates.filter(row => !picks.includes(row.symbol))
  const coin = (display: string) => display.split('/')[0]
  return <section className="cmpWrap" aria-label={L('Coin karşılaştırma', 'Compare coins')} data-i18n-skip="">
    <div className="cmpPicked">
      {chosen.map(row => <span key={row.symbol}><button type="button" onClick={() => onOpen(row.symbol)}>{coin(row.display)}</button>
        <button type="button" className="cmpRemove" aria-label={L(`${coin(row.display)} çıkar`, `Remove ${coin(row.display)}`)} onClick={() => setPicks(toggleCompare(picks, row.symbol))}><X aria-hidden="true"/></button></span>)}
      {chosen.length < COMPARE_MAX && <button type="button" className="cmpAdd" aria-expanded={adding} onClick={() => setAdding(value => !value)}><Plus aria-hidden="true"/>{L('Coin ekle', 'Add coin')}</button>}
    </div>
    {adding && chosen.length < COMPARE_MAX && <div className="cmpChips" role="group" aria-label={L('Karşılaştırılacak coinler', 'Coins to compare')}>
      {others.map(row => <button type="button" key={row.symbol} onClick={() => { setPicks(toggleCompare(picks, row.symbol)); setAdding(false) }}>{coin(row.display)}</button>)}
    </div>}
    {table.length === 0 ? <p className="cmpEmpty">{L('Karşılaştırmak için en az iki coin seç.', 'Pick at least two coins.')}</p>
      : <table className="cmpTable">
        <thead><tr><th scope="col"><span className="srOnly">{L('Ölçüt', 'Metric')}</span></th>{chosen.map(row => <th scope="col" key={row.symbol}>{coin(row.display)}</th>)}</tr></thead>
        <tbody>{table.map(line => <tr key={line.key}><th scope="row">{line.label}</th>{line.values.map((value, index) => <td key={index} data-best={line.best === index || undefined} aria-label={line.best === index ? `${value}, ${L('üstün', 'stronger')}` : undefined}>{value}</td>)}</tr>)}</tbody>
      </table>}
  </section>
}
