import {Suspense, lazy} from 'react'
import {currentLang} from './i18n'
import './kais-public.css'

const KaisCoin = lazy(() => import('./KaisCoin'))
const WalletTrade = lazy(() => import('./WalletTrade'))

/** Girişsiz sayfalar (KAIS al-sat ve cüzdanla deneme işlemi): cüzdanın kendi tarayıcısında tekrar şifre istenmez. Hesaba bağlı hiçbir şey (indirim, belge) burada görünmez. */
export default function KaisPublic({wallet = false}: {wallet?: boolean}) {
  const en = currentLang() === 'en'
  return <main className="v26App kaisPublic" data-i18n-skip>
    <header><a href="/" aria-label="KaisTrade"><img src="/kaistrade-logo-trim.png" alt="KaisTrade"/></a><a className="kaisPublicLogin" href="/">{en ? 'Sign in' : 'Giriş yap'}</a></header>
    <Suspense fallback={null}>{wallet ? <WalletTrade/> : <KaisCoin/>}</Suspense>
  </main>
}
