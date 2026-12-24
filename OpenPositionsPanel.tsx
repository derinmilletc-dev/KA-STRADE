import {useRef, useState} from 'react'
import {currentLang} from './i18n'
import {pickPositions, totalPnl, type BulkKind} from './positions-bulk'
import './open-positions.css'

export type OpenRow = {symbol: string; direction?: string; quantity?: number; unrealized_pnl?: number; leverage?: number; entry: string; mark: string; stop: string; target: string; margin: string; pnl: string
  /** Yalnız elle açılan planlarda dolu; boşsa yarım kapatma ve stop araçları gösterilmez. */
  manage?: {planId: string; entry: number; hasStop: boolean; canBreakeven: boolean; trailPct: number | null} | null}
export type ManageAction = {kind: 'half'} | {kind: 'breakeven'; price: number} | {kind: 'trail'; pct: number | null}
export type BulkOutcome = {closed: string[]; failed: Array<{symbol: string; reason: string}>; skipped: string[]}

type Props = {
  rows: OpenRow[]
  /** Liste güncel değilse (bağlantı yok / veri eski) kapatma düğmeleri kilitlenir. */
  unavailable: string | null
  busy: boolean
  formatPnl: (value: number) => string
  status: string
  onDetails: (symbol: string) => void
  onClose: (symbol: string) => void
  onBulkClose: (symbols: string[]) => Promise<BulkOutcome>
  /** Sorun yoksa null, varsa sunucunun sebebini döndürür. */
  onManage: (planId: string, action: ManageAction) => Promise<string | null>
}

export default function OpenPositionsPanel({rows, unavailable, busy, formatPnl, status, onDetails, onClose, onBulkClose, onManage}: Props) {
  const tx = (tr: string, en: string) => currentLang() === 'tr' ? tr : en
  const [ask, setAsk] = useState<{kind: BulkKind; symbols: string[]} | null>(null)
  const [running, setRunning] = useState(false)
  const sending = useRef(false) // çift dokunuş ikinci kez göndermesin, pencereyi de erken kapatmasın
  const [result, setResult] = useState<BulkOutcome | null>(null)
  const [step, setStep] = useState<{symbol: string; planId: string; action: ManageAction; text: string} | null>(null)
  const [done, setDone] = useState<{bad: boolean; text: string} | null>(null)
  const coin = (symbol: string) => symbol.replace(/USDT$/, '')
  const trailText = (pct: number) => tx(`%${String(pct).replace('.', ',')}`, `${pct}%`)
  const prepare = (row: OpenRow, action: ManageAction) => {
    if (!row.manage) return
    const name = coin(row.symbol)
    const text = action.kind === 'half' ? tx(`${name} pozisyonunun yarısı piyasa fiyatından kapatılacak.`, `Half of the ${name} position will be closed at market price.`)
      : action.kind === 'breakeven' ? tx(`${name} stopu giriş fiyatına (${row.entry}) taşınacak.`, `The ${name} stop will move to the entry price (${row.entry}).`)
      : action.pct === null ? tx(`${name} iz süren stop kapatılacak.`, `Trailing stop for ${name} will be turned off.`)
      : tx(`${name} stopu fiyatı ${trailText(action.pct)} geriden takip edecek (yalnız kâr yönünde).`, `The ${name} stop will follow the price ${trailText(action.pct)} behind (only in your favour).`)
    setDone(null); setStep({symbol: row.symbol, planId: row.manage.planId, action, text})
  }
  const apply = async () => {
    if (!step || locked || sending.current) return
    sending.current = true; setRunning(true)
    try {
      const problem = await onManage(step.planId, step.action)
      setDone(problem ? {bad: true, text: `${coin(step.symbol)}: ${problem}`} : {bad: false, text: tx(`${coin(step.symbol)}: işlem tamam.`, `${coin(step.symbol)}: done.`)})
    } finally { sending.current = false; setRunning(false); setStep(null) }
  }
  const title: Record<BulkKind, string> = {all: tx('Hepsini kapat', 'Close all'), profit: tx('Kârdakileri kapat', 'Close winners'), loss: tx('Zarardakileri kapat', 'Close losers')}
  const groups: Record<BulkKind, OpenRow[]> = {all: pickPositions(rows, 'all'), profit: pickPositions(rows, 'profit'), loss: pickPositions(rows, 'loss')}
  const total = totalPnl(rows)
  const tone = (value: number | undefined) => value === undefined || value === 0 ? undefined : value > 0 ? 'up' : 'down'
  const locked = Boolean(unavailable) || busy || running
  // Onay penceresindeki liste, düğmeye basıldığı andaki seçimdir; fiyat oynasa da listeye yeni pozisyon eklenmez.
  const chosen = ask ? rows.filter(row => ask.symbols.includes(row.symbol)) : []

  const confirm = async () => {
    if (!ask || locked || sending.current) return
    sending.current = true
    const symbols = chosen.map(row => row.symbol)
    setRunning(true); setResult(null)
    try { setResult(await onBulkClose(symbols)) } finally { sending.current = false; setRunning(false); setAsk(null) }
  }

  return <div className="opx">
    <div className="opxSummary" data-i18n-skip>
      <div><small>{tx('Açık K/Z', 'Open PnL')}</small><strong data-tone={tone(total)}>{unavailable || !rows.length ? '—' : formatPnl(total)}</strong></div>
      <div><small>{tx('Açık', 'Open')}</small><b>{unavailable ? '—' : rows.length}</b></div>
      <div><small>{tx('Kârda', 'Winning')}</small><b data-tone="up">{unavailable ? '—' : groups.profit.length}</b></div>
      <div><small>{tx('Zararda', 'Losing')}</small><b data-tone="down">{unavailable ? '—' : groups.loss.length}</b></div>
    </div>

    {!unavailable && rows.length > 0 && <div className="opxBulk" data-i18n-skip>
      {(['profit', 'loss', 'all'] as const).map(kind => <button type="button" key={kind} data-kind={kind} disabled={locked || !groups[kind].length}
        onClick={() => { setResult(null); setAsk({kind, symbols: groups[kind].map(row => row.symbol)}) }}>
        <span>{title[kind]}</span><small>{groups[kind].length ? `${groups[kind].length} · ${formatPnl(totalPnl(groups[kind]))}` : tx('yok', 'none')}</small>
      </button>)}
    </div>}

    {status && <p className="opxNote" role="status">{status}</p>}
    {done && <p className="opxNote" role="status" data-tone={done.bad ? 'bad' : 'ok'}>{done.text}</p>}
    {result && <div className="opxNote" role="status" data-tone={result.failed.length || result.skipped.length ? 'bad' : 'ok'}>
      <b>{tx(`${result.closed.length} pozisyon kapatma emri gönderildi.`, `Close order sent for ${result.closed.length} position(s).`)}</b>
      {result.failed.map(item => <span key={item.symbol}>{item.symbol}: {item.reason}</span>)}
      {result.skipped.length > 0 && <span>{tx('Denenmedi', 'Not attempted')}: {result.skipped.join(', ')}</span>}
    </div>}

    {unavailable ? <p className="opxEmpty">{unavailable}</p> : !rows.length ? <p className="opxEmpty">{tx('Açık pozisyon yok.', 'No open positions.')}</p>
      : <ul className="opxList" data-i18n-skip>{rows.map(row => <li key={row.symbol} data-tone={tone(row.unrealized_pnl)}>
        <div className="opxHead">
          <b>{row.symbol.replace(/USDT$/, '')}<small>USDT</small></b>
          <i data-side={row.direction}><span>{row.direction || '—'}</span>{row.leverage ? ` ${row.leverage}x` : ''}</i>
          <strong data-tone={tone(row.unrealized_pnl)}>{row.pnl}</strong>
        </div>
        <dl>
          <div><dt>{tx('Giriş', 'Entry')}</dt><dd>{row.entry}</dd></div>
          <div><dt>{tx('Fiyat', 'Price')}</dt><dd>{row.mark}</dd></div>
          <div><dt>{tx('Teminat (USDT)', 'Margin (USDT)')}</dt><dd>{row.margin.replace(' USDT', '')}</dd></div>
          <div><dt>Stop</dt><dd data-missing={row.stop === '—' || undefined}>{row.stop === '—' ? tx('Yok', 'None') : row.stop}</dd></div>
          <div><dt>{tx('Hedef', 'Target')}</dt><dd>{row.target}</dd></div>
          <div><dt>{tx('Miktar', 'Size')}</dt><dd>{row.quantity === undefined ? '—' : Number(row.quantity).toLocaleString((globalThis as {ktLang?: string}).ktLang === 'en' ? 'en-US' : 'tr-TR', {maximumFractionDigits: 8})}</dd></div>
        </dl>
        {row.manage && <div className="opxManage">
          <div className="opxActions">
            <button type="button" disabled={locked} onClick={() => prepare(row, {kind: 'half'})}>{tx('Yarısını kapat', 'Close half')}</button>
            <button type="button" disabled={locked || !row.manage.canBreakeven} onClick={() => prepare(row, {kind: 'breakeven', price: row.manage!.entry})}>{tx('Stopu girişe çek', 'Stop to entry')}</button>
          </div>
          <div className="opxTrail" role="group" aria-label={tx('İz süren stop', 'Trailing stop')}>
            <span>{tx('İz süren stop', 'Trailing stop')}</span>
            {([null, 0.5, 1, 2] as const).map(pct => <button type="button" key={String(pct)} aria-pressed={row.manage!.trailPct === pct}
              disabled={locked || (pct !== null && !row.manage!.hasStop)} onClick={() => { if (row.manage!.trailPct !== pct) prepare(row, {kind: 'trail', pct}) }}>{pct === null ? tx('Kapalı', 'Off') : trailText(pct)}</button>)}
          </div>
        </div>}
        <div className="opxActions">
          <button type="button" onClick={() => onDetails(row.symbol)}>{tx('Detay', 'Details')}</button>
          <button type="button" className="close" disabled={locked} aria-label={`Close ${row.symbol} position`} onClick={() => onClose(row.symbol)}>{tx('Kapat', 'Close')}</button>
        </div>
      </li>)}</ul>}

    {step && <div className="opxAsk" data-i18n-skip role="presentation" onClick={() => { if (!running) setStep(null) }}>
      <section role="dialog" aria-modal="true" aria-label={tx('Onay', 'Confirm')} onClick={event => event.stopPropagation()}>
        <h3>{tx('Emin misin?', 'Are you sure?')}</h3>
        <p>{step.text} {tx('Gerçek para.', 'Real money.')}</p>
        <div><button type="button" onClick={() => setStep(null)} disabled={running}>{tx('Vazgeç', 'Cancel')}</button>
          <button type="button" className="go" onClick={() => void apply()} disabled={locked}>{running ? tx('Gönderiliyor…', 'Sending…') : tx('Onayla', 'Confirm')}</button></div>
      </section>
    </div>}

    {ask && <div className="opxAsk" data-i18n-skip role="presentation" onClick={() => { if (!running) setAsk(null) }}>
      <section role="dialog" aria-modal="true" aria-label={title[ask.kind]} onClick={event => event.stopPropagation()}>
        <h3>{title[ask.kind]}</h3>
        <p>{tx('Aşağıdakiler piyasa fiyatından kapatılacak. Gerçek para; geri alınamaz.', 'These will be closed at market price. Real money; this cannot be undone.')}</p>
        <ul>{chosen.map(row => <li key={row.symbol}><span>{row.symbol} · {row.direction}</span><b data-tone={tone(row.unrealized_pnl)}>{row.pnl}</b></li>)}</ul>
        <p className="opxSum"><span>{tx('Şu anki toplam', 'Current total')}</span><b data-tone={tone(totalPnl(chosen))}>{formatPnl(totalPnl(chosen))}</b></p>
        <div><button type="button" onClick={() => setAsk(null)} disabled={running}>{tx('Vazgeç', 'Cancel')}</button>
          <button type="button" className="go" onClick={() => void confirm()} disabled={locked || !chosen.length}>{running ? tx('Kapatılıyor…', 'Closing…') : tx(`Onayla (${chosen.length})`, `Confirm (${chosen.length})`)}</button></div>
      </section>
    </div>}
  </div>
}
