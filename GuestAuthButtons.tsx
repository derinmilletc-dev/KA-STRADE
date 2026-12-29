import {currentLang} from './i18n'
import {rememberReturn, requireLogin} from './guest-mode'

/** Ziyaretçinin başlıktaki düğmeleri: üye ol doğrudan kayda gider, giriş yap pencereyi açar. */
export default function GuestAuthButtons() {
  const en = currentLang() === 'en'
  return <>
    <button type="button" className="guestLogin guestRegister" data-i18n-skip onClick={() => { rememberReturn(); window.location.assign('/register') }}>{en ? 'Sign up' : 'Üye ol'}</button>
    <button type="button" className="guestLogin" data-i18n-skip onClick={requireLogin}>{en ? 'Sign in' : 'Giriş yap'}</button>
  </>
}
