import {useEffect, useState} from 'react'
import {ChevronDown} from 'lucide-react'
import {API_BASE, userSessionToken} from './api'
import {signText, type Wallet} from './kais-wallet'

export type Perks = {min_kais: number; discount_pct: number; wallet: string | null; balance: number | null; eligible: boolean; ready: boolean; plans: Record<string, string>; certificate_sent?: boolean}

export async function perksRequest<T>(path = '', options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  const token = userSessionToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}/v22/kais/perks${path}`, {...options, headers, cache: 'no-store'})
  const value = await response.json().catch(() => null)
  if (!response.ok || !value) throw new Error(typeof value?.detail === 'string' ? value.detail : '')
  return value as T
}

export default function KaisPerks({en, wallet, address}: {en: boolean; wallet: Wallet | null; address: string}) {
  const L = (tr: string, english: string) => en ? english : tr
  const fmt = (n: number) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: 0})
  const [perks, setPerks] = useState<Perks | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Sunucu henüz güncellenmediyse bölüm hiç görünmez.
  useEffect(() => { if (userSessionToken()) perksRequest<Perks>().then(setPerks).catch(() => undefined) }, [])
  if (!perks) return null

  const run = async (action: () => Promise<Perks>) => {
    setBusy(true); setError('')
    try { setPerks(await action()) }
    catch (failure) {
      const text = failure instanceof Error ? failure.message : ''
      // Sunucu mesajları Türkçedir; İngilizce ekranda tek sade cümle gösterilir.
      setError(!en && text && text !== 'unsupported' ? text
        : text === 'unsupported' ? L('Bu cüzdan imzalamayı desteklemiyor. Phantom ya da Solflare dene.', 'This wallet cannot sign messages. Try Phantom or Solflare.')
        : L('Doğrulanamadı. Tekrar dene.', 'Could not verify. Try again.'))
    } finally { setBusy(false) }
  }
  const verify = () => run(async () => {
    const {issued, message} = await perksRequest<{issued: number; message: string}>('/message')
    const signature = await signText(wallet!, message)
    return perksRequest<Perks>('/wallet', {method: 'POST', body: JSON.stringify({address, issued, signature})})
  })
  const progress = Math.min(100, ((perks.balance ?? 0) / perks.min_kais) * 100)

  // Kart kapalı gelir: sayfanın asıl işi KAIS almak.
  const settled = Boolean(perks.wallet && perks.eligible && perks.ready)
  return <details className="kcCard kcPerks">
    <summary><b>{L('KAIS üye avantajı', 'KAIS holder perk')}</b><em>{L(`%${perks.discount_pct} indirim`, `${perks.discount_pct}% off`)}{settled && ' ✓'}</em><ChevronDown aria-hidden="true"/></summary>
    <div className="kcPerksBody">
    <p>{L(`${fmt(perks.min_kais)} KAIS tuttuğun sürece abonelik %${perks.discount_pct} indirimli. Bakiyene her ödemede bakılır.`,
      `Hold ${fmt(perks.min_kais)} KAIS and your subscription is ${perks.discount_pct}% off. Your balance is checked at each payment.`)} {L('Hak kazanınca üyelik belgen e-postana bir kez gönderilir.', 'Once you qualify, your membership certificate is emailed to you once.')}</p>

    {perks.wallet ? <>
      <div className="kcBar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{width: `${progress}%`}}/></div>
      <p className="kcHave"><span>{perks.wallet.slice(0, 4)}…{perks.wallet.slice(-4)}</span><b>{fmt(Math.floor(perks.balance ?? 0))} / {fmt(perks.min_kais)} KAIS</b></p>
      {perks.eligible ? <>
        <p className={`kcNote ${perks.ready ? 'ok' : 'warn'}`}>{perks.ready ? L('İndirimin açık. Abonelik ödemesinde kendiliğinden uygulanır.', 'Your discount is on. It applies automatically when you pay.')
          : L('Şartı sağlıyorsun. İndirim ödemede çok yakında açılacak.', 'You qualify. The discount will be switched on at checkout very soon.')}</p>
        {perks.certificate_sent && <p>{L('Sana özel üyelik belgen e-postana gönderildi.', 'Your personal membership certificate has been sent to your email.')}</p>}
      </> : <p className="kcNote warn">{L(`İndirim için ${fmt(Math.ceil(perks.min_kais - (perks.balance ?? 0)))} KAIS daha gerekiyor.`, `${fmt(Math.ceil(perks.min_kais - (perks.balance ?? 0)))} more KAIS needed for the discount.`)}</p>}
      <button type="button" className="kcLink" disabled={busy} onClick={() => void run(() => perksRequest<Perks>('/wallet', {method: 'DELETE'}))}>{L('Cüzdanı kaldır', 'Remove wallet')}</button>
    </> : address
      ? <button type="button" className="kcMain" disabled={busy} onClick={() => void verify()}>{busy ? L('Cüzdanında onayla…', 'Approve in your wallet…') : L('Cüzdanımı doğrula', 'Verify my wallet')}</button>
      : <p className="kcHint">{L('Doğrulamak için bu sayfayı cüzdanının içinde ya da eklentili tarayıcıda aç ve cüzdanını bağla. İmza para göndermez.', 'To verify, open this page inside your wallet or in a browser with the extension, and connect. The signature moves no funds.')}</p>}
    {error && <p className="kcNote bad" role="alert">{error}</p>}
    </div>
  </details>
}
