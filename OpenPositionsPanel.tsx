import {useEffect, useRef, useState} from 'react'
import {MoreHorizontal, Plus} from 'lucide-react'
import {currentLang} from './i18n'
import type {BulkKind} from './positions-bulk'
import {CloseQueue} from './close-queue'
import {closeSteps, laneOf, liveRow, tradeRows, withNow, type LiveTicket, type OrderLine, type TradeRow} from './positions-live'
import {useLiveQuotes} from './frontend/src/useLiveQuotes'
import './open-positions.css'

export type OpenRow = {symbol: string; direction?: string; quantity?: number; unrealized_pnl?: number; leverage?: number; stop: string; target: string; marginValue?: number; liquidation?: number
  /** Canlı hesap için sayılar; aynı coindeki her işlem ayrı satır olur. */
  entryValue?: number; markValue?: number; tickets?: LiveTicket[]
  /** Yalnız elle açılan planlarda dolu; boşsa yarım kapatma ve stop araçları gösterilmez. */
  manage?: {planId: string; entry: number; hasStop: boolean; canBreakeven: boolean; trailPct: number | null} | null}
export type ManageAction = {kind: 'half'} | {kind: 'breakeven'; price: number} | {kind: 'trail'; pct: number | null} | {kind: 'ticket'; ticketId: string}

type Props = {
  rows: OpenRow[]
  /** Bekleyen emirler (pozisyonların stop/hedefi hariç). */
  orders?: OrderLine[]
  formatPrice: (value: number) => string
  /** Liste güncel değilse (bağlantı yok / veri eski) kapatma düğmeleri kilitlenir. */
  unavailable: string | null
  busy?: boolean
  status: string
  /** Hesap satırları (MetaTrader gibi); bilinmiyorsa "—". */
  account?: {balance?: number; available?: number}
  /** Tek dokunuş açık: hiçbir işlem sorulmaz. Kapalıysa (yalnız gerçek hesap) bir kez sorulur. */
  instant: boolean
  onNew?: () => void
  /** Sorun yoksa null, varsa sunucunun sebebini döndürür. */
  onClose: (symbol: string, direction?: string) => Promise<string | null>
  /** Tek dokunuş kapalıyken pozisyonun tamamı için ekranın kendi onay penceresi. */
  onAskClose?: (symbol: string, direction?: string) => void
  onManage: (planId: string, action: ManageAction) => Promise<string | null>
}
type Job = {planId?: string; alongside?: () => boolean; keys: string[]; closes?: boolean; run: () => Promise<string | null>; name: string}

export default function OpenPositionsPanel({rows: serverRows, orders = [], formatPrice, unavailable, busy = false, status, account, instant, onNew, onClose, onAskClose, onManage}: Props) {
  const tx = (tr: string, en: string) => currentLang() === 'tr' ? tr : en
  // Fiyat ve kâr/zarar Binance'in anlık yayınından akar; yayın yoksa sunucunun son değeri görünür.
  const {quotes, now} = useLiveQuotes([...serverRows, ...orders].map(item => item.symbol), !unavailable)
  const rows = serverRows.map(source => liveRow(source, quotes, now))
  // Kapatma kabul edilen satır, liste yenilenmeyi beklemeden kaybolur; sunucu hâlâ açık derse en geç 8 sn sonra geri gelir.
  const [gone, setGone] = useState<Readonly<Record<string, number>>>({})
  const every = tradeRows(rows)
  const everyKeys = every.map(row => row.key).join(',')
  useEffect(() => {
    const clean = () => setGone(current => { const listed = new Set(everyKeys.split(',')); const kept = Object.entries(current).filter(([key, at]) => listed.has(key) && Date.now() - at < 8000); return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept) })
    clean()
    const timer = window.setInterval(clean, 1000)
    return () => window.clearInterval(timer)
  }, [everyKeys])
  const trades = every.filter(row => !(row.key in gone))
  const [opened, setOpened] = useState<string | null>(null)
  const [menu, setMenu] = useState<{top: number; right: number} | null>(null)   // ekrana göre konum: hiçbir kutu menüyü kesemez
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close)
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [menu])
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState('')
  const [ask, setAsk] = useState<{text: string; jobs: Job[]} | null>(null)
  const queue = useRef(new CloseQueue())   // seri dokunuşların hiçbiri kaybolmaz, aynısı iki kez gitmez
  const closed = useRef(new Set<string>())   // plan kimliğiyle: aynı coinde sonradan açılan yeni işlemle karışmaz
  const tradesNow = useRef<readonly TradeRow<OpenRow>[]>([])
  tradesNow.current = trades
  const rowsNow = useRef<readonly OpenRow[]>([])
  rowsNow.current = rows
  const pending = useRef(new Set<string>())

  const money = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '—'
    : value.toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
  const size = (value: number | undefined) => value === undefined ? '' : Number(value).toLocaleString(currentLang() === 'en' ? 'en-US' : 'tr-TR', {maximumFractionDigits: 8})
  const priceText = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '—' : formatPrice(value)
  const tone = (value: number | undefined) => value === undefined || Math.abs(value) < 0.005 ? undefined : value > 0 ? 'up' : 'down'
  const coin = (symbol: string) => symbol.replace(/USDT$/, '')
  const side = (row: OpenRow) => row.direction === 'LONG' ? tx('al', 'buy') : row.direction === 'SHORT' ? tx('sat', 'sell') : '—'

  const start = (jobs: Job[]) => {
    setMenu(null); setAsk(null); setProblem('')
    for (const job of jobs) {
      const keys = job.keys.filter(key => !pending.current.has(key))
      if (!keys.length) continue
      keys.forEach(key => pending.current.add(key)); setClosing(new Set(pending.current))
      void queue.current.add(job.name, job.alongside?.() ?? false, async () => {
        try {
          const reason = await job.run()
          if (reason) setProblem(`${job.name}: ${reason}`)
          else if (job.closes) { if (job.planId) keys.forEach(key => closed.current.add(`${job.planId}/${key}`)); setGone(current => ({...current, ...Object.fromEntries(keys.map(key => [key, Date.now()]))})) }
        } catch { setProblem(`${job.name}: ${tx('Cevap alınamadı; listeyi kontrol et.', 'No answer; check the list.')}`) }
        finally { keys.forEach(key => pending.current.delete(key)); setClosing(new Set(pending.current)) }
      })
    }
  }
  const send = (text: string, jobs: Job[]) => { if (unavailable || !jobs.length) return; if (instant) start(jobs); else { setMenu(null); setAsk({text, jobs}) } }
  const closeJobs = (chosen: readonly TradeRow<OpenRow>[]): Job[] => closeSteps(trades, chosen).map(step => {
    const lane = laneOf(step)
    const planId = rows.find(row => laneOf(row) === lane)?.manage?.planId
    // Sıra gelene kadar aynı coindeki diğerleri kapandıysa kalan tek işlem "tamamını kapat" ile kapanır.
    // Liste arada tek satıra inmiş olabilir (satır anahtarı değişir); bu yüzden satıra değil işlem kimliğine bakılır.
    const others = () => (rowsNow.current.find(row => laneOf(row) === lane)?.tickets ?? [])
      .some(item => item.id !== step.ticketId && !closed.current.has(`${planId}/${lane}:${item.id}`))
    // Geride dokunulmamış başka işlem kalıyorsa beklemeden gider; sonuncusu öncekileri bekler.
    const alongside = () => Boolean(step.ticketId && planId) && tradesNow.current.some(row => laneOf(row.source) === lane && !pending.current.has(row.key) && !closed.current.has(`${planId}/${row.key}`))
    return {keys: step.keys, closes: true, planId, alongside, name: coin(step.symbol), run: () => step.ticketId && planId && others() ? onManage(planId, {kind: 'ticket', ticketId: step.ticketId}) : onClose(step.symbol, step.direction)}
  })
  const closeOne = (trade: TradeRow<OpenRow>) => {
    if (!instant && !trade.ticketId && onAskClose) { onAskClose(trade.source.symbol, trade.source.direction); return }
    send(`${trade.source.symbol} ${side(trade.source)} ${size(trade.quantity)}`, closeJobs([trade]))
  }
  const manage = (row: OpenRow, action: ManageAction, text: string) => { if (row.manage) { const planId = row.manage.planId; send(`${coin(row.symbol)}: ${text}`, [{keys: [`${laneOf(row)}/${action.kind}`], name: coin(row.symbol), run: () => onManage(planId, action)}]) } }

  const pick = (kind: BulkKind) => trades.filter(row => kind === 'all' || row.pnl !== undefined && (kind === 'profit' ? row.pnl > 0 : row.pnl < 0))
  const bulk: Array<[BulkKind, string]> = [['all', tx('Tüm pozisyonları kapat', 'Close all positions')], ['profit', tx('Kârdaki pozisyonları kapat', 'Close profitable positions')], ['loss', tx('Zarardaki pozisyonları kapat', 'Close losing positions')]]
  const total = trades.reduce((sum, row) => sum + (row.pnl ?? 0), 0)
  const margins = rows.map(row => row.marginValue ?? Number.NaN)
  const margin = !unavailable && margins.every(Number.isFinite) ? margins.reduce((sum, value) => sum + value, 0) : undefined
  const balance = unavailable ? undefined : account?.balance
  const equity = balance === undefined ? undefined : balance + total
  const summary: Array<[string, number | undefined]> = [[tx('Bakiye', 'Balance'), balance], [tx('Varlık', 'Equity'), equity],
    ...(trades.length ? [[tx('Teminat', 'Margin'), margin]] as Array<[string, number | undefined]> : []),
    [tx('Serbest teminat', 'Free margin'), unavailable ? undefined : account?.available],
    ...(trades.length ? [[tx('Teminat seviyesi (%)', 'Margin level (%)'), equity !== undefined && margin ? equity / margin * 100 : undefined]] as Array<[string, number | undefined]> : [])]

  return <div className="opx" data-i18n-skip>
    <header className="opxHead">
      <strong data-tone={tone(total)}>{trades.length && !unavailable ? `${money(total)} USDT` : 'USDT'}</strong>
      {onNew && <button type="button" onClick={onNew} aria-label={tx('Yeni işlem', 'New order')}><Plus aria-hidden="true"/></button>}
    </header>
    <dl className="opxAccount">{summary.map(([label, value]) => <div key={label}><dt>{label}:</dt><dd>{money(value)}</dd></div>)}</dl>
    {status && <p className="opxNote" role="status">{status}</p>}
    {problem && <p className="opxNote" role="alert" data-tone="bad">{problem}</p>}

    {unavailable ? <p className="opxEmpty">{unavailable === 'ACCOUNT DISCONNECTED' ? tx('Hesap bağlantısı yok', 'Account disconnected') : unavailable === 'POSITIONS UNAVAILABLE' ? tx('Pozisyonlar alınamadı', 'Positions unavailable') : unavailable}</p> : <>
      {trades.length > 0 && <div className="opxBand">
        <h3>{tx('Pozisyonlar', 'Positions')}</h3>
        <button type="button" aria-label={tx('Toplu işlemler', 'Bulk operations')} aria-expanded={menu !== null} onClick={event => { const at = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : {top: Math.max(8, Math.min(at.bottom + 4, window.innerHeight - 230)), right: Math.max(8, document.documentElement.clientWidth - at.right)}) }}><MoreHorizontal aria-hidden="true"/></button>
        {menu && <><div className="opxShade" role="presentation" onClick={() => setMenu(null)}/><div className="opxMenu" role="menu" style={menu}>
          <b>{tx('Toplu işlemler', 'Bulk operations')}</b>
          {bulk.map(([kind, label]) => { const chosen = pick(kind); return (kind === 'all' || chosen.length > 0) && <button type="button" role="menuitem" key={kind} disabled={busy} onClick={() => send(`${label} (${chosen.length})`, closeJobs(chosen))}>{label}</button> })}
        </div></>}
      </div>}
      {trades.length > 0 ? <ul className="opxList">{trades.map(trade => {
        const row = trade.source, open = opened === trade.key
        return <li key={trade.key} data-open={open || undefined} data-closing={closing.has(trade.key) || undefined}>
          <button type="button" className="opxRow" aria-expanded={open} onClick={() => setOpened(open ? null : trade.key)}>
            <span className="opxName"><b>{row.symbol}</b> <i data-side={row.direction}>{side(row)} {size(trade.quantity)}</i></span>
            <span className="opxPrices">{priceText(trade.entry)} → {priceText(row.markValue)}</span>
            <strong data-tone={tone(trade.pnl)}>{money(trade.pnl)}</strong>
          </button>
          {open && <div className="opxBody">
            <dl>
              <div><dt>S/L:</dt><dd>{row.stop}</dd></div><div><dt>T/P:</dt><dd>{row.target}</dd></div>
              <div><dt>{tx('Kaldıraç', 'Leverage')}:</dt><dd>{row.leverage ? `${row.leverage}x` : '—'}</dd></div>
              <div><dt>{tx('Tasfiye', 'Liquidation')}:</dt><dd>{row.liquidation ? priceText(row.liquidation) : '—'}</dd></div>
            </dl>
            <div className="opxActions">
              <button type="button" className="close" disabled={busy || closing.has(trade.key)} aria-label={`Close ${row.symbol} position`} onClick={() => closeOne(trade)}>{tx('Kapat', 'Close')}</button>
              {row.manage && !trade.ticketId && <button type="button" disabled={busy} onClick={() => manage(row, {kind: 'half'}, tx('yarısını kapat', 'close half'))}>{tx('Yarısını kapat', 'Close half')}</button>}
              {row.manage && <button type="button" disabled={busy || !row.manage.canBreakeven} onClick={() => manage(row, {kind: 'breakeven', price: row.manage!.entry}, tx('stopu girişe çek', 'stop to entry'))}>{tx('Stopu girişe çek', 'Stop to entry')}</button>}
            </div>
            {row.manage?.hasStop && <div className="opxTrail" role="group" aria-label={tx('İz süren stop', 'Trailing stop')}>
              <span>{tx('İz süren stop', 'Trailing stop')}</span>
              {([null, 0.5, 1, 2] as const).map(pct => { const label = pct === null ? tx('Kapalı', 'Off') : tx(`%${String(pct).replace('.', ',')}`, `${pct}%`)
                return <button type="button" key={String(pct)} aria-pressed={row.manage!.trailPct === pct} disabled={busy} onClick={() => { if (row.manage!.trailPct !== pct) manage(row, {kind: 'trail', pct}, `${tx('iz süren stop', 'trailing stop')} ${label}`) }}>{label}</button> })}
            </div>}
          </div>}
        </li>
      })}</ul> : !orders.length && <p className="opxEmpty">{tx('Açık pozisyon yok.', 'No open positions.')}</p>}

      {orders.length > 0 && <>
        <div className="opxBand"><h3>{tx('Emirler', 'Orders')}</h3></div>
        <ul className="opxList">{orders.map(source => withNow(source, quotes, now)).map(line => <li key={line.key}><div className="opxRow">
          <span className="opxName"><b>{line.symbol}</b> <i data-side={line.buy ? 'LONG' : 'SHORT'}>{line.buy ? tx('al', 'buy') : tx('sat', 'sell')} {line.kind === 'other' ? '' : line.kind === 'target' ? tx('kâr al', 'take profit') : line.kind} {size(line.quantity ?? undefined)}</i></span>
          <span className="opxPrices">{formatPrice(line.price)}{line.now === null ? '' : ` → ${formatPrice(line.now)}`}</span>
          <strong className="opxWait">{tx('bekliyor', 'placed')}</strong>
        </div></li>)}</ul>
      </>}
    </>}

    {ask && <div className="opxAsk" role="presentation" onClick={() => setAsk(null)}>
      <section role="dialog" aria-modal="true" aria-label={tx('Onay', 'Confirm')} onClick={event => event.stopPropagation()}>
        <h3>{tx('Emin misin?', 'Are you sure?')}</h3>
        <p>{ask.text}. {tx('Piyasa fiyatından, gerçek para.', 'At market price, real money.')}</p>
        <div><button type="button" onClick={() => setAsk(null)}>{tx('Vazgeç', 'Cancel')}</button><button type="button" className="go" onClick={() => start(ask.jobs)}>{tx('Onayla', 'Confirm')}</button></div>
      </section>
    </div>}
  </div>
}
