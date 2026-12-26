// Solana cüzdanları. Kurtarma kelimesi ya da özel anahtar siteye hiç gelmez; yalnız imza istenir.
import {VersionedTransaction} from '@solana/web3.js'

export type Wallet = {name: string; icon?: string; connect: () => Promise<string>; sign: (transaction: Uint8Array) => Promise<Uint8Array>; signText?: (text: Uint8Array) => Promise<Uint8Array>}

type Legacy = {connect: () => Promise<unknown>; publicKey?: {toString(): string} | null; signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>; signMessage?: (message: Uint8Array, display?: string) => Promise<{signature: Uint8Array} | Uint8Array>}

/** Eski yöntemle sayfaya kendini ekleyen cüzdan (Phantom, Solflare, Backpack ve benzerleri). */
function legacy(name: string, provider: Legacy): Wallet {
  return {
    name,
    connect: async () => {
      await provider.connect()
      const address = provider.publicKey?.toString()
      if (!address) throw new Error('wallet')
      return address
    },
    sign: async transaction => (await provider.signTransaction(VersionedTransaction.deserialize(transaction))).serialize(),
    signText: provider.signMessage ? async text => { const result = await provider.signMessage!(text, 'utf8'); return result instanceof Uint8Array ? result : result.signature } : undefined,
  }
}

/** Ortak "Wallet Standard" ile kendini tanıtan her Solana cüzdanı. */
function standard(source: any): Wallet | null {
  const connect = source?.features?.['standard:connect']
  const signing = source?.features?.['solana:signTransaction']
  if (!connect || !signing || typeof source.name !== 'string') return null
  const texting = source.features?.['solana:signMessage']
  let account: {address: string} | undefined
  return {
    name: source.name,
    icon: typeof source.icon === 'string' && source.icon.startsWith('data:image/') ? source.icon : undefined,
    connect: async () => {
      const result = await connect.connect()
      account = result?.accounts?.[0] ?? source.accounts?.[0]
      if (!account) throw new Error('wallet')
      return account.address
    },
    sign: async transaction => (await signing.signTransaction({account, transaction, chain: 'solana:mainnet'}))[0].signedTransaction,
    signText: texting ? async message => (await texting.signMessage({account, message}))[0].signature : undefined,
  }
}

/** Cüzdanlar geç de yüklenebilir; her yeni cüzdanda liste yeniden verilir. */
export function watchWallets(update: (wallets: Wallet[]) => void): () => void {
  const found: unknown[] = []
  const publish = () => {
    const list = found.map(standard).filter((wallet): wallet is Wallet => Boolean(wallet))
    const w = window as any
    for (const [name, provider] of [['Phantom', w.phantom?.solana], ['Solflare', w.solflare], ['Backpack', w.backpack], [null, w.solana]] as [string | null, any][]) {
      if (!provider?.signTransaction) continue
      const label = name ?? (list.length ? null : 'Solana')
      if (label && !list.some(wallet => wallet.name.toLowerCase().includes(label.toLowerCase()))) list.push(legacy(label, provider))
    }
    update(list.filter((wallet, index) => list.findIndex(other => other.name === wallet.name) === index))
  }
  const api = {register: (...wallets: unknown[]) => { found.push(...wallets); publish(); return () => undefined }}
  const onRegister = (event: Event) => (event as CustomEvent).detail?.(api)
  window.addEventListener('wallet-standard:register-wallet', onRegister)
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', {detail: api}))
  publish()
  const later = window.setTimeout(publish, 800)
  return () => { window.removeEventListener('wallet-standard:register-wallet', onRegister); window.clearTimeout(later) }
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const toBase64 = (bytes: Uint8Array) => { let s = ''; for (const byte of bytes) s += String.fromCharCode(byte); return btoa(s) }

export async function signText(wallet: Wallet, text: string): Promise<string> {
  if (!wallet.signText) throw new Error('unsupported')
  return toBase64(await wallet.signText(new TextEncoder().encode(text)))
}

export async function signSwap(wallet: Wallet, base64: string, address: string): Promise<string> {
  const bytes = fromBase64(base64)
  const tx = VersionedTransaction.deserialize(bytes)
  const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map(key => key.toBase58())
  if (!signers.includes(address)) throw new Error('mismatch')
  return toBase64(await wallet.sign(bytes))
}
