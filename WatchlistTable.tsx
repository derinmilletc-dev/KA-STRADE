import {Star} from 'lucide-react'
import {currentLang} from './i18n'
import {buildSnapshot, type SnapshotInput} from './coin-snapshot'
import './coin-snapshot.css'

export type WatchRow = SnapshotInput & {symbol: string}

const price = (value: number) => Number.isFinite(value) ? value.toLocaleString('tr-TR', {maximumFractionDigits: value < 10 ? 4 : 2}) : '—'
const change = (value: number) => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toLocaleString('tr-TR', {maximumFractionDigits: 2})}%` : '—'

/** Takip listem: favori coinlerin durumu tek tabloda. Satıra basınca coin analizde açılır. */
export default function WatchlistTable({rows, favorites, selected, signedIn, onSelect, onRemove}: {rows: WatchRow[]; favorites: string[]; selected: string; signedIn: boolean; onSelect: (symbol: string) => void; onRemove: (symbol: string) => void}) {
  const lang = currentLang()
  const items = favorites.map(symbol => rows.find(row => row.symbol === symbol)).filter((row): row is WatchRow => row !== undefined)
  const missing = favorites.length - items.length
  return <section className="watchlist" aria-label={lang === 'en' ? 'My watchlist' : 'Takip listem'}>
    <header><div><span>{lang === 'en' ? 'WATCHLIST' : 'TAKİP LİSTESİ'}</span><h3>{lang === 'en' ? 'My watchlist' : 'Takip listem'}</h3></div>{items.length > 0 && <small>{items.length}</small>}</header>
    {!signedIn ? <p className="watchlistEmpty">{lang === 'en' ? 'Sign in to build a watchlist.' : 'Takip listesi için giriş yap.'}</p>
      : items.length === 0 ? <p className="watchlistEmpty"><Star aria-hidden="true"/>{lang === 'en' ? 'Tap the star on a coin to follow it here: trend, price and score at a glance.' : 'Bir coinde yıldıza bas, burada trend, fiyat ve skoruyla tek tabloda izle.'}</p>
      : <div className="watchlistScroll"><table>
        <thead><tr><th>Coin</th><th>{lang === 'en' ? 'Price' : 'Fiyat'}</th><th>24s</th><th>{lang === 'en' ? 'Big trend' : 'Büyük trend'}</th><th>{lang === 'en' ? 'Analyst' : 'Analist'}</th><th><span className="srOnly">{lang === 'en' ? 'Remove' : 'Çıkar'}</span></th></tr></thead>
        <tbody>{items.map(row => {
          const snapshot = buildSnapshot(row, lang)
          const tone = snapshot.chips[0].tone
          return <tr key={row.symbol} data-selected={row.symbol === selected || undefined}>
            <td><button type="button" className="watchlistPick" onClick={() => onSelect(row.symbol)}>{row.display}</button></td>
            <td>{price(row.price)}</td>
            <td data-tone={row.change > 0 ? 'positive' : row.change < 0 ? 'negative' : 'neutral'}>{change(row.change)}</td>
            <td data-tone={tone}>{snapshot.context.title}</td>
            <td>{row.analystScore === null ? '—' : `${row.analystScore}/100`}</td>
            <td><button type="button" className="watchlistRemove" onClick={() => onRemove(row.symbol)} aria-label={lang === 'en' ? `Remove ${row.display}` : `${row.display} listeden çıkar`}><Star aria-hidden="true" fill="currentColor"/></button></td>
          </tr>
        })}</tbody>
      </table></div>}
    {missing > 0 && items.length > 0 && <p className="watchlistNote">{lang === 'en' ? `${missing} followed coin(s) are not in the current scan.` : `${missing} takip edilen coin şu anki taramada yok.`}</p>}
  </section>
}
