import {useEffect, useRef, useState} from 'react'
import {ArrowUpRight, Check, Copy, Wallet as WalletIcon} from 'lucide-react'
import {currentLang} from './i18n'
import {DECIMALS, KAIS_MINT, KAIS_POOL, execute, fromUnits, mintsFor, order, toUnits, tokenInfo, balances, type Balances, type Order, type Side, type TokenInfo} from './kais-swap'
import {watchWallets, signSwap, type Wallet} from './kais-wallet'
import KaisChart, {price} from './KaisChart'
import './kais-coin.css'

const QUICK = ['0.01', '0.05', '0.1', '0.5']
const WARN_IMPACT = 5
const MAX_IMPACT = 30

export default function KaisCoin() {
  const en = currentLang() === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const fmt = (n: number, digits = 2) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: digits})
  const [info, setInfo] = useState<TokenInfo | null>(null)
  const [side, setSide] = useState<Side>('buy')
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<Order | null>(null)
  const [address, setAddress] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{tone: 'ok' | 'bad' | 'info'; text: string; link?: string} | null>(null)
  const [copied, setCopied] = useState(false)
  const [held, setHeld] = useState<Balances | null>(null)
  const [wallets, setWallets] = useState<Wallet[]>([])
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const run = useRef(0)
  useEffect(() => watchWallets(setWallets), [])

  const {inputMint, outputMint} = mintsFor(side)
  const inSymbol = side === 'buy' ? 'SOL' : 'KAIS'
  const outSymbol = side === 'buy' ? 'KAIS' : 'SOL'
  const units = toUnits(amount, DECIMALS[inputMint])

  const errorText = (error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    if (code === 'busy') return L('Takas servisi yoğun. Birkaç saniye sonra tekrar dene.', 'The swap service is busy. Try again in a few seconds.')
    if (code === 'mismatch') return L('Gelen işlem istediğinle uyuşmadı, hiçbir şey imzalatılmadı.', 'The transaction did not match your request, so nothing was signed.')
    if (/reject|denied|cancel/i.test(code)) return L('Cüzdanda onaylamadın.', 'You did not approve it in your wallet.')
    return L('Fiyat alınamadı. Bağlantını kontrol edip tekrar dene.', 'Could not reach the swap service. Check your connection and try again.')
  }

  useEffect(() => { tokenInfo().then(setInfo).catch(() => undefined) }, [])
  const refreshBalances = (key: string) => { balances(key).then(setHeld).catch(() => undefined) }
  useEffect(() => { if (address) refreshBalances(address) }, [address])
  // Yazmayı bitirince fiyat alınır.
  useEffect(() => {
    const id = ++run.current
    setQuote(null)
    if (!units) return
    const timer = window.setTimeout(() => {
      order(side, units).then(value => { if (run.current === id) setQuote(value) })
        .catch(error => { if (run.current === id) setMessage({tone: 'bad', text: errorText(error)}) })
    }, 700)
    return () => window.clearTimeout(timer)
  }, [side, units])

  const connect = async (chosen: Wallet) => {
    setMessage(null)
    try {
      setAddress(await chosen.connect())
      setWallet(chosen)
    } catch {
      setMessage({tone: 'bad', text: L('Cüzdan bağlanmadı.', 'The wallet was not connected.')})
    }
  }
  const leave = () => { setWallet(null); setAddress(''); setHeld(null); setMessage(null) }

  const swap = async () => {
    if (!wallet || !units || !quote || !address) return
    setMessage(null)
    setBusy(L('Hazırlanıyor…', 'Preparing…'))
    try {
      const fresh = await order(side, units, address)
      if (!fresh.transaction) {
        setMessage({tone: 'bad', text: fresh.errorCode === 1 || fresh.errorCode === 2
          ? L('Cüzdanında yeterli bakiye yok. İşlem ücreti için biraz SOL da gerekir.', 'Not enough balance in your wallet. You also need a little SOL for the network fee.')
          : L('Bu tutar için işlem hazırlanamadı. Farklı bir tutar dene.', 'Could not build a transaction for this amount. Try a different amount.')})
        return
      }
      // Fiyat bu arada belirgin kötüleştiyse yeni rakam gösterilir, kullanıcı tekrar basar.
      if (Number(fresh.outAmount) < Number(quote.outAmount) * 0.97 || fresh.priceImpact > MAX_IMPACT) {
        setQuote(fresh)
        setMessage({tone: 'info', text: L('Fiyat değişti. Yeni tutara bakıp tekrar bas.', 'The price changed. Check the new amount and press again.')})
        return
      }
      setBusy(L('Cüzdanında onayla…', 'Approve in your wallet…'))
      const signed = await signSwap(wallet, fresh.transaction, address)
      setBusy(L('Gönderiliyor…', 'Sending…'))
      // Gönderim başladıktan sonraki hata "başarısız" sayılmaz: işlem zincire ulaşmış olabilir.
      const result = await execute(signed, fresh.requestId, fresh.lastValidBlockHeight)
        .catch(() => null)
      if (!result) {
        setMessage({tone: 'info', text: L('Sonuç alınamadı. Tekrar denemeden önce cüzdanındaki işlem geçmişine bak.', 'No result came back. Check your wallet history before trying again.')})
        setAmount('')
        return
      }
      const link = result.signature ? `https://solscan.io/tx/${result.signature}` : undefined
      if (result.status === 'Success') {
        setMessage({tone: 'ok', text: L('İşlem tamamlandı.', 'Swap completed.'), link})
        setAmount('')
        tokenInfo().then(setInfo).catch(() => undefined)
        refreshBalances(address)
      } else setMessage({tone: 'bad', text: L('İşlem gerçekleşmedi. Cüzdanındaki geçmişe bakıp tekrar dene.', 'The swap did not go through. Check your wallet history and try again.'), link})
    } catch (error) {
      setMessage({tone: 'bad', text: errorText(error)})
    } finally {
      setBusy('')
    }
  }

  const copy = () => { void navigator.clipboard?.writeText(KAIS_MINT).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) }) }
  const phone = /iPhone|iPad|Android/i.test(navigator.userAgent)
  const here = encodeURIComponent(`${window.location.origin}/kais`)
  const ref = encodeURIComponent(window.location.origin)
  const apps = phone
    ? [['Phantom', `https://phantom.app/ul/browse/${here}?ref=${ref}`], ['Solflare', `https://solflare.com/ul/v1/browse/${here}?ref=${ref}`], ['Backpack', `https://backpack.app/ul/v1/browse/${here}?ref=${ref}`]]
    : [['Phantom', 'https://phantom.app/download'], ['Solflare', 'https://solflare.com/download'], ['Backpack', 'https://backpack.app/download']]
  const impact = quote?.priceImpact ?? 0
  const share = info?.topHolders
  const receive = quote ? fromUnits(quote.outAmount, DECIMALS[outputMint]) : null
  const have = held ? held[inSymbol] : null
  // SOL'ün tamamı kullanılmaz; ağ ücreti için biraz bırakılır.
  const max = have != null ? Math.max(0, have - (side === 'buy' ? 0.005 : 0)) : 0
  const short = have != null && Number(amount.replace(',', '.')) > have
  const pick = (value: string) => { setAmount(value); setMessage(null) }
  // Tek düğme sıradaki adımı söyler.
  const action = busy || (!units ? L('Tutar yaz', 'Enter an amount') : short ? L(`Yetersiz ${inSymbol}`, `Not enough ${inSymbol}`)
    : !quote ? L('Fiyat alınıyor…', 'Getting the price…') : impact > MAX_IMPACT ? L('Tutar çok büyük', 'Amount too large')
    : !accepted ? L('Alttaki kutuyu onayla', 'Tick the box below') : side === 'buy' ? L('KAIS al', 'Buy KAIS') : L('KAIS sat', 'Sell KAIS'))

  return <section className="kc" data-i18n-skip>
    <header className="kcHead">
      <div><h1>KAIS Coin</h1><small>KAIS / SOL · Solana</small></div>
      <b>{info?.usdPrice ? price(info.usdPrice) : '—'}</b>
    </header>

    <div className="kcLeft">
      <KaisChart en={en}/>
      <dl className="kcCard kcStats">
        <div><dt>{L('Havuz', 'Pool')}</dt><dd>{info?.liquidity != null ? `$${fmt(info.liquidity, 0)}` : '—'}</dd></div>
        <div><dt>{L('Sahip', 'Holders')}</dt><dd>{info?.holders != null ? fmt(info.holders, 0) : '—'}</dd></div>
        <div><dt>{L('İlk 10’un payı', 'Top 10 hold')}</dt><dd>{share != null ? `%${fmt(share, 0)}` : '—'}</dd></div>
      </dl>
    </div>

    <div className="kcRight">
    <div className="kcCard kcBox">
      <div className="kcSides" role="group" aria-label={L('İşlem yönü', 'Direction')}>
        {(['buy', 'sell'] as const).map(value => <button key={value} type="button" aria-pressed={side === value} disabled={Boolean(busy)}
          onClick={() => { setSide(value); setAmount(''); setMessage(null) }}>{value === 'buy' ? L('Al', 'Buy') : L('Sat', 'Sell')}</button>)}
      </div>
      <label className="kcField"><span>{L('Vereceğin', 'You pay')}{have != null && <em>{L('Bakiye', 'Balance')}: {fmt(have, side === 'buy' ? 4 : 0)}</em>}</span>
        <input inputMode="decimal" placeholder="0" value={amount} disabled={Boolean(busy)} onChange={event => { setAmount(event.target.value); setMessage(null) }}/>
        <b>{inSymbol}</b>
      </label>
      <div className="kcQuick">{side === 'buy'
        ? QUICK.map(value => <button key={value} type="button" aria-pressed={amount === value} disabled={Boolean(busy)} onClick={() => pick(value)}>{value}</button>)
        : [25, 50, 75, 100].map(part => <button key={part} type="button" disabled={Boolean(busy) || !max} onClick={() => pick(String(Math.floor(max * part) / 100))}>%{part}</button>)}</div>
      <div className="kcField kcOut"><span>{L('Alacağın (yaklaşık)', 'You get (approx.)')}</span>
        <output>{receive != null ? fmt(receive, side === 'buy' ? 0 : 6) : units ? '…' : '0'}</output>
        <b>{outSymbol}</b>
      </div>
      {quote && <ul className="kcDetail">
        {quote.inUsdValue != null && <li><span>{L('Yaklaşık değeri', 'Approx. value')}</span><b>${fmt(quote.inUsdValue, 2)}</b></li>}
        <li><span>{L('En az alacağın', 'Minimum received')}</span><b>{fmt(fromUnits(quote.otherAmountThreshold, DECIMALS[outputMint]), side === 'buy' ? 0 : 6)} {outSymbol}</b></li>
        <li data-high={impact > WARN_IMPACT || undefined}><span>{L('Fiyata etkin', 'Price impact')}</span><b>%{fmt(impact)}</b></li>
      </ul>}
      {impact > MAX_IMPACT ? <p className="kcNote bad">{L('Bu tutar küçük havuz için çok büyük. Daha küçük bir tutar gir.', 'This amount is too large for the small pool. Enter a smaller amount.')}</p>
        : impact > WARN_IMPACT && <p className="kcNote warn">{L('Bu işlem fiyatı belirgin şekilde oynatır; paranın bir kısmı bu farka gider.', 'This trade moves the price noticeably; part of your money is lost to that difference.')}</p>}

      {address
        ? <button type="button" className="kcMain" data-side={side} disabled={Boolean(busy) || !accepted || !quote || short || impact > MAX_IMPACT} onClick={() => void swap()}>{action}</button>
        : <div className="kcWallets">
            <p>{wallets.length ? L('Cüzdanını seç', 'Choose your wallet') : phone ? L('Cüzdanında aç', 'Open in your wallet') : L('Bir Solana cüzdanı kur', 'Install a Solana wallet')}</p>
            {wallets.length
              ? wallets.map(item => <button key={item.name} type="button" onClick={() => void connect(item)}>{item.icon ? <img src={item.icon} alt=""/> : <WalletIcon aria-hidden="true"/>}<span>{item.name}</span></button>)
              : apps.map(([name, href]) => <a key={name} href={href} target="_blank" rel="noopener noreferrer"><WalletIcon aria-hidden="true"/><span>{name}</span></a>)}
          </div>}
      <label className="kcAccept"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)}/>
        <span>{L('KAIS, KaisTrade kurucusunun coinidir ve coinlerin büyük kısmı ondadır. Havuz çok küçük; paramın tamamını kaybedebileceğimi biliyorum.',
          'KAIS is the KaisTrade founder’s own coin and he holds most of the supply. The pool is very small; I understand I can lose all my money.')}</span></label>

      {address && <p className="kcAddr">{wallet?.name}: {address.slice(0, 4)}…{address.slice(-4)} <button type="button" disabled={Boolean(busy)} onClick={leave}>{L('Değiştir', 'Change')}</button></p>}
      {!address && !wallets.length && phone && <p className="kcAddr">{L('Cüzdanın içinde KaisTrade’e bir kez daha giriş yapman gerekir.', 'You will need to sign in to KaisTrade once more inside the wallet.')}</p>}
      {message && <p className={`kcNote ${message.tone === 'ok' ? 'ok' : message.tone === 'bad' ? 'bad' : 'warn'}`} role="status">{message.text}{message.link && <> <a href={message.link} target="_blank" rel="noopener noreferrer">{L('İşlemi gör', 'View transaction')}</a></>}</p>}
    </div>

    <div className="kcLinks">
      <button type="button" onClick={copy}><span><small>{L('Coin adresi', 'Token address')}</small><b>{KAIS_MINT.slice(0, 8)}…{KAIS_MINT.slice(-8)}</b></span>{copied ? <Check aria-label={L('Kopyalandı', 'Copied')}/> : <Copy aria-label={L('Kopyala', 'Copy')}/>}</button>
      <a href={`https://dexscreener.com/solana/${KAIS_POOL}`} target="_blank" rel="noopener noreferrer"><span><b>{L('Tüm işlemleri gör', 'See all trades')}</b></span><ArrowUpRight aria-hidden="true"/></a>
      <a href="https://www.instagram.com/kaiscoin" target="_blank" rel="noopener noreferrer"><span><b>Instagram · @kaiscoin</b></span><ArrowUpRight aria-hidden="true"/></a>
    </div>
    <p className="kcFoot">{L('Al-sat Jupiter üzerinden, kendi cüzdanınla yapılır. KaisTrade paranı tutmaz, işlem geri alınamaz. Yatırım tavsiyesi değildir.',
      'Swaps go through Jupiter with your own wallet. KaisTrade never holds your funds and swaps cannot be reversed. This is not investment advice.')}</p>
    </div>
  </section>
}
