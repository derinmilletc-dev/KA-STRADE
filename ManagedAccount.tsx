import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import ManagedScrollRow from './ManagedScrollRow'
import {autoTerms, monthlyFromDaily, netTargetFor, AMOUNT_PICKS, MAX_AMOUNT_PICK, MIN_AMOUNT} from './managed-auto-terms'
import {ChevronLeft, ChevronRight, Check, Copy, Eye, EyeOff, ShieldCheck, UsersRound, Settings2, Wallet, CalendarDays, FileText} from 'lucide-react'
import {accountRequest} from './account-settings-api'
import {FeeCard, LiveStatus, StopTeam, Documents, KeyGuide, ManagedFaq, dateLocale} from './ManagedLive'
import {FAQS} from './support-faq'
import './managed-account.css'

type ReportDay = {date: string; realized: number; fees: number; net: number; trades: number}
type Report = {month: string; days: ReportDay[]; team_actions: {at: number; action: string; detail?: string}[]; truncated?: boolean}
type Terms = {managed_amount?: number | null; daily_profit_target: number | null; stop_at_target: boolean; daily_loss_limit: number | null; monthly_loss_limit: number | null; max_leverage: number; member_no?: string; high_ack_target?: number | null; status: string; updated_at: number | null}
type Rules = {balance: number | null; min_balance: number; below_min?: boolean; target_ok_max?: number; target_max?: number; daily_loss_max?: number; monthly_loss_max?: number; leverage_max?: number; base?: number; balance_max?: number; balance_over?: boolean}
type Tab = 'setup' | 'account' | 'calendar' | 'docs'
const TABS: {id: Tab; label: string; Icon: typeof Settings2}[] = [{id: 'setup', label: 'Kurulum', Icon: Settings2}, {id: 'account', label: 'Hesabım', Icon: Wallet}, {id: 'calendar', label: 'Takvim', Icon: CalendarDays}, {id: 'docs', label: 'Belgeler', Icon: FileText}]
type Contract = {enabled: boolean; version: string; title: string; clauses: {title: string; text: string; items?: string[]; after?: string}[]; intro?: string | null; summary?: string[]; accepted: boolean; accepted_at: number | null; key_ready: boolean; terms_ready: boolean}

const weekdays = () => Array.from({length: 7}, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale(), {weekday: 'short'}))   // site dili İngilizceyse otomatik İngilizce
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const dayKey = (d: Date) => `${monthKey(d)}-${String(d.getDate()).padStart(2, '0')}`
const monthTitle = (d: Date) => d.toLocaleDateString(dateLocale(), {month: 'long', year: 'numeric'})
const money = (n: number, digits = 2) => n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${money(Math.abs(n))}`
// Takvim hücresi dar: 1.000 ve üstü "1.2k" yazılır.
const short = (n: number) => {
  const abs = Math.abs(n), sign = n > 0 ? '+' : n < 0 ? '−' : ''
  return abs >= 1000 ? `${sign}${(abs / 1000).toFixed(1)}k` : `${sign}${abs >= 100 ? abs.toFixed(0) : abs.toFixed(1)}`
}
const parseAmount = (text: string): number | null => {
  const clean = text.trim().replace(',', '.')
  if (!clean) return null
  const value = Number(clean)
  return Number.isFinite(value) ? value : NaN
}
const toText = (value: number | null) => value === null || value === undefined ? '' : String(value)

function DoneCard({onGo, onClose}: {onGo: (tab: Tab) => void; onClose?: () => void}) {
  const rows: {tab: Tab; Icon: typeof Wallet; title: string; text: string}[] = [
    {tab: 'account', Icon: Wallet, title: 'Hesabım', text: 'Canlı durum, aylık ücret ve erişim kaydı.'},
    {tab: 'calendar', Icon: CalendarDays, title: 'Takvim', text: 'Günlük sonuçların ve ekibin işlemleri.'},
    {tab: 'docs', Icon: FileText, title: 'Belgeler', text: 'Aylık rapor ve sözleşme kopyan.'},
  ]
  return <section className="mgCard mgDone" aria-labelledby="mg-done">
    <div className="mgDoneHead"><i aria-hidden="true"><ShieldCheck/></i><div><h3 id="mg-done">Kurulum tamam</h3><p>Ekip artık belirlediğin sınırlar içinde hesabında çalışabilir. Para çekme izni kapalıdır; onayını istediğin an geri çekebilirsin.</p></div></div>
    <ul className="mgDoneList">{rows.map(({tab, Icon, title, text}) => <li key={tab}><button type="button" onClick={() => onGo(tab)}><i aria-hidden="true"><Icon/></i><span><b>{title}</b><small>{text}</small></span><ChevronRight aria-hidden="true"/></button></li>)}</ul>
    {onClose && <button type="button" className="mgGhost" onClick={onClose}>Tamam</button>}
  </section>
}

function MemberNo({no}: {no: string}) {
  const [copied, setCopied] = useState(false)
  const [shown, setShown] = useState(false)
  const masked = `${no.slice(0, 3)}${'•'.repeat(Math.max(no.length - 7, 3))}${no.slice(-4)}`
  const copy = async () => {
    try { await navigator.clipboard.writeText(no) } catch {
      const area = document.createElement('textarea'); area.value = no; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0'
      document.body.appendChild(area); area.select(); try { document.execCommand('copy') } catch {} area.remove()
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 1800)
  }
  return <div className="mgNo">
    <span>Üye numaran</span>
    <b aria-label={shown ? no : 'Gizli'}>{shown ? no : masked}</b>
    <div className="mgNoActs"><button type="button" className="mgCopy mgEye" onClick={() => setShown(value => !value)} aria-label={shown ? 'Numarayı gizle' : 'Numarayı göster'} aria-pressed={shown}>{shown ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}</button>
    <button type="button" className="mgCopy" onClick={() => void copy()} aria-label="Üye numarasını kopyala">{copied ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}<span>{copied ? 'Kopyalandı' : 'Kopyala'}</span></button></div>
    <small>Ekip seni bu numarayla bulur; yalnızca ekibe ver. Binance anahtarın ve şifren ise kimseyle paylaşılmaz.</small>
  </div>
}

export default function ManagedAccount({active}: {active: boolean}) {
  const [tab, setTab] = useState<Tab | null>(null)
  const [justDone, setJustDone] = useState(false)
  const [checking, setChecking] = useState(false)
  const [toast, setToast] = useState<{text: string; kind: 'ok' | 'warn' | 'bad'} | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const flash = (text: string, kind: 'ok' | 'warn' | 'bad') => { window.clearTimeout(toastTimer.current); setToast({text, kind}); toastTimer.current = window.setTimeout(() => setToast(null), 3200) }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  const [report, setReport] = useState<Report | null>(null)
  const [loadError, setLoadError] = useState('')
  const [cursor, setCursor] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1) })
  const [selected, setSelected] = useState<string | null>(null)

  const [terms, setTerms] = useState<Terms | null>(null)
  const [target, setTarget] = useState(''); const [dailyLoss, setDailyLoss] = useState(''); const [monthlyLoss, setMonthlyLoss] = useState('')
  const [monthlyTarget, setMonthlyTarget] = useState('')
  const [stopAtTarget, setStopAtTarget] = useState(true); const [leverage, setLeverage] = useState(5)
  const [contract, setContract] = useState<Contract | null>(null)
  const [accessLog, setAccessLog] = useState<{at: number; by: string; action: string}[]>([])
  const [rawRules, setRules] = useState<Rules | null>(null); const [managedAmount, setManagedAmount] = useState(''); const [ackHigh, setAckHigh] = useState(false)
  const [reading, setReading] = useState(false); const [atEnd, setAtEnd] = useState(false); const docRef = useRef<HTMLDivElement | null>(null); const [agreeRead, setAgreeRead] = useState(false); const [agreeLoss, setAgreeLoss] = useState(false)
  const [signing, setSigning] = useState(false); const [signMsg, setSignMsg] = useState('')
  const [saving, setSaving] = useState(false); const [message, setMessage] = useState<{kind: 'ok' | 'error'; text: string} | null>(null)

  // Oranlar, ekibe emanet edilen tutardan (bakiye daha azsa bakiyeden) hesaplanır; hesapta en çok %20 fazlası olabilir.
  const rules = useMemo<Rules | null>(() => {
    if (!rawRules || rawRules.balance === null || rawRules.balance === undefined) return rawRules
    const amount = parseAmount(managedAmount)
    const bal = rawRules.balance
    const base = amount && !Number.isNaN(amount) && amount > 0 ? Math.min(bal, amount) : bal
    const r2 = (v: number) => Math.round(v * 100) / 100
    const cap = base < 500 ? 3 : base < 2000 ? 5 : base < 10000 ? 10 : 20
    const out: Rules = {...rawRules, base: r2(base), target_ok_max: r2(base * 0.02), target_max: r2(base * 0.04), daily_loss_max: r2(base * 0.05), monthly_loss_max: r2(base * 0.2), leverage_max: cap}
    if (amount && !Number.isNaN(amount) && amount > 0) { out.balance_max = r2(amount * 1.2); out.balance_over = bal > amount * 1.2 + 1e-9 }
    return out
  }, [rawRules, managedAmount])
  useEffect(() => {
    if (!reading) return
    const el = docRef.current
    if (el && el.scrollHeight <= el.clientHeight + 8) setAtEnd(true)
  }, [reading, contract])
  const fill = (value: Terms) => {
    setManagedAmount(toText(value.managed_amount ?? null))
    setTerms(value); setTarget(toText(value.daily_profit_target)); setMonthlyTarget(monthlyFromDaily(value.daily_profit_target, value.managed_amount ?? null)); setDailyLoss(toText(value.daily_loss_limit))
    setMonthlyLoss(toText(value.monthly_loss_limit)); setStopAtTarget(value.stop_at_target); setLeverage(value.max_leverage)
  }
  useEffect(() => {
    if (!active) return
    accountRequest<Terms>('/managed/terms').then(fill).catch(() => setMessage({kind: 'error', text: 'Şartların okunamadı. Sayfayı yenileyip tekrar dene.'}))
  }, [active])

  useEffect(() => {
    if (!active) return
    accountRequest<Rules>('/managed/rules').then(setRules).catch(() => setRules(null))
  }, [active, terms?.updated_at])

  useEffect(() => {
    const cap = rules?.balance !== null && rules?.balance !== undefined ? rules.leverage_max : undefined
    if (cap !== undefined && leverage > cap) setLeverage(cap)
  }, [rules, leverage])

  useEffect(() => {
    if (!active) return
    accountRequest<{entries: {at: number; by: string; action: string}[]}>('/managed/access-log').then(body => setAccessLog(body.entries)).catch(() => setAccessLog([]))
  }, [active])

  const loadContract = useCallback(() => {
    accountRequest<Contract>('/managed/contract').then(setContract).catch(() => undefined)
  }, [])
  useEffect(() => { if (active) loadContract() }, [active, loadContract, terms?.status, terms?.updated_at])

  const sign = async () => {
    if (!contract || signing) return
    setSigning(true); setSignMsg('')
    try {
      await accountRequest('/managed/contract/accept', {method: 'POST', body: JSON.stringify({version: contract.version, understands_loss: agreeLoss, confirm: agreeRead})})
      setReading(false); setAgreeRead(false); setAgreeLoss(false)
      fill(await accountRequest<Terms>('/managed/terms')); loadContract()
      setJustDone(true); setTab('account'); window.scrollTo({top: 0, behavior: 'smooth'})
    } catch (error) { setSignMsg(error instanceof Error ? error.message : 'Onaylanamadı.') } finally { setSigning(false) }
  }
  const withdraw = async () => {
    if (signing) return
    setSigning(true); setSignMsg('')
    try { await accountRequest('/managed/contract/accept', {method: 'DELETE'}); fill(await accountRequest<Terms>('/managed/terms')); loadContract() }
    catch (error) { setSignMsg(error instanceof Error ? error.message : 'Geri çekilemedi.') } finally { setSigning(false) }
  }

  // Takvim yalnız ekibe emanet edilen Futures hesabının sonucunu gösterir (genel kazanç Performans sayfasındadır).
  const reportMonth = monthKey(cursor)
  useEffect(() => {
    if (!active) return
    let cancelled = false
    setReport(null); setLoadError('')
    const run = () => accountRequest<Report>(`/managed/report?month=${reportMonth}`)
      .then(body => { if (!cancelled) { setReport(body); setLoadError('') } })
      .catch(error => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Sonuçlar şu an okunamadı.') })
    void run()
    const timer = window.setInterval(() => void run(), 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [active, reportMonth])

  const days = useMemo(() => {
    const map = new Map<string, {net: number; count: number; realized: number; fees: number}>()
    for (const row of report?.days ?? []) map.set(row.date, {net: Math.round(row.net * 100) / 100 + 0, count: row.trades, realized: row.realized, fees: row.fees})
    return map
  }, [report])

  const month = useMemo(() => {
    const key = monthKey(cursor)
    const entries = [...days.entries()].filter(([day]) => day.startsWith(key))
    const net = entries.reduce((sum, [, v]) => sum + v.net, 0)
    const trades = entries.reduce((sum, [, v]) => sum + v.count, 0)
    const nets = entries.map(([, v]) => v.net)
    const hits = terms?.daily_profit_target ? nets.filter(v => v >= terms.daily_profit_target!).length : null
    return {net, trades, up: nets.filter(v => v > 0).length, down: nets.filter(v => v < 0).length, best: nets.some(v => v > 0) ? Math.max(...nets) : null, worst: nets.some(v => v < 0) ? Math.min(...nets) : null, hits}
  }, [days, cursor, terms])

  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const lead = (first.getDay() + 6) % 7
    const total = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()
    const list: (number | null)[] = Array(lead).fill(null)
    for (let day = 1; day <= total; day += 1) list.push(day)
    while (list.length % 7) list.push(null)
    return list
  }, [cursor])

  const today = dayKey(new Date())
  const monthLoss = month.net < 0 ? Math.abs(month.net) : 0
  const monthLimitHit = !!terms?.monthly_loss_limit && monthLoss >= terms.monthly_loss_limit
  const detail = selected ? days.get(selected) : undefined
  const dayActions = (selected ? report?.team_actions ?? [] : []).filter(item => new Date(item.at * 1000).toISOString().slice(0, 10) === selected)

  const targetValue = parseAmount(target)
  const rulesKnown = !!rules && rules.balance !== null && rules.target_max !== undefined
  const targetHigh = rulesKnown && targetValue !== null && !Number.isNaN(targetValue) && targetValue > (rules!.target_ok_max ?? 0) && targetValue <= (rules!.target_max ?? 0)
  const targetAcked = !!terms && terms.high_ack_target !== null && terms.high_ack_target !== undefined && terms.high_ack_target === targetValue
  const problem = (() => {
    const values = [target, dailyLoss, monthlyLoss].map(parseAmount)
    if (values.some(v => v !== null && (Number.isNaN(v) || v <= 0))) return 'Tutarlar 0\'dan büyük bir sayı olmalı.'
    const [tgt, daily, monthly] = values
    const amountValue = parseAmount(managedAmount)
    if (amountValue !== null && (Number.isNaN(amountValue) || amountValue < MIN_AMOUNT)) return ''
    if (rulesKnown && amountValue !== null && amountValue > (rules?.balance ?? 0)) return `Futures hesabında ${money(rules?.balance ?? 0)} USDT var. Daha düşük bir tutar seç ya da bakiye ekle.`
    if (rulesKnown && rules?.balance_over) return `Futures hesabında ${money(rules.balance ?? 0)} USDT var ama ekibe ${money(amountValue ?? 0)} USDT emanet ediyorsun. Kayıp anlarında fazladan para gitmesin diye hesapta en çok ${money(rules.balance_max ?? 0)} USDT olmalı. Fazlasını başka cüzdana aktar ya da emanet tutarını yükselt.`
    if (daily && monthly && monthly < daily) return 'Aylık kayıp limiti, günlük kayıp limitinden küçük olamaz.'
    if (rulesKnown && rules) {
      if (tgt && tgt > (rules.target_max ?? 0)) return `Günlük hedef gerçekçi değil. ${money(rules.base ?? rules.balance ?? 0)} USDT üzerinden günlük hedef en çok ${money(rules.target_max ?? 0)} USDT olabilir.`
      if (daily && daily > (rules.daily_loss_max ?? 0)) return `Günlük kayıp limiti en çok ${money(rules.daily_loss_max ?? 0)} USDT olabilir.`
      if (monthly && monthly > (rules.monthly_loss_max ?? 0)) return `Aylık kayıp limiti en çok ${money(rules.monthly_loss_max ?? 0)} USDT olabilir.`
      if (leverage > (rules.leverage_max ?? 20)) return `Bu tutarda en yüksek kaldıraç ${rules.leverage_max}x olabilir.`
    }
    if (targetHigh && !targetAcked && !ackHigh) return ''
    return ''
  })()
  const needsAck = targetHigh && !targetAcked && !ackHigh
  const feeAmount = parseAmount(managedAmount)
  const feeValue = feeAmount !== null && Number.isFinite(feeAmount) && feeAmount > 0 ? Math.round(feeAmount * 12) / 100 : null
  const dirty = !terms || toText(terms.daily_profit_target) !== target.trim() || toText(terms.daily_loss_limit) !== dailyLoss.trim() || toText(terms.monthly_loss_limit) !== monthlyLoss.trim() || toText(terms.managed_amount ?? null) !== managedAmount.trim() || terms.stop_at_target !== stopAtTarget || terms.max_leverage !== leverage || (targetHigh && !targetAcked)

  const save = async () => {
    if (saving || problem || needsAck) return
    setSaving(true); setMessage(null)
    try {
      const body = {managed_amount: parseAmount(managedAmount), daily_profit_target: parseAmount(target), daily_loss_limit: parseAmount(dailyLoss), monthly_loss_limit: parseAmount(monthlyLoss), stop_at_target: stopAtTarget, max_leverage: leverage, ...(targetHigh && ackHigh ? {acknowledge_high_target: true} : {})}
      fill(await accountRequest<Terms>('/managed/terms', {method: 'PUT', body: JSON.stringify(body)}))
      setAckHigh(false)
      setMessage({kind: 'ok', text: 'Şartların kaydedildi.'})
    } catch (error) {
      setMessage({kind: 'error', text: error instanceof Error ? error.message : 'Kaydedilemedi.'})
    } finally { setSaving(false) }
  }
  // Üye yalnız tutar ve aylık hedef yazar; diğer şartlar yalnız bu ikisinden biri değişince yeniden hesaplanır.
  const pick = (amountText: string, monthlyText: string) => {
    setManagedAmount(amountText); setMonthlyTarget(monthlyText); setMessage(null); setAckHigh(false)
    const auto = autoTerms(parseAmount(amountText), parseAmount(monthlyText), rules?.balance)
    setTarget(toText(auto?.dailyTarget ?? null)); setDailyLoss(toText(auto?.dailyLoss ?? null)); setMonthlyLoss('')
    if (auto) { setLeverage(auto.leverage); setStopAtTarget(true) }
  }
  const pickBudget = (text: string) => {
    const value = parseAmount(text)
    pick(text, value !== null && value >= MIN_AMOUNT && value <= MAX_AMOUNT_PICK ? String(netTargetFor(value)) : '')
  }
  const auto = autoTerms(feeAmount, parseAmount(monthlyTarget), rules?.balance)
  const monthlyValue = parseAmount(monthlyTarget)
  const budgetOutside = dirty && feeAmount !== null && (feeAmount < MIN_AMOUNT || feeAmount > MAX_AMOUNT_PICK)

  const stepNow = !contract?.key_ready ? 0 : !contract.terms_ready ? 1 : !contract.accepted ? 2 : 3
  const needBalance = !!contract?.key_ready && !!rules?.below_min
  const gated = !!contract && !contract.accepted && (!contract.key_ready || needBalance)
  const recheck = async () => {
    if (checking) return
    setChecking(true)
    try {
      const next = await accountRequest<Rules>('/managed/rules')
      setRules(next); loadContract()
      if (next.balance === null || next.balance === undefined) flash('Bakiye okunamadı. Biraz sonra tekrar dene.', 'bad')
      else if (next.below_min) flash(`Bakiye hâlâ yetersiz: ${money(next.balance)} USDT (en az ${money(next.min_balance, 0)} gerekli).`, 'warn')
      else flash('Bakiye yeterli. Şartlarını doldurabilirsin.', 'ok')
    } catch { flash('Kontrol edilemedi. Biraz sonra tekrar dene.', 'bad') } finally { setChecking(false) }
  }
  const stepsDone = [contract?.terms_ready, contract?.key_ready, contract?.accepted].filter(Boolean).length
  const current: Tab = tab ?? (contract?.accepted ? 'account' : 'setup')
  const openGuide = () => { setTab('docs'); window.setTimeout(() => document.getElementById('mg-key-guide')?.scrollIntoView({behavior: 'smooth', block: 'start'}), 120) }
  const pickTab = (next: Tab) => { setTab(next); window.scrollTo({top: 0, behavior: 'smooth'}) }
  return <div className="mg">
    {toast && <div className={`mgToast ${toast.kind}`} role="status" aria-live="polite">{toast.text}</div>}
    <header className="mgHead">
      <span className="mgHeadIcon" aria-hidden="true"><UsersRound/></span>
      <div><h2>Kais Yönetsin</h2><p>Hesabını ekibe emanet et; sınırlarını sen belirle, sonucu buradan izle.</p></div>
      <span className={`mgPill ${contract?.accepted ? 'on' : ''}`}>{contract === null ? 'Yükleniyor' : contract.accepted ? 'Aktif' : `${stepsDone}/3 adım`}</span>
    </header>

    <section className={`mgNote ${contract?.accepted ? 'on' : ''}`} aria-label="Durum">
      {contract?.accepted ? <Check aria-hidden="true"/> : <ShieldCheck aria-hidden="true"/>}
      <p>{contract?.accepted ? <><b>Sözleşmen onaylı.</b> Ekip, belirlediğin sınırlar içinde hesabında işlem açıp kapatabilir. Para çekme izni kapalıdır; kâr garantisi yoktur, zarar olabilir.</> : <><b>Ekip henüz hesabına erişemez.</b> Aşağıdaki 3 adımı tamamlayınca sözleşmeyi onaylayabilirsin. Kâr garantisi yoktur, zarar olabilir.</>}</p>
    </section>

    <nav className="mgTabs" role="tablist" aria-label="Bölümler">
      {TABS.map(({id, label, Icon}) => <button key={id} type="button" role="tab" aria-selected={current === id} className={current === id ? 'on' : ''} onClick={() => pickTab(id)}><Icon aria-hidden="true"/><span>{label}</span></button>)}
    </nav>

    {current === 'setup' && <>
    {contract?.accepted && <DoneCard onGo={pickTab}/>}
    <section className="mgCard" aria-labelledby="mg-steps">
      <h3 id="mg-steps">Başlamak için</h3>
      {terms?.member_no && <MemberNo no={terms.member_no}/>}
      <ol className="mgSteps">
        <li className={contract?.key_ready ? 'done' : ''}><i aria-hidden="true">{contract?.key_ready ? <Check/> : '1'}</i><span><b>Binance anahtarını bağla</b><small>{contract?.key_ready ? 'Canlı anahtarın bağlı; para çekme izni kapalı olarak doğrulandı.' : 'Master Trade > Bağlantı bölümünden bağla. Para çekme izni açıksa kabul edilmez.'}</small>{!contract?.key_ready && <button type="button" className="mgLink" onClick={openGuide}>Anahtarı nasıl açarım?</button>}</span><em className={`mgStat${stepNow === 0 ? ' now' : ''}`}>{stepNow > 0 ? 'Tamamlandı' : stepNow === 0 ? 'Sırada' : 'Bekliyor'}</em></li>
        <li className={contract?.terms_ready ? 'done' : ''}><i aria-hidden="true">{contract?.terms_ready ? <Check/> : '2'}</i><span><b>Bütçeni seç</b><small>{contract?.terms_ready ? 'Bütçen kayıtlı.' : needBalance ? 'Önce Futures cüzdanında yeterli bakiye olmalı.' : 'Bütçeni seç.'}</small></span><em className={`mgStat${stepNow === 1 ? ' now' : ''}`}>{stepNow > 1 ? 'Tamamlandı' : stepNow === 1 ? 'Sırada' : 'Bekliyor'}</em></li>
        <li className={contract?.accepted ? 'done' : ''}><i aria-hidden="true">{contract?.accepted ? <Check/> : '3'}</i><span><b>Sözleşmeyi onayla</b><small>{contract?.accepted ? 'Onaylandı. Şartlarını değiştirirsen yeniden onaylaman gerekir.' : contract && !contract.enabled ? 'Sözleşme onayı henüz açılmadı.' : 'Metni oku, riski anladığını onayla.'}</small></span><em className={`mgStat${stepNow === 2 ? ' now' : ''}`}>{stepNow > 2 ? 'Tamamlandı' : stepNow === 2 ? 'Sırada' : 'Bekliyor'}</em></li>
      </ol>
      {contract?.enabled && !contract.accepted && !reading && contract.terms_ready && contract.key_ready && <button type="button" className="mgSave" onClick={() => { setAtEnd(false); setAgreeRead(false); setAgreeLoss(false); setReading(true) }}>Sözleşmeyi oku ve onayla</button>}
      {contract?.enabled && !contract.accepted && !reading && !contract.key_ready && <button type="button" className="mgSave" onClick={() => window.location.assign('/master-trade?tab=baglanti')}>Binance anahtarını bağla</button>}
      {contract?.enabled && !contract.accepted && !reading && contract.key_ready && needBalance && <><p className="mgBlock" role="status">{rules ? `Futures hesabında en az ${money(rules.min_balance, 0)} USDT olmalı; şu an ${money(rules.balance ?? 0)} USDT var. Parayı Futures cüzdanına aktar, sonra aşağıdan yeniden kontrol et.` : ''}</p><button type="button" className="mgSave" disabled={checking} onClick={() => void recheck()}>{checking ? 'Kontrol ediliyor…' : 'Bakiyeyi yeniden kontrol et'}</button></>}
      {contract?.enabled && !contract.accepted && !reading && contract.key_ready && !needBalance && !contract.terms_ready && <button type="button" className="mgSave" onClick={() => document.getElementById('mg-terms')?.scrollIntoView({behavior: 'smooth', block: 'start'})}>Bütçemi seç</button>}
      {contract?.enabled && contract.accepted && <button type="button" className="mgGhost" disabled={signing} onClick={() => void withdraw()}>Onayı geri çek</button>}
      {reading && contract && <div className="mgDoc" role="region" aria-label={contract.title}>
        <header><span>Hizmet sözleşmesi</span><h4>{contract.title}</h4><small>Sürüm {contract.version}</small></header>
        {contract.summary && contract.summary.length > 0 && <div className="mgDocSum"><b>Kısaca</b><ul>{contract.summary.map(line => <li key={line}>{line}</li>)}</ul></div>}
        <div className="mgDocBody" ref={docRef} tabIndex={0} aria-label="Sözleşme metni" onScroll={event => { const el = event.currentTarget; if (el.scrollTop + el.clientHeight >= el.scrollHeight - 8) setAtEnd(true) }}>
          {contract.intro && <p className="mgDocIntro">{contract.intro}</p>}
          <ol>{contract.clauses.map((clause, index) => <li key={clause.title}>
            <h5><em>Madde {index + 1}</em>{clause.title}</h5>
            <p>{clause.text}</p>
            {clause.items && clause.items.length > 0 && <ul>{clause.items.map(item => <li key={item}>{item}</li>)}</ul>}
            {clause.after && <p>{clause.after}</p>}
          </li>)}</ol>
        </div>
        {!atEnd && <p className="mgDocHint">Onay kutuları, metnin sonuna kadar kaydırınca açılır.</p>}
        <label className={`mgCheck ${atEnd ? '' : 'off'}`}><input type="checkbox" disabled={!atEnd} checked={agreeRead} onChange={event => setAgreeRead(event.target.checked)}/><span>Sözleşmeyi okudum ve kabul ediyorum.</span></label>
        <label className={`mgCheck ${atEnd ? '' : 'off'}`}><input type="checkbox" disabled={!atEnd} checked={agreeLoss} onChange={event => setAgreeLoss(event.target.checked)}/><span>Zarar edebileceğimi ve kâr garantisi olmadığını anladım.</span></label>
        <div className="mgRow"><button type="button" className="mgGhost" onClick={() => setReading(false)}>Vazgeç</button><button type="button" className="mgSave" disabled={!atEnd || !agreeRead || !agreeLoss || signing} onClick={() => void sign()}>{signing ? 'Onaylanıyor…' : 'Onayla'}</button></div>
      </div>}
      {signMsg && <p className="mgMsg bad" role="status">{signMsg}</p>}
    </section>

    {gated ? <section className="mgCard mgEmptyCard" aria-labelledby="mg-terms">
      <h3 id="mg-terms">Şartlarım</h3>
      <p>{!contract?.key_ready ? 'Şartlarını doldurabilmek için önce Binance anahtarını bağlaman gerekiyor. Bakiyene göre sınırlar anahtar bağlanınca burada açılır.' : `Şartlarını doldurabilmek için Futures cüzdanında en az ${money(rules?.min_balance ?? 100, 0)} USDT olmalı. Parayı aktardıktan sonra bu bölüm açılır.`}</p>
    </section> : <section className="mgCard" aria-labelledby="mg-terms">
      <h3 id="mg-terms">Bütçem</h3>
      <div className="mgAsk">
        <div className="mgBig"><input id="mg-amount" aria-labelledby="mg-terms" inputMode="decimal" placeholder="0" autoComplete="off" maxLength={6} style={{width: `${Math.max(1, managedAmount.length) + 0.3}ch`}} value={managedAmount} onChange={event => pickBudget(event.target.value.replace(/[^0-9.,]/g, ''))}/><em>USDT</em></div>
        <ManagedScrollRow label="Hazır tutarlar">{AMOUNT_PICKS.map(value => <button key={value} type="button" aria-pressed={feeAmount === value} onClick={() => pickBudget(String(value))}>{value.toLocaleString('en-US')}</button>)}</ManagedScrollRow>
        <small>{rulesKnown && rules ? `Paran Binance hesabında kalır · Bakiye ${money(rules.balance ?? 0)} USDT` : 'Paran Binance hesabında kalır'}</small>
        {budgetOutside && <p className="mgMsg bad" role="status">Bütçe {MIN_AMOUNT} ile {MAX_AMOUNT_PICK} USDT arasında olmalı.</p>}
      </div>
      {feeValue !== null && !budgetOutside && <dl className="mgSum">
        {monthlyValue !== null && monthlyValue > 0 && <>
          <div><dt>Ay sonu hedef bakiye</dt><dd>{money(feeAmount! + monthlyValue + feeValue)} <small>USDT</small></dd></div>
          <div><dt>Kais payı</dt><dd>−{money(feeValue)} <small>USDT</small></dd></div>
          <div className="total"><dt>Sana kalan</dt><dd className="win">{money(feeAmount! + monthlyValue)} <small>USDT</small></dd></div>
        </>}
      </dl>}
      <p className="mgRisk">Garanti yok. Paranın tamamını kaybedebilirsin; Kais payı yine ödenir.</p>
      {rules?.balance_over && !budgetOutside && <p className="mgMsg bad" role="status">Hesabında {money(rules.balance ?? 0)} USDT var; emanet tutarının en çok %20 fazlası ({money(rules.balance_max ?? 0)} USDT) olabilir. Fazlasını başka cüzdana aktar ya da tutarı yükselt.</p>}
      {targetHigh && !targetAcked && <label className="mgCheck"><input type="checkbox" checked={ackHigh} onChange={event => setAckHigh(event.target.checked)}/><span>Bu hedef yüksek: zarar etme riskimin belirgin arttığını anladım.</span></label>}
      {rules?.below_min && <p className="mgMsg bad" role="status">Ekip yönetimi için Futures hesabında en az {money(rules.min_balance, 0)} USDT olmalı. Şu an {money(rules.balance ?? 0)} USDT.</p>}
      {(problem || message) && <p className={`mgMsg ${problem || message?.kind === 'error' ? 'bad' : 'good'}`} role="status">{problem || message?.text}</p>}
      <button type="button" className="mgSave mgPrime" disabled={saving || !!problem || needsAck || budgetOutside || !dirty || !managedAmount.trim() || !monthlyTarget.trim()} onClick={() => void save()}>{saving ? 'Kaydediliyor…' : !dirty && terms ? <><Check aria-hidden="true"/>Kayıtlı</> : 'Kaydet'}</button>
    </section>}

    </>}

    {current === 'account' && <>
    {justDone && contract?.accepted && <DoneCard onGo={next => { setJustDone(false); pickTab(next) }} onClose={() => setJustDone(false)}/>}
    {!contract?.accepted && <section className="mgCard mgEmptyCard"><h3>Hesabın henüz bağlı değil</h3><p>Ekip yönetimi başlayınca bakiyen, açık pozisyonların ve günlük sınırların burada görünür.</p><button type="button" className="mgSave" onClick={() => pickTab('setup')}>Kuruluma git</button></section>}
    <FeeCard accepted={!!contract?.accepted}/>
    <LiveStatus enabled={!!contract?.accepted}/>
    {accessLog.length > 0 && <section className="mgCard" aria-labelledby="mg-log">
      <h3 id="mg-log">Ekip erişim kaydı</h3>
      <ul className="mgTrades">{accessLog.slice(0, 5).map((entry, index) => <li key={`${entry.at}-${index}`}><span><b>{entry.by}</b><small>Hesabın görüntülendi</small></span><em>{new Date(entry.at * 1000).toLocaleString(dateLocale(), {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})}</em></li>)}</ul>
    </section>}
    <StopTeam accepted={!!contract?.accepted} onStopped={() => { void accountRequest<Terms>('/managed/terms').then(fill); loadContract() }}/>
    </>}

    {current === 'docs' && <>
    <Documents accepted={!!contract?.accepted} version={contract?.version}/>
    <KeyGuide open={!contract?.key_ready}/>
    <ManagedFaq items={FAQS.filter(item => item.category === 'managed')}/>
    </>}

    {current === 'calendar' && <>
    <p className="mgScope"><UsersRound aria-hidden="true"/><span><b>Yönetilen hesap</b> Burada yalnızca ekibe emanet ettiğin Futures hesabının sonuçları görünür. Genel kazancını Performans sayfasından izleyebilirsin.</span></p>

    <section className="mgCard" aria-labelledby="mg-cal">
      <div className="mgMonthBar">
        <button type="button" aria-label="Önceki ay" onClick={() => { setSelected(null); setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1)) }}><ChevronLeft/></button>
        <h3 id="mg-cal">{monthTitle(cursor)}</h3>
        <button type="button" aria-label="Sonraki ay" disabled={monthKey(cursor) >= monthKey(new Date())} onClick={() => { setSelected(null); setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)) }}><ChevronRight/></button>
      </div>
      <div className="mgTotal"><span>Ay toplamı</span><b className={month.net > 0 ? 'win' : month.net < 0 ? 'loss' : ''}>{signed(month.net)} <small>USDT</small></b></div>
      {monthLimitHit && <p className="mgMsg bad" role="status">Bu ay kaybın, belirlediğin aylık limite ulaştı ({money(terms!.monthly_loss_limit!)} USDT).</p>}
      {loadError && <p className="mgMsg bad" role="status">{loadError}</p>}
      <div className="mgGrid" role="grid" aria-label="Günlük sonuç takvimi">
        {weekdays().map(name => <span key={name} className="mgWd" role="columnheader">{name}</span>)}
        {cells.map((day, index) => {
          if (day === null) return <span key={`e${index}`} className="mgDay empty" aria-hidden="true"/>
          const key = `${monthKey(cursor)}-${String(day).padStart(2, '0')}`
          const info = days.get(key)
          const hitTarget = !!info && !!terms?.daily_profit_target && info.net >= terms.daily_profit_target
          const hitLoss = !!info && !!terms?.daily_loss_limit && info.net < 0 && Math.abs(info.net) >= terms.daily_loss_limit
          const cls = ['mgDay', info ? (info.net > 0 ? 'up' : info.net < 0 ? 'down' : 'flat') : '', key === today ? 'today' : '', key === selected ? 'sel' : '', hitLoss ? 'limit' : '', hitTarget ? 'hit' : ''].filter(Boolean).join(' ')
          return <button key={key} type="button" role="gridcell" className={cls} disabled={!info} aria-pressed={key === selected}
            aria-label={`${day} ${monthTitle(cursor)}${info ? `, ${signed(info.net)} USDT, ${info.count} işlem` : ', işlem yok'}${hitTarget ? ', hedefe ulaşıldı' : ''}${hitLoss ? ', günlük kayıp limiti aşıldı' : ''}`}
            onClick={() => setSelected(key === selected ? null : key)}>
            <i>{day}</i>{info && <b>{short(info.net)}</b>}{info && <em>{info.count}</em>}
          </button>
        })}
      </div>
      <p className="mgLegend"><span className="up">Kâr</span><span className="down">Zarar</span><span className="tick">Hedefe ulaşıldı</span><span className="lim">Kayıp limiti aşıldı</span><span className="cnt">Sağ üst: işlem sayısı</span><span className="cnt">Günler UTC saatine göredir</span></p>
    </section>

    {detail && selected && <section className="mgCard" aria-label="Gün detayı">
      <h3>{Number(selected.slice(8))} {monthTitle(cursor)}</h3>
      <div className="mgTotal"><span>Gün sonucu</span><b className={detail.net > 0 ? 'win' : detail.net < 0 ? 'loss' : ''}>{signed(detail.net)} <small>USDT</small></b></div>
      <dl className="mgStats mgDayStats">
        <div><dt>Gerçekleşen</dt><dd className={detail.realized > 0 ? 'win' : detail.realized < 0 ? 'loss' : ''}>{signed(detail.realized)}</dd></div>
        <div><dt>Komisyon ve fonlama</dt><dd>{signed(detail.fees)}</dd></div>
        <div><dt>Kapanan işlem</dt><dd>{detail.count}</dd></div>
      </dl>
      {dayActions.length > 0 && <><h4 className="mgSubTitle">Ekibin o günkü işlemleri</h4>
      <ul className="mgTrades">{dayActions.map((row, index) => <li key={`${row.at}-${index}`}>
        <span><b>{row.action === 'order_open' ? 'İşlem açıldı' : 'İşlem kapatıldı'}</b><small>{row.detail || '—'}</small></span>
        <em>{new Date(row.at * 1000).toLocaleTimeString(dateLocale(), {hour: '2-digit', minute: '2-digit'})}</em></li>)}</ul></>}
    </section>}

    <section className="mgCard" aria-label="Ay özeti">
      <h3>Ay özeti</h3>
      <dl className="mgStats">
        <div><dt>İşlem</dt><dd>{month.trades}</dd></div>
        <div><dt>Kârlı gün</dt><dd className="win">{month.up}</dd></div>
        <div><dt>Zararlı gün</dt><dd className="loss">{month.down}</dd></div>
        <div><dt>Hedefe ulaşılan gün</dt><dd>{month.hits === null ? '—' : month.hits}</dd></div>
        <div><dt>En iyi gün</dt><dd className={month.best !== null && month.best > 0 ? 'win' : ''}>{month.best === null ? '—' : signed(month.best)}</dd></div>
        <div><dt>En kötü gün</dt><dd className={month.worst !== null && month.worst < 0 ? 'loss' : ''}>{month.worst === null ? '—' : signed(month.worst)}</dd></div>
      </dl>
      {report !== null && report.days.length === 0 && <p className="mgEmpty">Bu ayda ekibin yönettiği hesapta kapanmış işlem yok. İşlem kapandıkça takvim dolar.</p>}
      {report === null && !loadError && <p className="mgEmpty">Sonuçlar yükleniyor…</p>}
      {report?.truncated && <p className="mgEmpty">Bu ayın kayıtları çok fazla; liste kısaltıldı. Tam döküm için aylık raporu indir.</p>}
    </section>
    </>}
  </div>
}
