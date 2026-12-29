import React, {Suspense, lazy} from 'react'
import ReactDOM from 'react-dom/client'
import TestnetFirstApp from './TestnetFirstApp'
import AppErrorBoundary from './AppErrorBoundary'
import WebAccessGate from './WebAccessGate'
import AuthGate from './AuthGate'
import ConnectionBanner from './ConnectionBanner'
import {applyNotificationExchange} from './frontend/src/notification-link-apply'
import EmailVerificationRoute from './EmailVerificationRoute'
import PublicPolicyPage from './PublicPolicyPage'
import KaisPublic from './KaisPublic'
import { userSessionToken } from './api'
import { publicPolicyForPath } from './compliance-content'
import {applyPageMetadataForPath} from './public-page-metadata'
import {guestPath, installGuestFetch, setGuest} from './guest-mode'
import CopyProtection from './CopyProtection'
import BackToTop from './BackToTop'
import InstallPrompt from './InstallPrompt'
import UpdateBanner from './UpdateBanner'
import './notices.css'
import LanguageToggle from './LanguageToggle'

const GuestApp = lazy(() => import('./GuestApp'))
import './back-button.css'
import { initI18n } from './i18n'
import { installNoZoom } from './no-zoom'
import { MemberAccessProvider } from './premium-access'
import { installAuthorizedFetch, installErrorMonitoring } from './api'
import './frontend/src/binance-demo.css'
import './frontend/src/confirm-modal.css'
import './tokens.css'
import './kt-tokens.css'
import './master-trade-live.css'
import './terminal-theme.css'
import './subscription.css'
import './coin-analysis.css'
import './scanner-modern.css'
import './theme.css'
import './mobile-premium.css'
import './branding-overrides.css'
import './site-background.css'
import './back-to-top.css'
import './market-picker-modern.css'
import './unified-header.css'

import { reloadForNewVersion } from './error-visibility'

installNoZoom()

// Vercel dosya önceliği: admin.* alan adında "/" (ve "/index.html") istekleri yönlendirme kuralına ulaşmadan bu müşteri
// sayfasını açar. Yönetim alanında müşteri uygulaması hiç çalışmaz; "/admin"e geçilir (orada admin.html sunulur).
const adminHost = /^admin\./i.test(window.location.hostname)
if (adminHost) {
  window.location.replace(`/admin${window.location.search}${window.location.hash}`)
} else {
  installAuthorizedFetch()
  window.addEventListener('vite:preloadError', event => { if (reloadForNewVersion()) event.preventDefault() })
  applyPageMetadataForPath(window.location.pathname)
  installErrorMonitoring()
  const publicPolicy = publicPolicyForPath(window.location.pathname)
  // KAIS al-sat girişsiz de açılır (cüzdanın kendi tarayıcısında tekrar şifre istenmesin). Girişliyse uygulama açılır.
  const guestKais = /^\/kais\/?$/i.test(window.location.pathname) && !userSessionToken()
  // Üye olmadan da uygulamanın aynısı açılır; hesap isteyen eylemler giriş ister.
  // Test kipi girişsiz oturumu kendisi açar (AuthGate); ziyaretçi ekranı orada yalnız istenince denenir.
  const testAutoAccess = ['test', 'auth-e2e'].includes(import.meta.env.MODE) && localStorage.getItem('kt-e2e-guest') !== '1'
  const guest = !testAutoAccess && !publicPolicy && !guestKais && !userSessionToken() && guestPath(window.location.pathname, window.location.search)
  setGuest(guest)
  if (guest) installGuestFetch()
  const application = publicPolicy
    ? <><PublicPolicyPage policy={publicPolicy}/><LanguageToggle/></>
    : guestKais ? <><KaisPublic/><LanguageToggle/></>
    : guest ? <><CopyProtection/><BackToTop/><Suspense fallback={null}><GuestApp/></Suspense><LanguageToggle/><InstallPrompt/><UpdateBanner/></>
    : <><CopyProtection/><BackToTop/><WebAccessGate><AuthGate><MemberAccessProvider><TestnetFirstApp/></MemberAccessProvider></AuthGate></WebAccessGate><InstallPrompt/><UpdateBanner/></>
  void initI18n().then(() => {
    applyNotificationExchange()   // bildirimden gelindiyse o borsa seçili açılsın
    ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AppErrorBoundary><ConnectionBanner/><EmailVerificationRoute>{application}</EmailVerificationRoute></AppErrorBoundary></React.StrictMode>)
  })
}
