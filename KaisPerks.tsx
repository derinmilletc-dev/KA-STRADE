import {useEffect, useState} from 'react'
import {ChevronDown, Download, Share2} from 'lucide-react'
import {API_BASE, userSessionToken} from './api'
import {signText, type Wallet} from './kais-wallet'
import {cardBlob} from './kais-card'

export type Perks = {min_kais: number; discount_pct: number; wallet: string | null; balance: number | null; eligible: boolean; ready: boolean; plans: Record<string, string>}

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
  const [name, setName] = useState('')
  const [preview, setPreview] = useState('')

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
  // iPhone'da dosya bağlantısıyla indirme hata verir: paylaşım menüsü ("Görseli Kaydet") açılır,
  // o da yoksa belge ekranda gösterilir ve basılı tutularak kaydedilir.
  const card = async (share: boolean) => {
    setError(''); setPreview('')
    try {
      const blob = await cardBlob({en, name: name.trim(), wallet: perks.wallet!, balance: perks.balance ?? perks.min_kais, discount: perks.discount_pct})
      const file = new File([blob], 'kais-uyelik-belgesi.png', {type: 'image/png'})
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      if ((share || ios) && navigator.canShare?.({files: [file]})) {
        try { await navigator.share({files: [file]}); return }
        catch (failure) { if ((failure as Error).name === 'AbortError') return }
      }
      if (ios) {
        const reader = new FileReader()
        reader.onload = () => setPreview(String(reader.result))
        reader.readAsDataURL(blob)
        return
      }
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = file.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    } catch { setError(L('Belge hazırlanamadı. Tekrar dene.', 'Could not create the certificate. Try again.')) }
  }
  const progress = Math.min(100, ((perks.balance ?? 0) / perks.min_kais) * 100)

  // İndirim zaten açıksa kart kapalı gelir; yapılacak bir iş varsa açık durur.
  const settled = Boolean(perks.wallet && perks.eligible && perks.ready)
  return <details className="kcCard kcPerks" open={!settled}>
    <summary><b>{L('KAIS üye avantajı', 'KAIS holder perk')}</b><em>{L(`%${perks.discount_pct} indirim`, `${perks.discount_pct}% off`)}{settled && ' ✓'}</em><ChevronDown aria-hidden="true"/></summary>
    <div className="kcPerksBody">
    <p>{L(`${fmt(perks.min_kais)} KAIS tuttuğun sürece abonelik %${perks.discount_pct} indirimli. Bakiyene her ödemede bakılır.`,
      `Hold ${fmt(perks.min_kais)} KAIS and your subscription is ${perks.discount_pct}% off. Your balance is checked at each payment.`)}</p>

    {perks.wallet ? <>
      <div className="kcBar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{width: `${progress}%`}}/></div>
      <p className="kcHave"><span>{perks.wallet.slice(0, 4)}…{perks.wallet.slice(-4)}</span><b>{fmt(Math.floor(perks.balance ?? 0))} / {fmt(perks.min_kais)} KAIS</b></p>
      {perks.eligible ? <>
        <p className={`kcNote ${perks.ready ? 'ok' : 'warn'}`}>{perks.ready ? L('İndirimin açık. Abonelik ödemesinde kendiliğinden uygulanır.', 'Your discount is on. It applies automatically when you pay.')
          : L('Şartı sağlıyorsun. İndirim ödemede çok yakında açılacak.', 'You qualify. The discount will be switched on at checkout very soon.')}</p>
        <input className="kcName" value={name} maxLength={28} onChange={event => setName(event.target.value)} placeholder={L('Adın (isteğe bağlı)', 'Name (optional)')} aria-label={L('Belgedeki ad', 'Name on certificate')}/>
        <div className="kcShare">
          <button type="button" className="kcMain" onClick={() => void card(true)}><Share2 aria-hidden="true"/>{L('Üyelik belgesini paylaş', 'Share your certificate')}</button>
          <button type="button" className="kcIcon" onClick={() => void card(false)} aria-label={L('Belgeyi indir', 'Download certificate')}><Download aria-hidden="true"/></button>
        </div>
        {preview && <><img className="kcPreview" src={preview} alt={L('Üyelik belgen', 'Your certificate')}/><p className="kcHint">{L('Kaydetmek için görsele basılı tut.', 'Press and hold the image to save it.')}</p></>}
      </> : <p className="kcNote warn">{L(`İndirim için ${fmt(Math.ceil(perks.min_kais - (perks.balance ?? 0)))} KAIS daha gerekiyor.`, `${fmt(Math.ceil(perks.min_kais - (perks.balance ?? 0)))} more KAIS needed for the discount.`)}</p>}
      <button type="button" className="kcLink" disabled={busy} onClick={() => void run(() => perksRequest<Perks>('/wallet', {method: 'DELETE'}))}>{L('Cüzdanı kaldır', 'Remove wallet')}</button>
    </> : address
      ? <button type="button" className="kcMain" disabled={busy} onClick={() => void verify()}>{busy ? L('Cüzdanında onayla…', 'Approve in your wallet…') : L('Cüzdanımı doğrula', 'Verify my wallet')}</button>
      : <p className="kcHint">{L('Başlamak için yukarıdan cüzdanını bağla, sonra burada doğrula. İmza para göndermez.', 'Connect your wallet above, then verify it here. The signature moves no funds.')}</p>}
    {error && <p className="kcNote bad" role="alert">{error}</p>}
    </div>
  </details>
}
