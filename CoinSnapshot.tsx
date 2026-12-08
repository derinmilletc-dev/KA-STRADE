import {useState, type ReactNode} from 'react'
import {CandlestickChart, Share2, Sparkles, Star} from 'lucide-react'
import {buildCardModel, shareCard} from './share-card'
import {currentLang} from './i18n'
import {askKais} from './kais-ask'
import {buildSnapshot, snapshotQuestion, type SnapshotInput} from './coin-snapshot'
import InfoTip from './InfoTip'
import './coin-snapshot.css'

/** Analist sonucunun en üstünde tek bakışlık özet: büyük trend, RSI, hacim, analist puanı + takip yıldızı + Kais'e sor. */
export default function CoinSnapshot({input, favorite, canFavorite, onToggleFavorite, extra, onStudio}: {input: SnapshotInput; favorite: boolean; canFavorite: boolean; onToggleFavorite: () => void; extra?: ReactNode; onStudio?: () => void}) {
  const lang = currentLang()
  const snapshot = buildSnapshot(input, lang)
  const unavailable = snapshot.context.state === 'UNAVAILABLE'
  const [shareState, setShareState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const share = async () => {
    setShareState('busy')
    const result = await shareCard(buildCardModel(input, lang))
    setShareState(result === 'failed' ? 'failed' : result === 'cancelled' ? 'idle' : 'done')
    if (result !== 'failed') window.setTimeout(() => setShareState('idle'), 3000)
  }
  return <section className="coinSnapshot" data-state={snapshot.context.state} aria-label={lang === 'en' ? 'Kais summary' : 'Kais özeti'}>
    <header>
      <span className="coinSnapshotTitle"><Sparkles aria-hidden="true"/>{lang === 'en' ? 'Kais summary' : 'Kais özeti'}</span>
      {!unavailable && <button type="button" className="coinSnapshotShare" disabled={shareState === 'busy'} onClick={() => void share()}
        aria-label={lang === 'en' ? 'Share as a card' : 'Kart olarak paylaş'} title={lang === 'en' ? 'Share as a card' : 'Kart olarak paylaş'}><Share2 aria-hidden="true"/></button>}
      {canFavorite && <button type="button" className="coinSnapshotStar" aria-pressed={favorite} onClick={onToggleFavorite}
        aria-label={favorite ? (lang === 'en' ? 'Remove from watchlist' : 'Takip listesinden çıkar') : (lang === 'en' ? 'Add to watchlist' : 'Takip listesine ekle')}>
        <Star aria-hidden="true" fill={favorite ? 'currentColor' : 'none'}/>
      </button>}
    </header>
    {shareState !== 'idle' && shareState !== 'busy' && <p className="coinSnapshotShareNote" role="status" data-tone={shareState}>{shareState === 'done' ? (lang === 'en' ? 'Card ready.' : 'Kart hazır.') : (lang === 'en' ? 'Could not make the card.' : 'Kart hazırlanamadı.')}</p>}
    <p className="coinSnapshotText">{snapshot.sentence}</p>
    <ul className="coinSnapshotChips">
      {snapshot.chips.map(chip => <li key={chip.label} data-tone={chip.tone}><small>{chip.label}{chip.label === 'RSI' && <InfoTip label="RSI"/>}{chip.label === 'Analist' && <InfoTip label="ANALİST PUANI"/>}</small><b>{chip.value}</b></li>)}
    </ul>
    {extra}
    {(!unavailable || onStudio) && <div className="coinSnapshotActions">
      {!unavailable && <button type="button" className="coinSnapshotAsk" onClick={() => askKais(snapshotQuestion(snapshot, input.display, lang))}><Sparkles aria-hidden="true"/><span>{lang === 'en' ? 'Ask Kais' : "Kais'e sor"}</span></button>}
      {onStudio && <button type="button" className="coinSnapshotStudio" onClick={onStudio}><CandlestickChart aria-hidden="true"/><span>{lang === 'en' ? 'Analysis Studio' : 'Analiz Stüdyosu'}</span></button>}
    </div>}
  </section>
}
