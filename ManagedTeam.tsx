import {useEffect, useState} from 'react'
import {accountRequest} from './account-settings-api'

type Member = {member_no: string; name: string; accepted_at: number | null; daily_profit_target: number | null; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number}
type Position = {symbol: string; amount: number; entry_price: number; unrealized_pnl: number; leverage: string | number | null}
type Detail = {member_no: string; name: string; balance: number; available: number; unrealized_pnl: number; withdrawal_check: string; positions: Position[]; orders_enabled: boolean; rules: {target_max?: number; leverage_max?: number}}

const num = (value: number | null | undefined, digits = 2) => value === null || value === undefined ? '—' : value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})

/** Yalnız OWNER için ekip paneli. Sunucu yetki vermezse (403) hiçbir şey çizmez. */
export default function ManagedTeam({active}: {active: boolean}) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')

  useEffect(() => {
    if (!active) return
    accountRequest<{members: Member[]}>('/managed/admin/members').then(body => setMembers(body.members)).catch(() => setMembers(null))
  }, [active])

  const show = async (number: string) => {
    if (busy) return
    if (open === number) { setOpen(null); setDetail(null); return }
    setBusy(true); setError(''); setOpen(number); setDetail(null)
    try { setDetail(await accountRequest<Detail>(`/managed/admin/members/${number}`)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Üye hesabı okunamadı.') }
    finally { setBusy(false) }
  }

  if (members === null) return null
  return <section className="mgCard mgTeam" aria-labelledby="mg-team">
    <h3 id="mg-team">Ekip paneli</h3>
    <p className="mgHint">Yalnız sözleşmeyi onaylamış üyeler görünür. Hesap salt okunur açılır; her erişim üyenin kaydına yazılır. Emir açma henüz kapalı.</p>
    {members.length === 0 && <p className="mgEmpty">Henüz hazır üye yok.</p>}
    <ul className="mgMembers">{members.map(member => <li key={member.member_no}>
      <button type="button" aria-expanded={open === member.member_no} onClick={() => void show(member.member_no)}>
        <span><b>{member.member_no}</b><small>{member.name || 'Üye'}</small></span>
        <em>{open === member.member_no ? 'Kapat' : 'Aç'}</em>
      </button>
      {open === member.member_no && <div className="mgMemberBody">
        {busy && <p className="mgEmpty">Hesap okunuyor…</p>}
        {error && <p className="mgMsg bad" role="status">{error}</p>}
        {detail && <>
          <dl className="mgStats">
            <div><dt>Bakiye</dt><dd>{num(detail.balance)} USDT</dd></div>
            <div><dt>Kullanılabilir</dt><dd>{num(detail.available)} USDT</dd></div>
            <div><dt>Açık kâr/zarar</dt><dd className={detail.unrealized_pnl > 0 ? 'win' : detail.unrealized_pnl < 0 ? 'loss' : ''}>{num(detail.unrealized_pnl)}</dd></div>
            <div><dt>Günlük hedef tavanı</dt><dd>{num(detail.rules.target_max)} USDT</dd></div>
            <div><dt>Günlük kayıp limiti</dt><dd>{num(members.find(item => item.member_no === detail.member_no)?.daily_loss_limit)} USDT</dd></div>
            <div><dt>En yüksek kaldıraç</dt><dd>{members.find(item => item.member_no === detail.member_no)?.max_leverage}x</dd></div>
          </dl>
          <p className="mgHint">Para çekme izni: {detail.withdrawal_check === 'VERIFIED' ? 'kapalı (doğrulandı)' : 'doğrulanamadı'}</p>
          {detail.positions.length === 0 ? <p className="mgEmpty">Açık pozisyon yok.</p> : <ul className="mgTrades">{detail.positions.map(position => <li key={position.symbol}>
            <span><b>{position.symbol.replace('USDT', '')}</b><small>{position.amount > 0 ? 'LONG' : 'SHORT'} · {num(Math.abs(position.amount), 4)} · giriş {num(position.entry_price)}</small></span>
            <em className={position.unrealized_pnl >= 0 ? 'win' : 'loss'}>{num(position.unrealized_pnl)}</em></li>)}</ul>}
        </>}
      </div>}
    </li>)}</ul>
  </section>
}
