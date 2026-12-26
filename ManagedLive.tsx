import {useCallback, useEffect, useState} from 'react'
import {ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, KeyRound, OctagonX, RefreshCw} from 'lucide-react'
import {API_BASE} from './api'
import {currentLang} from './i18n'
import {fetchWithTimeout} from './master-trade-request'
import {accountRequest} from './account-settings-api'

type Position = {symbol: string; side: 'LONG' | 'SHORT'; amount: number; entry_price: number; mark_price: number; notional: number; unrealized_pnl: number; leverage: number | null}
type Live = {balance: number; available: number; unrealized_pnl: number; positions: Position[]; today_realized: number; today_net: number; limits: {daily_loss_limit: number | null; daily_profit_target: number | null; loss_used: number; loss_ratio: number | null; target_ratio: number | null; loss_limit_hit: boolean; target_hit: boolean}; rules: {balance_over?: boolean}; checked_at: number}

export const dateLocale = () => currentLang() === 'en' ? 'en-US' : 'tr-TR'
const money = (n: number, digits = 2) => n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${money(Math.abs(n))}`
const percent = (ratio: number | null) => Math.min(100, Math.max(0, Math.round((ratio ?? 0) * 100)))
const tone = (n: number) => n > 0 ? 'win' : n < 0 ? 'loss' : ''

async function download(path: string, fallbackName: string) {
  const response = await fetchWithTimeout(`${API_BASE}/v22${path}`, {credentials: 'same-origin', headers: {'X-Requested-With': 'XMLHttpRequest'}}, 30000)
  if (!response.ok) {
    let message = 'İndirilemedi. Biraz sonra tekrar dene.'
    try { const body = await response.json(); if (typeof body?.detail === 'string') message = body.detail } catch { /* gövde yok */ }
    throw new Error(message)
  }
  const blob = await response.blob()
  const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

type Fee = {enabled: boolean; required: boolean; monthly_fee: number | null; paid_until: number | null; active: boolean; open_invoice_url: string | null; history: {at: number; amount: string; status: string; period_end: number | null}[]}
const dateText = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(dateLocale(), {day: '2-digit', month: 'long', year: 'numeric'})

export function FeeCard({accepted}: {accepted: boolean}) {
  const [fee, setFee] = useState<Fee | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => { accountRequest<Fee>('/managed/fee').then(setFee).catch(() => setFee(null)) }, [])
  useEffect(() => { if (accepted) load() }, [accepted, load])
  useEffect(() => {
    if (!accepted) return
    const refresh = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [accepted, load])
  if (!accepted || !fee || fee.monthly_fee === null) return null
  const pay = async () => {
    setBusy(true); setError('')
    try {
      const out = await accountRequest<{invoice_url: string}>('/managed/fee/invoice', {method: 'POST'})
      if (!window.open(out.invoice_url, '_blank', 'noopener')) window.location.assign(out.invoice_url)
      load()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Ödeme sayfası açılamadı.') }
    finally { setBusy(false) }
  }
  const waiting = !fee.active && fee.history[0] && ['waiting', 'confirming', 'confirmed', 'sending'].includes(fee.history[0].status)
  return <section className="mgCard mgx" aria-labelledby="mgx-fee">
    <h3 id="mgx-fee">Aylık hizmet ücreti</h3>
    <dl className="mgxFacts">
      <div><dt>Bu ay için ücret</dt><dd>{money(fee.monthly_fee)} <small>USDT</small></dd></div>
      <div><dt>Durum</dt><dd className={fee.active ? 'win' : ''}>{fee.active ? 'Ödendi' : waiting ? 'Ödeme bekleniyor' : 'Ödenmedi'}</dd></div>
      {fee.paid_until && <div><dt>Geçerlilik sonu</dt><dd>{dateText(fee.paid_until)}</dd></div>}
    </dl>
    {fee.required && !fee.active && <p className="mgMsg bad" role="status">Ücret ödenene kadar ekip hesabında yeni işlem açmaz.</p>}
    {!fee.enabled && <p className="mgxText">Kripto ödeme şu an kullanılamıyor.</p>}
    <button type="button" className="mgSave" disabled={busy || !fee.enabled} onClick={() => void pay()}>{busy ? 'Hazırlanıyor…' : fee.active ? 'Sonraki dönemi şimdiden öde' : 'Ücreti kripto ile öde'}</button>
    <p className="mgxText">Ödeme NOWPayments sayfasında kripto para ile yapılır. 30 günlük dönemdir, kendiliğinden yenilenmez ve geri alınamaz. Ücret işlem sonucundan bağımsızdır.</p>
    {error && <p className="mgMsg bad" role="status">{error}</p>}
  </section>
}

export function LiveStatus({enabled}: {enabled: boolean}) {
  const [live, setLive] = useState<Live | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    try { setLive(await accountRequest<Live>('/managed/live')); setError('') }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Canlı durum okunamadı.') }
    finally { setBusy(false) }
  }, [])
  useEffect(() => {
    if (!enabled) return
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30000)
    return () => window.clearInterval(timer)
  }, [enabled, load])
  if (!enabled) return null
  const limits = live?.limits
  return <section className="mgCard mgx" aria-labelledby="mgx-live">
    <div className="mgxHead"><h3 id="mgx-live">Hesabın şu an</h3><button type="button" className="mgxIcon" onClick={() => void load()} disabled={busy} aria-label="Yenile"><RefreshCw/></button></div>
    {error && <p className="mgMsg bad" role="status">{error}</p>}
    {!live && !error && <p className="mgEmpty">Yükleniyor…</p>}
    {live && <>
      <dl className="mgxStats">
        <div><dt>Bakiye</dt><dd>{money(live.balance)} <small>USDT</small></dd></div>
        <div><dt>Bugün (net)</dt><dd className={tone(live.today_net)}>{signed(live.today_net)} <small>USDT</small></dd></div>
        <div><dt>Açık pozisyon</dt><dd>{live.positions.length}</dd></div>
      </dl>
      {limits && limits.daily_loss_limit !== null && <div className="mgxMeter"><div><span>Günlük kayıp limiti</span><b>{money(limits.loss_used)} / {money(limits.daily_loss_limit)} USDT</b></div><i className={limits.loss_limit_hit ? 'bad' : (limits.loss_ratio ?? 0) >= 0.7 ? 'warn' : ''}><u style={{width: `${percent(limits.loss_ratio)}%`}}/></i></div>}
      {limits && limits.daily_profit_target !== null && <div className="mgxMeter"><div><span>Günlük hedef</span><b>{money(Math.max(live.today_net, 0))} / {money(limits.daily_profit_target)} USDT</b></div><i className={limits.target_hit ? 'ok' : ''}><u style={{width: `${percent(limits.target_ratio)}%`}}/></i></div>}
      {limits?.loss_limit_hit && <p className="mgMsg bad" role="status">Günlük kayıp limitine ulaşıldı. Bugün yeni işlem açılmaz.</p>}
      {limits?.target_hit && <p className="mgMsg" role="status">Günlük hedefe ulaşıldı.</p>}
      {live.rules.balance_over && <p className="mgMsg bad" role="status">Hesabındaki para emanet tutarının çok üstünde. Fazlasını çekmezsen ekip yeni işlem açmaz.</p>}
      {live.positions.length > 0 && <ul className="mgTrades">{live.positions.map(row => <li key={row.symbol}><span><b>{row.symbol.replace('USDT', '')}/USDT</b><small>{row.side === 'LONG' ? 'Long' : 'Short'} · {row.leverage ?? '—'}x · {money(row.notional)} USDT</small></span><em className={tone(row.unrealized_pnl)}>{signed(row.unrealized_pnl)}</em></li>)}</ul>}
      <p className="mgxStamp">Son kontrol: {new Date(live.checked_at * 1000).toLocaleTimeString(dateLocale(), {hour: '2-digit', minute: '2-digit'})}</p>
    </>}
  </section>
}

export function StopTeam({accepted, onStopped}: {accepted: boolean; onStopped: () => void}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!accepted) return null
  const stop = async () => {
    setBusy(true); setError('')
    try { await accountRequest('/managed/contract/accept', {method: 'DELETE'}); setConfirm(false); onStopped() }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Durdurulamadı. Tekrar dene.') }
    finally { setBusy(false) }
  }
  return <section className="mgCard mgx mgxStop" aria-labelledby="mgx-stop">
    <h3 id="mgx-stop">Ekibi durdur</h3>
    <p className="mgxText">Onayını geri çekersin ve ekip yeni işlem açamaz. Açık pozisyonlar kendiliğinden kapanmaz; onları Binance'ten kendin kapatabilirsin.</p>
    {!confirm && <button type="button" className="mgxDanger" onClick={() => setConfirm(true)}><OctagonX/> Ekibi şimdi durdur</button>}
    {confirm && <div className="mgRow"><button type="button" className="mgGhost" onClick={() => setConfirm(false)} disabled={busy}>Vazgeç</button><button type="button" className="mgxDanger" onClick={() => void stop()} disabled={busy}>{busy ? 'Durduruluyor…' : 'Evet, durdur'}</button></div>}
    {error && <p className="mgMsg bad" role="status">{error}</p>}
  </section>
}

const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
const shiftMonth = (key: string, step: number) => { const [year, mon] = key.split('-').map(Number); return monthKey(new Date(year, mon - 1 + step, 1)) }
const monthLabel = (key: string) => { const [year, mon] = key.split('-').map(Number); const text = new Date(year, mon - 1, 1).toLocaleDateString(dateLocale(), {month: 'long', year: 'numeric'}); return text.charAt(0).toLocaleUpperCase(dateLocale()) + text.slice(1) }

export function Documents({accepted, version}: {accepted: boolean; version?: string}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const thisMonth = monthKey(new Date())
  const [month, setMonth] = useState(thisMonth)
  const run = async (key: string, path: string, name: string) => {
    setBusy(key); setError('')
    try { await download(path, name) } catch (caught) { setError(caught instanceof Error ? caught.message : 'İndirilemedi.') } finally { setBusy('') }
  }
  return <section className="mgCard mgx mgxDocs" aria-labelledby="mgx-docs">
    <h3 id="mgx-docs">Belgelerim</h3>
    <div className="mgxDoc">
      <i aria-hidden="true"><FileSpreadsheet/></i>
      <div className="mgxDocText"><b>Aylık rapor</b><small>Seçtiğin ayın günlük sonuçları: kazanç, komisyon ve net tutar (CSV dosyası).</small></div>
      <div className="mgxDocMonth" role="group" aria-label="Rapor ayı">
        <button type="button" aria-label="Önceki ay" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft aria-hidden="true"/></button>
        <output aria-live="polite">{monthLabel(month)}</output>
        <button type="button" aria-label="Sonraki ay" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight aria-hidden="true"/></button>
      </div>
      <button type="button" className="mgxDocBtn" disabled={!!busy} onClick={() => void run('report', `/managed/report?month=${encodeURIComponent(month)}&format=csv`, `kais-yonetsin-${month}.csv`)}><Download aria-hidden="true"/>{busy === 'report' ? 'Hazırlanıyor…' : 'İndir'}</button>
    </div>
    <div className="mgxDoc">
      <i aria-hidden="true"><FileText/></i>
      <div className="mgxDocText"><b>Sözleşme kopyası</b><small>{accepted ? <>Onayladığın sözleşmenin kopyası.<br/>{version ? `Sürüm ${version}` : ''}</> : 'Sözleşmeyi onayladıktan sonra kopyasını buradan indirebilirsin.'}</small></div>
      <button type="button" className="mgxDocBtn" disabled={!accepted || !!busy} onClick={() => void run('copy', '/managed/contract/copy', `kais-yonetsin-sozlesme-${version ?? ''}.html`)}><Download aria-hidden="true"/>{busy === 'copy' ? 'Hazırlanıyor…' : 'İndir'}</button>
    </div>
    {error && <p className="mgMsg bad" role="status">{error}</p>}
  </section>
}

export function ManagedFaq({items}: {items: {id: string; q: string; a: string}[]}) {
  return <section className="mgCard mgx mgxFaq" aria-labelledby="mgx-faq"><h3 id="mgx-faq">Sık sorulan sorular</h3>{items.map(item => <details key={item.id}><summary><span>{item.q}</span><ChevronDown aria-hidden="true"/></summary><p>{item.a}</p></details>)}</section>
}

export function KeyGuide({open}: {open?: boolean}) {
  const steps = [
    'Binance\'te Hesap > API Yönetimi bölümüne gir ve "API oluştur"u seç.',
    'Sistem tarafından oluşturulan anahtarı seç ve bir ad ver (örnek: KaisTrade).',
    '"Futures\'ı etkinleştir" kutusunu işaretle.',
    '"Para çekmeyi etkinleştir" kutusunu kesinlikle kapalı bırak. Açıksa sistem anahtarı kabul etmez.',
    'Güvenlik için IP kısıtlaması varsa, KaisTrade\'in gösterdiği IP adresini ekle.',
    'Anahtarı ve gizli anahtarı Master Trade > Bağlantı bölümüne gir. Başka kimseye gönderme.',
  ]
  return <details id="mg-key-guide" className="mgCard mgx mgxGuide" open={open}>
    <summary><i aria-hidden="true"><KeyRound/></i><span><b>Binance anahtarı nasıl açılır?</b><small>6 adımda, para çekme izni kapalı</small></span><ChevronDown aria-hidden="true"/></summary>
    <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
  </details>
}
