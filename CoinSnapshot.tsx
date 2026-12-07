import {Sparkles, Star} from 'lucide-react'
import {currentLang} from './i18n'
import {askKais} from './kais-ask'
import {buildSnapshot, snapshotQuestion, type SnapshotInput} from './coin-snapshot'
import InfoTip from './InfoTip'
import './coin-snapshot.css'

/** Analist sonucunun en üstünde tek bakışlık özet: büyük trend, RSI, hacim, analist puanı + takip yıldızı + Kais'e sor. */
export default function CoinSnapshot({input, favorite, canFavorite, onToggleFavorite}: {input: SnapshotInput; favorite: boolean; canFavorite: boolean; onToggleFavorite: () => void}) {
  const lang = currentLang()
  const snapshot = buildSnapshot(input, lang)
  const unavailable = snapshot.context.state === 'UNAVAILABLE'
  return <section className="coinSnapshot" data-state={snapshot.context.state} aria-label={lang === 'en' ? 'Kais summary' : 'Kais özeti'}>
    <header>
      <span className="coinSnapshotTitle"><Sparkles aria-hidden="true"/>{lang === 'en' ? 'Kais summary' : 'Kais özeti'}</span>
      {canFavorite && <button type="button" className="coinSnapshotStar" aria-pressed={favorite} onClick={onToggleFavorite}
        aria-label={favorite ? (lang === 'en' ? 'Remove from watchlist' : 'Takip listesinden çıkar') : (lang === 'en' ? 'Add to watchlist' : 'Takip listesine ekle')}>
        <Star aria-hidden="true" fill={favorite ? 'currentColor' : 'none'}/>
      </button>}
    </header>
    <p className="coinSnapshotText">{snapshot.sentence}</p>
    <ul className="coinSnapshotChips">
      {snapshot.chips.map(chip => <li key={chip.label} data-tone={chip.tone}><small>{chip.label}{chip.label === 'RSI' && <InfoTip label="RSI"/>}{chip.label === 'Analist' && <InfoTip label="ANALİST PUANI"/>}</small><b>{chip.value}</b></li>)}
    </ul>
    {!unavailable && <button type="button" className="coinSnapshotAsk" onClick={() => askKais(snapshotQuestion(snapshot, input.display, lang))}>{lang === 'en' ? 'Ask Kais' : "Kais'e sor"}</button>}
  </section>
}
