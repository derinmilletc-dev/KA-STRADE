import {useEffect, useSyncExternalStore} from 'react'
import {applyOpened, clearOpened, openedNow, subscribeOpened} from './order-overlay'
import OpenPositionsPanel, {type ManageAction, type OpenRow} from './OpenPositionsPanel'
import {activePlan, orderLines} from './positions-live'
import {breakevenReady, readPlan, readPositions, readTickets} from './frontend/src/master-manual-math'

// Demo hesabın Pozisyonlar sekmesi: canlıdaki (MasterTrade) ekranın aynısı; emirler yalnız Demo adreslerine gider, hiçbir şey sorulmaz.
type Position = {symbol: string; direction?: string; quantity: number; entry_price?: number; mark_price?: number; unrealized_pnl?: number; leverage?: number | null; liquidation_price?: number; position_side?: string}
type Order = {symbol?: string; side?: string; type?: string; status?: string; price?: number; trigger_price?: number; quantity?: number; reduce_only?: boolean}
type Account = {wallet_balance?: number; available_balance?: number; positions?: readonly Position[]; open_orders?: readonly Order[]; open_algo_orders?: readonly Order[]; plans?: readonly object[]}
type Props = {account: Account | null; configured: boolean; loading?: boolean; apiCall: (path: string, init?: RequestInit) => Promise<unknown>; onRefresh: () => Promise<unknown>; onNew?: () => void}

const fmtPrice = (value: number) => {
  const decimals = Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 4 : 6
  const lang = (globalThis as {ktLang?: string}).ktLang
  return value.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', {maximumFractionDigits: decimals, minimumFractionDigits: decimals})
}
const problemText = (error: unknown) => error instanceof Error && error.message ? error.message : 'Cevap alınamadı; işlem borsaya gitmiş olabilir. Tekrar denemeden önce listeyi kontrol et.'

export default function DemoPositions({account, configured, loading = false, apiCall, onRefresh, onNew}: Props) {
  useEffect(() => { void onRefresh().catch(() => undefined) }, [])   // sekme açılınca liste hemen tazelenir
  const post = (path: string, body: object) => apiCall(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  // İşlem ekranında az önce açılan, liste yenilenmeden burada da görünür.
  const shown = applyOpened(account?.positions || [], account?.plans || [], useSyncExternalStore(subscribeOpened, openedNow), Date.now())
  const open = shown.positions.filter(position => Math.abs(position.quantity) > 0)
  const algo = account?.open_algo_orders || []
  const unavailable = loading ? 'Yükleniyor…' : !configured ? 'ACCOUNT DISCONNECTED' : !account ? 'POSITIONS UNAVAILABLE' : null
  const records = shown.plans as unknown as Array<Record<string, unknown>>
  const rows: OpenRow[] = open.map(position => {
    const record = activePlan(records, position.symbol, position.direction)
    const view = record ? readPlan(record) : null
    const live = readPositions([position as unknown as Record<string, unknown>])[0]
    const exit = position.direction === 'LONG' ? 'SELL' : 'BUY'
    const mine = algo.filter(order => order.symbol === position.symbol && String(order.side || '').toUpperCase() === exit && order.trigger_price)
    const stop = view?.stop ?? mine.find(order => String(order.type || '').toUpperCase() === 'STOP_MARKET')?.trigger_price
    const planned = (view?.targets ?? []).filter((value): value is number => value !== null)
    const targets = planned.length ? planned : mine.filter(order => String(order.type || '').toUpperCase() === 'TAKE_PROFIT_MARKET').map(order => Number(order.trigger_price)).sort((left, right) => position.direction === 'LONG' ? left - right : right - left)
    return {symbol: position.symbol, direction: position.direction, quantity: Math.abs(position.quantity), unrealized_pnl: position.unrealized_pnl, leverage: position.leverage ?? undefined, liquidation: position.liquidation_price,
      entryValue: position.entry_price, markValue: position.mark_price, tickets: live ? readTickets(record, live) : undefined,
      stop: stop ? fmtPrice(stop) : '—', target: targets.length ? targets.map(fmtPrice).join(' / ') : '—',
      marginValue: position.leverage && position.entry_price ? Math.abs(position.quantity) * position.entry_price / position.leverage : Number(record?.margin_usdt),
      manage: view?.manual && live && live.entry > 0 ? {planId: view.id, entry: Number(live.entry.toPrecision(7)), hasStop: view.stop !== null, canBreakeven: breakevenReady(live, view.stop), trailPct: view.trailPct} : null}
  })
  const attempt = async (work: () => Promise<unknown>): Promise<string | null> => {
    try { await work(); return null } catch (problem) { return problemText(problem) } finally { void onRefresh().catch(() => undefined) }
  }
  const close = (symbol: string, direction?: string) => (clearOpened(), attempt(() => post('/position/close', {symbol, position_side: open.find(item => item.symbol === symbol && item.direction === direction)?.position_side || 'BOTH', confirmation: 'DEMO KAPAT'})))
  const manage = (planId: string, action: ManageAction) => {
    const symbol = rows.find(row => row.manage?.planId === planId)?.symbol
    clearOpened()
    return attempt(() => action.kind === 'half' ? post('/cockpit/position/reduce', {plan_id: planId, percent: 50})
      : action.kind === 'ticket' ? post('/cockpit/ticket/close', {plan_id: planId, ticket_id: action.ticketId})
      : action.kind === 'breakeven' ? post('/position/protection', {symbol, stop_loss: action.price, confirmation: 'DEMO STOP GÜNCELLE'})
      : post('/position/trail', {symbol, pct: action.pct, confirmation: 'DEMO İZ SÜREN'}))
  }
  return <section className="masterTradePage masterTrade masterLayoutV2 demoMasterPositions" data-layout-tab="pozisyonlar" aria-label="Demo pozisyonlar">
    <div className="masterTradeDataGrid">
      <section className="masterTradePanel positionsPanel widePanel">
        <OpenPositionsPanel instant rows={rows} orders={orderLines(account?.open_orders || [], algo, open.map(position => position.symbol))} formatPrice={fmtPrice} unavailable={unavailable} status=""
          account={{balance: account?.wallet_balance, available: account?.available_balance}} onNew={onNew} onClose={close} onManage={manage}/>
      </section>
    </div>
  </section>
}
