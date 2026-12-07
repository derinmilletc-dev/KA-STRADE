import {useEffect, useState} from 'react'
import {RefreshCw} from 'lucide-react'
import {API_BASE, userSessionToken} from './api'
import './admin-ai-spend.css'

type Month = {month:string; spent_usd:string; calls:number; users:number; input_tokens:number; output_tokens:number}
type Spend = Month & {budget_usd:string; used_percent:number; forecast_usd:string; model:string; blocked:boolean; previous:Month}

const isRecord = (value:unknown):value is Record<string,unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const num = (value:unknown):value is number => typeof value === 'number' && Number.isFinite(value)
const str = (value:unknown):value is string => typeof value === 'string'

function parseMonth(value:unknown):Month {
  if (!isRecord(value) || !str(value.month) || !str(value.spent_usd) || !num(value.calls) || !num(value.users) || !num(value.input_tokens) || !num(value.output_tokens)) {
    throw new Error('Kais AI harcama bilgisi doğrulanamadı.')
  }
  return {month:value.month,spent_usd:value.spent_usd,calls:value.calls,users:value.users,input_tokens:value.input_tokens,output_tokens:value.output_tokens}
}

export function parseSpend(value:unknown):Spend {
  if (!isRecord(value) || !str(value.budget_usd) || !num(value.used_percent) || !str(value.forecast_usd) || !str(value.model) || typeof value.blocked !== 'boolean') {
    throw new Error('Kais AI harcama bilgisi doğrulanamadı.')
  }
  return {...parseMonth(value),budget_usd:value.budget_usd,used_percent:value.used_percent,forecast_usd:value.forecast_usd,model:value.model,blocked:value.blocked,previous:parseMonth(value.previous)}
}

export const dollars = (value:string) => `$${Number(value).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})}`

export default function AdminAiSpend() {
  const [data,setData] = useState<Spend|null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [attempt,setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    void (async () => {
      try {
        const token = userSessionToken()
        const response = await fetch(`${API_BASE}/assistant/admin/spend`,{headers:token ? {Authorization:`Bearer ${token}`} : {},cache:'no-store',signal:controller.signal})
        const value:unknown = await response.json().catch(() => null)
        if (!response.ok) throw new Error(isRecord(value) && str(value.detail) ? value.detail : 'Kais AI harcaması alınamadı.')
        setData(parseSpend(value));setError('')
      } catch (exception) {
        if (!controller.signal.aborted) setError(exception instanceof Error ? exception.message : 'Kais AI harcaması alınamadı.')
      } finally {if (!controller.signal.aborted) setBusy(false)}
    })()
    return () => controller.abort()
  },[attempt])

  const tone = !data ? 'ok' : data.used_percent >= 100 || data.blocked ? 'bad' : data.used_percent >= 80 ? 'wait' : 'ok'
  return <section className="adminAiSpend" aria-label="Kais AI aylık harcama">
    <header>
      <div><small>KAIS AI · ANTHROPIC</small><h2>Bu ay Kais AI harcaması</h2><p>Müşterilerin Kais AI ile yaptığı konuşmaların bu ayki maliyeti. Bütçe dolunca Kais AI durur.</p></div>
      <button type="button" onClick={() => setAttempt(value => value + 1)} disabled={busy}><RefreshCw size={14}/> Yenile</button>
    </header>
    {error && <div className="adminAiSpendError" role="alert">{error}</div>}
    {data && <>
      <div className="adminAiSpendBar" data-tone={tone} role="img" aria-label={`Bütçenin yüzde ${data.used_percent} kadarı kullanıldı`}>
        <i style={{width:`${Math.min(100,data.used_percent)}%`}}/>
      </div>
      <p className="adminAiSpendLine"><strong>{dollars(data.spent_usd)}</strong> / {dollars(data.budget_usd)} bütçe · %{data.used_percent.toLocaleString('tr-TR')} kullanıldı</p>
      {data.blocked && <p className="adminAiSpendError" role="alert">Harcama kaydı güvenli değil; Kais AI durduruldu. Sunucu kayıtlarına bak.</p>}
      <div className="adminAiSpendStats">
        <div><span>Ay sonu tahmini</span><strong>{dollars(data.forecast_usd)}</strong></div>
        <div><span>Geçen ay</span><strong>{dollars(data.previous.spent_usd)}</strong></div>
        <div><span>Mesaj sayısı</span><strong>{data.calls.toLocaleString('tr-TR')}</strong></div>
        <div><span>Kullanan üye</span><strong>{data.users.toLocaleString('tr-TR')}</strong></div>
        <div><span>Mesaj başına</span><strong>{data.calls ? `$${(Number(data.spent_usd) / data.calls).toFixed(4)}` : '—'}</strong></div>
        <div><span>Model</span><strong>{data.model}</strong></div>
      </div>
    </>}
  </section>
}
