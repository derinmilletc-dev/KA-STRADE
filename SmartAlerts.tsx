import {useCallback, useEffect, useState} from 'react'
import {BellRing, Trash2, X} from 'lucide-react'
import {currentLang} from './i18n'
import {PRESETS, SMART_FRAMES, SMART_KINDS, ackSmart, createSmart, deleteSmart, describeAlert, fetchSmart, frameLabel, kindHelp, kindLabel, thresholdValid, type SmartAlert, type SmartFrame, type SmartKind} from './smart-alerts'
import './smart-alerts.css'

const L = (tr: string, en: string) => currentLang() === 'en' ? en : tr
type Notice = {tone: 'ok' | 'error'; text: string} | null

/** Akıllı alarm: RSI ya da hacim koşulunu sunucu izler; sayfa kapalıyken de telefona haber gelir (bildirim izni açıksa). */
export default function SmartAlerts({symbol}: {symbol: string}) {
  const lang = currentLang()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<SmartKind>('rsi_above')
  const [frame, setFrame] = useState<SmartFrame>('1h')
  const [value, setValue] = useState(String(PRESETS.rsi_above[0]))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [state, setState] = useState<{alerts: SmartAlert[]; fired: SmartAlert[]; max: number} | 'denied' | null>(null)

  const refresh = useCallback(async () => { setState(await fetchSmart()) }, [])
  useEffect(() => {
    if (!open) return
    void refresh()
    const timer = window.setInterval(() => void refresh(), 60_000)
    return () => window.clearInterval(timer)
  }, [open, refresh])

  const pickKind = (next: SmartKind) => { setKind(next); setValue(String(PRESETS[next][0])); setNotice(null) }
  const valid = thresholdValid(kind, value)
  const list = state && state !== 'denied' ? state : null
  const full = !!list && list.alerts.length >= list.max
  const name = symbol.replace(/USDT$/, '')

  async function submit() {
    if (!valid || busy) return
    setBusy(true); setNotice(null)
    const result = await createSmart({symbol, kind, timeframe: frame, threshold: value.replace(',', '.')})
    setBusy(false)
    if (result.ok) {
      setNotice({tone: 'ok', text: result.current === null ? L('Alarm kuruldu.', 'Alert set.') : L(`Alarm kuruldu. Şu an değer ${result.current}.`, `Alert set. Current value is ${result.current}.`)})
      await refresh()
    } else setNotice({tone: 'error', text: result.message || L('Alarm kurulamadı. Biraz sonra dene.', 'Could not set the alert. Try again shortly.')})
  }

  return <div className="smartAlerts">
    <button type="button" className="smartToggle" aria-expanded={open} onClick={() => setOpen(current => !current)}>
      <BellRing aria-hidden="true"/>{L('Akıllı alarm', 'Smart alert')}{list && list.alerts.length > 0 && <i>{list.alerts.length}</i>}
    </button>
    {open && <section className="smartPanel" aria-label={L('Akıllı alarm', 'Smart alert')}>
      <p className="smartLead">{L(`${name} için RSI ya da hacim koşulunu sunucu izler.`, `The server watches RSI or volume for ${name}.`)}</p>
      {state === 'denied' && <p className="smartNote" data-tone="error">{L('Alarm kurmak için giriş yapmalısın.', 'Sign in to set alerts.')}</p>}
      {list && list.fired.length > 0 && <div className="smartFired" role="status">
        {list.fired.map(item => <p key={item.id}><b>{describeAlert(item, lang)}</b>{item.value ? <small> · {L('değer', 'value')} {item.value}</small> : null}</p>)}
        <button type="button" onClick={async () => { await ackSmart(); await refresh() }}>{L('Tamam', 'Got it')}</button>
      </div>}
      <div className="smartKinds" role="group" aria-label={L('Alarm türü', 'Alert type')}>
        {SMART_KINDS.map(item => <button type="button" key={item} aria-pressed={kind === item} onClick={() => pickKind(item)}>{kindLabel(item, lang)}</button>)}
      </div>
      <p className="smartHelp">{kindHelp(kind, lang)}</p>
      <div className="smartRow">
        <span>{L('Zaman', 'Frame')}</span>
        <div className="smartChips" role="group" aria-label={L('Zaman dilimi', 'Time frame')}>
          {SMART_FRAMES.map(item => <button type="button" key={item} aria-pressed={frame === item} onClick={() => setFrame(item)}>{frameLabel(item, lang)}</button>)}
        </div>
      </div>
      <div className="smartRow">
        <span>{kind === 'volume_spike' ? L('Kaç kat', 'Times normal') : L('RSI değeri', 'RSI level')}</span>
        <div className="smartChips" role="group" aria-label={L('Hazır değerler', 'Presets')}>
          {PRESETS[kind].map(item => <button type="button" key={item} aria-pressed={value === String(item)} onClick={() => setValue(String(item))}>{item}</button>)}
          <input type="text" inputMode="decimal" value={value} aria-label={L('Değer', 'Value')} aria-invalid={!valid} onChange={event => { setValue(event.target.value); setNotice(null) }}/>
        </div>
      </div>
      <button type="button" className="smartSubmit" disabled={!valid || busy || full || state === 'denied'} onClick={() => void submit()}>
        {full ? L('Alarm sınırına ulaştın', 'Alert limit reached') : busy ? L('Kuruluyor…', 'Setting…') : L('Alarmı kur', 'Set alert')}
      </button>
      {notice && <p className="smartNote" data-tone={notice.tone} role="status">{notice.text}</p>}
      {list && list.alerts.length > 0 && <ul className="smartList" aria-label={L('Kurulu alarmlar', 'Active alerts')}>
        {list.alerts.map(item => <li key={item.id}><span>{describeAlert(item, lang)}</span>
          <button type="button" aria-label={L('Alarmı sil', 'Delete alert')} onClick={async () => { await deleteSmart(item.id); await refresh() }}><Trash2 aria-hidden="true"/></button></li>)}
      </ul>}
      <small className="smartFoot">{L('Telefon bildirimi açıksa site kapalıyken de haber gelir. Bu bir işlem sinyali değildir.', 'With phone notifications on, you are told even when the site is closed. This is not a trade signal.')}</small>
      <button type="button" className="smartClose" onClick={() => setOpen(false)} aria-label={L('Kapat', 'Close')}><X aria-hidden="true"/></button>
    </section>}
  </div>
}
