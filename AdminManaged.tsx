import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {Copy, RefreshCw, Search} from 'lucide-react'
import {accountRequest} from './account-settings-api'
import {API_BASE} from './api'
import {fetchWithTimeout} from './master-trade-request'
import './admin-managed.css'

type Member = {member_no: string; name: string; accepted_at: number | null; balance_at_accept: number | null; high_ack: boolean; managed_amount: number | null; daily_profit_target: number | null; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number; fee_state?: 'paid' | 'expired' | 'unpaid'; fee_paid_until?: number | null; monthly_fee?: number | null}
type Position = {symbol: string; side: 'LONG' | 'SHORT'; amount: number; entry_price: number; mark_price: number; notional: number; unrealized_pnl: number; leverage: number | null; liquidation_price: number | null}
type Alert = {level: 'bad' | 'warn' | 'info'; text: string}
type FeePayment = {at: number | null; amount: string | null; status: string; period_start: number | null; period_end: number | null; completed_at: number | null; note: string | null}
const PAY_LABEL: Record<string, string> = {created: 'Fatura açıldı', waiting: 'Ödeme bekleniyor', confirming: 'Onaylanıyor', confirmed: 'Onaylanıyor', sending: 'İşleniyor', partially_paid: 'Eksik ödeme', finished: 'Ödendi', failed: 'Başarısız', expired: 'Süresi doldu', refunded: 'İade edildi', mismatch: 'Tutar uyuşmadı'}
const payTone = (status: string) => status === 'finished' ? 'paid' : ['failed', 'expired', 'mismatch', 'partially_paid', 'refunded'].includes(status) ? 'bad' : 'wait'
type Detail = {
  member_no: string; name: string; balance: number; available: number; unrealized_pnl: number; withdrawal_check: string; hedge_mode: boolean | null
  rules: {balance_max?: number; target_max?: number; daily_loss_max?: number; monthly_loss_max?: number; leverage_max?: number}
  terms: {managed_amount?: number | null; daily_profit_target: number | null; stop_at_target: boolean; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number}
  contract: {accepted_at: number | null; version: string | null; balance_at_accept: number | null}
  fee?: {monthly_fee: number | null; paid_until: number | null; active: boolean; required: boolean; history?: FeePayment[]}
  positions: Position[]; alerts: Alert[]; log: {at: number; by: string; action: string}[]; checked_at: number; orders_enabled: boolean; orders_live?: boolean
}
type Plan = {summary: {symbol: string; side: string; quantity: number; price: number | null; notional: number; margin: number | null; leverage: number | null}; checks: {ok: boolean; text: string}[]; blocked: boolean; mode: 'live' | 'dry_run'}
type Sent = {mode: 'live' | 'dry_run'; sent: boolean; message: string; summary: Plan['summary']; binance_order_id?: number | null}

const n = (value: number | null | undefined, digits = 2) => value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})
const sign = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${n(Math.abs(value))}`
const when = (seconds: number | null | undefined) => seconds ? new Date(seconds * 1000).toLocaleString('tr-TR', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}) : '—'
const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit', second: '2-digit'})
const tone = (value: number) => value > 0 ? 'up' : value < 0 ? 'down' : ''
const ACTIONS: Record<string, string> = {view: 'Hesap görüntülendi', order_test: 'Emir ön kontrolü (kuru deneme)', close_test: 'Kapatma ön kontrolü (kuru deneme)', order_open: 'Emir açıldı', order_close: 'Pozisyon kapatıldı', contract_copy: 'Sözleşme kaydı indirildi'}
type Archived = {n: number; version: string; accepted_at: number; withdrawn_at: number | null; managed_amount: number | null; sha256: string}
const nonce = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)

function Meter({label, value, max, text, calm}: {label: string; value: number; max: number; text: string; calm?: boolean}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0
  const level = calm ? '' : pct >= 100 ? 'bad' : pct >= 70 ? 'warn' : ''
  return <div className={`amMeter ${level}`}>
    <div className="amMeterTop"><span>{label}</span><b>{text}</b></div>
    <div className="amBar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><i style={{width: `${pct}%`}}/></div>
  </div>
}

export default function AdminManaged() {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [closed, setClosed] = useState('')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [copied, setCopied] = useState(false)
  const detailRef = useRef<HTMLElement | null>(null)
  const [ticket, setTicket] = useState({symbol: 'BTCUSDT', side: 'BUY', margin: '', leverage: 1})
  const [plan, setPlan] = useState<Plan | null>(null); const [sent, setSent] = useState<Sent | null>(null)
  const [tradeBusy, setTradeBusy] = useState(false); const [tradeError, setTradeError] = useState('')
  const [confirmClose, setConfirmClose] = useState<string | null>(null)
  const [feeFilter, setFeeFilter] = useState<'all' | 'paid' | 'unpaid' | 'expired'>('all')
  const [confirmAll, setConfirmAll] = useState(false); const [bulk, setBulk] = useState<{mode: 'live' | 'dry_run'; sent: boolean; results: {symbol: string; ok: boolean; error?: string}[]} | null>(null)
  const ticketNonce = useRef(nonce())
  const [archive, setArchive] = useState<Archived[] | null>(null); const [archiveError, setArchiveError] = useState('')
  const downloadContract = async (number: string, item: Archived) => {
    setArchiveError('')
    try {
      const response = await fetchWithTimeout(`${API_BASE}/v22/managed/admin/members/${number}/contracts/${item.n}/copy`, {credentials: 'same-origin', headers: {'X-Requested-With': 'XMLHttpRequest'}}, 30000)
      if (!response.ok) throw new Error('İndirilemedi.')
      const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a')
      link.href = url; link.download = `${number}-sozlesme-${item.n}.html`; document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (reason) { setArchiveError(reason instanceof Error ? reason.message : 'İndirilemedi.') }
  }

  const loadMembers = useCallback(() => {
    accountRequest<{members: Member[]}>('/managed/admin/members').then(body => { setMembers(body.members); setClosed('') })
      .catch(reason => { setMembers([]); setClosed(reason instanceof Error ? reason.message : 'Ekip paneli okunamadı.') })
  }, [])
  useEffect(() => { loadMembers() }, [loadMembers])

  const select = useCallback(async (number: string, force = false) => {
    if (busy || (!force && open === number)) return
    setBusy(true); setError(''); setOpen(number); if (open !== number) { setDetail(null); setArchive(null); setPlan(null); setSent(null); setTradeError(''); setConfirmClose(null); setConfirmAll(false); setBulk(null) }
    try {
      setDetail(await accountRequest<Detail>(`/managed/admin/members/${number}`))
      accountRequest<{contracts: Archived[]}>(`/managed/admin/members/${number}/contracts`).then(body => setArchive(body.contracts)).catch(() => setArchive([]))
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Üye hesabı okunamadı.') }
    finally { setBusy(false) }
    if (window.matchMedia('(max-width: 900px)').matches) window.setTimeout(() => detailRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'}), 60)
  }, [busy, open])

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase()
    return (members ?? []).filter(item => (feeFilter === 'all' || item.fee_state === feeFilter) && (!text || item.member_no.toLowerCase().includes(text) || item.name.toLowerCase().includes(text)))
  }, [members, query, feeFilter])
  const feeCounts = useMemo(() => {
    const list = members ?? []
    return {all: list.length, paid: list.filter(item => item.fee_state === 'paid').length, unpaid: list.filter(item => item.fee_state === 'unpaid').length, expired: list.filter(item => item.fee_state === 'expired').length}
  }, [members])
  const totals = useMemo(() => {
    const list = members ?? []
    return {count: list.length, amount: list.reduce((sum, item) => sum + (item.managed_amount ?? 0), 0), target: list.reduce((sum, item) => sum + (item.daily_profit_target ?? 0), 0), loss: list.reduce((sum, item) => sum + (item.daily_loss_limit ?? 0), 0)}
  }, [members])
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500) } catch { /* pano kapalı */ } }
  const ticketBody = () => ({symbol: ticket.symbol.trim().toUpperCase(), side: ticket.side, margin_usdt: Number(ticket.margin.replace(',', '.')), leverage: ticket.leverage})
  const ticketReady = /^[A-Z0-9]{2,20}USDT$/.test(ticket.symbol.trim().toUpperCase()) && Number(ticket.margin.replace(',', '.')) > 0
  const post = async <T,>(path: string, body: unknown): Promise<T> => accountRequest<T>(path, {method: 'POST', body: JSON.stringify(body), headers: {'Content-Type': 'application/json'}})
  const check = async () => {
    if (!open || tradeBusy) return
    setTradeBusy(true); setTradeError(''); setSent(null); setPlan(null)
    try { setPlan(await post<Plan>(`/managed/admin/members/${open}/orders/preview`, ticketBody())) }
    catch (reason) { setTradeError(reason instanceof Error ? reason.message : 'Kontrol yapılamadı.') }
    finally { setTradeBusy(false) }
  }
  const submit = async () => {
    if (!open || tradeBusy || !plan || plan.blocked) return
    setTradeBusy(true); setTradeError('')
    try { setSent(await post<Sent>(`/managed/admin/members/${open}/orders`, {...ticketBody(), nonce: ticketNonce.current})); setPlan(null); ticketNonce.current = nonce(); void select(open, true) }
    catch (reason) { setTradeError(reason instanceof Error ? reason.message : 'Emir gönderilemedi.') }
    finally { setTradeBusy(false) }
  }
  const closeIt = async (symbol: string) => {
    if (!open || tradeBusy) return
    setTradeBusy(true); setTradeError(''); setSent(null)
    try { setSent(await post<Sent>(`/managed/admin/members/${open}/close`, {symbol, nonce: nonce()})); setConfirmClose(null); void select(open, true) }
    catch (reason) { setTradeError(reason instanceof Error ? reason.message : 'Kapatılamadı.') }
    finally { setTradeBusy(false) }
  }
  const closeAll = async () => {
    if (!open || tradeBusy) return
    setTradeBusy(true); setTradeError(''); setSent(null); setBulk(null)
    try { setBulk(await post<NonNullable<typeof bulk>>(`/managed/admin/members/${open}/close-all`, {nonce: nonce()})); setConfirmAll(false); void select(open, true) }
    catch (reason) { setTradeError(reason instanceof Error ? reason.message : 'Pozisyonlar kapatılamadı.') }
    finally { setTradeBusy(false) }
  }
  const current = members?.find(item => item.member_no === open)
  const lossUsed = detail && detail.unrealized_pnl < 0 ? Math.abs(detail.unrealized_pnl) : 0

  return <div className="am">
    <dl className="amSummary" aria-label="Özet">
      <div><dt>Hazır üye</dt><dd>{members === null ? '…' : totals.count}</dd></div>
      <div><dt>Emanet toplamı</dt><dd>{n(totals.amount)}<u>USDT</u></dd></div>
      <div><dt>Günlük hedef toplamı</dt><dd>{n(totals.target)}<u>USDT</u></dd></div>
      <div><dt>Kayıp limiti toplamı</dt><dd>{n(totals.loss)}<u>USDT</u></dd></div>
      <div className="amWide"><dt>Ücreti ödenen</dt><dd>{members === null ? '…' : `${feeCounts.paid} / ${feeCounts.all}`}</dd></div>
    </dl>
    <p className="amNote">Her görüntüleme ve her işlem üyenin erişim kaydına yazılır; her seferinde para çekme izninin kapalı olduğu yeniden doğrulanır. Ücret kayıtları normal üyelik ödemelerinden ayrıdır.</p>

    {closed && <div className="amClosed" role="status"><b>Ekip paneli şu an kapalı</b><span>{closed}</span></div>}

    {!closed && <div className="amLayout">
      <aside className="amMembers" aria-label="Hazır üyeler">
        <div className="amFilter" role="group" aria-label="Ücret durumu">{([['all', 'Tümü'], ['paid', 'Ödendi'], ['unpaid', 'Ödenmedi'], ['expired', 'Dolan']] as const).map(([key, label]) => <button key={key} type="button" className={feeFilter === key ? 'on' : ''} aria-pressed={feeFilter === key} onClick={() => setFeeFilter(key)}>{label} <i>{feeCounts[key]}</i></button>)}</div>
        <label className="amSearch"><Search aria-hidden="true"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Numara veya ad ara" aria-label="Üye ara"/></label>
        {members === null && <p className="amMuted pad">Üyeler yükleniyor…</p>}
        {members !== null && members.length === 0 && <div className="amVoid"><b>Henüz hazır üye yok</b><span>Bir üyenin burada görünmesi için şartlarını kaydedip Binance anahtarını bağlaması ve sözleşmeyi onaylaması gerekir.</span></div>}
        {members !== null && members.length > 0 && shown.length === 0 && <p className="amMuted pad">Bu filtreye ve aramaya uyan üye yok.</p>}
        <ul>{shown.map(member => <li key={member.member_no}>
          <button type="button" className={open === member.member_no ? 'on' : ''} aria-pressed={open === member.member_no} onClick={() => void select(member.member_no)}>
            <span className="amNo">{member.member_no}</span>
            <span className="amName">{member.name || 'İsimsiz üye'}</span>
            <span className="amAmt">{n(member.managed_amount, 0)}<u>USDT</u></span>
            <span className={`amFee ${member.fee_state ?? ''}`}>{member.fee_state === 'paid' ? 'Ücret ödendi' : member.fee_state === 'expired' ? 'Süresi doldu' : 'Ücret ödenmedi'}</span>
            <span className="amSub">hedef {n(member.daily_profit_target, 0)} · limit {n(member.daily_loss_limit, 0)} · {member.max_leverage}x</span>
          </button>
        </li>)}</ul>
      </aside>

      <section className="amDetail" ref={detailRef} aria-live="polite">
        {!open && <div className="amVoid tall"><b>Bir üye seç</b><span>Soldaki listeden üyeyi seç; bakiyesi, açık pozisyonları ve sınır kullanımı burada görünür.</span></div>}
        {open && <>
          <header className="amHead">
            <div><h3>{open}</h3><span>{detail?.name || current?.name || 'İsimsiz üye'}</span></div>
            <div className="amTools">
              <button type="button" onClick={() => void copy(open)}><Copy aria-hidden="true"/>{copied ? 'Kopyalandı' : 'Kopyala'}</button>
              <button type="button" onClick={() => void select(open, true)} disabled={busy}><RefreshCw className={busy ? 'spin' : ''} aria-hidden="true"/>Yenile</button>
            </div>
          </header>
          {busy && !detail && <p className="amMuted pad">Hesap okunuyor…</p>}
          {error && <p className="amError" role="alert">{error}</p>}
          {detail && <>
            <p className="amState"><span className="ok">Sözleşme onaylı</span><span className={detail.withdrawal_check === 'VERIFIED' ? 'ok' : 'bad'}>{detail.withdrawal_check === 'VERIFIED' ? 'Para çekme izni kapalı' : 'Para çekme izni doğrulanamadı'}</span><span>Son okuma {clock(detail.checked_at)}</span></p>

            {detail.alerts.length > 0 && <ul className="amAlerts">{detail.alerts.map((alert, index) => <li key={index} className={alert.level}>{alert.text}</li>)}</ul>}

            <dl className="amFigures">
              <div><dt>Bakiye</dt><dd>{n(detail.balance)}<u>USDT</u></dd></div>
              <div><dt>Kullanılabilir</dt><dd>{n(detail.available)}<u>USDT</u></dd></div>
              <div><dt>Açık kâr/zarar</dt><dd className={tone(detail.unrealized_pnl)}>{sign(detail.unrealized_pnl)}<u>USDT</u></dd></div>
              <div><dt>Açık pozisyon</dt><dd>{detail.positions.length}</dd></div>
            </dl>

            <section className="amSection" aria-label="Sınır kullanımı">
              <h4>Sınır kullanımı</h4>
              <Meter label="Günlük hedef / izin verilen tavan" value={detail.terms.daily_profit_target ?? 0} max={detail.rules.target_max ?? 0} text={`${n(detail.terms.daily_profit_target)} / ${n(detail.rules.target_max)} USDT`}/>
              <Meter label="Açık zarar / günlük kayıp limiti" value={lossUsed} max={detail.terms.daily_loss_limit ?? 0} text={`${n(lossUsed)} / ${n(detail.terms.daily_loss_limit)} USDT`}/>
              <Meter calm label="Üyenin kaldıraç sınırı / tutar tavanı" value={detail.terms.max_leverage} max={detail.rules.leverage_max ?? 20} text={`${detail.terms.max_leverage}x / ${detail.rules.leverage_max ?? '—'}x`}/>
            </section>

            <section className="amSection" aria-label="Açık pozisyonlar">
              <div className="amSectionHead"><h4>Açık pozisyonlar</h4>{detail.orders_enabled && detail.positions.length > 0 && (confirmAll
                ? <span className="amInline"><button type="button" className="amDanger" disabled={tradeBusy} onClick={() => void closeAll()}>{detail.orders_live ? `Evet, ${detail.positions.length} pozisyonu kapat` : 'Evet, dene'}</button><button type="button" className="amGhost" disabled={tradeBusy} onClick={() => setConfirmAll(false)}>Vazgeç</button></span>
                : <button type="button" className="amGhost" disabled={tradeBusy} onClick={() => { setConfirmAll(true); setSent(null); setBulk(null); setTradeError('') }}>Hepsini kapat</button>)}</div>
              {bulk && <p className={`amSent ${bulk.sent ? 'live' : ''}`} role="status">{bulk.sent ? 'Gönderildi.' : 'Kuru deneme: emir gönderilmedi.'} {bulk.results.filter(item => item.ok).length}/{bulk.results.length} pozisyon {bulk.sent ? 'kapatıldı' : 'kontrolden geçti'}{bulk.results.some(item => !item.ok) ? `. Başarısız: ${bulk.results.filter(item => !item.ok).map(item => `${item.symbol}${item.error ? ` (${item.error})` : ''}`).join(', ')}` : ''}.</p>}
              {detail.positions.length === 0 ? <p className="amMuted">Bu üyenin hesabında açık pozisyon yok.</p> :
                <table className="amTable"><thead><tr><th>Sembol</th><th>Yön</th><th>Miktar</th><th>Giriş</th><th>Güncel</th><th>Büyüklük</th><th>Kaldıraç</th><th>Tasfiye</th><th>K/Z</th>{detail.orders_enabled && <th><span className="amSr">İşlem</span></th>}</tr></thead>
                  <tbody>{detail.positions.map(position => {
                    const over = !!position.leverage && position.leverage > detail.terms.max_leverage
                    return <tr key={position.symbol}>
                      <td data-l="Sembol"><span><b>{position.symbol.replace('USDT', '')}</b><small>/USDT</small></span></td>
                      <td data-l="Yön" className={position.side === 'LONG' ? 'up' : 'down'}>{position.side === 'LONG' ? 'Long' : 'Short'}</td>
                      <td data-l="Miktar">{n(position.amount, 4)}</td>
                      <td data-l="Giriş">{n(position.entry_price)}</td>
                      <td data-l="Güncel">{n(position.mark_price)}</td>
                      <td data-l="Büyüklük">{n(position.notional)}</td>
                      <td data-l="Kaldıraç" className={over ? 'down' : ''} title={over ? 'Üyenin kaldıraç sınırını aşıyor' : undefined}>{position.leverage ? `${position.leverage}x` : '—'}</td>
                      <td data-l="Tasfiye">{position.liquidation_price ? n(position.liquidation_price) : '—'}</td>
                      <td data-l="K/Z" className={tone(position.unrealized_pnl)}>{sign(position.unrealized_pnl)}</td>
                      {detail.orders_enabled && <td className="amAct">{confirmClose === position.symbol
                        ? <span className="amInline"><button type="button" className="amDanger" disabled={tradeBusy} onClick={() => void closeIt(position.symbol)}>{detail.orders_live ? 'Evet, kapat' : 'Evet, dene'}</button><button type="button" className="amGhost" disabled={tradeBusy} onClick={() => setConfirmClose(null)}>Vazgeç</button></span>
                        : <button type="button" className="amGhost" disabled={tradeBusy} onClick={() => { setConfirmClose(position.symbol); setSent(null); setTradeError('') }}>Kapat</button>}</td>}
                    </tr>
                  })}</tbody></table>}
            </section>

            {detail.orders_enabled && <section className="amSection amTicket" aria-label="Emir aç">
              <h4>Emir aç <em className={detail.orders_live ? 'live' : 'dry'}>{detail.orders_live ? 'Canlı' : 'Kuru deneme'}</em></h4>
              <p className="amMuted small">{detail.orders_live ? 'Emir üyenin gerçek hesabında açılır. Önce kontrol et; kurallara uymayan işlem sunucuda reddedilir.' : 'Kuru deneme: Binance ön kontrolü yapılır ama emir gönderilmez.'} Yalnız piyasa emri. Üyenin kaldıraç sınırı {detail.terms.max_leverage}x.</p>
              <div className="amForm">
                <label><span>Sembol</span><input value={ticket.symbol} onChange={event => { setTicket({...ticket, symbol: event.target.value.toUpperCase()}); setPlan(null) }} autoCapitalize="characters" spellCheck={false} aria-label="Sembol"/></label>
                <div className="amSeg" role="group" aria-label="Yön"><button type="button" aria-pressed={ticket.side === 'BUY'} className="buy" onClick={() => { setTicket({...ticket, side: 'BUY'}); setPlan(null) }}>Long</button><button type="button" aria-pressed={ticket.side === 'SELL'} className="sell" onClick={() => { setTicket({...ticket, side: 'SELL'}); setPlan(null) }}>Short</button></div>
                <label><span>Teminat (USDT)</span><input inputMode="decimal" value={ticket.margin} onChange={event => { setTicket({...ticket, margin: event.target.value}); setPlan(null) }} placeholder="örn. 50" aria-label="Teminat"/></label>
                <label><span>Kaldıraç</span><select value={ticket.leverage} onChange={event => { setTicket({...ticket, leverage: Number(event.target.value)}); setPlan(null) }} aria-label="Kaldıraç">{Array.from({length: Math.max(1, detail.terms.max_leverage)}, (_, i) => i + 1).map(v => <option key={v} value={v}>{v}x</option>)}</select></label>
                <button type="button" className="amPrimary" disabled={!ticketReady || tradeBusy} onClick={() => void check()}>{tradeBusy && !plan ? 'Kontrol ediliyor…' : 'Kontrol et'}</button>
              </div>
              {tradeError && <p className="amError flat" role="alert">{tradeError}</p>}
              {plan && <div className="amPlan">
                <p className="amPlanHead">{plan.summary.symbol} · {plan.summary.side === 'BUY' ? 'Long' : 'Short'} · {plan.summary.quantity} adet · yaklaşık {n(plan.summary.notional)} USDT · teminat {n(plan.summary.margin)} USDT · {plan.summary.leverage}x</p>
                <ul>{plan.checks.map((item, index) => <li key={index} className={item.ok ? 'ok' : 'no'}>{item.text}</li>)}</ul>
                <div className="amPlanAct"><button type="button" className="amPrimary" disabled={plan.blocked || tradeBusy} onClick={() => void submit()}>{tradeBusy ? 'Gönderiliyor…' : plan.mode === 'live' ? 'Emri gönder' : 'Kuru denemeyi çalıştır'}</button>{plan.blocked && <span className="amMuted small">Kurallara uymayan işlem gönderilemez.</span>}</div>
              </div>}
            </section>}
            {sent && <p className={`amSent ${sent.sent ? 'live' : ''}`} role="status">{sent.message} {sent.summary.symbol} · {sent.summary.side === 'BUY' ? 'Al' : 'Sat'} · {sent.summary.quantity} adet{sent.binance_order_id ? ` · emir no ${sent.binance_order_id}` : ''}</p>}
            <div className="amCols">
              <section className="amSection" aria-label="Sözleşme ve şartlar">
                <h4>Sözleşme ve şartlar</h4>
                <dl className="amFacts">
                  <div><dt>Onay tarihi</dt><dd>{when(detail.contract.accepted_at)}</dd></div>
                  <div><dt>Sözleşme sürümü</dt><dd>{detail.contract.version ?? '—'}</dd></div>
                  <div><dt>Onaydaki bakiye</dt><dd>{n(detail.contract.balance_at_accept)} USDT</dd></div>
                  <div><dt>Emanet edilen tutar</dt><dd>{n(detail.terms.managed_amount)} USDT</dd></div>
                  <div><dt>Hesapta izin verilen en çok</dt><dd>{detail.rules.balance_max ? `${n(detail.rules.balance_max)} USDT` : '—'}</dd></div>
                  <div><dt>Günlük hedef</dt><dd>{n(detail.terms.daily_profit_target)} USDT</dd></div>
                  <div><dt>Hedefe ulaşınca dur</dt><dd>{detail.terms.stop_at_target ? 'Evet' : 'Hayır'}</dd></div>
                  <div><dt>Günlük kayıp limiti</dt><dd>{n(detail.terms.daily_loss_limit)} USDT</dd></div>
                  <div><dt>Aylık kayıp limiti</dt><dd>{n(detail.terms.monthly_loss_limit)} USDT</dd></div>
                  <div><dt>En yüksek kaldıraç</dt><dd>{detail.terms.max_leverage}x</dd></div>
                  {detail.fee && <div><dt>Aylık ücret</dt><dd>{n(detail.fee.monthly_fee)} USDT · {detail.fee.active ? `ödendi (${when(detail.fee.paid_until)} sonuna kadar)` : 'ödenmedi'}</dd></div>}
                </dl>
                <h4 className="amSubHead">Ücret geçmişi</h4>
                {(detail.fee?.history ?? []).length === 0 ? <p className="amMuted">Henüz ücret ödemesi yok.</p> : <ul className="amArchive amPays">{(detail.fee?.history ?? []).map((item, index) => <li key={`${item.at}-${index}`}>
                  <span><b>{n(Number(item.amount))} USDT</b><small>{when(item.completed_at ?? item.at)}{item.status === 'finished' && item.period_end ? ` · ${when(item.period_end)} tarihine kadar` : ''}{item.note && item.note !== PAY_LABEL[item.status] ? ` · ${item.note}` : ''}</small></span>
                  <em className={`amPay ${payTone(item.status)}`}>{PAY_LABEL[item.status] ?? item.status}</em></li>)}</ul>}
                <h4 className="amSubHead">Onaylanan sözleşmeler</h4>
                {archive === null && <p className="amMuted">Yükleniyor…</p>}
                {archive !== null && archive.length === 0 && <p className="amMuted">Arşivde kayıt yok. Bu üyenin onayı arşiv açılmadan önce verilmiş olabilir.</p>}
                {archive !== null && archive.length > 0 && <ul className="amArchive">{archive.map(item => <li key={item.n}>
                  <span><b>Sürüm {item.version}</b><small>{when(item.accepted_at)} · {n(item.managed_amount)} USDT · {item.withdrawn_at ? `Geri çekildi ${when(item.withdrawn_at)}` : 'Geçerli'}</small></span>
                  <button type="button" onClick={() => void downloadContract(detail.member_no, item)}>İndir</button></li>)}</ul>}
                {archiveError && <p className="amError" role="status">{archiveError}</p>}
              </section>
              <section className="amSection" aria-label="Erişim kaydı">
                <h4>Erişim kaydı</h4>
                {detail.log.length === 0 ? <p className="amMuted">Henüz erişim yok.</p> : <ol className="amLog">{detail.log.map((entry, index) => <li key={`${entry.at}-${index}`}><span><b>{ACTIONS[entry.action] ?? entry.action}</b><small>{entry.by}</small></span><time>{when(entry.at)}</time></li>)}</ol>}
                <p className="amMuted small">Üye bu kaydı kendi ekranında görür.</p>
              </section>
            </div>
          </>}
        </>}
      </section>
    </div>}
  </div>
}
