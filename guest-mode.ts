// Üyesiz gezme: ziyaretçi piyasayı üyeyle aynı ekranda görür; hesap isteyen her eylem giriş penceresini açar.
export const LOGIN_EVENT = 'kt-guest-login'
const RETURN_KEY = 'kt-return'
/** Ziyaretçinin açabildiği ekranlar; diğerleri hesaba aittir ve giriş ister. */
export const GUEST_VIEWS: readonly string[] = ['dashboard', 'analyst', 'master-trade', 'trading', 'pricing', 'billing', 'support']
let guest = false
const APP_PATHS = ['/', '/demo', '/analist', '/tarama', '/performans', '/operasyon', '/support', '/ayarlar', '/risk-kasasi', '/pricing', '/billing', '/master-trade']

export const setGuest = (value: boolean) => { guest = value }
export const isGuest = () => guest
export const requireLogin = () => { window.dispatchEvent(new Event(LOGIN_EVENT)) }

const SIGN_IN = /^\/(login|register|forgot-password|reset-password|verify-email|admin)/

/** Girişsiz açılabilen adresler: uygulamanın ekranları. Giriş/doğrulama/davet bağlantıları her zaman giriş kapısına gider. */
export function guestPath(pathname: string, search: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (SIGN_IN.test(path) || !APP_PATHS.includes(path)) return false
  return [...new URLSearchParams(search).keys()].every(key => key === 'tab' || key === 'coin' || key === 'fbclid' || key === 'gclid' || key.startsWith('utm_'))
}

const isAppAddress = (value: string) => { const url = new URL(value, 'http://x'); return value.startsWith('/') && !value.startsWith('//') && value.length < 200 && guestPath(url.pathname, url.search) }

export function rememberReturn(): void {
  try { sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search) } catch { /* kayıt kapalı: girişten sonra ana sayfa */ }
}

/** Girişten sonra ziyaretçinin baktığı ekrana bir kez geri döner. Yalnız uygulamanın kendi adresleri kabul edilir. */
export function takeReturn(currentPath: string): string | null {
  if (!['/', '/login', '/register'].includes(currentPath)) return null
  try {
    const value = sessionStorage.getItem(RETURN_KEY)
    if (value === null) return null
    sessionStorage.removeItem(RETURN_KEY)
    return isAppAddress(value) ? value : null
  } catch { return null }
}

const PUBLIC_MARKET = /^\/api\/(markets$|klines\/|analysis\/|analysis-universe$|market-signals$|v22\/market-calendar$)/

/** Ziyaretçi üyenin uygulamasının aynısını görür. Ağ katında: piyasa verisi ziyaretçi ucundan gelir,
 *  üye/hesap istekleri sunucuya hiç gitmez, bir şey değiştirmek isteyen istek giriş penceresini açar. */
export function installGuestFetch(): void {
  const online = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href)
    if (!url.pathname.startsWith('/api/')) return online(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (url.pathname === '/api/health' || url.pathname.includes('client-errors')) return online(input, init)
    if (method === 'GET' && PUBLIC_MARKET.test(url.pathname)) {
      url.pathname = url.pathname.replace('/api/v22/', '/api/').replace('/api/', '/api/public/guest/')
      return online(url.toString(), init)
    }
    // Emir önizlemesi ekranın kendiliğinden yaptığı hesaptır: giriş penceresi açmaz, sunucuya da gitmez.
    if (method !== 'GET' && method !== 'HEAD' && !url.pathname.endsWith('/ticket/preview')) requireLogin()
    return Promise.resolve(new Response(JSON.stringify({detail: 'Bu işlem için giriş yap.'}), {status: 401, headers: {'Content-Type': 'application/json'}}))
  }
}
