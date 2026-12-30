import {currentLang} from './i18n'
import {useEffect, useState, type ReactNode} from 'react'
import {isGuest, requireLogin} from './guest-mode'
import {createPortal} from 'react-dom'
import {Bell, X} from 'lucide-react'
import CoinPlanChart, {type PlanLine} from './CoinPlanChart'
import {Detail, Extras, Futures, Levels, QuickAlerts} from './frontend/src/SmartRead'
import EntryWatch from './frontend/src/EntryWatch'
import CoinbaseAlerts from './frontend/src/CoinbaseAlerts'
import {binanceAlertCall, usePriceAlerts} from './frontend/src/price-alert-api'
import {useCoinRead, useMyInsights, useReadStats} from './frontend/src/coin-read-api'
import {personalNotes} from './frontend/src/personal-read'
import {accuracyLine, arrowOf, priceText, signedPct, topEvent, TF_ORDER} from './frontend/src/coin-read-view'
import './coin-detail-phone.css'

type Side = 'LONG' | 'SHORT' | 'BEKLE'
type Tab = 'why' | 'tf' | 'market' | 'past'
type Levelset = {entry?: number; stop_loss?: number; tp1?: number; tp2?: number; tp3?: number}
type Props = {
  symbol: string; display: string; price: number; interval: string
  row: Levelset & {direction: Side; confidence: number}
  v2: {analyst_direction: Side; analyst_score: number | null; meaning?: string} | null
  locked: boolean; onUpgrade: () => void; onPaper?: () => void
  why: ReactNode; market: ReactNode; past: ReactNode
}
const TABS: [Tab, string][] = [['why', 'Neden'], ['tf', 'Zamanlar'], ['market', 'Piyasa'], ['past', 'Geçmiş']]
const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0

export default function CoinDetailPhone({symbol, display, price, interval, row, v2, locked, onUpgrade, onPaper, why, market, past}: Props) {
  const [tab, setTab] = useState<Tab>('why')
  const [alarm, setAlarm] = useState(false)
  const wanted = (TF_ORDER as readonly string[]).includes(interval) ? interval : '15m'
  const [tf, setTf] = useState(wanted)
  useEffect(() => { setTf(wanted) }, [wanted])
  const {data, error, reload} = useCoinRead(symbol, {interval: tf})
  const stats = useReadStats(symbol)
  const insights = useMyInsights(true)
  const {alerts, reload: reloadAlerts} = usePriceAlerts(binanceAlertCall)

  // Tek karar: analist görüşü varsa o, yoksa taramanın yönü.
  const side: Side = v2 ? v2.analyst_direction : row.direction
  const tone = side === 'LONG' ? 'up' : side === 'SHORT' ? 'down' : 'flat'
  const score = v2 ? v2.analyst_score : Math.round(row.confidence)
  const sentence = side === 'BEKLE' ? 'Net bir yön yok. Beklemek daha güvenli.' : v2?.meaning || data?.summary.text || ''
  // Plan yalnız karar yönüyle aynı taraftaysa gösterilir; çelişen seviye yazılmaz.
  const fromRow = side !== 'BEKLE' && row.direction === side && finite(row.entry) && finite(row.stop_loss) && finite(row.tp1)
    ? {entry: row.entry, stop: row.stop_loss, targets: [row.tp1, row.tp2, row.tp3].filter(finite)} : null
  const fromRead = side !== 'BEKLE' && data?.plan?.side === side ? {entry: data.plan.entry, stop: data.plan.stop, targets: data.plan.targets.map(item => item.price)} : null
  const plan = locked ? null : fromRow ?? fromRead
  const english = (() => { try { return localStorage.getItem('kt_lang') === 'en' } catch { return false } })()
  // Grafik sade kalsın: yalnız giriş, stop ve ilk hedef. Diğer hedefler aşağıdaki planda.
  const lines: PlanLine[] = plan ? [{label: english ? 'Entry' : 'Giriş', price: plan.entry, tone: 'entry'}, {label: 'Stop', price: plan.stop, tone: 'stop'},
    {label: english ? 'Target' : 'Hedef 1', price: plan.targets[0], tone: 'target'}] : []
  // İngilizcede yüzde işareti sayının sonuna gelir.
  const away = (value: number) => { if (!plan) return ''; const text = signedPct((value - plan.entry) / plan.entry * 100); return currentLang() === 'en' ? text.replace(/%([\d.,]+)/, (_, n: string) => `${n.replace(',', '.')}%`) : text }
  const event = data ? topEvent(data.events) : null
  const notes = data ? personalNotes(insights, symbol, data.summary.lean, new Date()) : []
  const current = data?.timeframes.find(item => item.tf === tf) ?? data?.timeframes[0]
  const accuracy = accuracyLine(stats)

  return <div className="cdPage">
    <CoinPlanChart symbol={symbol} interval={interval} lines={lines}/>
    <section className="cdCard cdVerdict" data-tone={tone} aria-label="Karar">
      <div><b>{side === 'BEKLE' ? 'Bekle' : side === 'LONG' ? 'Yükseliş (Long)' : 'Düşüş (Short)'}</b>{score !== null && side !== 'BEKLE' && <span>{score}<small>/100</small></span>}</div>
      {sentence && <p>{sentence}</p>}
      {event && event.level !== 'info' && <p className="cdWarn">{event.text}</p>}
    </section>
    <section className="cdCard" aria-label="İşlem planı">
      <h4>İşlem planı</h4>
      {locked ? <button type="button" className="cdButton" onClick={onUpgrade}>Giriş, stop ve hedefler Master üyelikte</button>
        : plan ? <><dl className="cdPlan">
          <div><dt>Giriş</dt><dd>{priceText(plan.entry)}</dd><em/></div>
          <div data-tone="down"><dt>Stop</dt><dd>{priceText(plan.stop)}</dd><em>{away(plan.stop)}</em></div>
          {plan.targets.map((value, index) => <div key={index} data-tone="up"><dt>{`${index + 1}. hedef`}</dt><dd>{priceText(value)}</dd><em>{away(value)}</em></div>)}
        </dl></> : <p className="cdMuted">{side === 'BEKLE' ? 'Yön netleşince giriş, stop ve hedef burada görünür.' : 'Bu yönde hazır bir plan henüz yok.'}</p>}
      <div className="cdActions">
        <button type="button" className="cdButton" onClick={() => { if (isGuest()) { requireLogin(); return } setAlarm(true) }}><Bell aria-hidden="true"/>Alarm kur</button>
        {onPaper && <button type="button" className="cdButton cdPrimary" onClick={onPaper}>Deneme işlemi aç</button>}
      </div>
      <small className="cdMuted">Hesaplanmış bir öneri değildir; emir göndermez.</small>
    </section>

    <div className="cdTabs" role="tablist" aria-label="Ayrıntılar">{TABS.map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    <div className="cdPanel" role="tabpanel">
      {tab === 'why' && <>{why}{notes.length > 0 && <section className="cdCard"><h4>Sana özel</h4>{notes.map(note => <p key={note.key}>{note.text}</p>)}</section>}</>}
      {tab !== 'why' && tab !== 'past' && !data && <section className="cdCard">{error ? <><p>{error}</p><button type="button" className="cdButton" onClick={reload}>Tekrar dene</button></> : <p className="cdMuted">Yükleniyor…</p>}</section>}
      {tab === 'tf' && data && <div className="srx">
        <div className="srxTf" role="tablist" aria-label="Zaman dilimi">{data.timeframes.map(item => <button type="button" role="tab" key={item.tf} aria-selected={item.tf === current?.tf} data-tone={item.tone} onClick={() => setTf(item.tf)}><small>{item.label}</small><b aria-hidden="true">{arrowOf(item.tone, item.score)}</b></button>)}</div>
        {current && <Detail read={current} history={data.history && data.history.tf === current.tf ? data.history.text : null}/>}
        <Levels data={data}/>
      </div>}
      {tab === 'market' && <>
        {data && <div className="srx">
          <Futures data={data}/>
          {data.futures && <p className="cdMuted">Fonlama: long ve short tutanların birbirine ödediği ücret. Açık poz.: piyasadaki açık işlem miktarı.</p>}
          <Extras data={data} hidePlan/>
          {data.summary.flags.filter(flag => !data.futures?.notes.some(note => note.text === flag.text)).map(flag => <p className="srxNoteLine" key={flag.text}>{flag.text}</p>)}
        </div>}
        {market}
      </>}
      {tab === 'past' && <>{past}{accuracy && <p className="cdMuted">{accuracy} Bu, kısa vadeli yön isabetidir; kâr garantisi değildir.</p>}</>}
    </div>

    {alarm && createPortal(<div className="cdSheetBack" onClick={event => { if (event.target === event.currentTarget) setAlarm(false) }}>
      <section className="cdSheet" role="dialog" aria-modal="true" aria-label={`${display} alarmları`}>
        <header><b>{display} alarmları</b><button type="button" onClick={() => setAlarm(false)} aria-label="Kapat"><X aria-hidden="true"/></button></header>
        <div>
          {data && !locked && <div className="srx"><QuickAlerts data={data} alert={{productId: symbol, call: binanceAlertCall, onSet: reloadAlerts}}/></div>}
          <CoinbaseAlerts productId={symbol} display={display} price={Number.isFinite(price) && price > 0 ? price : null} alerts={alerts} onChanged={reloadAlerts} call={binanceAlertCall}/>
          <EntryWatch symbol={symbol} display={display}/>
        </div>
      </section>
    </div>, document.body)}
  </div>
}
