import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {Briefcase, CheckCircle2, Copy, RefreshCw, Search, ShieldCheck, TriangleAlert, Info, Lock} from 'lucide-react'
import {accountRequest} from './account-settings-api'
import './admin-managed.css'

type Member = {member_no: string; name: string; accepted_at: number | null; balance_at_accept: number | null; high_ack: boolean; daily_profit_target: number | null; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number}
type Position = {symbol: string; side: 'LONG' | 'SHORT'; amount: number; entry_price: number; mark_price: number; notional: number; unrealized_pnl: number; leverage: number | null; liquidation_price: number | null}
type Alert = {level: 'bad' | 'warn' | 'info'; text: string}
type Detail = {
  member_no: string; name: string; balance: number; available: number; unrealized_pnl: number; withdrawal_check: string; hedge_mode: boolean | null
  rules: {balance_max?: number; target_ok_max?: number; target_max?: number; daily_loss_max?: number; monthly_loss_max?: number; leverage_max?: number}
  terms: {managed_amount?: number | null; daily_profit_target: number | null; stop_at_target: boolean; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number}
  contract: {accepted_at: number | null; version: string | null; balance_at_accept: number | null}
  positions: Position[]; alerts: Alert[]; log: {at: number; by: string; action: string}[]; checked_at: number; orders_enabled: boolean
}

const n = (value: number | null | undefined, digits = 2) => value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})
const sign = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${n(Math.abs(value))}`
const when = (seconds: number | null | undefined) => seconds ? new Date(seconds * 1000).toLocaleString('tr-TR', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}) : '—'
const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit', second: '2-digit'})
const initials = (member: Member) => (member.name.trim()[0] || member.member_no.slice(3, 4)).toUpperCase()
const tone = (value: number) => value > 0 ? 'win' : value < 0 ? 'loss' : ''
const ACTIONS: Record<string, string> = {view: 'Hesap görüntülendi'}

function Gauge({label, value, max, text, calm}: {label: string; value: number; max: number; text: string; calm?: boolean}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0
  return <div className={`amgGauge ${calm ? '' : pct >= 100 ? 'bad' : pct >= 70 ? 'warn' : ''}`}>
    <div><span>{label}</span><b>{text}</b></div>
    <i role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><u style={{width: `${pct}%`}}/></i>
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

  const loadMembers = useCallback(() => {
    accountRequest<{members: Member[]}>('/managed/admin/members').then(body => { setMembers(body.members); setClosed('') })
      .catch(reason => { setMembers([]); setClosed(reason instanceof Error ? reason.message : 'Ekip paneli okunamadı.') })
  }, [])
  useEffect(() => { loadMembers() }, [loadMembers])

  const select = useCallback(async (number: string, force = false) => {
    if (busy) return
    if (!force && open === number) return
    setBusy(true); setError(''); setOpen(number); if (open !== number) setDetail(null)
    try { setDetail(await accountRequest<Detail>(`/managed/admin/members/${number}`)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Üye hesabı okunamadı.') }
    finally { setBusy(false) }
    if (window.matchMedia('(max-width: 900px)').matches) window.setTimeout(() => detailRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'}), 60)
  }, [busy, open])

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase()
    return (members ?? []).filter(item => !text || item.member_no.toLowerCase().includes(text) || item.name.toLowerCase().includes(text))
  }, [members, query])
  const totals = useMemo(() => {
    const list = members ?? []
    return {count: list.length, target: list.reduce((sum, item) => sum + (item.daily_profit_target ?? 0), 0), loss: list.reduce((sum, item) => sum + (item.daily_loss_limit ?? 0), 0), high: list.filter(item => item.high_ack).length}
  }, [members])
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500) } catch { /* pano kapalı */ } }
  const current = members?.find(item => item.member_no === open)

  return <div className="amg">
    <div className="amgKpis">
      <article><span>Hazır üye</span><b>{members === null ? '…' : totals.count}</b><small>Sözleşmesi onaylı, anahtarı bağlı</small></article>
      <article><span>Toplam günlük hedef</span><b>{n(totals.target)}<em>USDT</em></b><small>Üyelerin kendi seçtiği hedeflerin toplamı</small></article>
      <article><span>Toplam günlük kayıp limiti</span><b>{n(totals.loss)}<em>USDT</em></b><small>Üyelerin kabul ettiği en çok kayıp</small></article>
      <article className={totals.high ? 'warn' : ''}><span>Yüksek hedef onayı</span><b>{totals.high}</b><small>Yüksek bölgede hedefi ayrıca onaylayan üye</small></article>
    </div>

    <div className="amgNotice"><Lock aria-hidden="true"/><p><b>Salt okunur mod.</b> Üye hesapları yalnız görüntülenir; bu sürümde emir açma ve kapama yoktur. Her görüntüleme üyenin “Ekip erişim kaydı”na yazılır ve her erişimde para çekme izninin kapalı olduğu yeniden doğrulanır.</p></div>

    {closed && <div className="amgClosed"><TriangleAlert aria-hidden="true"/><div><b>Ekip paneli şu an kapalı</b><p>{closed}</p></div></div>}

    {!closed && <div className="amgGrid">
      <aside className="amgList" aria-label="Hazır üyeler">
        <label className="amgSearch"><Search aria-hidden="true"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Üye numarası veya ad ara" aria-label="Üye ara"/></label>
        {members === null && <p className="amgEmpty">Üyeler yükleniyor…</p>}
        {members !== null && members.length === 0 && <div className="amgEmptyBox"><Briefcase aria-hidden="true"/><b>Henüz hazır üye yok</b><span>Bir üyenin görünmesi için şartlarını kaydedip Binance anahtarını bağlaması ve sözleşmeyi onaylaması gerekir.</span></div>}
        {members !== null && members.length > 0 && shown.length === 0 && <p className="amgEmpty">Aramana uyan üye yok.</p>}
        <ul>{shown.map(member => <li key={member.member_no}>
          <button type="button" className={open === member.member_no ? 'on' : ''} aria-pressed={open === member.member_no} onClick={() => void select(member.member_no)}>
            <i aria-hidden="true">{initials(member)}</i>
            <span className="amgWho"><b>{member.member_no}</b><small>{member.name || 'İsimsiz üye'}</small></span>
            <span className="amgChips"><em>Hedef {n(member.daily_profit_target, 0)}</em><em>Limit {n(member.daily_loss_limit, 0)}</em><em>{member.max_leverage}x</em></span>
          </button>
        </li>)}</ul>
      </aside>

      <section className="amgDetail" ref={detailRef} aria-live="polite">
        {!open && <div className="amgPlaceholder"><ShieldCheck aria-hidden="true"/><b>Bir üye seç</b><span>Soldaki listeden üyeyi seç; bakiyesi, açık pozisyonları ve sınır kullanımı burada görünür.</span></div>}
        {open && <>
          <header className="amgHead">
            <div className="amgTitle"><i aria-hidden="true">{current ? initials(current) : '·'}</i><div><h3>{open}</h3><span>{detail?.name || current?.name || 'İsimsiz üye'}</span></div></div>
            <div className="amgTools">
              <button type="button" onClick={() => void copy(open)} aria-label="Üye numarasını kopyala"><Copy aria-hidden="true"/>{copied ? 'Kopyalandı' : 'Kopyala'}</button>
              <button type="button" onClick={() => void select(open, true)} disabled={busy} aria-label="Yenile"><RefreshCw className={busy ? 'spin' : ''} aria-hidden="true"/>Yenile</button>
            </div>
          </header>
          {busy && !detail && <div className="amgSkeleton" aria-hidden="true"><i/><i/><i/><i/></div>}
          {error && <p className="amgError" role="alert">{error}</p>}
          {detail && <>
            <div className="amgBadges">
              <span className="ok"><CheckCircle2 aria-hidden="true"/>Sözleşme onaylı</span>
              <span className={detail.withdrawal_check === 'VERIFIED' ? 'ok' : 'bad'}><ShieldCheck aria-hidden="true"/>{detail.withdrawal_check === 'VERIFIED' ? 'Para çekme izni kapalı' : 'Para çekme izni doğrulanamadı'}</span>
              <span><Info aria-hidden="true"/>Son okuma {clock(detail.checked_at)}</span>
            </div>

            {detail.alerts.length > 0 && <ul className="amgAlerts">{detail.alerts.map((alert, index) => <li key={index} className={alert.level}>{alert.level === 'info' ? <Info aria-hidden="true"/> : <TriangleAlert aria-hidden="true"/>}<span>{alert.text}</span></li>)}</ul>}

            <div className="amgTiles">
              <div><span>Bakiye</span><b>{n(detail.balance)}<em>USDT</em></b></div>
              <div><span>Kullanılabilir</span><b>{n(detail.available)}<em>USDT</em></b></div>
              <div><span>Açık kâr/zarar</span><b className={tone(detail.unrealized_pnl)}>{sign(detail.unrealized_pnl)}<em>USDT</em></b></div>
              <div><span>Açık pozisyon</span><b>{detail.positions.length}</b></div>
            </div>

            <section className="amgBlock" aria-label="Sınır kullanımı">
              <h4>Sınır kullanımı</h4>
              <div className="amgGauges">
                <Gauge label="Günlük hedef / izin verilen tavan" value={detail.terms.daily_profit_target ?? 0} max={detail.rules.target_max ?? 0} text={`${n(detail.terms.daily_profit_target)} / ${n(detail.rules.target_max)} USDT`}/>
                <Gauge label="Açık zarar / günlük kayıp limiti" value={detail.unrealized_pnl < 0 ? Math.abs(detail.unrealized_pnl) : 0} max={detail.terms.daily_loss_limit ?? 0} text={`${n(detail.unrealized_pnl < 0 ? Math.abs(detail.unrealized_pnl) : 0)} / ${n(detail.terms.daily_loss_limit)} USDT`}/>
                <Gauge calm label="Üyenin kaldıraç sınırı / tutar tavanı" value={detail.terms.max_leverage} max={detail.rules.leverage_max ?? 20} text={`${detail.terms.max_leverage}x / ${detail.rules.leverage_max ?? '—'}x`}/>
              </div>
            </section>

            <section className="amgBlock" aria-label="Açık pozisyonlar">
              <h4>Açık pozisyonlar</h4>
              {detail.positions.length === 0 ? <p className="amgEmpty">Bu üyenin hesabında açık pozisyon yok.</p> :
                <ul className="amgPositions">{detail.positions.map(position => {
                  const over = !!position.leverage && position.leverage > detail.terms.max_leverage
                  return <li key={position.symbol} className={over ? 'over' : ''}>
                    <div className="amgPosHead"><b>{position.symbol.replace('USDT', '')}<small>/USDT</small></b><span className={position.side === 'LONG' ? 'long' : 'short'}>{position.side}</span><em className={tone(position.unrealized_pnl)}>{sign(position.unrealized_pnl)}</em></div>
                    <dl>
                      <div><dt>Miktar</dt><dd>{n(position.amount, 4)}</dd></div>
                      <div><dt>Giriş</dt><dd>{n(position.entry_price)}</dd></div>
                      <div><dt>Güncel</dt><dd>{n(position.mark_price)}</dd></div>
                      <div><dt>Büyüklük</dt><dd>{n(position.notional)}</dd></div>
                      <div><dt>Kaldıraç</dt><dd className={over ? 'loss' : ''}>{position.leverage ? `${position.leverage}x` : '—'}</dd></div>
                      <div><dt>Tasfiye</dt><dd>{position.liquidation_price ? n(position.liquidation_price) : '—'}</dd></div>
                    </dl>
                  </li>
                })}</ul>}
            </section>

            <div className="amgTwo">
              <section className="amgBlock" aria-label="Sözleşme ve şartlar">
                <h4>Sözleşme ve şartlar</h4>
                <dl className="amgFacts">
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
                </dl>
              </section>
              <section className="amgBlock" aria-label="Erişim kaydı">
                <h4>Erişim kaydı</h4>
                {detail.log.length === 0 ? <p className="amgEmpty">Henüz erişim yok.</p> : <ol className="amgLog">{detail.log.map((entry, index) => <li key={`${entry.at}-${index}`}><i aria-hidden="true"/><span><b>{ACTIONS[entry.action] ?? entry.action}</b><small>{entry.by}</small></span><time>{when(entry.at)}</time></li>)}</ol>}
                <p className="amgFoot">Üye bu kaydı kendi ekranında görür.</p>
              </section>
            </div>
          </>}
        </>}
      </section>
    </div>}
  </div>
}
