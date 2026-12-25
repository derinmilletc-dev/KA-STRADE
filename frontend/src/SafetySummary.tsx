import {AlertTriangle, CheckCircle2, ShieldCheck} from 'lucide-react'
import {currentLang} from '../../i18n'
import './safety-summary.css'

export type SafetyItem = {key: string; state: 'ready' | 'unknown' | 'blocked'; detail: string}

// Sunucu ayrıntı vermediğinde gelen genel cümle yerine ne yapılacağını söyleyen metin.
const PLAIN: Record<string, [string, string]> = {
  Risk: ['Risk ayarları henüz onaylanmadı.', 'Risk settings are not confirmed yet.'],
  Protection: ['Stop koruması henüz doğrulanmadı.', 'Stop protection is not verified yet.'],
}

const NAMES: Record<string, [string, string]> = {
  Account: ['Hesap bağlantısı', 'Account'],
  Risk: ['Risk kuralları', 'Risk rules'],
  Exposure: ['Açık işlem tutarı', 'Exposure'],
  Protection: ['Stop koruması', 'Stop protection'],
  'LIVE lock': ['Canlı işlem kilidi', 'Live lock'],
  Execution: ['Emir gönderimi', 'Order sending'],
  'Demo lock': ['Demo işlem kilidi', 'Demo lock'],
}

/** Bağlantı sekmesi: sorunlu olanlar açıklamasıyla üstte, hazır olanlar tek satır etiket. */
export default function SafetySummary({items, onFix}: {items: SafetyItem[]; onFix?: (key: string) => void}) {
  const tr = currentLang() === 'tr'
  const name = (key: string) => NAMES[key]?.[tr ? 0 : 1] ?? key
  const issues = items.filter(item => item.state !== 'ready')
  const ready = items.filter(item => item.state === 'ready')
  return <div className="sfs" data-tone={issues.length ? 'warn' : 'ok'}>
    <div className="sfsHead" data-i18n-skip>
      <ShieldCheck aria-hidden="true"/>
      <div><h3>{issues.length ? (tr ? `${issues.length} konu dikkat istiyor` : `${issues.length} item(s) need attention`) : (tr ? 'Her şey hazır' : 'Everything is ready')}</h3>
        <small>{tr ? `Güvenlik kontrolü · ${ready.length}/${items.length} tamam` : `Safety check · ${ready.length}/${items.length} passed`}</small></div>
    </div>
    <div className="sfsBar" aria-hidden="true">{items.map(item => <i key={item.key} data-state={item.state}/>)}</div>
    {issues.length > 0 && <ul>{issues.map(item => {
      const body = <><AlertTriangle aria-hidden="true"/><div><b data-i18n-skip>{name(item.key)}</b>{PLAIN[item.key] && /backend-controlled$/.test(item.detail) ? <p data-i18n-skip>{PLAIN[item.key][tr ? 0 : 1]}</p> : <p>{item.detail}</p>}</div></>
      return <li key={item.key} data-state={item.state}>{onFix
        ? <button type="button" className="sfsFix" onClick={() => onFix(item.key)}>{body}</button>
        : body}</li>
    })}</ul>}
    {ready.length > 0 && <div className="sfsReady" data-i18n-skip>{ready.map(item => <span key={item.key}><CheckCircle2 aria-hidden="true"/>{name(item.key)}</span>)}</div>}
  </div>
}
