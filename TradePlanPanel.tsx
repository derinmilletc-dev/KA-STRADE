import {Crosshair} from 'lucide-react'
import {currentLang} from './i18n'
import {askKais} from './kais-ask'
import {flipSide, planMetrics, planQuestion, type Plan} from './trade-plan'
import './trade-plan-panel.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
const money = (value: number) => value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
const decimals = (price: number) => price >= 1000 ? 2 : price >= 1 ? 4 : 6
const ISSUE: Record<string, [string, string]> = {
  STOP_SIDE: ['Stop, yönün tersi tarafta olmalı (AL için girişin altında, SAT için üstünde).', 'Stop must be on the losing side (below entry for a buy, above for a sell).'],
  TARGET_SIDE: ['Hedef, yönün tarafında olmalı (AL için girişin üstünde, SAT için altında).', 'Target must be on the winning side (above entry for a buy, below for a sell).'],
  TOO_CLOSE: ['Stop ya da hedef girişe çok yakın.', 'Stop or target is too close to the entry.'],
  INVALID: ['Değerler geçerli değil.', 'Values are not valid.'],
}

/** Grafik üstü plan önizleme: çizgileri sürükle ya da yaz; risk/ödül ve olası kâr/zarar anında görünür. Emir göndermez. */
export default function TradePlanPanel({symbol, plan, onChange, onClose}: {symbol: string; plan: Plan; onChange: (plan: Plan) => void; onClose: () => void}) {
  const metrics = planMetrics(plan)
  const digits = decimals(plan.entry)
  const field = (key: 'entry' | 'stop' | 'target', label: string) => <label className="tpField" data-kind={key}>
    <span>{label}</span>
    <input type="number" inputMode="decimal" step="any" value={Number(plan[key].toFixed(digits))} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0) onChange({...plan, [key]: value}) }}/>
  </label>
  return <section className="tradePlan" aria-label={L('Plan önizleme', 'Plan preview')}>
    <header><span><Crosshair aria-hidden="true"/><b>{L('Plan önizleme', 'Plan preview')}</b></span><button type="button" className="tpClose" onClick={onClose}>{L('Kapat', 'Close')}</button></header>
    <div className="tpSide" role="group" aria-label={L('Yön', 'Direction')}>
      {(['LONG', 'SHORT'] as const).map(side => <button type="button" key={side} aria-pressed={plan.side === side} data-side={side} onClick={() => { if (plan.side !== side) onChange(flipSide(plan)) }}>{side === 'LONG' ? L('AL (LONG)', 'BUY (LONG)') : L('SAT (SHORT)', 'SELL (SHORT)')}</button>)}
    </div>
    <div className="tpFields">{field('entry', L('Giriş', 'Entry'))}{field('stop', 'Stop')}{field('target', L('Hedef', 'Target'))}
      <label className="tpField"><span>{L('Riske atılan (USDT)', 'Risk (USDT)')}</span><input type="number" inputMode="decimal" min="0" step="any" value={plan.riskUsdt} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 0) onChange({...plan, riskUsdt: value}) }}/></label>
    </div>
    {metrics.valid ? <dl className="tpResult">
      <div><dt>{L('Risk / Ödül', 'Risk / Reward')}</dt><dd>1 : {metrics.rewardRisk!.toFixed(2)}</dd></div>
      <div data-tone="negative"><dt>{L('Stop olursa', 'If stopped')}</dt><dd>-{money(metrics.loss!)} USDT <small>(%{metrics.stopPct.toFixed(2)})</small></dd></div>
      <div data-tone="positive"><dt>{L('Hedefe giderse', 'If target hit')}</dt><dd>+{money(metrics.gain!)} USDT <small>(%{metrics.targetPct.toFixed(2)})</small></dd></div>
      <div><dt>{L('Pozisyon büyüklüğü', 'Position size')}</dt><dd>{metrics.quantity!.toLocaleString('tr-TR', {maximumFractionDigits: 4})} <small>{symbol.replace(/USDT$/, '')}</small></dd></div>
    </dl> : <ul className="tpIssues" role="alert">{metrics.issues.map(issue => <li key={issue}>{ISSUE[issue][currentLang() === 'en' ? 1 : 0]}</li>)}</ul>}
    <p className="tpNote">{L('Bu yalnız bir önizlemedir; emir göndermez. Ücret ve kayma dahil değildir. Emri Studio’dan, mevcut güvenlik adımlarıyla açarsın.', 'This is a preview only; it sends no order. Fees and slippage are not included. You place the order from the Studio, with the usual safety steps.')}</p>
    <button type="button" className="tpAsk" disabled={!metrics.valid} onClick={() => askKais(planQuestion(symbol, plan, metrics, currentLang()))}>{L("Kais'e sor: plan mantıklı mı?", 'Ask Kais: is the plan sensible?')}</button>
  </section>
}
