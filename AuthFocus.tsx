import type {ReactNode} from 'react'
import {ChevronLeft} from 'lucide-react'
import './mfa-screen.css'

/** Kod ve parola ekranlarının ortak çerçevesi: logo, başlık, tek satır açıklama, form. */
export default function AuthFocus({title, sub, children, onBack, extra}: {title: string; sub?: ReactNode; children: ReactNode; onBack?: () => void; extra?: ReactNode}) {
  return <main className="mfaPage">
    {/* key: ekran değişince giriş animasyonu yeniden oynar */}
    <section className="mfaBox" key={title}>
      <img className="mfaLogo" src="/kaistrade-logo.png" alt="KaisTrade"/>
      <h1>{title}</h1>
      {sub ? <p className="mfaSub">{sub}</p> : null}
      <div className="mfaBody">{children}</div>
      {(onBack || extra) && <div className="mfaLinks">
        {onBack ? <button type="button" aria-label="Giriş ekranına dön" onClick={onBack}><ChevronLeft aria-hidden="true"/>Geri</button> : <span/>}
        {extra}
      </div>}
    </section>
  </main>
}
