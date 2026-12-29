import {useEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronLeft, ExternalLink, QrCode, Wallet as WalletIcon, X} from 'lucide-react'
import {QRCodeSVG} from 'qrcode.react'
import {WALLET_ICONS} from './kais-wallet-icons'
import {currentLang} from './i18n'
import * as hl from './wallet-detect'
import {linkWallet} from './wallet-account'
import * as wc from './wallet-connect'
import './wallet-picker.css'

// [anahtar, ad, kurulum adresi, telefonda cüzdanın içinde açan bağlantı]. wcApps'tekiler telefonda WalletConnect ile bağlanır.
const APPS: [string, string, string, ((url: string, ref: string) => string) | null][] = [
  ['metamask', 'MetaMask', 'https://metamask.io/download', url => `https://metamask.app.link/dapp/${url.replace(/^https?:\/\//, '')}`],
  ['coinbase', 'Coinbase Wallet', 'https://www.coinbase.com/wallet', url => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url)}`],
  ['trust', 'Trust Wallet', 'https://trustwallet.com/download', url => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url)}`],
  ['okx', 'OKX Wallet', 'https://web3.okx.com/download', url => `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`)}`],
  ['phantom', 'Phantom', 'https://phantom.app/download', (url, ref) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${ref}`],
  ['bitget', 'Bitget Wallet', 'https://web3.bitget.com/en/wallet-download', url => `https://bkcode.vip?action=dapp&url=${encodeURIComponent(url)}`],
  ['rabby', 'Rabby', 'https://rabby.io', null],
]
const key = (name: string) => APPS.find(app => name.toLowerCase().includes(app[0]))?.[0]

// onTry verilirse cüzdansız deneme düğmesi de görünür.
// signing: cüzdanla işlem ekranı; imza istenebilir, sanal hesap kaydına dokunulmaz (sayfa cüzdanı kendisi saklar).
export default function WalletPicker({onClose, onLinked, onTry, signing = false}: {onClose: () => void; onLinked?: (wallet: hl.EvmWallet, address: `0x${string}`) => void; onTry?: () => void; signing?: boolean}) {
  const en = currentLang() === 'en'
  const L = (tr: string, english: string) => en ? english : tr
  const [wallets, setWallets] = useState<hl.EvmWallet[] | null>(null)
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => hl.watchEvmWallets(setWallets), [])
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  const phone = wc.onPhone()
  const here = `${window.location.origin}/cuzdan`
  const ref = encodeURIComponent(window.location.origin)
  const found = wallets ?? []
  // Cüzdanın kendi tarayıcısında yalnız o cüzdan listelenir. Rabby'nin telefon bağlantısı yok.
  const inApp = phone && found.length > 0
  const others = wallets === null || inApp ? [] : APPS.filter(([id, , , browse]) =>
    !found.some(wallet => key(wallet.name) === id) && (!phone || browse !== null))

  const finish = async (wallet: hl.EvmWallet) => {
    const address = await hl.connect(wallet)
    if (!signing) linkWallet({address, name: wallet.name, wc: wallet.wc})
    onLinked?.(wallet, address)
    onClose()
  }
  const connect = async (wallet: hl.EvmWallet) => {
    setBusy(wallet.name); setFailed(false)
    try { await finish(wallet) } catch { setFailed(true); setBusy('') }
  }

  // WalletConnect: site burada kalır, cüzdan uygulaması yalnız onay için açılır.
  const [pairing, setPairing] = useState<{app: string; name: string; uri: string} | null>(null)
  const [copied, setCopied] = useState(false)
  const attempt = useRef(0)
  useEffect(() => { wc.loadWalletConnect().catch(() => undefined); return () => { attempt.current++; wc.cancelWalletConnect() } }, [])
  const back = () => { attempt.current++; wc.cancelWalletConnect(); setPairing(null) }
  const pair = async (app: string, name: string) => {
    const mine = ++attempt.current
    setFailed(false); setCopied(false); setPairing({app, name, uri: ''})
    try {
      await wc.pairWalletConnect(uri => {
        if (attempt.current !== mine) return
        setPairing({app, name, uri})
        if (phone && app) window.location.href = wc.wcLink(app, uri)
      }, signing)
      if (attempt.current === mine) await finish(wc.walletConnectWallet(app, name, signing))
    } catch { if (attempt.current === mine) { setFailed(true); setPairing(null) } }
  }
  const copy = () => navigator.clipboard.writeText(pairing!.uri).then(() => setCopied(true)).catch(() => undefined)
  const install = pairing && APPS.find(item => item[0] === pairing.app)?.[2]

  return createPortal(<div className="wp" data-i18n-skip onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <section role="dialog" aria-modal="true" aria-label={L('Cüzdan seç', 'Choose a wallet')}>
      <header>{pairing && <button type="button" aria-label={L('Geri', 'Back')} onClick={back}><ChevronLeft aria-hidden="true"/></button>}<h2>{pairing ? pairing.name : L('Cüzdan seç', 'Choose a wallet')}</h2><button type="button" aria-label={L('Kapat', 'Close')} onClick={onClose}><X aria-hidden="true"/></button></header>
      {pairing ? <div className="wpPair">
        {!pairing.uri ? <p role="status">{L('Hazırlanıyor…', 'Preparing…')}</p> : phone ? <>
          <p>{L('Cüzdan uygulamasında onayla, sonra buraya dön.', 'Approve in your wallet app, then come back here.')}</p>
          <a className="wpOpen" href={wc.wcLink(pairing.app, pairing.uri)}>{pairing.app ? L('Cüzdanı aç', 'Open wallet') : L('Cüzdan uygulamasında aç', 'Open in wallet app')}<ExternalLink aria-hidden="true"/></a>
        </> : <>
          <div className="wpQr"><QRCodeSVG value={pairing.uri} size={220} marginSize={2} title="WalletConnect"/></div>
          <p>{L('Telefonundaki cüzdan uygulamasıyla bu kodu okut.', 'Scan this code with the wallet app on your phone.')}</p>
        </>}
        {pairing.uri && <div className="wpMore"><button type="button" onClick={() => void copy()}>{copied ? L('Kopyalandı', 'Copied') : L('Bağlantıyı kopyala', 'Copy link')}</button>{phone && install && <a href={install} target="_blank" rel="noopener noreferrer">{L('Yüklü değil mi? İndir', 'Not installed? Get it')}</a>}</div>}
      </div> : <>
      <ul>
        {found.map(wallet => { const icon = wallet.icon ?? WALLET_ICONS[key(wallet.name) ?? '']; return <li key={wallet.name}>
          <button type="button" disabled={Boolean(busy)} onClick={() => void connect(wallet)}>{icon ? <img src={icon} alt=""/> : <i><WalletIcon aria-hidden="true"/></i>}<span>{wallet.name === 'Cüzdan' ? L('Cüzdan', 'Wallet') : wallet.name}</span><em>{busy === wallet.name ? L('Onayla…', 'Approve…') : L('Bağlan', 'Connect')}</em></button>
        </li> })}
        {others.map(([id, name, install, browse]) => <li key={id}>
          {phone && wc.wcApps.includes(id)
            ? <button type="button" disabled={Boolean(busy)} onClick={() => void pair(id, name)}><img src={WALLET_ICONS[id]} alt=""/><span>{name}</span><em>{L('Bağlan', 'Connect')}</em></button>
            : <a href={phone && browse ? browse(here, ref) : install} target="_blank" rel="noopener noreferrer"><img src={WALLET_ICONS[id]} alt=""/><span>{name}</span><em>{phone ? L('Aç', 'Open') : L('Kur', 'Install')}<ExternalLink aria-hidden="true"/></em></a>}
        </li>)}
        {wallets !== null && !inApp && <li>
          <button type="button" disabled={Boolean(busy)} onClick={() => void pair('', 'WalletConnect')}><i><QrCode aria-hidden="true"/></i><span>{phone ? L('Diğer cüzdanlar', 'Other wallets') : L('Telefonla bağlan', 'Connect with phone')}</span><em>{phone ? 'WalletConnect' : L('Kod okut', 'Scan code')}</em></button>
        </li>}
      </ul>
      {failed && <p className="bad" role="status">{L('Bağlanamadı. Cüzdanında onaylayıp tekrar dene.', 'Could not connect. Approve it in your wallet and try again.')}</p>}
      {onTry && <button type="button" className="wpTry" onClick={() => { onTry(); onClose() }}>{L('Cüzdansız dene', 'Try without a wallet')}</button>}
      <p>{signing ? L('Gerçek parayla işlem. Verdiğin izinle cüzdandan para çekilemez.', 'Real-money trading. The permission you give cannot withdraw funds.') : L('Sanal parayla işlem. Cüzdanından para çıkmaz, imza istenmez.', 'You trade with virtual money. Nothing leaves your wallet and no signature is asked.')}</p>
      </>}
  </section>
  </div>, document.querySelector('main.v26App') ?? document.getElementById('root') ?? document.body)
}
