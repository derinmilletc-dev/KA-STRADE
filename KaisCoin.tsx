import {useEffect, useRef, useState} from 'react'
import {Check, Copy} from 'lucide-react'
import {currentLang} from './i18n'
import {poolImpact, COINS, type Coin, DECIMALS, KAIS_MINT, poolInfo, type Pool, execute, fromUnits, mintsFor, order, toUnits, tokenInfo, balances, solPrice, usdToAmount, quickUsd, phantomSwapLink, FEE_SOL, type Balances, type Order, type Side, type TokenInfo} from './kais-swap'
import {userSessionToken} from './api'
import {watchWallets, signSwap, type Wallet} from './kais-wallet'
import KaisChart from './KaisChart'
import KaisWallets from './KaisWallets'
import KaisGuide from './KaisGuide'
import KaisPerks from './KaisPerks'
import './kais-coin.css'

const QUICK_SOL = ['0.01', '0.05', '0.1', '0.5']   // SOL fiyatı alınamazsa
const WARN_IMPACT = 5
const MAX_IMPACT = 30

export default function KaisCoin() {
  const en = currentLang() === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const fmt = (n: number, digits = 2) => n.toLocaleString(en ? 'en-US' : 'tr-TR', {maximumFractionDigits: digits})
  const [info, setInfo] = useState<TokenInfo | null>(null)
  const [side, setSide] = useState<Side>('buy')
  const [coin, setCoin] = useState<Coin>('SOL')     // alırken ödenen, satarken alınan coin
  const guest = !userSessionToken()
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<Order | null>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{tone: 'ok' | 'bad' | 'info'; text: string; link?: string} | null>(null)
  const [copied, setCopied] = useState(false)
  const [held, setHeld] = useState<Balances | null>(null)
  const [pool, setPool] = useState<Pool | null>(null)
  const [wallets, setWallets] = useState<Wallet[]>([])
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [sol, setSol] = useState<number | null>(null)   // SOL'ün dolar fiyatı; hazır tutarlar için
  const [more, setMore] = useState(false)   // telefonda tutarı sitede seçmek ya da başka cüzdan
  const phone = /Android|iPhone|iPad/i.test(navigator.userAgent)
  const run = useRef(0)
  useEffect(() => watchWallets(setWallets), [])

  const {inputMint, outputMint} = mintsFor(side, coin)
  const inSymbol = side === 'buy' ? coin : 'KAIS'
  const outSymbol = side === 'buy' ? 'KAIS' : coin
  const outDigits = side === 'buy' ? 0 : coin === 'SOL' ? 6 : 2
  const units = toUnits(amount, DECIMALS[inputMint])

  const errorText = (error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    if (code === 'busy') return L('Takas servisi yoğun. Birkaç saniye sonra tekrar dene.', 'The swap service is busy. Try again in a few seconds.')
    if (code === 'mismatch') return L('Gelen işlem istediğinle uyuşmadı, hiçbir şey imzalatılmadı.', 'The transaction did not match your request, so nothing was signed.')
    if (/reject|denied|cancel/i.test(code)) return L('Cüzdanda onaylamadın.', 'You did not approve it in your wallet.')
    return L('Fiyat alınamadı. Bağlantını kontrol edip tekrar dene.', 'Could not reach the swap service. Check your connection and try again.')
  }

  useEffect(() => { tokenInfo().then(setInfo).catch(() => undefined); poolInfo().then(setPool).catch(() => undefined) }, [])
  const refreshBalances = (key: string) => { balances(key).then(setHeld).catch(() => undefined) }
  useEffect(() => { if (address) refreshBalances(address) }, [address])
  useEffect(() => { solPrice().then(setSol).catch(() => undefined) }, [])
  // Cüzdan uygulamasında SOL alıp geri dönünce bakiye kendiliğinden yenilenir.
  useEffect(() => {
    if (!address) return
    const back = () => { if (document.visibilityState === 'visible') refreshBalances(address) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [address])
  // Yazmayı bitirince fiyat alınır.
  useEffect(() => {
    const id = ++run.current
    setQuote(null)
    if (!units) return
    const timer = window.setTimeout(() => {
      order(side, units, undefined, coin).then(value => { if (run.current === id) setQuote(value) })
        .catch(error => { if (run.current === id) setMessage({tone: 'bad', text: errorText(error)}) })
    }, 700)
    return () => window.clearTimeout(timer)
  }, [side, coin, units])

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

  const impactOf = (value: Order) => value.priceImpact ?? poolImpact(
    value.inputMint === KAIS_MINT ? fromUnits(value.inAmount, DECIMALS[KAIS_MINT]) * (pool?.price ?? 0) : value.inUsdValue ?? null,
    pool?.liquidity ?? null)

  const swap = async () => {
    if (!wallet || !units || !quote || !address) return
    setMessage(null)
    setBusy(L('Hazırlanıyor…', 'Preparing…'))
    try {
      const fresh = await order(side, units, address, coin)
      if (!fresh.transaction) {
        setMessage({tone: 'bad', text: fresh.errorCode === 1 || fresh.errorCode === 2
          ? L('Cüzdanında yeterli bakiye yok. İşlem ücreti için biraz SOL da gerekir.', 'Not enough balance in your wallet. You also need a little SOL for the network fee.')
          : L('Bu tutar için işlem hazırlanamadı. Farklı bir tutar dene.', 'Could not build a transaction for this amount. Try a different amount.')})
        return
      }
      // Fiyat bu arada belirgin kötüleştiyse yeni rakam gösterilir, kullanıcı tekrar basar.
      if (Number(fresh.outAmount) < Number(quote.outAmount) * 0.97 || (impactOf(fresh) ?? Infinity) > MAX_IMPACT) {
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
        poolInfo().then(setPool).catch(() => undefined)
        refreshBalances(address)
      } else setMessage({tone: 'bad', text: L('İşlem gerçekleşmedi. Cüzdanındaki geçmişe bakıp tekrar dene.', 'The swap did not go through. Check your wallet history and try again.'), link})
    } catch (error) {
      setMessage({tone: 'bad', text: errorText(error)})
    } finally {
      setBusy('')
    }
  }

  const copy = () => { void navigator.clipboard?.writeText(KAIS_MINT).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) }) }

  // Etki hesaplanamıyorsa işlem kapalı kalır.
  const known = quote ? impactOf(quote) : null
  const impact = known ?? 0
  const receive = quote ? fromUnits(quote.outAmount, DECIMALS[outputMint]) : null
  const have = held ? held[inSymbol] : null
  // SOL'ün tamamı kullanılmaz; ağ ücreti için biraz bırakılır.
  const max = have != null ? Math.max(0, have - (side === 'buy' && coin === 'SOL' ? FEE_SOL : 0)) : 0
  const short = have != null && Number(amount.replace(',', '.')) > have
  const pick = (value: string) => { setAmount(value); setMessage(null) }
  // Alımda eksik olan: ağ ücreti (ya da SOL ile ödemede tutarın kendisi) için SOL.
  const needsSol = side === 'buy' && held != null && (held.SOL < FEE_SOL || (coin === 'SOL' && short))
  const step = !address ? 0 : needsSol ? 1 : 2
  const usdReady = coin !== 'SOL' || sol != null
  // Tek düğme sıradaki adımı söyler.
  const action = busy || (!units ? L('Tutar yaz', 'Enter an amount') : short ? L(`Yetersiz ${inSymbol}`, `Not enough ${inSymbol}`)
    : !quote ? L('Fiyat alınıyor…', 'Getting the price…') : known == null ? L('Havuz bilgisi alınamadı', 'Pool data unavailable') : impact > MAX_IMPACT ? L('Tutar çok büyük', 'Amount too large')
    : side === 'buy' ? L('KAIS al', 'Buy KAIS') : L('KAIS sat', 'Sell KAIS'))

  // Telefon tarayıcısında cüzdan yok: tek dokunuşla Phantom'un takas ekranı.
  const direct = phone && !wallets.length && !more

  return <section className="kc" data-i18n-skip>

    <div className="kcLeft">
      <KaisChart en={en} current={pool?.price ?? null}>
      <dl className="kcStats">
        <div><dt>{L('Havuz', 'Pool')}</dt><dd>{pool?.liquidity != null ? `$${fmt(pool.liquidity, 0)}` : '—'}</dd></div>
        <div><dt>{L('24s hacim', '24h volume')}</dt><dd>{pool?.volume != null ? `$${fmt(pool.volume, 2)}` : '—'}</dd></div>
        <div><dt>{L('Sahip', 'Holders')}</dt><dd>{info?.holders != null ? fmt(info.holders, 0) : '—'}</dd></div>
      </dl>
      </KaisChart>
    </div>

    <div className="kcRight">
    <div className="kcCard kcBox">
      <div className="kcSides" role="group" aria-label={L('İşlem yönü', 'Direction')}>
        {(['buy', 'sell'] as const).map(value => <button key={value} type="button" aria-pressed={side === value} disabled={Boolean(busy)}
          onClick={() => { setSide(value); setAmount(''); setMessage(null) }}>{value === 'buy' ? L('Al', 'Buy') : L('Sat', 'Sell')}</button>)}
      </div>
      {direct ? <div className="kcDirect">
        <div className="kcCoins" role="group" aria-label={side === 'buy' ? L('Ödeme coini', 'Pay with') : L('Alacağın coin', 'Receive in')}>
          <span>{side === 'buy' ? L('Ödeme', 'Pay with') : L('Karşılığında', 'Receive')}</span>
          {(Object.keys(COINS) as Coin[]).map(value => <button key={value} type="button" aria-pressed={coin === value} onClick={() => { setCoin(value); setQuote(null); setAmount('') }}>{value}</button>)}
        </div>
        <a className="kcMain" data-side={side} href={phantomSwapLink(side, coin)} target="_blank" rel="noopener noreferrer">{side === 'buy' ? L('Phantom’da KAIS al', 'Buy KAIS in Phantom') : L('Phantom’da KAIS sat', 'Sell KAIS in Phantom')}</a>
        <p>{L('Phantom açılır, KAIS seçili gelir. Tutarı yaz ve onayla.', 'Phantom opens with KAIS selected. Enter the amount and confirm.')}</p>
        <p>{L('Havuz çok küçük: küçük tutarla dene ve onaylamadan önce fiyat etkisine bak.', 'The pool is very small: start small and check the price impact before confirming.')}</p>
        <button type="button" className="kcLink" onClick={() => setMore(true)}>{L('Başka cüzdan ya da tutarı burada seç', 'Another wallet, or set the amount here')}</button>
      </div> : <>
      {side === 'buy' && <ol className="kcSteps">{[L('Cüzdan', 'Wallet'), 'SOL', 'KAIS'].map((name, index) =>
        <li key={name} aria-current={index === step ? 'step' : undefined} data-done={index < step && (index === 0 || held != null) || undefined}><i>{index + 1}</i>{name}</li>)}</ol>}
      <div className="kcField"><span>{L('Vereceğin', 'You pay')}{have != null && <em>{L('Bakiye', 'Balance')}: {fmt(have, side === 'sell' ? 0 : coin === 'SOL' ? 4 : 2)}</em>}</span>
        <input inputMode="decimal" placeholder="0" value={amount} disabled={Boolean(busy)} aria-label={L('Vereceğin', 'You pay')} onChange={event => { setAmount(event.target.value); setMessage(null) }}/>
        {side === 'buy' ? <div className="kcCoins" role="group" aria-label={side === 'buy' ? L('Ödeme coini', 'Pay with') : L('Alacağın coin', 'Receive in')}>
          {(Object.keys(COINS) as Coin[]).map(value => <button key={value} type="button" aria-pressed={coin === value} disabled={Boolean(busy)}
            onClick={() => { setCoin(value); setQuote(null); setAmount(''); setMessage(null) }}>{value}</button>)}
        </div> : <b>{inSymbol}</b>}
      </div>
      <div className="kcQuick">{side === 'buy'
        ? usdReady
          ? quickUsd(pool?.liquidity ?? null, MAX_IMPACT).map(usd => { const value = usdToAmount(usd, coin, sol)!; return <button key={usd} type="button" aria-pressed={amount === value} disabled={Boolean(busy)} onClick={() => pick(value)}>${usd}</button> })
          : QUICK_SOL.map(value => <button key={value} type="button" aria-pressed={amount === value} disabled={Boolean(busy)} onClick={() => pick(value)}>{value}</button>)
        : [25, 50, 75, 100].map(part => <button key={part} type="button" disabled={Boolean(busy) || !max} onClick={() => pick(String(Math.floor(max * part) / 100))}>%{part}</button>)}</div>
      <div className="kcField kcOut"><span>{L('Alacağın', 'You get')}</span>
        <output>{receive != null ? fmt(receive, outDigits) : units ? '…' : '0'}</output>
        {side === 'sell' ? <div className="kcCoins" role="group" aria-label={side === 'buy' ? L('Ödeme coini', 'Pay with') : L('Alacağın coin', 'Receive in')}>
          {(Object.keys(COINS) as Coin[]).map(value => <button key={value} type="button" aria-pressed={coin === value} disabled={Boolean(busy)}
            onClick={() => { setCoin(value); setQuote(null); setAmount(''); setMessage(null) }}>{value}</button>)}
        </div> : <b>{outSymbol}</b>}
      </div>
      {quote && <ul className="kcDetail">
        {quote.inUsdValue != null && <li><span>{L('Yaklaşık değeri', 'Approx. value')}</span><b>${fmt(quote.inUsdValue, 2)}</b></li>}
        <li><span>{L('En az alacağın', 'Minimum received')}</span><b>{fmt(fromUnits(quote.otherAmountThreshold, DECIMALS[outputMint]), outDigits)} {outSymbol}</b></li>
        <li data-high={impact > WARN_IMPACT || undefined}><span>{L('Fiyata etkin', 'Price impact')}</span><b>{known == null ? '—' : en ? `${fmt(impact)}%` : `%${fmt(impact)}`}</b></li>
      </ul>}
      {impact > MAX_IMPACT ? <p className="kcNote bad">{L('Bu tutar küçük havuz için çok büyük. Daha küçük bir tutar gir.', 'This amount is too large for the small pool. Enter a smaller amount.')}</p>
        : impact > WARN_IMPACT && <p className="kcNote warn">{L('Bu işlem fiyatı belirgin şekilde oynatır; paranın bir kısmı bu farka gider.', 'This trade moves the price noticeably; part of your money is lost to that difference.')}</p>}

      {needsSol && <p className="kcNote warn">{L('Cüzdanında yeterli SOL yok. Cüzdan uygulamanda “Al” (Buy) ile kartla SOL alıp bu sayfaya dönebilirsin; ülkene ve bankana göre değişir.', 'Not enough SOL in your wallet. You can buy SOL by card with “Buy” in your wallet app and come back here; availability depends on your country and bank.')} <button type="button" onClick={() => refreshBalances(address)}>{L('Bakiyeyi yenile', 'Refresh balance')}</button></p>}

      {address
        ? <button type="button" className="kcMain" data-side={side} disabled={Boolean(busy) || !quote || short || known == null || impact > MAX_IMPACT} onClick={() => void swap()}>{action}</button>
        : <KaisWallets en={en} wallets={wallets} onPick={item => void connect(item)}/>}

      </>}

      {guest && <p className="kcHint">{L('İşlem yaparak ', 'By trading you accept the ')}<a href="/terms" target="_blank" rel="noopener noreferrer">{L('Kullanım Şartları’nı ve riskleri', 'Terms and the risks')}</a>{L(' kabul etmiş olursun.', '.')}</p>}

      {address && <p className="kcAddr">{wallet?.name}: {address.slice(0, 4)}…{address.slice(-4)} <button type="button" disabled={Boolean(busy)} onClick={leave}>{L('Değiştir', 'Change')}</button></p>}
      {message && <p className={`kcNote ${message.tone === 'ok' ? 'ok' : message.tone === 'bad' ? 'bad' : 'warn'}`} role="status">{message.text}{message.link && <> <a href={message.link} target="_blank" rel="noopener noreferrer">{L('İşlemi gör', 'View transaction')}</a></>}</p>}
    </div>

    <KaisPerks en={en} wallet={wallet} address={address}/>

    <KaisGuide en={en} open={false}/>

    <button type="button" className="kcCopy" onClick={copy}><span><small>{L('Coin adresi', 'Token address')}</small><b>{KAIS_MINT.slice(0, 10)}…{KAIS_MINT.slice(-10)}</b></span><em className={copied ? 'ok' : ''}>{copied ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}{copied ? L('Kopyalandı', 'Copied') : L('Kopyala', 'Copy')}</em></button>
    <p className="kcFoot">{L('Jupiter ile, kendi cüzdanından.', 'Via Jupiter, from your own wallet.')} <a href="/terms" target="_blank" rel="noopener noreferrer">{L('Riskler ve koşullar', 'Risks and terms')}</a></p>
    </div>
  </section>
}
