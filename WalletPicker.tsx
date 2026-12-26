import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {ExternalLink, Wallet as WalletIcon, X} from 'lucide-react'
import {WALLET_ICONS} from './kais-wallet-icons'
import {currentLang} from './i18n'
import * as hl from './wallet-trade'
import './wallet-picker.css'

// [anahtar, ad, kurulum adresi, telefonda cüzdanın içinde açan bağlantı]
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

export default function WalletPicker({onClose, onLinked}: {onClose: () => void; onLinked?: (wallet: hl.EvmWallet, address: `0x${string}`) => void}) {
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

  const android = /Android/i.test(navigator.userAgent)
  const phone = android || /iPhone|iPad/i.test(navigator.userAgent)
  const here = `${window.location.origin}/cuzdan`
  const ref = encodeURIComponent(window.location.origin)
  const found = wallets ?? []
  // Cüzdanın kendi tarayıcısında yalnız o cüzdan listelenir. Trust'ın iPhone'da site tarayıcısı, Rabby'nin telefon bağlantısı yok.
  const others = wallets === null || (phone && found.length) ? [] : APPS.filter(([id, , , browse]) =>
    !found.some(wallet => key(wallet.name) === id) && (!phone || (browse !== null && !(id === 'trust' && !android))))

  const connect = async (wallet: hl.EvmWallet) => {
    setBusy(wallet.name); setFailed(false)
    try {
      const address = await hl.connect(wallet)
      hl.linkWallet({address, name: wallet.name})
      onLinked?.(wallet, address)
      onClose()
    } catch { setFailed(true); setBusy('') }
  }

  return createPortal(<div className="wp" data-i18n-skip onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <section role="dialog" aria-modal="true" aria-label={L('Cüzdan seç', 'Choose a wallet')}>
      <header><h2>{L('Cüzdan seç', 'Choose a wallet')}</h2><button type="button" aria-label={L('Kapat', 'Close')} onClick={onClose}><X aria-hidden="true"/></button></header>
      <ul>
        {found.map(wallet => { const icon = wallet.icon ?? WALLET_ICONS[key(wallet.name) ?? '']; return <li key={wallet.name}>
          <button type="button" disabled={Boolean(busy)} onClick={() => void connect(wallet)}>{icon ? <img src={icon} alt=""/> : <i><WalletIcon aria-hidden="true"/></i>}<span>{wallet.name === 'Cüzdan' ? L('Cüzdan', 'Wallet') : wallet.name}</span><em>{busy === wallet.name ? L('Onayla…', 'Approve…') : L('Bağlan', 'Connect')}</em></button>
        </li> })}
        {others.map(([id, name, install, browse]) => <li key={id}>
          <a href={phone && browse ? browse(here, ref) : install} target="_blank" rel="noopener noreferrer"><img src={WALLET_ICONS[id]} alt=""/><span>{name}</span><em>{phone ? L('Aç', 'Open') : L('Kur', 'Install')}<ExternalLink aria-hidden="true"/></em></a>
        </li>)}
      </ul>
      {failed && <p className="bad" role="status">{L('Bağlanamadı. Cüzdanında onaylayıp tekrar dene.', 'Could not connect. Approve it in your wallet and try again.')}</p>}
      <p>{phone && !found.length ? L('Site, seçtiğin cüzdan uygulamasının içinde açılır.', 'The site opens inside the wallet app you choose.') : L('Paran cüzdanında kalır. Şimdilik deneme modu.', 'Your money stays in your wallet. Test mode for now.')}</p>
    </section>
  </div>, document.querySelector('main.v26App') ?? document.getElementById('root') ?? document.body)
}
