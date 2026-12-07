import {useMemo, useState} from 'react'
import {Columns3, Crown} from 'lucide-react'
import {currentLang} from './i18n'
import {buildCompare, COMPARE_MAX, pickCompare, toggleCompare, type CompareInput} from './coin-compare'
import './analyst-upgrades.css'

/** Coin karşılaştırma: en çok üç coini aynı satırlarda yan yana gösterir; her satırda üstün olan işaretlenir. */
export default function CoinCompare({rows, selected, onOpen}: {rows: CompareInput[]; selected: string; onOpen: (symbol: string) => void}) {
  const lang = currentLang()
  const L = (tr: string, en: string) => lang === 'en' ? en : tr
  const [open, setOpen] = useState(false)
  const [picks, setPicks] = useState<string[]>([])
  const candidates = useMemo(() => [...rows].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 24), [rows])
  const chosen = picks.map(symbol => rows.find(row => row.symbol === symbol)).filter((row): row is CompareInput => Boolean(row))
  const table = chosen.length >= 2 ? buildCompare(chosen, lang) : []
  const toggle = () => {
    if (!open) setPicks(pickCompare([selected, ...candidates.map(row => row.symbol).filter(symbol => symbol !== selected)].slice(0, COMPARE_MAX), selected))
    setOpen(value => !value)
  }
  return <section className="cmpWrap" aria-label={L('Coin karşılaştırma', 'Compare coins')}>
    <button type="button" className="cmpToggle" aria-expanded={open} onClick={toggle} disabled={rows.length < 2}><Columns3 aria-hidden="true"/>{L('Coinleri karşılaştır', 'Compare coins')}</button>
    {open && <div className="cmpPanel">
      <p className="cmpHint">{L(`En çok ${COMPARE_MAX} coin seç. Her satırda üstün olan işaretlenir; bu bir tavsiye değil, yalnız kıyas.`, `Pick up to ${COMPARE_MAX} coins. The stronger one in each row is marked; this is a comparison, not advice.`)}</p>
      <div className="cmpChips" role="group" aria-label={L('Karşılaştırılacak coinler', 'Coins to compare')}>
        {candidates.map(row => <button type="button" key={row.symbol} aria-pressed={picks.includes(row.symbol)} onClick={() => setPicks(current => toggleCompare(current, row.symbol))}>{row.display}</button>)}
      </div>
      {table.length === 0 ? <p className="cmpEmpty">{L('Karşılaştırmak için en az iki coin seç.', 'Pick at least two coins.')}</p>
        : <div className="cmpScroll"><table className="cmpTable" style={{['--cols' as string]: chosen.length}}>
          <thead><tr><th scope="col"><span className="srOnly">{L('Ölçüt', 'Metric')}</span></th>{chosen.map(row => <th scope="col" key={row.symbol}><button type="button" onClick={() => onOpen(row.symbol)}>{row.display}</button></th>)}</tr></thead>
          <tbody>{table.map(line => <tr key={line.key}><th scope="row">{line.label}</th>{line.values.map((value, index) => <td key={index} data-best={line.best === index || undefined}>{line.best === index && <Crown aria-label={L('Üstün', 'Stronger')}/>}{value}</td>)}</tr>)}</tbody>
        </table></div>}
    </div>}
  </section>
}
