import {type FormEvent, useEffect, useRef, useState} from 'react'
import {LoaderCircle} from 'lucide-react'
import AuthFocus from './AuthFocus'

type Props = {code: string; onCode: (value: string) => void; onSubmit: (event: FormEvent) => void; onBack: () => void; busy: boolean; error: string}

/** İki aşamalı doğrulama: tek iş, tek kutu. 6 hane girilince kendiliğinden gönderilir. */
export default function MfaScreen({code, onCode, onSubmit, onBack, busy, error}: Props) {
  const [recovery, setRecovery] = useState(false)
  const [focused, setFocused] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const sent = useRef('')
  useEffect(() => {
    if (!/^\d{6}$/.test(code)) { sent.current = ''; return }
    if (recovery || busy || sent.current === code) return
    sent.current = code
    form.current?.requestSubmit()
  }, [code, recovery, busy])
  useEffect(() => { input.current?.focus() }, [recovery])
  return <AuthFocus title="İki aşamalı doğrulama" sub={recovery ? 'Kurtarma kodunu gir' : 'Uygulamandaki 6 haneli kod'} onBack={onBack}
    extra={<button type="button" onClick={() => { sent.current = ''; onCode(''); setRecovery(value => !value) }}>{recovery ? '6 haneli kod' : 'Kurtarma kodu'}</button>}>
      <form ref={form} onSubmit={onSubmit} noValidate aria-busy={busy}>
        <div className="mfaField" data-mode={recovery ? 'text' : 'cells'} data-error={error ? '1' : undefined}>
          {!recovery && <div className="mfaCells" aria-hidden="true" data-i18n-skip="">{Array.from({length: 6}, (_, i) => <i key={i} data-filled={code[i] ? '1' : undefined} data-active={focused && i === Math.min(code.length, 5) ? '1' : undefined}>{code[i] ?? ''}</i>)}</div>}
          <input ref={input} data-private="true" aria-label="2FA veya kurtarma kodu" required autoComplete="one-time-code"
            inputMode={recovery ? 'text' : 'numeric'} autoCapitalize={recovery ? 'characters' : 'off'} autoCorrect="off" spellCheck={false}
            value={code} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            onChange={event => {
              const value = event.target.value
              // Kurtarma kodu yapıştırılırsa kutular yerine düz alan açılır.
              if (!recovery && /[^\d\s]/.test(value)) { setRecovery(true); onCode(value); return }
              onCode(recovery ? value : value.replace(/\D/g, '').slice(0, 6))
            }}/>
        </div>
        {error && <em className="mfaError" role="alert">{error}</em>}
        <button className="mfaSubmit" disabled={busy || !code.trim()} aria-busy={busy}>{busy ? <LoaderCircle className="spin" aria-label="Doğrulanıyor…"/> : 'Doğrula'}</button>
      </form>
  </AuthFocus>
}
