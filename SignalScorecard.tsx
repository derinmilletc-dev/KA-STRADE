import {currentLang} from './i18n'
import {buildScorecard, type PerformanceInput} from './signal-scorecard'
import './analyst-upgrades.css'

/** Sinyal karnesi: geçmiş sinyallerin hedefe ulaşma / stopa takılma oranı. compact: coin özetinin içinde tek satır. */
export default function SignalScorecard({perf, compact = false}: {perf: PerformanceInput | null; compact?: boolean}) {
  const lang = currentLang()
  const card = buildScorecard(perf, lang)
  const title = lang === 'en' ? 'Signal scorecard' : 'Sinyal karnesi'
  if (card.state === 'none') return compact ? null : <div className="scoreCard" data-state="none"><b>{title}</b><p>{card.text}</p></div>
  const {hit, stop, other} = card
  return <div className={`scoreCard${compact ? ' compact' : ''}`} data-state={card.state} role="group" aria-label={title}>
    <header><b>{title}</b><span>{lang === 'en' ? `${card.total} past signals` : `${card.total} geçmiş sinyal`}</span></header>
    <div className="scoreBar" role="img" aria-label={lang === 'en' ? `${hit}% reached target, ${stop}% hit stop` : `%${hit} hedefe ulaştı, %${stop} stopa takıldı`}>
      <i data-kind="hit" style={{width: `${hit}%`}}/><i data-kind="other" style={{width: `${other}%`}}/><i data-kind="stop" style={{width: `${stop}%`}}/>
    </div>
    <ul className="scoreLegend">
      <li data-kind="hit"><i/>{lang === 'en' ? 'Reached target' : 'Hedefe ulaştı'} <b>{hit}%</b></li>
      <li data-kind="stop"><i/>{lang === 'en' ? 'Hit stop' : 'Stopa takıldı'} <b>{stop}%</b></li>
      <li data-kind="other"><i/>{lang === 'en' ? 'Other' : 'Diğer'} <b>{other}%</b></li>
    </ul>
    {!compact && <p className="scoreText">{card.text}</p>}
    <small className="scoreNote" data-thin={card.state === 'thin' || undefined}>{card.note}</small>
  </div>
}
