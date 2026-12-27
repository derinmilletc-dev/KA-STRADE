import {useState} from 'react'
import {ChevronDown, ExternalLink, Wallet as WalletIcon} from 'lucide-react'
import {WALLET_ICONS} from './kais-wallet-icons'
import type {Wallet} from './kais-wallet'

// [anahtar, ad, kurulum adresi, telefonda cüzdanın içinde açan bağlantı]
const APPS: [string, string, string, (url: string, ref: string) => string][] = [
  ['phantom', 'Phantom', 'https://phantom.app/download', (url, ref) => `https://phantom.app/ul/browse/${url}?ref=${ref}`],
  ['solflare', 'Solflare', 'https://solflare.com/download', (url, ref) => `https://solflare.com/ul/v1/browse/${url}?ref=${ref}`],
  ['backpack', 'Backpack', 'https://backpack.app/download', (url, ref) => `https://backpack.app/ul/v1/browse/${url}?ref=${ref}`],
  ['okx', 'OKX Wallet', 'https://web3.okx.com/download', url => `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${url}`)}`],
  ['coinbase', 'Coinbase Wallet', 'https://www.coinbase.com/wallet', url => `https://go.cb-w.com/dapp?cb_url=${url}`],
  ['bitget', 'Bitget Wallet', 'https://web3.bitget.com/en/wallet-download', url => `https://bkcode.vip?action=dapp&url=${url}`],
  ['trust', 'Trust Wallet', 'https://trustwallet.com/download', url => `https://link.trustwallet.com/open_url?coin_id=501&url=${url}`],
]

export default function KaisWallets({en, wallets, onPick}: {en: boolean; wallets: Wallet[]; onPick: (wallet: Wallet) => void}) {
  const [open, setOpen] = useState(false)
  const L = (tr: string, english: string) => en ? english : tr
  const android = /Android/i.test(navigator.userAgent)
  const phone = android || /iPhone|iPad/i.test(navigator.userAgent)
  const here = encodeURIComponent(`${window.location.origin}/kais`)
  const ref = encodeURIComponent(window.location.origin)
  const key = (name: string) => APPS.find(app => name.toLowerCase().includes(app[0]))?.[0]
  // Cüzdanın kendi tarayıcısında yalnız o cüzdan listelenir. Trust'ın iPhone'da site tarayıcısı yok.
  const others = phone && wallets.length ? [] : APPS.filter(([id]) => !wallets.some(wallet => key(wallet.name) === id) && !(id === 'trust' && phone && !android))

  // Telefonda, sayfada cüzdan yoksa tek dokunuşla Phantom; diğerleri listede.
  const quick = phone && !wallets.length ? APPS[0] : null
  const listed = quick ? others.filter(app => app !== quick) : others

  return <div className="kcWallets">
    {quick && <a className="kcMain" href={quick[3](here, ref)} target="_blank" rel="noopener noreferrer"><img src={WALLET_ICONS[quick[0]]} alt=""/>{L('Phantom ile aç', 'Open in Phantom')}</a>}
    <button type="button" className={quick ? 'kcOther' : 'kcMain'} aria-expanded={open} onClick={() => setOpen(value => !value)}>{!quick && <WalletIcon aria-hidden="true"/>}{quick ? L('Başka cüzdan', 'Another wallet') : L('Cüzdan bağla', 'Connect wallet')}<ChevronDown className="kcTurn" aria-hidden="true"/></button>
    {open && <ul className="kcList">
      {wallets.map(wallet => { const icon = wallet.icon ?? WALLET_ICONS[key(wallet.name) ?? '']; return <li key={wallet.name}>
        <button type="button" onClick={() => { setOpen(false); onPick(wallet) }}>{icon ? <img src={icon} alt=""/> : <WalletIcon aria-hidden="true"/>}<span>{wallet.name}</span><em>{L('Bağlan', 'Connect')}</em></button>
      </li> })}
      {listed.map(([id, name, install, browse]) => <li key={id}>
        <a href={phone ? browse(here, ref) : install} target="_blank" rel="noopener noreferrer"><img src={WALLET_ICONS[id]} alt=""/><span>{name}</span><em>{phone ? L('Aç', 'Open') : L('Kur', 'Install')}<ExternalLink aria-hidden="true"/></em></a>
      </li>)}
    </ul>}
    {open && phone && !wallets.length && <p>{L('Sayfa cüzdanın içinde açılır; giriş gerekmez.', 'The page opens inside the wallet; no sign-in needed.')}</p>}
  </div>
}
