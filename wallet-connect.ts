// WalletConnect: Safari'den ya da bilgisayardan çıkmadan, telefondaki cüzdan uygulamasıyla bağlanma. İmza istenmez.
// Kütüphane yalnız kullanılınca yüklenir. Proje kimliği herkese açıktır (gizli anahtar değildir).
import type UniversalProvider from '@walletconnect/universal-provider'
import type {EvmWallet} from './wallet-detect'

const PROJECT_ID = '121724ca2de9368a5b67fb43ca239d8a'
const CHAINS = [42161, 1, 421614]

// Uygulamayı açan bağlantılar; eşleşme adresi (wc:...) sona eklenir.
const SCHEMES: Record<string, string> = {metamask: 'metamask://', trust: 'trust://', okx: 'okx://main/', bitget: 'bitkeep://'}
export const wcApps = Object.keys(SCHEMES)
export const wcLink = (app: string, uri: string) => SCHEMES[app] ? `${SCHEMES[app]}wc?uri=${encodeURIComponent(uri)}` : uri

export const onPhone = () => /Android|iPhone|iPad/i.test(navigator.userAgent)

let ready: Promise<UniversalProvider> | null = null
export function loadWalletConnect(): Promise<UniversalProvider> {
  return ready ??= import('@walletconnect/universal-provider').then(module => module.default.init({
    projectId: PROJECT_ID, telemetryEnabled: false,
    metadata: {name: 'KaisTrade', description: 'KaisTrade', url: window.location.origin, icons: [`${window.location.origin}/favicon-192x192.png`]},
  })).catch(error => { ready = null; throw error })
}

const accounts = (provider: UniversalProvider) => provider.session?.namespaces.eip155?.accounts ?? []

/** İmza istenince cüzdan uygulamasını öne getirmek için bağlantı. */
export async function walletAppLink(app: string): Promise<string> {
  const redirect = (await loadWalletConnect()).session?.peer.metadata.redirect
  return redirect?.native || redirect?.universal || SCHEMES[app] || ''
}

const SIGNING = ['eth_signTypedData_v4']

/** Bağlanmış oturumdaki adres. İmza yalnız `signing` ile (test ağı işlem sayfası) istenebilir. */
export function walletConnectWallet(app: string, name: string, signing = false): EvmWallet {
  return {name, wc: app, provider: {request: async ({method, params}) => {
    const provider = await loadWalletConnect()
    const [, chain, address] = accounts(provider)[0]?.split(':') ?? []
    if (!address) throw new Error('wc-session')
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address]
    if (!signing) throw new Error('read-only')
    if (method === 'eth_chainId') return `0x${Number(chain).toString(16)}`
    const answer = provider.request({method, params}, `eip155:${chain}`)
    if (SIGNING.includes(method) && onPhone()) void walletAppLink(app).then(link => { if (link) window.location.href = link })
    return answer
  }}}
}

/** Yeni eşleşme başlatır. `show` eşleşme adresini verir; cüzdan onaylayınca söz tamamlanır. */
export async function pairWalletConnect(show: (uri: string) => void, signing = false): Promise<void> {
  const provider = await loadWalletConnect()
  if (provider.session) await provider.disconnect().catch(() => undefined)
  provider.on('display_uri', show)
  try {
    await provider.connect({optionalNamespaces: {eip155: {chains: CHAINS.map(id => `eip155:${id}`), methods: signing ? ['eth_signTypedData_v4', 'personal_sign'] : ['personal_sign'], events: ['chainChanged', 'accountsChanged']}}})
  } finally { provider.removeListener('display_uri', show) }
  if (!accounts(provider).length) throw new Error('wc-session')
}

export function cancelWalletConnect() { void ready?.then(provider => { if (!provider.session) provider.abortPairingAttempt() }).catch(() => undefined) }
export function endWalletConnect() { void loadWalletConnect().then(provider => provider.session && provider.disconnect()).catch(() => undefined) }
