// Cüzdan bulma ve bağlanma. Yalnız cüzdanın adresi okunur: imza istenmez, para hareketi yapılamaz.
import {getAddress} from 'viem'

export type Provider = {request: (args: {method: string; params?: unknown[]}) => Promise<any>}
export type EvmWallet = {name: string; icon?: string; provider: Provider; wc?: string}

/** Tarayıcıdaki cüzdanlar (EIP-6963; eski yöntem de desteklenir). */
export function watchEvmWallets(update: (wallets: EvmWallet[]) => void): () => void {
  const found = new Map<string, EvmWallet>()
  const publish = () => {
    const old = (window as any).ethereum as Provider | undefined
    update(found.size ? [...found.values()] : old ? [{name: 'Cüzdan', provider: old}] : [])
  }
  const listen = (event: Event) => {
    const {info: about, provider} = (event as CustomEvent).detail ?? {}
    if (!provider || typeof about?.name !== 'string') return
    found.set(about.name, {name: about.name, provider, icon: typeof about.icon === 'string' && about.icon.startsWith('data:image/') ? about.icon : undefined})
    publish()
  }
  window.addEventListener('eip6963:announceProvider', listen)
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  const later = window.setTimeout(publish, 500)
  return () => { window.removeEventListener('eip6963:announceProvider', listen); window.clearTimeout(later) }
}

export async function connect(wallet: EvmWallet): Promise<`0x${string}`> {
  const list = await wallet.provider.request({method: 'eth_requestAccounts'}) as string[]
  if (!list?.[0]) throw new Error('wallet')
  return getAddress(list[0])
}
