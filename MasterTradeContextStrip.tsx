import InfoTip from './InfoTip'
import {useRef} from 'react'
import {currentLang} from './i18n'
import type {DecisionAnalysis, MtfRow} from './masterTradeDecision'
import {analysisPrice} from './master-trade-presentation'
import {askKais} from './kais-ask'
import {buildContextRead, contextLevel, durationLabel, kaisContextQuestion, stabilizeContext, type StableContext} from './master-trade-context'

// Yalnız gösterim. Giriş kararına, puana ve emir akışına dokunmaz.
const ARROW = {LONG: '↑', SHORT: '↓', NEUTRAL: '–'} as const

export function MasterTradeContextStrip({symbol, rows, analysis}: {symbol: string; rows: MtfRow[]; analysis: DecisionAnalysis | null}) {
  const lang = currentLang() === 'en' ? 'en' : 'tr'
  const memory = useRef<{symbol: string; stable: StableContext | null}>({symbol, stable: null})
  if (memory.current.symbol !== symbol) memory.current = {symbol, stable: null}
  const now = Date.now()
  const stable = stabilizeContext(memory.current.stable, buildContextRead(rows, lang), now)
  memory.current.stable = stable
  const read = stable.shown
  const level = contextLevel(read, analysis?.support, analysis?.resistance, lang)
  const held = read.state === 'UNAVAILABLE' ? '' : durationLabel(stable.since, now, lang)
  const frames: Array<[string, typeof read.frames.m15]> = [['15m', read.frames.m15], [lang === 'en' ? '1h' : '1s', read.frames.h1], [lang === 'en' ? '4h' : '4s', read.frames.h4]]
  return (
    <div className="refContextStrip" data-state={read.state} role="status">
      <div className="refContextHead">
        <span className="refContextTitle">{read.title}<InfoTip label="BÜYÜK TREND"/></span>
        {read.agree !== null && <span className="refContextAgree">{lang === 'en' ? 'Agreement' : 'Uyum'} {read.agree}/{read.total}<InfoTip label="UYUM"/></span>}
        {read.state !== 'UNAVAILABLE' && <button type="button" className="refContextAsk" onClick={() => askKais(kaisContextQuestion(symbol, read, lang))}>{lang === 'en' ? 'Ask Kais' : "Kais'e sor"}</button>}
      </div>
      <div className="refContextFrames" aria-label={lang === 'en' ? 'Timeframe directions' : 'Zaman dilimi yönleri'}>
        {frames.map(([label, value]) => <span key={label} data-dir={value ?? 'NA'}><b>{label}</b><i>{value ? ARROW[value] : '·'}</i></span>)}
      </div>
      <small>{read.text}</small>
      {(level || held || stable.pending) && <div className="refContextFoot">
        {level && <span>{level.label} {analysisPrice(level.value)}</span>}
        {held && <span>{held}</span>}
        {stable.pending && <span className="refContextPending">{lang === 'en' ? 'New reading awaiting confirmation' : 'Yeni durum teyit bekliyor'}</span>}
      </div>}
    </div>
  )
}
