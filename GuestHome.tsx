import {BarChart3, ChevronRight} from 'lucide-react'
import HomeCoins from './HomeCoins'
import {currentLang} from './i18n'
import {requireLogin} from './guest-mode'
import './mobile-home.css'
import './home-simple.css'

/** Ziyaretçinin ana sayfası: hesaba ait kart yok; stüdyo, piyasa ve tek giriş kartı. */
export default function GuestHome({onStudio, onCoin}: {onStudio: () => void; onCoin: (symbol?: string) => void}) {
  const en = currentLang() === 'en'
  return <section className="mobileHome guestHome" aria-label={en ? 'Home' : 'Ana sayfa'} data-i18n-skip="">
    <button type="button" className="guestStudio" onClick={onStudio}><BarChart3 aria-hidden="true"/><span><b>{en ? 'Analysis Studio' : 'Analiz Stüdyosu'}</b><small>{en ? 'Charts and signals, no sign-up needed' : 'Grafik ve sinyaller, üyeliksiz'}</small></span><ChevronRight aria-hidden="true"/></button>
    <HomeCoins onOpen={onCoin} onAll={() => onCoin()}/>
    <div className="guestJoin">
      <p>{en ? 'Sign in to trade and set alerts.' : 'İşlem açmak ve alarm kurmak için giriş yap.'}</p>
      <button type="button" onClick={requireLogin}>{en ? 'Sign in / Create account' : 'Giriş yap / Üye ol'}</button>
    </div>
  </section>
}
