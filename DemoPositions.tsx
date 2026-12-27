import {useRef, useState} from 'react'
import OpenPositionsPanel, {type BulkOutcome, type ManageAction, type OpenRow} from './OpenPositionsPanel'
import {breakevenReady, readPlan, readPositions} from './frontend/src/master-manual-math'
import {currentLang} from './i18n'

// Demo hesabın Pozisyonlar sekmesi: canlıdaki (MasterTrade) görünüm ve davranışın aynısı; emirler yalnız Demo adreslerine gider.
type Position = {symbol: string; direction?: string; quantity: number; entry_price?: number; mark_price?: number; unrealized_pnl?: number; leverage?: number | null; liquidation_price?: number; position_side?: string}
type Order = {symbol?: string; side?: string; type?: string; status?: string; price?: number; trigger_price?: number; quantity?: number; reduce_only?: boolean}
type Account = {wallet_balance?: number; available_balance?: number; positions?: readonly Position[]; open_orders?: readonly Order[]; open_algo_orders?: readonly Order[]; plans?: readonly object[]}
type Props = {account: Account | null; configured: boolean; apiCall: (path: string, init?: RequestInit) => Promise<unknown>; onRefresh: () => Promise<unknown>}

const numberLocale = (fallback: string) => { const lang = (globalThis as {ktLang?: string}).ktLang; return lang === 'en' ? 'en-US' : lang === 'tr' ? 'tr-TR' : fallback }
const fmtNum = (value: number | null | undefined, decimals = 2) => value === undefined || value === null || !Number.isFinite(value) ? '—' : value.toLocaleString(numberLocale('tr-TR'), {maximumFractionDigits: decimals, minimumFractionDigits: decimals})
// Coin miktarı küçük olabilir (0,002 BTC): iki basamağa yuvarlanırsa "0,00" görünür.
const fmtQty = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : value.toLocaleString(numberLocale('tr-TR'), {maximumFractionDigits: 8})
const usdtText = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `${fmtNum(value)} USDT`
const signedUsdt = (value: number | null | undefined) => value === undefined || value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${fmtNum(value)} USDT`
const fmtPrice = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--'
  const decimals = Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 4 : 6
  return value.toLocaleString(numberLocale('en-US'), {maximumFractionDigits: decimals, minimumFractionDigits: decimals})
}
const sideLabel = (side: unknown) => side === 'BUY' || side === 'LONG' ? 'Alış' : side === 'SELL' || side === 'SHORT' ? 'Satış' : String(side || '--')
const TYPE_LABELS: Record<string, string> = {TAKE_PROFIT_MARKET: 'Kâr al', TAKE_PROFIT: 'Kâr al', STOP_MARKET: 'Zarar durdur', STOP: 'Zarar durdur', MARKET: 'Piyasa', LIMIT: 'Limit'}
const typeLabel = (type: unknown) => TYPE_LABELS[String(type || '').toUpperCase()] ?? String(type || '--')
const INACTIVE = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL', 'DOLUM BEKLİYOR']
const problemText = (error: unknown) => error instanceof Error && error.message ? error.message : 'Cevap alınamadı; işlem borsaya gitmiş olabilir. Tekrar denemeden önce listeyi kontrol et.'

export default function DemoPositions({account, configured, apiCall, onRefresh}: Props) {
  const [modal, setModal] = useState<{mode: 'DETAILS' | 'CLOSE'; symbol: string} | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const post = (path: string, body: object) => apiCall(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  const close = (position: Position) => post('/position/close', {symbol: position.symbol, position_side: position.position_side || 'BOTH', confirmation: 'DEMO KAPAT'})

  const open = (account?.positions || []).filter(position => Math.abs(position.quantity) > 0)
  const algo = account?.open_algo_orders || []
  const orders = [...(account?.open_orders || []), ...algo]
  const unavailable = !configured ? 'ACCOUNT DISCONNECTED' : !account ? 'POSITIONS UNAVAILABLE' : null
  const records = (account?.plans || []) as unknown as Array<Record<string, unknown>>
  const levels = (position: Position) => {
    const plan = records.find(item => item.symbol === position.symbol && !INACTIVE.includes(String(item.status ?? '').toUpperCase()))
    const exit = position.direction === 'LONG' ? 'SELL' : 'BUY'
    const mine = algo.filter(order => order.symbol === position.symbol && String(order.side || '').toUpperCase() === exit)
    const stop = mine.find(order => String(order.type || '').toUpperCase() === 'STOP_MARKET')?.trigger_price
    const targets = mine.filter(order => String(order.type || '').toUpperCase() === 'TAKE_PROFIT_MARKET' && order.trigger_price)
      .map(order => Number(order.trigger_price)).sort((left, right) => position.direction === 'LONG' ? left - right : right - left)
    const planTargets = Array.isArray(plan?.targets) ? plan.targets as unknown[] : []
    return {margin: plan?.margin_usdt === undefined ? undefined : Number(plan.margin_usdt), stop: plan?.stop_loss ? Number(plan.stop_loss) : stop || undefined, target: planTargets[0] ? Number(planTargets[0]) : targets[0]}
  }
  const marginText = (position: Position) => {
    const {margin} = levels(position)
    return margin !== undefined ? usdtText(margin) : position.leverage && position.entry_price ? `≈${usdtText(Math.abs(position.quantity) * position.entry_price / position.leverage)}` : '—'
  }
  const rows: OpenRow[] = open.map(position => {
    const record = records.find(item => String(item.symbol ?? '').toUpperCase() === position.symbol.toUpperCase()
      && String(item.direction ?? '').toUpperCase() === String(position.direction ?? '').toUpperCase() && !INACTIVE.includes(String(item.status ?? '').toUpperCase()))
    const view = record ? readPlan(record) : null
    const live = readPositions([position as unknown as Record<string, unknown>])[0]
    const manage = view?.manual && live && live.entry > 0 ? {planId: view.id, entry: Number(live.entry.toPrecision(7)), hasStop: view.stop !== null, canBreakeven: breakevenReady(live, view.stop), trailPct: view.trailPct} : null
    const {stop, target} = levels(position)
    return {manage, symbol: position.symbol, direction: position.direction, quantity: Math.abs(position.quantity), unrealized_pnl: position.unrealized_pnl, leverage: position.leverage ?? undefined,
      entry: fmtPrice(position.entry_price), mark: fmtPrice(position.mark_price), stop: stop === undefined ? '—' : fmtPrice(stop), target: target === undefined ? '—' : fmtPrice(target),
      marginValue: levels(position).margin ?? (position.leverage && position.entry_price ? Math.abs(position.quantity) * position.entry_price / position.leverage : undefined),
      margin: marginText(position), pnl: position.unrealized_pnl === undefined ? '—' : signedUsdt(position.unrealized_pnl)}
  })

  // Aynı anda tek işlem: çift dokunuş ikinci emir göndermez.
  const exclusive = async <T,>(work: () => Promise<T>, otherwise: T): Promise<T> => {
    if (inFlight.current) return otherwise
    inFlight.current = true; setBusy(true)
    try { return await work() } finally { await onRefresh().catch(() => undefined); inFlight.current = false; setBusy(false) }
  }
  const manage = (planId: string, action: ManageAction) => exclusive<string | null>(async () => {
    const symbol = rows.find(row => row.manage?.planId === planId)?.symbol
    if (!symbol) return 'Pozisyon bulunamadı; liste yenilendi.'
    try {
      await (action.kind === 'half' ? post('/cockpit/position/reduce', {plan_id: planId, percent: 50})
        : action.kind === 'breakeven' ? post('/position/protection', {symbol, stop_loss: action.price, confirmation: 'DEMO STOP GÜNCELLE'})
        : post('/position/trail', {symbol, pct: action.pct, confirmation: 'DEMO İZ SÜREN'}))
      return null
    } catch (problem) { return problemText(problem) }
  }, 'Başka bir işlem sürüyor, birazdan tekrar dene.')
  const bulkClose = (symbols: string[]) => exclusive<BulkOutcome>(async () => {
    const outcome: BulkOutcome = {closed: [], failed: [], skipped: []}
    for (let index = 0; index < symbols.length; index += 1) {
      const position = open.find(item => item.symbol === symbols[index])
      if (!position) continue
      try { await close(position); outcome.closed.push(position.symbol) }
      catch (problem) {
        outcome.failed.push({symbol: position.symbol, reason: problemText(problem)})
        if ([401, 418, 429].includes(Number((problem as {status?: number}).status))) { outcome.skipped.push(...symbols.slice(index + 1)); break }
      }
    }
    return outcome
  }, {closed: [], failed: [], skipped: symbols})
  const submitClose = (position: Position) => exclusive<void>(async () => {
    setError('')
    try { await close(position); setModal(null) } catch (problem) { setError(problemText(problem)) }
  }, undefined)

  const chosen = modal ? open.find(position => position.symbol === modal.symbol) : undefined
  const show = (mode: 'DETAILS' | 'CLOSE', symbol: string) => { setError(''); setModal({mode, symbol}) }
  return <section className="masterTradePage masterTrade masterLayoutV2 demoMasterPositions" data-layout-tab="pozisyonlar" aria-label="Demo pozisyonlar">
    <div className="masterTradeDataGrid">
      <section className="masterTradePanel positionsPanel widePanel">
        <OpenPositionsPanel rows={rows} unavailable={unavailable} busy={busy} formatPnl={signedUsdt} status=""
          account={{balance: account?.wallet_balance, available: account?.available_balance}}
          onDetails={symbol => show('DETAILS', symbol)} onClose={symbol => show('CLOSE', symbol)} onBulkClose={bulkClose} onManage={manage}/>
      </section>
      <section className="masterTradePanel ordersPanel compactPanel" hidden={!unavailable && !orders.length}>
        <div className="panelHeader"><div><span className="panelEyebrow">ACTIVE ORDERS</span><h3>Orders</h3></div></div>
        <div className="tableWrap compactTable">{unavailable ? <div className="emptyState">{unavailable}</div> : orders.length ? <table>
          <thead><tr><th>Symbol</th><th>Side</th><th>Type</th><th>Price</th><th>Qty</th><th>Status</th><th>Reduce Only</th></tr></thead>
          <tbody>{orders.map((order, index) => <tr key={`${order.symbol || 'ORDER'}-${index}`}>
            <td data-cell="symbol">{order.symbol || '--'}</td>
            <td data-cell="side" className={order.side === 'BUY' || order.side === 'LONG' ? 'positive' : 'negative'}><span className="friendlyText">{sideLabel(order.side)}</span><span className="rawText">{order.side || '--'}</span></td>
            <td data-cell="type"><span className="friendlyText">{typeLabel(order.type)}</span><span className="rawText">{order.type || '--'}</span></td>
            <td data-cell="price" data-label="Tetikleme fiyatı">{fmtPrice(order.price || order.trigger_price)}</td>
            <td data-cell="qty" data-label="Miktar">{fmtQty(order.quantity)}</td>
            <td data-cell="status"><span className="statusBadge open">{order.status || '--'}</span></td>
            <td data-cell="reduce" data-label="Sadece azaltma">{order.reduce_only === undefined ? '--' : order.reduce_only ? 'REDUCE ONLY' : 'NO'}</td>
          </tr>)}</tbody>
        </table> : <div className="emptyState">NO ACTIVE ORDERS</div>}</div>
      </section>
    </div>
    {modal && chosen && <div className="positionActionBackdrop" role="presentation" onClick={() => { if (!busy) setModal(null) }}>
      <section className="positionActionModal" role="dialog" aria-modal="true" onClick={event => event.stopPropagation()}>
        <header><div><span>DEMO POSITION</span><h2>{modal.mode === 'DETAILS' ? 'POSITION DETAILS' : 'CLOSE DEMO POSITION'}</h2></div><button type="button" aria-label="Dismiss" data-i18n-skip onClick={() => setModal(null)} disabled={busy}>✕</button></header>
        <div className="positionActionGrid">
          <div><small>Symbol</small><b>{chosen.symbol}</b></div>
          <div><small>Direction</small><b>{chosen.direction || '--'}</b></div>
          <div><small>Status</small><b>OPEN</b></div>
          <div><small>Quantity</small><b>{fmtNum(Math.abs(chosen.quantity), 6)}</b></div>
          <div><small>Entry Price</small><b>{fmtPrice(chosen.entry_price)}</b></div>
          <div><small>Mark Price</small><b>{fmtPrice(chosen.mark_price)}</b></div>
          <div><small>Leverage</small><b>{chosen.leverage ? `${chosen.leverage}x` : '--'}</b></div>
          <div><small>Margin</small><b>{marginText(chosen)}</b></div>
          <div><small>Liquidation</small><b>{fmtNum(chosen.liquidation_price)}</b></div>
          <div><small>Unrealized PnL</small><b className={(chosen.unrealized_pnl || 0) >= 0 ? 'positive' : 'negative'}>{chosen.unrealized_pnl === undefined ? '--' : signedUsdt(chosen.unrealized_pnl)}</b></div>
          <div><small>Stop Loss</small><b>{fmtPrice(levels(chosen).stop)}</b></div>
          <div><small>TP1</small><b>{fmtPrice(levels(chosen).target)}</b></div>
        </div>
        {modal.mode !== 'DETAILS' && <p className="positionActionWarning" data-i18n-skip>{currentLang() === 'tr' ? 'Pozisyon piyasa fiyatından kapatılır. Geri alınamaz.' : 'This closes the position at market price. It cannot be undone.'}</p>}
        {error && <div className="positionActionError" role="alert">{error}</div>}
        {modal.mode !== 'DETAILS' && <footer><button type="button" onClick={() => setModal(null)} disabled={busy}>CANCEL</button><button type="button" className="dangerAction" onClick={() => void submitClose(chosen)} disabled={busy}>{busy ? 'CLOSING POSITION...' : 'CLOSE POSITION'}</button></footer>}
      </section>
    </div>}
  </section>
}
