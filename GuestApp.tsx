import {useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import './guest.css'
import TestnetFirstApp from './TestnetFirstApp'
import {GuestAccessProvider} from './premium-access'
import {LOGIN_EVENT, rememberReturn} from './guest-mode'
import {API_BASE} from './api'
import {currentLang} from './i18n'

/** Üyesiz ziyaretçi üyenin uygulamasının kendisini görür; ayrı bir ekran yoktur. */
export default function GuestApp() {
  // Sunucu ziyaretçi uçlarını henüz tanımıyorsa (güncellenmemiş kurulum) boş ekran yerine giriş sayfası açılır.
  useEffect(() => {
    void fetch(`${API_BASE}/markets?limit=100`).then(response => {
      if ([401, 403, 404].includes(response.status)) window.location.replace('/login')
    }).catch(() => undefined)
  }, [])
  return <GuestAccessProvider><TestnetFirstApp/><LoginSheet/></GuestAccessProvider>
}

/** Hesap isteyen bir düğmeye basılınca açılan küçük pencere. Tam ekran stüdyonun da üstünde durur. */
function LoginSheet() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener(LOGIN_EVENT, show); window.addEventListener('keydown', key)
    return () => { window.removeEventListener(LOGIN_EVENT, show); window.removeEventListener('keydown', key) }
  }, [])
  if (!open) return null
  const en = currentLang() === 'en'
  const go = (path: string) => () => { rememberReturn(); window.location.assign(path) }
  return createPortal(<div className="guestSheetBack" data-i18n-skip onClick={() => setOpen(false)}>
    <div className="guestSheet" role="dialog" aria-modal="true" aria-label={en ? 'Sign in required' : 'Giriş gerekli'} onClick={event => event.stopPropagation()}>
      <b>{en ? 'Sign in to continue' : 'Devam etmek için giriş yap'}</b>
      <p>{en ? 'Trading, your account and alerts need a free membership.' : 'İşlem, hesap ve alarm için ücretsiz üyelik gerekir.'}</p>
      <button type="button" className="guestPrimary" autoFocus onClick={go('/login')}>{en ? 'Sign in' : 'Giriş yap'}</button>
      <button type="button" onClick={go('/register')}>{en ? 'Create account' : 'Üye ol'}</button>
      <button type="button" className="guestClose" onClick={() => setOpen(false)}>{en ? 'Keep browsing' : 'Gezmeye devam et'}</button>
    </div>
  </div>, document.body)
}
