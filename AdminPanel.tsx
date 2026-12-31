function MonitoringSystemSection(props:Parameters<typeof SystemSection>[0]) { return <><SystemSection {...props}/><LiveTradingErrorsPanel/></> }
const LIVE_ERROR_INFO:Record<string,{title:string;text:string}> = {
  EXCHANGE_DOWN:{title:'Binance bağlantısı koptu',text:'Canlı veri akışı kesildi veya oturum yetkisi doğrulanamadı. Sistem kendisi yeniden bağlanır; yeni emirler bu sırada güvenlik için bekletilir.'},
  EXCHANGE_TIMEOUT:{title:'Binance geç cevap verdi',text:'İstek zaman aşımına uğradı. Sistem tekrar dener.'},
  RECONCILIATION_FAILURE:{title:'Hesap doğrulaması yapılamadı',text:'Binance hesap ve pozisyon bilgisi okunamadığı için yeni işlemler güvenlik amacıyla durduruldu. Bilgi tekrar temiz okununca kilit kendiliğinden kalkar.'},
  POSITION_SYNC_MISMATCH:{title:'Pozisyon karşılaştırılamadı',text:'Binance’teki pozisyonlar sistem kaydıyla karşılaştırılamadı. Genelde geçici bağlantı veya hız sınırı sorunudur; açık pozisyon yoksa risk oluşturmaz.'},
  KILL_SWITCH_TRIGGERED:{title:'Acil durdurma çalıştı',text:'Güvenlik kuralı tetiklendi; yeni emirler durduruldu.'},
  AUTO_EXCEPTION:{title:'Otomatik işlemde beklenmeyen hata',text:'Otomatik işlem güvenlik için durduruldu.'},
}
const liveErrorInfo = (item:ErrorEvent) => LIVE_ERROR_INFO[item.code || ''] || {title:item.code || item.kind, text:item.message}
const SEVERITY_TR:Record<string,string> = {CRITICAL:'Kritik',ERROR:'Hata',WARNING:'Uyarı',INFO:'Bilgi'}
const ERROR_STATUS_TR:Record<string,string> = {OPEN:'Açık',ACKNOWLEDGED:'Görüldü',RESOLVED:'Çözüldü'}
function LiveTradingErrorsPanel() {
  const [events,setEvents]=useState<ErrorEvent[]>([]); const [selected,setSelected]=useState<ErrorEvent|null>(null); const [loading,setLoading]=useState(true); const [busy,setBusy]=useState(false); const [notice,setNotice]=useState('')
  const authHeaders=(json=false)=>{const value=userSessionToken();const headers=new Headers();if(value)headers.set('Authorization',`Bearer ${value}`);if(json)headers.set('Content-Type','application/json');return headers}
  const load=async()=>{setLoading(true);try{const response=await fetch(`${API_BASE}/v22/admin/errors?status=ALL&service=live_trading,trading_engine&limit=100`,{headers:authHeaders()});if(response.ok){const payload=await response.json() as ErrorResponse;setEvents(payload.items || [])}}finally{setLoading(false)}}
  useEffect(()=>{void load();const timer=window.setInterval(()=>{if(!document.hidden)void load()},15000);return()=>window.clearInterval(timer)},[])
  const cutoff=Date.now()-86400000
  const recent=events.filter(item=>new Date(item.last_seen).getTime()>=cutoff).sort((left,right)=>new Date(right.last_seen).getTime()-new Date(left.last_seen).getTime())
  const openItems=recent.filter(item=>item.status==='OPEN')
  const critical=openItems.filter(item=>item.severity==='CRITICAL').length
  const openDetail=async(id:number)=>{const response=await fetch(`${API_BASE}/v22/admin/errors/${id}`,{headers:authHeaders()});if(response.ok)setSelected(await response.json() as ErrorEvent)}
  // Yalnız kayıt durumunu değiştirir; canlı işlem motoruna veya pozisyonlara dokunmaz.
  const resolve=async(ids:number[])=>{if(!ids.length||busy)return;setBusy(true);setNotice('');let failed=0;for(const id of ids){try{const response=await fetch(`${API_BASE}/v22/admin/errors/${id}`,{method:'PATCH',headers:authHeaders(true),body:JSON.stringify({status:'RESOLVED',notes:'Admin panelinden çözüldü olarak işaretlendi.'})});if(!response.ok)failed+=1}catch{failed+=1}}setBusy(false);setNotice(failed?`${failed} kayıt güncellenemedi.`:`${ids.length} kayıt çözüldü olarak işaretlendi.`);if(selected&&ids.includes(selected.id))setSelected(null);void load()}
  return <SectionCard kicker="CANLI İŞLEM" title="Canlı İşlem Hataları" action={openItems.length?<button type="button" className="liveErrResolveAll" disabled={busy} onClick={()=>void resolve(openItems.map(item=>item.id))}><CheckCircle2/>{busy?'İşaretleniyor…':'Hepsini çözüldü işaretle'}</button>:undefined}>
    <div className="liveErrPanel">
      <p className="liveErrIntro">Bu liste son 24 saatte canlı işlem tarafında kaydedilen olayları gösterir. Sistem bu durumlarda <b>yeni emirleri güvenlik için durdurur</b>, açık pozisyonu kendiliğinden kapatmaz. “Çözüldü” işaretlemek sadece kaydı kapatır, işlem motoruna dokunmaz.</p>
      <div className="liveErrStats"><div><b>{recent.length}</b><small>Son 24 saat</small></div><div className={critical?'isBad':''}><b>{critical}</b><small>Açık kritik</small></div><div className={openItems.length?'isWarn':''}><b>{openItems.length}</b><small>Açık kayıt</small></div></div>
      {notice&&<p className="liveErrNotice" role="status">{notice}</p>}
      {!loading&&!recent.length?<p className="liveErrEmpty"><CheckCircle2/>Son 24 saatte canlı işlem hatası yok</p>:<div className="liveErrList">{recent.slice(0,10).map(item=>{const info=liveErrorInfo(item);return <article className={`liveErrRow sev-${item.severity.toLowerCase()} st-${item.status.toLowerCase()}`} key={item.id}>
        <button type="button" className="liveErrMain" onClick={()=>void openDetail(item.id)}>
          <span className="liveErrTop"><em className="liveErrSev">{SEVERITY_TR[item.severity]||item.severity}</em><strong>{info.title}</strong><code>{item.code||item.kind}</code></span>
          <span className="liveErrText">{info.text}</span>
          <span className="liveErrMeta"><time>{formatDate(item.last_seen)}</time><span>{item.occurrences} tekrar</span><span className="liveErrStatus">{ERROR_STATUS_TR[item.status]||item.status}</span></span>
        </button>
        {item.status!=='RESOLVED'&&<button type="button" className="liveErrResolve" disabled={busy} onClick={()=>void resolve([item.id])}><CheckCircle2/>Çözüldü</button>}
      </article>})}</div>}
    </div>
    {selected&&<aside className="adminDrawer"><button className="adminDrawerClose" onClick={()=>setSelected(null)}><X/></button><span className="adminKicker">OLAY #{selected.id}</span><h2>{liveErrorInfo(selected).title}</h2><p>{liveErrorInfo(selected).text}</p><dl><dt>Kod</dt><dd>{selected.code||selected.kind}</dd><dt>Teknik mesaj</dt><dd>{selected.message}</dd><dt>Servis</dt><dd>{selected.service||selected.source}</dd><dt>Önem</dt><dd>{SEVERITY_TR[selected.severity]||selected.severity}</dd><dt>Tekrar</dt><dd>{selected.occurrences}</dd><dt>Son görülme</dt><dd>{formatDate(selected.last_seen)}</dd></dl>{selected.status!=='RESOLVED'&&<button type="button" className="liveErrResolve" disabled={busy} onClick={()=>void resolve([selected.id])}><CheckCircle2/>Çözüldü olarak işaretle</button>}<pre>{JSON.stringify({context:selected.context,details:selected.details,stack:selected.stack},null,2)}</pre></aside>}
  </SectionCard>
}
import { useEffect, useRef, useState } from 'react'
import { Activity, AlertTriangle, ChartPie, ArrowUpRight, CalendarClock, CheckCircle2, ChevronRight, CreditCard, Crown, Database, ExternalLink, Gauge, Globe, Inbox, LayoutDashboard, LogOut, Menu, RefreshCw, Search, ShieldAlert, ShieldCheck, SlidersHorizontal, UserPlus, UserRound, Users, X } from 'lucide-react'
import { API_BASE, userSessionToken } from './api'
import { CUSTOMER_ORIGIN } from './account-surface'
import './admin.css'
import './admin-modern.css'
import './admin-shell.css'
import AdminAccountDetail, {subscriptionTone} from './AdminAccountDetail'
import AdminAccountUsers from './AdminAccountUsers'
import AdminApprovals from './AdminApprovals'
import AdminBinancePayments from './AdminBinancePayments'
import AdminNowPayments from './AdminNowPayments'
import AdminAiSpend from './AdminAiSpend'
import TrialLiveUsage from './TrialLiveUsage'
import AdminFounding from './AdminFounding'
import AdminManaged from './AdminManaged'
import AdminOriginalRisk from './AdminOriginalRisk'
import AdminMaintenanceSchedule from './AdminMaintenanceSchedule'
import {useKaisErrorReaction} from './useKaisPageReactions'
import BrandLogo from './BrandLogo'

type Customer = {id:string;email:string;display_name:string;role:string;active:boolean;created_at:string;last_activity?:string;email_verified?:boolean;license?:{plan:string;expires_at:string;status:string;starts_at?:string}|null;subscription?:{plan?:string;status?:string;currentPeriodStart?:string;currentPeriodEnd?:string}|null}
type Audit = {id:string;kind:string;message:string;actor:string;subject?:string;created_at:string}
type Overview = {total_users:number;active_users:number;verified_users:number;admins:number;new_users:number;pro_users:number;free_users:number;active_subscriptions:number;expired_subscriptions:number;customers:Customer[];audit:Audit[];billing_live:boolean}
type HealthCheck = {name:string;status:string;message:string;checked_at:string;latency_ms?:number}
type HealthSnapshot = {overall_status:string;checks:HealthCheck[];checked_at?:string;last_checked_at?:string;counts:Record<string,number>;incident_count?:number;persistence_message?:string}
type ErrorEvent = {id:number;fingerprint:string;source:string;service?:string;kind:string;code?:string;severity:string;status:string;message:string;route?:string;method?:string;request_id?:string;user_id?:string;context?:Record<string,unknown>;details?:Record<string,unknown>;stack?:string;notes?:string;occurrences:number;first_seen:string;last_seen:string}
type ErrorResponse = {items:ErrorEvent[];total:number;limit:number;offset:number}
type MaintenanceMode = 'NORMAL'|'MAINTENANCE'|'EMERGENCY'
type MaintenanceState = {mode:MaintenanceMode;reason:string;updated_at:number|null;updated_by:string|null;scheduled_at:number|null;now?:number}
type Section = 'overview'|'users'|'subscriptions'|'activity'|'security'|'system'|'incidents'|'trading'|'approvals'|'moderator'|'binance-payments'|'founding'|'managed'
type FoundingSnapshot = {counts:Record<string,number>;settings:{seats:number;launch_at:string|null;applications_open:boolean}}
type NavItem = [Section,string,typeof LayoutDashboard]

const planOf = (user:Customer) => String(user.subscription?.plan || user.license?.plan || 'FREE').toUpperCase()
// Etiket tarihlerden türetilir: bitişi gelecekteyse AKTİF, geçmişteyse SÜRESİ DOLDU, hiç planı/tarihi yoksa PLAN YOK.
const effectiveSubscriptionStatus = (user:Customer) => {
  const end = user.subscription?.currentPeriodEnd || user.license?.expires_at
  const raw = user.subscription?.status || user.license?.status
  if (end) { const time = Date.parse(end); if (Number.isFinite(time)) return time > Date.now() ? 'ACTIVE' : 'SÜRESİ DOLDU' }
  // Bitiş tarihi gelmese de sunucu 'süresi doldu' diyorsa PLAN YOK diye gizleme.
  if (String(raw).toUpperCase() === 'EXPIRED') return 'SÜRESİ DOLDU'
  if (planOf(user) === 'FREE') return 'PLAN YOK'
  return raw || 'FREE'
}
const formatDate = (value?:string) => value ? new Date(value).toLocaleString('tr-TR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—'
const safeMessage = (payload:unknown) => payload && typeof payload === 'object' && 'detail' in payload && typeof (payload as {detail:unknown}).detail === 'string' ? (payload as {detail:string}).detail : 'İşlem tamamlanamadı.'
const statusClass = (status:string) => `healthStatus ${status.toLowerCase().replace(/\s+/g,'-')}`
const STATUS_TR:Record<string,string> = {OK:'Çalışıyor',HEALTHY:'Sağlıklı',WARNING:'Uyarı',ERROR:'Hata',CRITICAL:'Kritik',UNAVAILABLE:'Veri yok',DEGRADED:'Yavaş',UNKNOWN:'Bilinmiyor'}
const statusTr = (status?:string) => status ? (STATUS_TR[status.toUpperCase()] || status) : 'Veri yok'
let pendingIncidentService = 'ALL'
const healthServiceForName = (name:string) => { const value = name.toLowerCase(); if (value.includes('gmail') || value.includes('email')) return 'email'; if (value.includes('market')) return 'market_data'; if (value.includes('backend')) return 'backend'; if (value.includes('auth')) return 'auth'; if (value.includes('subscription')) return 'subscriptions'; if (value.includes('trading engine')) return 'trading_engine'; if (value.includes('live trading')) return 'live_trading'; if (value.includes('database')) return 'database'; return value.replace(/\s+/g,'_') }

/** Menü grupları: en sık kullanılan iş üstte. */
const NAV_GROUPS:[string,NavItem[]][] = [
  ['Genel',[['overview','Özet',LayoutDashboard]]],
  ['Üyelik',[['founding','Founding 30',Crown],['users','Kullanıcılar',Users],['managed','Manage Me',ChartPie],['subscriptions','Abonelikler',SlidersHorizontal],['binance-payments','Ödemeler',CreditCard],['approvals','Onaylar',Inbox]]],
  ['Operasyon',[['system','Sistem durumu',Database],['incidents','Olaylar',AlertTriangle],['activity','Aktivite',Activity],['security','Güvenlik',ShieldCheck]]],
  ['Araçlar',[['trading','Risk kontrolü',Gauge],['moderator','Moderatör Paneli',Users]]],
]
const SECTION_META:Record<Section,[string,string]> = {
  overview:['Özet','Bugün ilgilenmen gerekenler ve sistemin genel durumu.'],
  managed:['Manage Me','Sözleşmesi onaylı üyelerin hesapları, sınırları ve ekip erişim kaydı. Salt okunur.'],
  founding:['Founding 30','Başvurular, davetler ve kurucu üye koltukları.'],
  users:['Kullanıcılar','Hesaplar, üyelik ve güvenlik durumu.'],
  subscriptions:['Abonelikler','Kim hangi planda; başlangıç ve bitiş tarihleri.'],
  'binance-payments':['Ödemeler','Kripto ödemeleri izle; Binance ile gelen elle ödemeleri doğrula ve onayla.'],
  approvals:['Onaylar','Moderatörlerden gelen talepler.'],
  system:['Sistem durumu','Servis sağlığı, bakım modu ve canlı işlem hataları.'],
  incidents:['Olaylar','Açık hata kayıtları: incele, not düş, çözüldü işaretle.'],
  activity:['Aktivite','Panelde ve hesaplarda yapılan son işlemler.'],
  security:['Güvenlik','E-posta doğrulama ve başarısız güvenlik olayları.'],
  trading:['Risk kontrolü','Kullanıcı risk ayarlarında yapılan değişiklikler.'],
  moderator:['Moderatör Paneli',''],
}
const DEEP_LINKS:Section[] = ['overview','users','subscriptions','activity','security','system','incidents','trading','approvals','binance-payments','founding','managed']

export default function AdminPanel({token,onBack}:{token:string;onBack:()=>void}) {
  const [overview,setOverview] = useState<Overview|null>(null); const [health,setHealth] = useState<HealthSnapshot|null>(null); const [maintenance,setMaintenance] = useState<MaintenanceState|null>(null); const [maintenanceBusy,setMaintenanceBusy] = useState(false); const [confirmMode,setConfirmMode] = useState<MaintenanceMode|null>(null); const [section,setSection] = useState<Section>('overview'); const [query,setQuery] = useState(''); const [filter,setFilter] = useState('ALL'); const [page,setPage] = useState(1); const [selected,setSelected] = useState<Customer|null>(null); const [notice,setNotice] = useState<{kind:'success'|'error';text:string}|null>(null); const [busy,setBusy] = useState(false); const [healthBusy,setHealthBusy] = useState(false); const [mobileOpen,setMobileOpen] = useState(false); const [pendingPayments,setPendingPayments] = useState(0); const [founding,setFounding] = useState<FoundingSnapshot|null>(null); const lastErrorTotal = useRef<number|null>(null); const searchRef = useRef<HTMLInputElement>(null); const pageSize = 50
  const request = async <T,>(path:string, options:RequestInit = {}):Promise<T> => { const headers = new Headers(options.headers); headers.set('Authorization',`Bearer ${token}`); if (options.body) headers.set('Content-Type','application/json'); const response = await fetch(`${API_BASE}/v22${path}`,{...options,headers}); const payload = await response.json().catch(() => null); if (!response.ok) throw new Error(safeMessage(payload)); return payload as T }
  const refresh = async () => { setBusy(true); try { setOverview(await request<Overview>('/admin/overview')); setNotice(null) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Panel verileri yüklenemedi.'}) } finally { setBusy(false) } }
  const refreshHealth = async () => { try { setHealth(await request<HealthSnapshot>('/admin/system-health')) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Sistem durumu yüklenemedi.'}) } }
  const refreshErrors = async () => { try { const next = await request<ErrorResponse>('/admin/errors?status=OPEN&limit=100'); if (lastErrorTotal.current !== null && next.total > lastErrorTotal.current) setNotice({kind:'success',text:`${next.total - lastErrorTotal.current} yeni hata kaydı var.`}); lastErrorTotal.current = next.total } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Hata kayıtları yüklenemedi.'}) } }
  const checkHealth = async () => { setHealthBusy(true); try { await request('/admin/system-health/check',{method:'POST'}); await refreshHealth(); setNotice({kind:'success',text:'Sistem şimdi kontrol edildi.'}) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Sistem kontrol edilemedi.'}) } finally { setHealthBusy(false) } }
  const refreshMaintenance = async () => { try { setMaintenance(await request<MaintenanceState>('/admin/maintenance')) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Sistem modu yüklenemedi.'}) } }
  const applyMaintenanceMode = async (mode:MaintenanceMode) => { setMaintenanceBusy(true); try { const updated = await request<MaintenanceState>('/admin/maintenance',{method:'POST',body:JSON.stringify({mode})}); setMaintenance(updated); setNotice({kind:'success',text:`Sistem modu: ${MODE_LABEL[mode]}.`}) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Sistem modu değiştirilemedi.'}) } finally { setMaintenanceBusy(false); setConfirmMode(null) } }
  useKaisErrorReaction(notice)
  useEffect(() => { void refresh() }, [])
  const scheduleMaintenance = async (minutes:number) => { setMaintenanceBusy(true); try { const updated = await request<MaintenanceState>('/admin/maintenance/schedule',{method:'POST',body:JSON.stringify({minutes})}); setMaintenance(updated); setNotice({kind:'success',text:'Bakım geri sayımı başladı.'}) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Geri sayım başlatılamadı.'}) } finally { setMaintenanceBusy(false) } }
  const cancelMaintenanceSchedule = async () => { setMaintenanceBusy(true); try { const updated = await request<MaintenanceState>('/admin/maintenance/schedule',{method:'DELETE'}); setMaintenance(updated); setNotice({kind:'success',text:'Bakım geri sayımı iptal edildi.'}) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'Geri sayım iptal edilemedi.'}) } finally { setMaintenanceBusy(false) } }
  useEffect(() => { void refreshMaintenance() }, [])
  // Menü rozetleri: bekleyen ödeme ve incelenecek başvuru sayısı. Yalnız okur; hata olursa sessizce atlar.
  useEffect(() => { const controller = new AbortController(); const load = async () => {
    try { const response = await fetch(`${API_BASE}/v22/admin/binance-payments?status=pending&limit=1`,{headers:{Authorization:`Bearer ${token}`},signal:controller.signal}); if (response.ok) { const payload = await response.json() as {summary?:{pending?:unknown}}; const pending = payload?.summary?.pending; if (typeof pending === 'number' && Number.isSafeInteger(pending) && pending >= 0) setPendingPayments(pending) } } catch { /* rozet isteğe bağlıdır */ }
    try { const response = await fetch(`${API_BASE}/v22/admin/founding?status=new`,{headers:{Authorization:`Bearer ${token}`,'X-Requested-With':'XMLHttpRequest'},credentials:'same-origin',signal:controller.signal}); if (response.ok) { const payload = await response.json() as Partial<FoundingSnapshot>; if (payload && typeof payload.counts === 'object' && payload.counts && payload.settings && typeof payload.settings.seats === 'number') setFounding({counts:payload.counts,settings:payload.settings}) } } catch { /* rozet isteğe bağlıdır */ }
  }; void load(); const timer = window.setInterval(() => { if (!document.hidden) void load() },60000); return () => { controller.abort(); window.clearInterval(timer) } }, [token,section])
  useEffect(() => { const openIncidents = (event:Event) => { const service = (event as CustomEvent<string>).detail || 'ALL'; pendingIncidentService = service; setSection('incidents'); setMobileOpen(false); const applyFilter = () => { const select = document.querySelector<HTMLSelectElement>('.adminFilters select'); if (!select) return; if (![...select.options].some(option => option.value === service)) select.add(new Option(service,service)); select.value = service; select.dispatchEvent(new Event('change',{bubbles:true})) }; window.setTimeout(applyFilter,0); window.setTimeout(applyFilter,250) }; window.addEventListener('admin-open-incidents', openIncidents); return () => window.removeEventListener('admin-open-incidents', openIncidents) }, [])
  useEffect(() => { const bindHealthRows = () => { document.querySelectorAll<HTMLElement>('.adminHealthCheckRow').forEach(row => { if (row.dataset.monitoringBound === 'true') return; const name = row.querySelector('b')?.textContent || ''; const service = healthServiceForName(name); const status = row.dataset.status || ''; if (!['ERROR','WARNING'].includes(status)) return; row.dataset.monitoringBound = 'true'; row.dataset.filterService = service; row.tabIndex = 0; row.setAttribute('role','button'); row.classList.add('is-filterable'); const open = () => { pendingIncidentService = service; window.dispatchEvent(new CustomEvent('admin-open-incidents',{detail:service})) }; row.addEventListener('click',open); row.addEventListener('keydown',event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open() } }) }) }; bindHealthRows(); const observer = new MutationObserver(bindHealthRows); observer.observe(document.body,{childList:true,subtree:true}); return () => observer.disconnect() }, [section,health])
  useEffect(() => { if (section !== 'system' && section !== 'incidents' && section !== 'overview') return; void refreshHealth(); void refreshErrors(); const timer = window.setInterval(() => { if (document.hidden) return; void refreshHealth(); void refreshErrors() },15000); return () => window.clearInterval(timer) }, [section,token])
  // "/" tuşu aramaya odaklanır (bir alana yazarken değil).
  useEffect(() => { const onKey = (event:KeyboardEvent) => { const target = event.target as HTMLElement|null; if (event.key !== '/' || event.metaKey || event.ctrlKey || (target && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName)))) return; event.preventDefault(); searchRef.current?.focus() }; window.addEventListener('keydown',onKey); return () => window.removeEventListener('keydown',onKey) }, [])
  const customers = overview?.customers || []
  const verifiedUsers = customers.filter(user => user.email_verified === true).length; const openIncidents = (health?.checks || []).filter(item => ['ERROR','WARNING'].includes(item.status)).length
  const go = (next:Section) => { if (next === 'moderator') { window.location.assign('/moderator'); return } setSection(next); setMobileOpen(false); setPage(1); setQuery(''); window.scrollTo({top:0}) }
  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get('section') as Section|null
    if (target && DEEP_LINKS.includes(target)) setSection(target)
  }, [])
  const badge = (key:Section) => key === 'incidents' ? openIncidents : key === 'binance-payments' ? pendingPayments : key === 'founding' ? (founding?.counts.new ?? 0) : 0
  const mutate = async (user:Customer, action:'plan'|'reset'|'revoke'|'delete') => { try { if (action === 'plan') { const nextPlan = (window.prompt('Yazın: PREMIUM (premium ver), TRIAL (7 gün deneme), FREE (elle verilen erişimi kaldır), RESET, REVOKE veya DELETE',planOf(user) === 'MASTER_MODE' ? 'PREMIUM' : planOf(user)) || '').trim().toUpperCase(); if (nextPlan === 'RESET') return void mutate(user,'reset'); if (nextPlan === 'REVOKE') return void mutate(user,'revoke'); if (nextPlan === 'DELETE') return void mutate(user,'delete'); if (!['PREMIUM','TRIAL','FREE'].includes(nextPlan)) return; const days = nextPlan === 'PREMIUM' ? Number.parseInt(window.prompt('Kaç gün premium verilsin? (1-365)','30') || '', 10) : nextPlan === 'TRIAL' ? 7 : 30; if (!Number.isInteger(days) || days < 1 || days > 365) { setNotice({kind:'error',text:'Gün sayısı 1 ile 365 arasında olmalı.'}); return }; if (!window.confirm(nextPlan === 'FREE' ? 'Elle verilen erişim kaldırılsın mı?' : `${user.email} hesabına ${nextPlan === 'PREMIUM' ? `${days} gün premium` : '7 günlük deneme'} verilsin mi?`)) return; await request('/subscriptions/activate-demo',{method:'POST',body:JSON.stringify({user_id:user.id,plan:nextPlan === 'PREMIUM' ? 'MASTER_MODE' : nextPlan === 'TRIAL' ? 'TRIAL' : 'NONE',days})}) } else if (action === 'reset') { if (!window.confirm('Bu kullanıcıya şifre sıfırlama bağlantısı gönderilsin mi?')) return; await request(`/admin/users/${user.id}/password-reset`,{method:'POST'}) } else if (action === 'revoke') { if (!window.confirm('Bu kullanıcının tüm oturumları kapatılsın mı?')) return; await request(`/admin/users/${user.id}/sessions/revoke`,{method:'POST'}) } else { if (user.role === 'OWNER' || !window.confirm(`${user.email} kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`)) return; const email = window.prompt('Onaylamak için hesabın e-postasını yazın:',user.email) || ''; if (email.trim().toLowerCase() !== user.email.toLowerCase() || window.prompt('Onaylamak için DELETE USER yazın:') !== 'DELETE USER') return; await request(`/admin/users/${user.id}`,{method:'DELETE',body:JSON.stringify({email,confirmation:'DELETE USER'})}) } await refresh(); setSelected(null); setNotice({kind:'success',text:'İşlem tamamlandı.'}) } catch (error) { setNotice({kind:'error',text:error instanceof Error ? error.message : 'İşlem tamamlanamadı.'}) } }
  const [title,subtitle] = SECTION_META[section]
  const groupOf = NAV_GROUPS.find(([,items]) => items.some(item => item[0] === section))?.[0] ?? 'Genel'
  const onAdminHost = typeof window !== 'undefined' && window.location.hostname.startsWith('admin.')
  // Lansman kilidi ziyaretçiye açılış sayfasını gösterir; yönetici ana siteye gizli /giris kapısından girer.
  // Oturum çerezleri alan adına özel olduğundan ayrı yönetim alanındaysak ana sitenin giriş kapısını açarız.
  const siteUrl = window.location.origin === CUSTOMER_ORIGIN || !onAdminHost ? '/dashboard' : `${CUSTOMER_ORIGIN}/giris`
  // Aynı alan adında oturum sekmeye özel olabilir (sessionStorage); bu yüzden yeni sekme yalnız ayrı alan adında açılır.
  const siteTarget = siteUrl.startsWith('http') ? {target:'_blank', rel:'noopener'} : {}
  return <main className="adminShell akShell">
    <aside className={`akSide ${mobileOpen ? 'open' : ''}`} aria-label="Yönetim menüsü">
      <div className="akBrand"><span className="akBrandText"><BrandLogo height={26}/><small>Yönetim paneli</small></span><button type="button" className="akSideClose" aria-label="Menüyü kapat" onClick={() => setMobileOpen(false)}><X/></button></div>
      <nav>{NAV_GROUPS.map(([group,items]) => <div className="akNavGroup" key={group}><span className="akNavLabel">{group}</span>{items.map(([key,label,Icon]) => { const count = badge(key); return <button type="button" key={key} className={section === key ? 'active' : ''} aria-current={section === key ? 'page' : undefined} onClick={() => go(key)}><Icon aria-hidden="true"/><span>{label}</span>{key === 'moderator' ? <ExternalLink className="akNavExt" aria-hidden="true"/> : count > 0 && <em className={key === 'incidents' ? 'bad' : ''}>{count}</em>}</button> })}</div>)}</nav>
      <div className="akSideFoot"><span className={`akLive ${overview ? 'on' : ''}`}><i/>{overview ? 'Canlı veri' : 'Bağlanıyor…'}</span><a className="akSiteBtn" href={siteUrl} {...siteTarget} title="Ana siteyi aç. Ana sitede ilk seferde bir kez giriş yaparsın; sonra doğrudan uygulamaya geçersin."><Globe aria-hidden="true"/><span><b>Siteye gir</b><small>{siteUrl.startsWith('http') ? 'kaistrade.com · yeni sekmede açılır' : 'Uygulamayı aç'}</small></span><ExternalLink className="akNavExt" aria-hidden="true"/></a><button type="button" onClick={onBack}><LogOut aria-hidden="true"/>{onAdminHost ? 'Çıkış yap' : 'Uygulamaya dön'}</button></div>
    </aside>
    {mobileOpen && <button type="button" className="akBackdrop" aria-label="Menüyü kapat" onClick={() => setMobileOpen(false)}/>}
    <section className="akMain">
      <header className="akTop">
        <button type="button" className="akMenuBtn" onClick={() => setMobileOpen(true)} aria-label="Menüyü aç"><Menu/></button>
        <div className="akTitle"><span className="akCrumb">{groupOf}<ChevronRight aria-hidden="true"/>{title}</span><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
        <div className="akTools">
          <label className="akSearch"><Search aria-hidden="true"/><input ref={searchRef} value={query} onChange={event => {setQuery(event.target.value);setSection('users');setPage(1)}} placeholder="Kullanıcı ara…" aria-label="Kullanıcı ara"/><kbd>/</kbd></label>
          <a className="akSiteTop" href={siteUrl} {...siteTarget} title="Ana siteyi aç"><Globe aria-hidden="true"/><span>Siteye gir</span></a>
          <button type="button" className="akIconBtn" onClick={() => void refresh()} disabled={busy} aria-label="Yenile" title="Yenile"><RefreshCw className={busy ? 'spin' : ''}/></button>
        </div>
      </header>
      {notice && <div className={`akToast ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}><span>{notice.text}</span><button type="button" aria-label="Kapat" onClick={() => setNotice(null)}><X/></button></div>}
      <div className={`akBody akBody-${section}`}>
        {section === 'overview' && <OverviewSection overview={overview} health={health} verifiedUsers={verifiedUsers} openIncidents={openIncidents} pendingPayments={pendingPayments} founding={founding} maintenance={maintenance} onNavigate={go} />}
        {section === 'users' && <AdminAccountUsers search={query} filter={filter} page={page} pageSize={pageSize} onSearch={value => { setQuery(value); setPage(1) }} onFilter={value => { setFilter(value); setPage(1) }} onPage={setPage} />}
        {section === 'subscriptions' && <SubscriptionsSection users={customers} onSelect={setSelected} onPlan={user => void mutate(user,'plan')} />}
        {section === 'activity' && <ActivitySection items={overview?.audit || []} />}
        {section === 'security' && <SecuritySection users={customers} audit={overview?.audit || []} />}
        {section === 'system' && <><AdminAiSpend/><MonitoringSystemSection health={health} onCheck={checkHealth} busy={healthBusy} maintenance={maintenance} maintenanceBusy={maintenanceBusy} confirmMode={confirmMode} onSelectMode={mode => { if (maintenance?.mode === mode) return; setConfirmMode(mode) }} onCancelConfirm={() => setConfirmMode(null)} onConfirmMode={mode => void applyMaintenanceMode(mode)} onSchedule={scheduleMaintenance} onCancelSchedule={cancelMaintenanceSchedule} onScheduleDue={() => void refreshMaintenance()} /></>}
        {section === 'incidents' && <IncidentsSection health={health} />}
        {section === 'trading' && <div className="adminContent"><AdminOriginalRisk token={token}/></div>}
        {section === 'approvals' && <AdminApprovals/>}
        {section === 'binance-payments' && <><AdminNowPayments/><TrialLiveUsage load={loadTrialLive}/><AdminBinancePayments/></>}
        {section === 'founding' && <AdminFounding/>}
        {section === 'managed' && <AdminManaged/>}
      </div>
    </section>
    {selected && <AdminAccountDetail key={selected.id} id={selected.id} onClose={() => setSelected(null)} onChanged={() => void refresh()} />}
  </main>
}

const MODE_LABEL:Record<MaintenanceMode,string> = {NORMAL:'Normal',MAINTENANCE:'Bakım',EMERGENCY:'Acil durum'}
const MODE_HINT:Record<MaintenanceMode,string> = {
  NORMAL:'Sistem normal çalışıyor. Yeni işlem girişlerine izin var.',
  MAINTENANCE:'Yeni işlem girişleri durduruldu. Açık pozisyonlar ve koruma sistemleri çalışmaya devam ediyor; üyelere bakım ekranı gösterilebilir.',
  EMERGENCY:'Yeni işlem girişleri durduruldu. Koruma mekanizmaları çalışmaya devam ediyor. Bu daha kritik bir durum.',
}
const MODE_CONFIRM:Record<MaintenanceMode,{title:string;text:string;confirm:string}> = {
  NORMAL:{title:'Sistem normale dönsün mü?',text:'Sistem normal çalışmaya döner ve yeni işlem girişlerine yeniden izin verilir.',confirm:'Normale dön'},
  MAINTENANCE:{title:'Bakım modu açılsın mı?',text:'Yeni işlem girişleri durdurulur. Açık pozisyonlar ve koruma sistemleri çalışmaya devam eder.',confirm:'Bakım modunu aç'},
  EMERGENCY:{title:'Acil durum modu açılsın mı?',text:'Yeni işlem girişleri hemen durdurulur. Koruma mekanizmaları çalışmaya devam eder.',confirm:'Acil durumu aç'},
}

function SectionCard({kicker,title,children,action}:{kicker:string;title:string;children:React.ReactNode;action?:React.ReactNode}) { return <section className="adminPanelCard adminSectionCard"><header className="adminSectionTitle"><div><span className="adminKicker">{kicker}</span><h2>{title}</h2></div>{action}</header>{children}</section> }
function Kpi({label,value,detail,accent=false,icon:Icon}:{label:string;value:string|number;detail:string;accent?:boolean;icon:typeof Users}) { return <article className={`adminKpi ${accent ? 'accent' : ''}`}><Icon/><span>{label}</span><strong>{value}</strong><small>{detail}</small></article> }
function EmptyState({icon:Icon,title,text}:{icon:typeof Activity;title:string;text:string}) { return <div className="adminEmpty"><Icon/><b>{title}</b><span>{text}</span></div> }

function greeting() { const hour = new Date().getHours(); return hour < 6 ? 'İyi geceler' : hour < 12 ? 'Günaydın' : hour < 18 ? 'İyi günler' : 'İyi akşamlar' }

function OverviewSection({overview,health,verifiedUsers,openIncidents,pendingPayments,founding,maintenance,onNavigate}:{overview:Overview|null;health:HealthSnapshot|null;verifiedUsers:number;openIncidents:number;pendingPayments:number;founding:FoundingSnapshot|null;maintenance:MaintenanceState|null;onNavigate:(section:Section)=>void}) {
  const recent = overview?.audit?.slice(0,6) || []
  const counts = founding?.counts ?? {}
  const seats = founding?.settings.seats ?? 30
  const segments:[string,number,string][] = [['Aktif üye',counts.active ?? 0,'active'],['Hesap / ödeme',(counts.account_created ?? 0) + (counts.payment_pending ?? 0),'setup'],['Açık davet',counts.invited ?? 0,'invited'],['Onaylı, davet bekliyor',counts.approved ?? 0,'approved']]
  const taken = segments.reduce((sum,[,value]) => sum + value,0)
  const launch = founding?.settings.launch_at ? new Date(founding.settings.launch_at) : null
  const daysLeft = launch ? Math.ceil((launch.getTime() - Date.now()) / 86400000) : null
  const newApps = counts.new ?? 0
  const mode = maintenance?.mode ?? 'NORMAL'
  const todos:{key:Section;icon:typeof Users;value:number|string;label:string;hint:string;tone:'go'|'calm'|'bad'|'warn'}[] = [
    {key:'founding',icon:UserPlus,value:founding ? newApps : '—',label:'İncelenecek başvuru',hint:newApps ? 'Onayla, beklemeye al ya da reddet' : 'Yeni başvuru yok',tone:newApps ? 'go' : 'calm'},
    {key:'binance-payments',icon:CreditCard,value:pendingPayments,label:'Bekleyen ödeme',hint:pendingPayments ? 'Binance’te doğrulayıp onayla' : 'Bekleyen ödeme yok',tone:pendingPayments ? 'go' : 'calm'},
    {key:'incidents',icon:AlertTriangle,value:health ? openIncidents : '—',label:'Açık sorun',hint:openIncidents ? 'Uyarı veya hata veren servis var' : health && health.checks.length ? 'Tüm servisler çalışıyor' : 'Henüz sağlık kontrolü yapılmadı',tone:openIncidents ? 'bad' : 'calm'},
    {key:'system',icon:ShieldCheck,value:MODE_LABEL[mode],label:'Sistem modu',hint:mode === 'NORMAL' ? (maintenance?.scheduled_at ? 'Planlı bakım geri sayımı var' : 'İşlem girişleri açık') : 'Yeni işlem girişleri kapalı',tone:mode === 'NORMAL' ? (maintenance?.scheduled_at ? 'warn' : 'calm') : 'warn'},
  ]
  const attention = todos.filter(item => item.tone !== 'calm').length
  const problems = (health?.checks || []).filter(item => item.status !== 'OK' && item.status !== 'HEALTHY')
  return <div className="adminContent akOverview">
    <div className="akHello"><div><h2>{greeting()}</h2><p>{new Date().toLocaleDateString('tr-TR',{weekday:'long',day:'numeric',month:'long'})} · {attention ? `${attention} konu ilgini bekliyor` : 'Her şey yolunda, bekleyen iş yok'}</p></div></div>
    <div className="akTodo">{todos.map(item => <button type="button" key={item.key} className={`akTodoCard ${item.tone}`} onClick={() => onNavigate(item.key)}>
      <span className="akTodoIcon"><item.icon aria-hidden="true"/></span><strong>{item.value}</strong><b>{item.label}</b><small>{item.hint}</small><ArrowUpRight className="akTodoGo" aria-hidden="true"/></button>)}</div>
    <div className="akGrid2">
      <section className="akCard akSeats">
        <header><div><span className="akKicker">Founding 30</span><h3>Koltuk doluluğu</h3></div><button type="button" className="akLink" onClick={() => onNavigate('founding')}>Yönet<ChevronRight aria-hidden="true"/></button></header>
        <div className="akSeatsTop"><strong>{founding ? taken : '—'}<span>/ {seats}</span></strong><small>{founding ? (seats - taken > 0 ? `${seats - taken} koltuk boş` : 'Tüm koltuklar dolu') : 'Veri yükleniyor'}</small></div>
        <div className="akSeatBar" role="img" aria-label={`${taken} / ${seats} koltuk dolu`}>{segments.map(([label,value,kind]) => value > 0 && <i key={kind} className={kind} style={{width:`${Math.min(100,value / Math.max(1,seats) * 100)}%`}} title={`${label}: ${value}`}/>)}</div>
        <ul className="akLegend">{segments.map(([label,value,kind]) => <li key={kind}><i className={kind}/>{label}<b>{value}</b></li>)}</ul>
        <div className={`akLaunch ${launch ? '' : 'missing'}`}><CalendarClock aria-hidden="true"/>{launch ? <span>Lansman <b>{launch.toLocaleString('tr-TR',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})}</b>{daysLeft !== null && daysLeft > 0 ? ` · ${daysLeft} gün kaldı` : daysLeft !== null && daysLeft <= 0 ? ' · lansman yapıldı' : ''}</span> : <span>Lansman tarihi ayarlanmadı. Davetler bu tarihe göre gider.</span>}{!launch && <button type="button" onClick={() => onNavigate('founding')}>Ayarla</button>}</div>
      </section>
      <section className="akCard">
        <header><div><span className="akKicker">Sistem</span><h3>Servis sağlığı</h3></div><button type="button" className="akLink" onClick={() => onNavigate('system')}>Ayrıntı<ChevronRight aria-hidden="true"/></button></header>
        <div className={`akHealthHero ${problems.length ? 'bad' : health ? 'ok' : ''}`}><span><i/>{health ? (problems.length ? `${problems.length} serviste sorun var` : health.checks.length ? 'Tüm servisler çalışıyor' : 'Henüz kontrol yapılmadı') : 'Durum yükleniyor'}</span><small>{health ? `${health.checks.length} servis · son kontrol ${formatDate(health.last_checked_at || health.checked_at)}` : ''}</small></div>
        {problems.length > 0 && <ul className="akProblems">{problems.slice(0,4).map(item => <li key={item.name}><b>{item.name}</b><small>{item.message}</small><em className={item.status === 'ERROR' ? 'bad' : ''}>{statusTr(item.status)}</em></li>)}</ul>}
        <div className="akStats"><div><b>{overview?.total_users ?? '—'}</b><small>Toplam kullanıcı</small></div><div><b>{overview?.active_users ?? '—'}</b><small>Aktif hesap</small></div><div><b>{overview ? verifiedUsers : '—'}</b><small>E-postası doğrulanmış</small></div><div><b>{overview?.active_subscriptions ?? '—'}</b><small>Aktif abonelik</small></div></div>
      </section>
    </div>
    <section className="akCard">
      <header><div><span className="akKicker">Kayıt</span><h3>Son aktivite</h3></div><button type="button" className="akLink" onClick={() => onNavigate('activity')}>Tümü<ChevronRight aria-hidden="true"/></button></header>
      <div className="adminTimeline">{recent.length ? recent.map(item => <article key={item.id}><i/><div><b>{item.message}</b><small>{item.kind} · {item.actor} · {formatDate(item.created_at)}</small></div></article>) : <EmptyState icon={Activity} title="Henüz kayıt yok" text="Panelde yapılan işlemler burada görünür."/>}</div>
    </section>
  </div>
}

function SubscriptionsSection({users,onSelect,onPlan}:{users:Customer[];onSelect:(user:Customer)=>void;onPlan:(user:Customer)=>void}) { const active=users.filter(user => effectiveSubscriptionStatus(user) === 'ACTIVE'); const expired=users.filter(user => effectiveSubscriptionStatus(user) === 'SÜRESİ DOLDU'); return <div className="adminContent"><div className="adminKpiGrid adminKpiGridSmall"><Kpi label="Aktif" value={active.length} detail="Erişimi açık üyelik" accent icon={CheckCircle2}/><Kpi label="Süresi dolmuş" value={expired.length} detail="Lisans kaydı" icon={AlertTriangle}/><Kpi label="Toplam" value={users.length} detail="Listelenen hesap" icon={Users}/></div><SectionCard kicker="ÜYELİKLER" title="Abonelik listesi"><div className="adminTableWrap"><div className="adminDataTable"><div className="adminDataHead"><span>Kullanıcı</span><span>Plan</span><span>Durum</span><span>Başlangıç</span><span>Bitiş</span><span>İşlem</span></div>{users.map(user => <div className="adminDataRow subscriptionRow" key={user.id}><button className="adminIdentity" onClick={() => onSelect(user)}><span className="adminAvatar"><UserRound/></span><span><b>{user.display_name}</b><small>{user.email}</small></span></button><span className="adminBadge plan">{planOf(user) === 'MASTER_MODE' ? 'MASTER' : planOf(user)}</span><span className={`adminStatus ${subscriptionTone(effectiveSubscriptionStatus(user)) === 'warn' ? 'expired' : subscriptionTone(effectiveSubscriptionStatus(user)) === 'positive' ? 'active' : 'neutral'}`}><i/>{effectiveSubscriptionStatus(user)}</span><time>{formatDate(user.subscription?.currentPeriodStart || user.license?.starts_at)}</time><time>{formatDate(user.subscription?.currentPeriodEnd || user.license?.expires_at)}</time><button className="adminTextButton" onClick={() => onPlan(user)}>Planı değiştir <ChevronRight/></button></div>)}{!users.length && <EmptyState icon={SlidersHorizontal} title="Abonelik yok" text="Üyelik kayıtları oluştukça burada görünür."/>}</div></div></SectionCard></div> }
function ActivitySection({items}:{items:Audit[]}) { return <div className="adminContent"><SectionCard kicker="İŞLEM KAYDI" title="Aktivite"><div className="adminActivityFilters"><span>Tüm kayıtlı olaylar</span><span>{items.length} kayıt</span></div><div className="adminTimeline adminTimelineLarge">{items.length ? items.map(item => <article key={item.id}><i/><div><b>{item.message}</b><small>{item.kind} · yapan {item.actor} · hedef {item.subject || 'SİSTEM'}</small></div><time>{formatDate(item.created_at)}</time></article>) : <EmptyState icon={Activity} title="Henüz kayıt yok" text="Kayıtlı bir işlem bulunmuyor."/>}</div></SectionCard></div> }
function SecuritySection({users,audit}:{users:Customer[];audit:Audit[]}) { const failed=audit.filter(item => /fail|invalid|blocked|revok/i.test(`${item.kind} ${item.message}`)); return <div className="adminContent"><div className="adminKpiGrid adminKpiGridSmall"><Kpi label="Doğrulanmış" value={users.filter(user => user.email_verified).length} detail="E-postası doğrulanmış hesap" accent icon={CheckCircle2}/><Kpi label="Doğrulanmamış" value={users.filter(user => !user.email_verified).length} detail="Doğrulama bekliyor" icon={ShieldAlert}/><Kpi label="Başarısız olay" value={failed.length} detail="İşlem kaydından" icon={AlertTriangle}/></div><SectionCard kicker="GÜVENLİK OLAYLARI" title="Kimlik güvenliği"><div className="adminSecurityNote"><ShieldCheck/><div><b>Gizli bilgiler sunucuda kalır</b><span>Şifreler, anahtarlar, tokenlar ve IP verileri bu panelde gösterilmez.</span></div></div><div className="adminTimeline">{failed.length ? failed.map(item => <article key={item.id}><i className="error"/><div><b>{item.message}</b><small>{item.kind} · {formatDate(item.created_at)}</small></div></article>) : <EmptyState icon={ShieldCheck} title="Başarısız güvenlik olayı yok" text="Son kayıtlarda eşleşen olay bulunmuyor."/>}</div></SectionCard></div> }
function SystemSection({health,onCheck,busy,maintenance,maintenanceBusy,confirmMode,onSelectMode,onCancelConfirm,onConfirmMode,onSchedule,onCancelSchedule,onScheduleDue}:{health:HealthSnapshot|null;onCheck:()=>void;busy:boolean;maintenance:MaintenanceState|null;maintenanceBusy:boolean;confirmMode:MaintenanceMode|null;onSelectMode:(mode:MaintenanceMode)=>void;onCancelConfirm:()=>void;onConfirmMode:(mode:MaintenanceMode)=>void;onSchedule:(minutes:number)=>Promise<void>;onCancelSchedule:()=>Promise<void>;onScheduleDue:()=>void}) { const checkedAt=health?.last_checked_at || health?.checked_at; return <div className="adminContent"><SectionCard kicker="OPERASYON" title="Sistem modu"><div className="adminModeRow">{(['NORMAL','MAINTENANCE','EMERGENCY'] as const).map(mode => <button type="button" key={mode} className={`adminModeOption adminMode${mode}${maintenance?.mode === mode ? ' active' : ''}`} aria-pressed={maintenance?.mode === mode} disabled={maintenanceBusy || !maintenance} onClick={() => onSelectMode(mode)}><span className="akModeDot" aria-hidden="true"/><span>{MODE_LABEL[mode]}</span>{maintenance?.mode === mode && <small>AKTİF</small>}</button>)}</div><p className="adminModeHint">{maintenance ? MODE_HINT[maintenance.mode] : 'Sistem modu yükleniyor…'}</p><AdminMaintenanceSchedule maintenance={maintenance} busy={maintenanceBusy} onSchedule={onSchedule} onCancel={onCancelSchedule} onDue={onScheduleDue}/></SectionCard><SectionCard kicker="SERVİS SAĞLIĞI" title={statusTr(health?.overall_status)} action={<button className="adminHealthCheck" onClick={onCheck} disabled={busy}><RefreshCw className={busy ? 'spin' : ''}/>{busy ? 'Kontrol ediliyor…' : 'Şimdi kontrol et'}</button>}><p className="adminSectionMeta">Son kontrol · {checkedAt ? formatDate(checkedAt) : 'kayıtlı kontrol yok'}</p><div className="adminKpiGrid adminKpiGridSmall"><Kpi label="Genel durum" value={statusTr(health?.overall_status)} detail="Son kontrol sonucu" accent icon={ShieldCheck}/><Kpi label="Sorun" value={health?.incident_count ?? openCount(health)} detail="Hata + uyarı" icon={AlertTriangle}/><Kpi label="Hata" value={health?.counts?.ERROR ?? 0} detail="Son kontrol" icon={ShieldAlert}/><Kpi label="Uyarı" value={health?.counts?.WARNING ?? 0} detail="Son kontrol" icon={AlertTriangle}/></div><div className="adminHealthChecks">{health?.checks?.length ? health.checks.map(check => <article key={check.name} className="adminHealthCheckRow" data-status={check.status}><div><b>{check.name}</b><small>{check.message}</small></div><span className={statusClass(check.status)}><i/>{statusTr(check.status)}</span>{check.latency_ms !== undefined && <em>{check.latency_ms} ms</em>}</article>) : <EmptyState icon={Database} title="Kontrol sonucu yok" text="“Şimdi kontrol et” ile başlat ya da otomatik kontrolü bekle."/>}</div></SectionCard>{confirmMode && <div className="adminConfirmBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget && !maintenanceBusy) onCancelConfirm() }}><div className="adminConfirmModal" role="dialog" aria-modal="true" aria-label={MODE_CONFIRM[confirmMode].title}><h3>{MODE_CONFIRM[confirmMode].title}</h3><p>{MODE_CONFIRM[confirmMode].text}</p><div className="adminConfirmActions"><button type="button" onClick={onCancelConfirm} disabled={maintenanceBusy}>Vazgeç</button><button type="button" className={`adminConfirmPrimary adminConfirm${confirmMode}`} onClick={() => onConfirmMode(confirmMode)} disabled={maintenanceBusy}>{maintenanceBusy ? 'Uygulanıyor…' : MODE_CONFIRM[confirmMode].confirm}</button></div></div></div>}</div> }
const openCount = (health:HealthSnapshot|null) => (health?.checks || []).filter(item => ['ERROR','WARNING'].includes(item.status)).length
function IncidentsSection({health}:{health:HealthSnapshot|null}) { const [errors,setErrors]=useState<ErrorResponse|null>(null); const [service,setService]=useState(pendingIncidentService); const [severity,setSeverity]=useState('ALL'); const [search,setSearch]=useState(''); const [selected,setSelected]=useState<ErrorEvent|null>(null); const [notes,setNotes]=useState(''); const load=async()=>{const value=userSessionToken(); const headers=new Headers(); if(value) headers.set('Authorization',`Bearer ${value}`); const response=await fetch(`${API_BASE}/v22/admin/errors?status=OPEN&limit=100`,{headers}); if(response.ok) setErrors(await response.json() as ErrorResponse)}; useEffect(()=>{void load(); const timer=window.setInterval(()=>{if(!document.hidden) void load()},15000); return()=>window.clearInterval(timer)},[]); const update=async(id:number,status:string)=>{const value=userSessionToken(); const headers=new Headers({'Content-Type':'application/json'}); if(value) headers.set('Authorization',`Bearer ${value}`); await fetch(`${API_BASE}/v22/admin/errors/${id}`,{method:'PATCH',headers,body:JSON.stringify({status,notes:notes.trim() || undefined})}); setSelected(null);setNotes('');void load()}; const open=async(id:number)=>{const value=userSessionToken(); const headers=new Headers(); if(value) headers.set('Authorization',`Bearer ${value}`); const response=await fetch(`${API_BASE}/v22/admin/errors/${id}`,{headers}); if(response.ok) setSelected(await response.json() as ErrorEvent)}; const items=(errors?.items || []).filter(item=>(service === 'ALL' || (item.service || item.source) === service)&&(severity === 'ALL' || item.severity === severity)&&`${item.message} ${item.kind} ${item.code || ''} ${item.route || ''}`.toLowerCase().includes(search.toLowerCase())); const services=[...new Set((errors?.items || []).map(item=>item.service || item.source))]; return <div className="adminContent"><SectionCard kicker="HATA İZLEME" title="Açık hata kayıtları" action={<button className="adminHealthCheck" onClick={()=>void load()}><RefreshCw/>Yenile</button>}><p className="adminSectionMeta">Tekrarlar birleştirilir · {errors?.total ?? 0} açık kayıt · 15 saniyede bir yenilenir · servis durumu: {statusTr(health?.overall_status)}</p><div className="adminFilters"><label><Search/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Mesaj, adres veya kod ara"/></label><select value={service} onChange={event=>setService(event.target.value)}><option value="ALL">Tüm servisler</option>{services.map(value=><option key={value} value={value}>{value}</option>)}</select><select value={severity} onChange={event=>setSeverity(event.target.value)}><option value="ALL">Tüm önem seviyeleri</option><option value="CRITICAL">Kritik</option><option value="ERROR">Hata</option><option value="WARNING">Uyarı</option></select></div><div className="adminTableWrap"><div className="adminIncidentTable"><div className="adminDataHead"><span>Önem</span><span>Servis</span><span>Tür</span><span>Tekrar</span><span>Son görülme</span><span>İşlem</span></div>{items.map(item=><div className="adminDataRow" key={item.id} onClick={()=>void open(item.id)}><span className={statusClass(item.severity)}><i/>{SEVERITY_TR[item.severity] || item.severity}</span><b>{item.service || item.source}</b><span><strong>{item.code || item.kind}</strong><small>{item.message}</small></span><span>{item.occurrences}</span><time>{formatDate(item.last_seen)}</time><button className="adminTextButton" onClick={event=>{event.stopPropagation();void update(item.id,'RESOLVED')}}>Çözüldü <CheckCircle2/></button></div>)}{!items.length&&<EmptyState icon={CheckCircle2} title="Açık hata kaydı yok" text="Bu filtrelerle çözülmemiş kayıt bulunmuyor."/>}</div></div></SectionCard>{selected&&<aside className="adminDrawer"><button className="adminDrawerClose" onClick={()=>setSelected(null)} aria-label="Kapat"><X/></button><span className="adminKicker">OLAY #{selected.id}</span><h2>{selected.code || selected.kind}</h2><p>{selected.message}</p><dl><dt>Servis</dt><dd>{selected.service || selected.source}</dd><dt>İstek kimliği</dt><dd>{selected.request_id || '—'}</dd><dt>Adres</dt><dd>{selected.method || ''} {selected.route || '—'}</dd><dt>Tekrar</dt><dd>{selected.occurrences}</dd><dt>Son görülme</dt><dd>{formatDate(selected.last_seen)}</dd></dl><textarea value={notes} onChange={event=>setNotes(event.target.value)} placeholder="Operatör notu"/><button className="adminHealthCheck" onClick={()=>void update(selected.id,'ACKNOWLEDGED')}>Gördüm</button><button className="adminTextButton" onClick={()=>void update(selected.id,'RESOLVED')}>Çözüldü <CheckCircle2/></button><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{[selected.stack, JSON.stringify({context:selected.context,details:selected.details},null,2)].filter(Boolean).join('\n')}</pre></aside>}</div> }

async function loadTrialLive(signal: AbortSignal): Promise<unknown> {
  const token = userSessionToken()
  const response = await fetch(`${API_BASE}/v22/admin/trial-live`, {headers: token ? {Authorization: `Bearer ${token}`} : {}, cache: 'no-store', signal})
  const value: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error('Deneme canlı işlem listesi alınamadı.')
  return value
}
