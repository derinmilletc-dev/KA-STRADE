import type {Dispatch, FormEvent, ReactNode, RefObject, SetStateAction} from 'react'
import {Eye, EyeOff, LoaderCircle} from 'lucide-react'
import {passwordRules} from './password-policy'
import './mfa-screen.css'
import './register-screen.css'

type Fields = {display_name: string; email: string; password: string; confirm_password: string; terms_accepted: boolean; marketing_accepted: boolean}

type Props = {
  value: Fields; onChange: Dispatch<SetStateAction<Fields>>
  errors: Record<string, string>; clearError: (key: string) => void
  showPassword: boolean; onTogglePassword: () => void
  formRef: RefObject<HTMLFormElement | null>; onSubmit: (event: FormEvent) => void
  onGoogle: () => void; onLogin: () => void; busy: boolean
  /** Sözleşme onayları. */
  consent: ReactNode
  /** Gönderim sonucu, doğrulama maili uyarısı gibi ek durumlar. */
  status?: ReactNode
}

/** Kayıt ekranı: sola yaslı başlık, etiketi içinde alanlar; telefonda kaydırmadan sığar. */
export default function RegisterScreen({value, onChange, errors, clearError, showPassword, onTogglePassword, formRef, onSubmit, onGoogle, onLogin, busy, consent, status}: Props) {
  const set = (key: keyof Fields, next: string) => { onChange(current => ({...current, [key]: next})); clearError(key) }
  const missing = value.password ? passwordRules(value.password).filter(([, passed]) => !passed) : []
  const error = (key: string) => errors[key] ? <em className="mfaError" role="alert">{errors[key]}</em> : null
  const type = showPassword ? 'text' : 'password'
  return <main className="regScreen">
    <section className="regCard">
      <header className="regTop">
        <img src="/kaistrade-logo-trim.png" alt="KaisTrade" width={896} height={216}/>
        <button type="button" onClick={onLogin}>Giriş yap</button>
      </header>
      <h1>Hesabını oluştur</h1>
      <button type="button" className="regGoogle" disabled={busy} aria-busy={busy} onClick={onGoogle}>
        <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
        <span>Google ile devam et</span>
      </button>
      <div className="regOr"><span>veya</span></div>
      <form ref={formRef} onSubmit={onSubmit} aria-busy={busy}>
        <label className="regField"><input required placeholder=" " autoComplete="name" autoCapitalize="words" enterKeyHint="next" value={value.display_name} onChange={event => set('display_name', event.target.value)}/><span>Ad soyad</span></label>
        <label className="regField"><input type="email" inputMode="email" placeholder=" " autoComplete="email" autoCapitalize="off" enterKeyHint="next" aria-invalid={Boolean(errors.email)} value={value.email} onChange={event => set('email', event.target.value)}/><span>E-posta</span></label>
        {error('email')}
        <div className="regField">
          <input id="reg-password" data-private="true" type={type} placeholder=" " autoComplete="new-password" aria-invalid={Boolean(errors.password)} value={value.password} onChange={event => set('password', event.target.value)}/>
          <label htmlFor="reg-password">Parola</label>
          <button type="button" onClick={onTogglePassword} aria-label="Parolayı göster veya gizle">{showPassword ? <EyeOff/> : <Eye/>}</button>
        </div>
        {missing.length > 0 && <span className="regRules">{missing.map(([label]) => <span key={label}>{label}</span>)}</span>}
        {error('password')}
        <label className="regField"><input data-private="true" type={type} placeholder=" " autoComplete="new-password" aria-invalid={Boolean(errors.confirm_password)} value={value.confirm_password} onChange={event => set('confirm_password', event.target.value)}/><span>Parola tekrar</span></label>
        {error('confirm_password')}
        {consent}
        <button className="regSubmit" disabled={busy} aria-busy={busy}>{busy ? <LoaderCircle className="spin" aria-label="İşleniyor"/> : 'Hesap oluştur'}</button>
      </form>
      {status}
      <p className="regLegal"><a href="/risk">Risk Uyarısı</a></p>
    </section>
  </main>
}
