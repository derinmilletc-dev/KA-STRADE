import {currentLang} from './i18n'
import {openStudioFromElsewhere} from './trade-intent'
import SignalScorecard from './SignalScorecard'
import CoinCompare from './CoinCompare'
import SavedFilters from './SavedFilters'
import {SAVED_FILTERS_KEY, addSaved, isSaved, parseSaved, removeSaved, suggestName, type SavedFilter} from './saved-filters'
import {validHandoff, writeHandoff} from './plan-handoff'
import CoinSnapshot from './CoinSnapshot'
import WatchlistTable from './WatchlistTable'
import MorningDigest from './MorningDigest'
import {readCoinParam, stripCoinParam} from './deeplink'
import MarketCard from './MarketCard'
import WeekCard from './WeekCard'
import {useFavorites} from './use-favorites'
import InfoTip from './InfoTip'
import { type CSSProperties, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { BarChart3, CalendarDays, Check, ChevronDown, ChevronUp, Filter, LockKeyhole, Radar, RefreshCw, Search, Star, Wrench, X, type LucideIcon } from 'lucide-react'
import { API_BASE } from './api'
import AnalystInsight from './frontend/src/AnalystInsight'
import CoinDetailPhone from './CoinDetailPhone'
import AnalystPhone from './AnalystPhone'
import {isGuest} from './guest-mode'
import CoinDetailPanel from './CoinDetailPanel'
import { analystCopy, marketCopy } from './ui-copy'
import { AnalystCreditBadge, AnalystCreditsExhausted, useAnalystCredits } from './analyst-credit-ui'
import { useMemberAccess } from './premium-access'
import './analyst-clean.css'
import './analyst-desktop.css'
import './analyst-mobile.css'
import './analyst-mobile-minimal.css'
import './analyst-v2.css'
import './analyst-command-modern.css'
import './analyst-views.css'
import './analyst-plain.css'
import ScrollHintStrip from './ScrollHintStrip'

type Direction = 'LONG'|'SHORT'|'BEKLE'
type AnalystV2Component = {group:string;label:string;push:'LONG'|'SHORT'|'NÖTR';weight_pct:number;contribution:number;detail:string;insight?:string}
type AnalystV2 = {status:'OK'|'VERI_YETERSIZ';model_version:string;horizon:string;note:string;analyst_direction:Direction;analyst_lean?:'LONG'|'SHORT';analyst_score:number|null;analyst_strength?:string;probabilities?:{LONG:number;SHORT:number;BEKLE:number};movement?:{level:'YUKSEK'|'ORTA'|'DUSUK';percentile:number;historical_share_moved:number|null};history?:{band:string;direction:string;samples:number;hit_rate:number;opposite_rate:number;base_rate:number;avg_net_bp:number}|null;components?:AnalystV2Component[];summary?:string;as_of?:number;price?:number;levels?:{up:number;down:number;move_pct:number;high_20h:number;low_20h:number};meaning?:string;market?:{label:string;value:string;hint:string;tone:'positive'|'negative'|'neutral'}[]}
type Row = {analyst_v2?:AnalystV2|null;symbol:string;display:string;price:number;change:number;volume:number;volume_ratio:number;volume_change_pct:number;volatility_pct:number;rsi:number;ema20:number;ema50:number;ema200:number;trend:string;direction:Direction;confidence:number;smart_score:number;opportunity_score:number;final_decision_score:number;entry?:number;stop_loss?:number;tp1?:number;tp2?:number;tp3?:number;support?:number;resistance?:number;risk_reward?:number;risk_pct?:number;potential_tp3_pct?:number;mtf_direction:string;mtf_alignment:number;mtf_timeframes:{timeframe:string;direction:string;confidence:number}[];anomaly:{kind:string;label:string;strength:number}|null}
type Consensus = {direction:string;alignment:number;timeframes:{timeframe:string;direction:string;confidence:number}[]}
type SignalHistoryItem = {id:string;symbol:string;timestamp:string;signal:Direction;score:number;entry:number;stop:number;tp1:number;tp2:number;tp3:number;timeframe:string;mtf:string;risk_reward:number;status:string}
type SignalPerformance = {available:boolean;message?:string;total_signals?:number;tp1_hit_rate?:number;tp2_hit_rate?:number;tp3_hit_rate?:number;stop_rate?:number;average_risk_reward?:number}
type ScannerAlert = {id:string;symbol:string;signal:string;score_min:number;rsi_min:number;volume_spike:boolean;price_crosses_ema20:boolean;mtf:string;active:boolean;last_triggered_at:string|null}
type FilterState = {signal:string;strength:string;trend:string;rsiMin:number;rsiMax:number;volume:string;mtf:string;volatility:string;ema20:boolean;ema20_50:boolean;ema50_200:boolean;minRR:number}
type AnalystMode = ''|'market-overview'|'best-long'|'best-short'|'why-coin'|'technical'|'decision'|'coin-detail'|'prompt'
const emptyFilters:FilterState = {signal:'ALL',strength:'ANY',trend:'ALL',rsiMin:0,rsiMax:100,volume:'ANY',mtf:'ANY',volatility:'ANY',ema20:false,ema20_50:false,ema50_200:false,minRR:0}
const intervals = ['1m','5m','15m','30m','1h','4h','1d']
const ANALYST_SCAN_LIMIT = 40
const ANALYST_SCAN_TIMEOUT_MS = 15000
// 1m/5m gibi ilk kez seçilen zaman dilimini sunucu sıfırdan hesaplar; 15 sn yetmiyordu ve düğme 'çalışmıyor' gibi görünüyordu.
const ANALYST_SWITCH_TIMEOUT_MS = 90000
const fmt = (value?:number) => value === undefined || !Number.isFinite(value) ? '—' : value.toLocaleString('tr-TR',{maximumFractionDigits:value < 10 ? 3 : 2})
const pctTr = (value?:number, signed=false) => value === undefined || !Number.isFinite(value) ? '—' : `${value < 0 ? '-' : signed && value > 0 ? '+' : ''}%${Math.abs(value).toLocaleString('tr-TR',{minimumFractionDigits:0,maximumFractionDigits:2})}`
const volumeNote = (ratio:number, short=false) => ratio < 0.5 ? `${ratio.toLocaleString('tr-TR',{maximumFractionDigits:2})}x · mum yeni açılmış olabilir` : `${ratio >= 1 ? '+' : ''}${pctTr((ratio - 1) * 100)}${short ? '' : ' ortalamaya göre'}`
const pct = (value:number) => Number.isFinite(value) ? value.toLocaleString('tr-TR',{minimumFractionDigits:0,maximumFractionDigits:2}) : '—'
const scoreLabel = (score:number) => score >= 90 ? 'Çok güçlü' : score >= 75 ? 'Güçlü' : score >= 60 ? 'Orta' : score >= 40 ? 'Nötr' : 'Zayıf'
const pct0 = (value:number) => `%${Math.round(value * 100)}`
const MOVE_TEXT:Record<string,string> = {YUKSEK:'Yüksek',ORTA:'Orta',DUSUK:'Düşük'}
const analystV2Of = (row?:Row|null) => row?.analyst_v2?.status === 'OK' && row.analyst_v2.analyst_score !== null ? row.analyst_v2 : null
const priceTr = (value:number) => value.toLocaleString('tr-TR',{maximumFractionDigits:value >= 100 ? 2 : value >= 1 ? 4 : 6})
const timeTr = (epoch:number) => new Date(epoch * 1000).toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'})
type AnalystV2Tab = 'why'|'market'|'levels'|'history'
const AV2_TABS:{id:AnalystV2Tab;label:string}[] = [{id:'why',label:'Neden'},{id:'market',label:'Piyasa'},{id:'levels',label:'Seviyeler'},{id:'history',label:'Geçmiş'}]
const AnalystV2Panel = ({v2,only}:{v2:AnalystV2;only?:AnalystV2Tab}) => {
  const [chosen, setTab] = useState<AnalystV2Tab>('why')
  const tab = only ?? chosen
  const [showAll, setShowAll] = useState(false)
  const uid = useId()
  const score = v2.analyst_score ?? 0
  const lean = v2.analyst_lean ?? 'LONG'
  const signed = (lean === 'LONG' ? 1 : -1) * score / 100
  const position = Math.min(95, Math.max(5, 50 + signed * 50))
  const waiting = v2.analyst_direction === 'BEKLE'
  const h = v2.history
  const up = h?.direction === 'LONG'
  const p = v2.probabilities
  const lv = v2.levels
  const components = v2.components || []
  const maxWeight = Math.max(1, ...components.map(item => item.weight_pct))
  return <section className={`av2 av2-${tone(v2.analyst_direction)}`} aria-label="Analist görüşü">
    {!only && <>
    <div className="av2Head">
      <div className="av2Call">
        <strong>{waiting ? 'Belirgin yön yok' : `${v2.analyst_direction} eğilimi`}</strong>
        <span>{waiting ? `Hafif ${lean} tarafında, yön için yeterli değil` : `${v2.analyst_strength === 'GÜÇLÜ' ? 'Güçlü' : 'Orta'} sinyal, önümüzdeki 1 saat için`}{v2.as_of ? ` · ${timeTr(v2.as_of)} verisi` : ''}</span>
      </div>
      <div className="av2Score" aria-label={`Analist puanı ${score} / 100`}><b>{score}</b><small>/100</small><InfoTip label="ANALİST PUANI"/></div>
    </div>
    <div className="av2Scale" role="img" aria-label={`Eğilim terazisi: ${waiting ? 'BEKLE' : v2.analyst_direction}, puan ${score}`}>
      <div className="av2Track"><i className="av2Zone"/><i className="av2Needle" style={{left:`${position}%`}}/></div>
      <div className="av2Ends"><span>SHORT</span><span>BEKLE</span><span>LONG</span></div>
    </div>
    {v2.meaning && <p className="av2Meaning">{v2.meaning}</p>}
    {p && <div className="av2Odds" aria-label="Önümüzdeki 1 saat için tahmin">
      <div className="av2OddsBar" aria-hidden="true">
        <i className="negative" style={{flexGrow:p.SHORT}}/><i className="neutral" style={{flexGrow:p.BEKLE}}/><i className="positive" style={{flexGrow:p.LONG}}/>
      </div>
      <div className="av2OddsLabels">
        <span className="negative">Düşüş <b>{pct0(p.SHORT)}</b></span>
        <span>Yatay <b>{pct0(p.BEKLE)}</b></span>
        <span className="positive">Yükseliş <b>{pct0(p.LONG)}</b></span>
      </div>
    </div>}
    <div className="av2Tabs" role="tablist" aria-label="Analiz ayrıntıları">
      {AV2_TABS.map(item => <button key={item.id} type="button" role="tab" id={`${uid}-tab-${item.id}`} aria-selected={tab === item.id} aria-controls={`${uid}-panel`} className={tab === item.id ? 'active' : undefined} onClick={() => setTab(item.id)}>{item.label}</button>)}
    </div>
    </>}
    <div className="av2TabPanel" role="tabpanel" id={`${uid}-panel`} aria-labelledby={only ? undefined : `${uid}-tab-${tab}`}>
      {tab === 'why' && <>
        <ul className="av2Why">{(showAll ? components : components.slice(0, 3)).map(item => {
          const width = item.weight_pct / maxWeight * 50
          const side = item.push === 'LONG' ? 'right' : item.push === 'SHORT' ? 'left' : 'none'
          return <li key={item.group}>
            <div className="av2Row">
              <span className="av2Label">{item.label}</span>
              <span className="av2Bar" aria-hidden="true"><i className={`av2Fill av2-${side}`} style={side === 'none' ? undefined : {width:`${Math.max(3,width)}%`}}/></span>
              <span className={`av2Push ${item.push === 'LONG' ? 'positive' : item.push === 'SHORT' ? 'negative' : 'neutral'}`}>{item.push === 'NÖTR' ? 'Nötr' : item.push}</span>
            </div>
            {item.insight && <p className="av2Insight">{item.insight}</p>}
            <details className="av2Tech"><summary>Teknik değerler</summary><p>{item.detail}</p></details>
          </li>
        })}</ul>
        {components.length > 3 && <button type="button" className="av2More" onClick={() => setShowAll(!showAll)}>{showAll ? 'Daha az göster' : `Diğer ${components.length - 3} etkeni göster`}</button>}
      </>}
      {tab === 'market' && v2.market && <dl className="av2Market">{v2.market.map(item => <div key={item.label}>
        <dt>{item.label}</dt><dd className={item.tone}>{item.value}</dd><small>{item.hint}</small>
      </div>)}</dl>}
      {tab === 'levels' && lv && <>
        <ul className="av2Levels">{[
          {key:'hi', label:'20 saatin tepesi', value:lv.high_20h, cls:''},
          {key:'up', label:'Belirgin yükseliş sınırı', value:lv.up, cls:'positive'},
          ...(v2.price !== undefined ? [{key:'now', label:'Şu anki fiyat', value:v2.price, cls:'now'}] : []),
          {key:'dn', label:'Belirgin düşüş sınırı', value:lv.down, cls:'negative'},
          {key:'lo', label:'20 saatin dibi', value:lv.low_20h, cls:''},
        ].sort((x, y) => y.value - x.value).map(item => <li key={item.key} className={item.cls === 'now' ? 'av2Now' : undefined}><span>{item.label}</span><b className={item.cls === 'now' ? undefined : item.cls || undefined}>{priceTr(item.value)}</b></li>)}</ul>
        <p className="av2Hint">1 saat sonra fiyat ±%{lv.move_pct.toLocaleString('tr-TR',{maximumFractionDigits:2})} dışına çıkarsa hareket belirgin sayılır; içinde kalırsa yatay.</p>
      </>}
      {tab === 'history' && <>
        {h && !waiting && <p className="av2History">Geçmişte bu güçteki sinyallerden 1 saat içinde <b>{pct0(h.hit_rate)} {up ? 'yükseldi' : 'düştü'}</b>, {pct0(h.opposite_rate)} ters yöne gitti, kalanı yatay kaldı. Rastgele seçimde bu oran {pct0(h.base_rate)}.</p>}
        {!only && <dl className="av2Facts">
          {v2.movement && <div><dt>Hareket beklentisi</dt><dd>{MOVE_TEXT[v2.movement.level]}</dd></div>}
          {h && <div><dt>Masraf sonrası geçmiş ortalama</dt><dd className={h.avg_net_bp >= 0 ? 'positive' : 'negative'}>{h.avg_net_bp >= 0 ? '+' : '−'}{Math.abs(h.avg_net_bp).toLocaleString('tr-TR')} bp</dd></div>}
        </dl>}
        <p className="av2Hint">{only ? 'Geçmişte masraflar düşünce ortalama kâr çıkmadı; tek başına işlem sinyali değildir.' : <>Puan, bu saatteki yön eğiliminin geçmişteki tüm saatlerle karşılaştırmasıdır: {score} puan, geçmişteki her 100 saatin yaklaşık {score} tanesinden daha net bir eğilim demektir. 60'ın altında yön verilmez, 80 ve üstü güçlü sayılır. Masraflar düşüldüğünde geçmişte ortalama kâr çıkmadı; tek başına işlem sinyali olarak kullanılmamalı.</>}</p>
      </>}
    </div>
  </section>
}
const tone = (direction:Direction) => direction === 'LONG' ? 'positive' : direction === 'SHORT' ? 'negative' : 'neutral'
type SignalFact = {text:string;level:'good'|'warn'|'bad'}
const signalFacts = (row:Row):SignalFact[] => {
  const facts:SignalFact[] = []
  const conf = row.confidence
  facts.push({text:conf >= 80 ? 'Güven yüksek' : conf >= 60 ? 'Güven orta' : 'Güven düşük',level:conf >= 80 ? 'good' : conf >= 60 ? 'warn' : 'bad'})
  if (Number.isFinite(row.mtf_alignment)) facts.push({text:`MTF ${fmt(row.mtf_alignment)}`,level:row.mtf_alignment >= 70 ? 'good' : row.mtf_alignment >= 50 ? 'warn' : 'bad'})
  if (Number.isFinite(row.rsi)) {
    const stretched = row.direction === 'LONG' ? row.rsi >= 70 : row.direction === 'SHORT' ? row.rsi <= 30 : row.rsi >= 70 || row.rsi <= 30
    facts.push({text:`RSI ${fmt(row.rsi)}`,level:stretched ? 'warn' : 'good'})
  }
  if (Number.isFinite(row.volume_ratio)) {
    const change = (row.volume_ratio - 1) * 100
    facts.push({text:`Hacim ${pctTr(change,true)}`,level:change >= 0 ? 'good' : change >= -25 ? 'warn' : 'bad'})
  }
  return facts
}
const signalVerdict = (row:Row):string => {
  // Cümle parçalardan kurulur; sözlük yarım çevirdiği için İngilizcesi burada bütün yazılır.
  if (currentLang() === 'en') {
    if (row.direction !== 'LONG' && row.direction !== 'SHORT') return 'No clear direction. Waiting is safer.'
    const trend = row.trend === 'Güçlü yükseliş' ? 'Strong uptrend. ' : row.trend === 'Güçlü düşüş' ? 'Strong downtrend. ' : row.trend === 'Karışık' ? 'Mixed trend. ' : ''
    const level = row.confidence >= 80 ? 'Strong signal' : row.confidence >= 60 ? 'Moderate signal' : 'Weak signal'
    const reward = Number.isFinite(row.risk_reward) && (row.risk_reward as number) > 0 ? `, targets are ${(row.risk_reward as number).toLocaleString('en-US',{maximumFractionDigits:2})}x the risk` : ''
    const volume = Number.isFinite(row.volume_ratio) && row.volume_ratio < 0.9 ? ' Volume is weak, be careful on entry.' : ''
    return `${trend}${level}${reward}.${volume}`
  }
  if (row.direction !== 'LONG' && row.direction !== 'SHORT') return 'Net bir yön yok. Beklemek daha güvenli.'
  const conf = row.confidence
  const strength = conf >= 80 ? 'Sinyal güçlü' : conf >= 60 ? 'Sinyal orta düzeyde' : 'Sinyal zayıf'
  const rr = Number.isFinite(row.risk_reward) && (row.risk_reward as number) > 0 ? `, hedefler risk payının ${fmt(row.risk_reward)} katı` : ''
  const weakVolume = Number.isFinite(row.volume_ratio) && row.volume_ratio < 0.9 ? ' Hacim zayıf, girişte dikkat.' : ''
  return `${row.trend ? `${row.trend}. ` : ''}${strength}${rr}.${weakVolume}`
}
const pricePlan = (row:Row) => {
  const points = [
    {key:'stop',label:'Stop',value:row.stop_loss},{key:'entry',label:'Giriş',value:row.entry},
    {key:'tp1',label:'TP1',value:row.tp1},{key:'tp2',label:'TP2',value:row.tp2},{key:'tp3',label:'TP3',value:row.tp3}
  ]
  if (points.some(point => point.value === undefined || !Number.isFinite(point.value))) return null
  const values = points.map(point => point.value as number)
  const min = Math.min(...values), max = Math.max(...values)
  if (!(max > min)) return null
  return points.map(point => ({...point,left:6 + (((point.value as number) - min) / (max - min)) * 88}))
}
const filterCount = (filters:FilterState) => Object.entries(filters).filter(([key,value]) => value !== emptyFilters[key as keyof FilterState] && value !== false).length
function Metric({label,value,tone}:{label:string;value:ReactNode;tone?:string}) { return <span className={tone}><small>{label}<InfoTip label={label}/></small><b>{value}</b></span> }
// Premium olmayan üyede sunucu giriş/stop/TP/R/R alanlarını göndermez; boş çizgi yerine kilit gösterilir.
const Locked = () => <span className="analystLocked"><LockKeyhole aria-hidden="true"/>Master</span>
const heatClass = (change:number) => !Number.isFinite(change) || Math.abs(change) < 0.05 ? 'heatFlat' : change > 0 ? 'heatUp' : 'heatDown'
const heatLevel = (change:number) => Number.isFinite(change) ? Math.min(1, Math.abs(change) / 12) : 0
type AnalystView = 'today'|'watch'|'opps'|'tools'
const ANALYST_VIEWS:Array<[AnalystView,string,LucideIcon]> = [['today','Bugün',CalendarDays],['watch','Takip listem',Star],['opps','Fırsatlar',Radar],['tools','Araçlar',Wrench]]

/** Tarama listesinde olmayan coin: ziyaretçi analiz ucunun cevabı ekranın satır biçimine çevrilir. */
async function guestRow(symbol: string, interval: string, signal: AbortSignal): Promise<Row> {
  const response = await fetch(`${API_BASE}/analysis/${encodeURIComponent(symbol)}?interval=${interval}`, {signal})
  const data = await response.json()
  if (!response.ok) throw new Error(data?.detail || 'Analiz açılamadı.')
  const price = Number(data.price ?? data.entry)
  return {...data, symbol, display: `${symbol.replace('USDT', '')}/USDT`, price, change: 0, volume: 0, ema20: data.ema?.ema20, ema50: data.ema?.ema50, ema200: data.ema?.ema200,
    smart_score: data.confidence, final_decision_score: data.confidence, opportunity_score: data.confidence, risk_pct: Math.abs(data.entry - data.stop_loss) / data.entry * 100,
    mtf_direction: 'BEKLE', mtf_alignment: 0, mtf_timeframes: [], anomaly: null, volatility_pct: 0, analyst_v2: null} as unknown as Row
}

export default function CoinAnalysisCenter({interval,onIntervalChange,chart,onOpenTrade}:{interval:string;onIntervalChange:(value:string)=>void;onOpenTrade?:(symbol:string)=>void;chart:(symbol:string,interval:string,showLevels:boolean,showEma:boolean)=>ReactNode}) {
  const {premium, userId, openUpgrade} = useMemberAccess()
  const credits = useAnalystCredits()
  // Bilgisayarda da telefondaki Analist tasarımı kullanılır (ortalanmış tek sütun); eski geniş düzen artık çizilmez.
  const isPhone: boolean = true
  const {favorites, toggle: toggleFavorite} = useFavorites(userId)
  const [detail, setDetail] = useState<{userId: string | null; row: Row; timeframe: string; expiresAt: number; cached: boolean} | null>(null)
  const [purchasing, setPurchasing] = useState(false)
  const analysisController = useRef<AbortController | null>(null)
  const [rows,setRows] = useState<Row[]>([])
  const [selected,setSelectedSymbol] = useState(() => readCoinParam() ?? 'BTCUSDT')
  const [query,setQuery] = useState('')
  const [debouncedQuery,setDebouncedQuery] = useState('')
  const [filters,setFilters] = useState<FilterState>(emptyFilters)
  const [draftFilters,setDraftFilters] = useState<FilterState>(emptyFilters)
  const [savedFilters,setSavedFilters] = useState<SavedFilter<FilterState>[]>(() => { try { return parseSaved<FilterState>(window.localStorage.getItem(SAVED_FILTERS_KEY)) } catch { return [] } })
  const persistSaved = (next:SavedFilter<FilterState>[]) => { setSavedFilters(next); try { window.localStorage.setItem(SAVED_FILTERS_KEY,JSON.stringify(next)) } catch { /* depolama kapalı: bu oturumda çalışır */ } }
  const [filterOpen,setFilterOpen] = useState(false)
  const [sort,setSort] = useState<keyof Row>('final_decision_score')
  const [ascending,setAscending] = useState(false)
  const [loading,setLoading] = useState(false)
  const [manualScan,setManualScan] = useState(false)
  const loadController = useRef<AbortController|null>(null)
  const resultRef = useRef<HTMLElement>(null)
  const [error,setError] = useState('')
  const [autoScan,setAutoScan] = useState(true)
  const [scanMessage,setScanMessage] = useState('Tarama bekleniyor')
  const [showLevels,setShowLevels] = useState(true)
  const [showEma,setShowEma] = useState(true)
  const [detailsOpen,setDetailsOpen] = useState(() => readCoinParam() !== null)
  useEffect(() => { stripCoinParam() }, [])
  const [history,setHistory] = useState<SignalHistoryItem[]>([])
  const [performance,setPerformance] = useState<SignalPerformance|null>(null)
  const [alerts,setAlerts] = useState<ScannerAlert[]>([])
  const [alertOpen,setAlertOpen] = useState(false)
  const [paperOpen,setPaperOpen] = useState(false)
  const [paperBusy,setPaperBusy] = useState(false)
  const [historyExpanded,setHistoryExpanded] = useState(false)
  const [analystOpen,setAnalystOpen] = useState(false)
  const [storedAnalystAnswer,setAnalystAnswer] = useState('')
  const [pendingAction, setPendingAction] = useState<{label: string; question: string; symbol: string; timeframe: string} | null>(null)
  const [analystSelection,setAnalystSelection] = useState('')
  const [analystMode,setAnalystMode] = useState<AnalystMode>('')
  const [analystLoading,setAnalystLoading] = useState(false)
  const [analystError,setAnalystError] = useState('')
  const [selectorPulse,setSelectorPulse] = useState(false)
  const analystTimer = useRef<number|null>(null)
  const [selectorQuery,setSelectorQuery] = useState('')
  const [selectorDirection,setSelectorDirection] = useState('ALL')
  const [view,setView] = useState<AnalystView>('today')
  const [rowsInterval,setRowsInterval] = useState(interval)
  const rowsIntervalRef = useRef(interval)
  const [switchFailed,setSwitchFailed] = useState(false)
  const [alertDraft,setAlertDraft] = useState({signal:'ANY',score_min:85,rsi_min:0,volume_spike:false,price_crosses_ema20:false,mtf:'ANY'})

  const rowsRef = useRef<Row[]>([])
  rowsRef.current = rows
  const load = async (manual = false) => {
    const startedAt = Date.now()
    if (manual) { setManualScan(true); setScanMessage('Taranıyor…') }
    loadController.current?.abort()
    const controller = new AbortController()
    loadController.current = controller
    let timedOut = false
    const switching = rowsIntervalRef.current !== interval
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, switching ? ANALYST_SWITCH_TIMEOUT_MS : ANALYST_SCAN_TIMEOUT_MS)
    // Arka plandaki yenilemede mevcut tablo silinmesin ve ekran yükleniyor durumuna dönmesin.
    const background = rowsRef.current.length > 0
    if (!background) { setLoading(true); setError(''); setScanMessage('Taranıyor…') }
    try {
      const response = await fetch(`${API_BASE}/analysis-universe?interval=${interval}&limit=${ANALYST_SCAN_LIMIT}`,{signal:controller.signal})
      const payload = await response.json() as {results?:Row[];detail?:string}
      if (!response.ok) throw new Error(payload.detail || 'Market data temporarily unavailable.')
      if (controller.signal.aborted) return
      if (!background) { setAnalystSelection(''); setAnalystAnswer('') }
      rowsIntervalRef.current = interval; setRowsInterval(interval); setSwitchFailed(false)
      setRows(payload.results || []); setError(''); setScanMessage(`${payload.results?.length || 0} coin analiz edildi${manual ? ` · ${new Date().toLocaleTimeString('tr-TR')}` : ''}`)
      if (!isPhone && payload.results?.length && !payload.results.some(row => row.symbol === selected)) setSelectedSymbol(payload.results[0].symbol)
    } catch (reason) {
      if (!controller.signal.aborted || timedOut) setSwitchFailed(rowsIntervalRef.current !== interval)
      if (background) {
        if (timedOut || !controller.signal.aborted) setScanMessage('Güncelleme başarısız, son veriler gösteriliyor')
      } else if (timedOut) {
        setRows([]); setError('Market data request timed out. Please retry.'); setScanMessage('Zaman aşımı')
      } else if (!controller.signal.aborted) {
        setRows([]); setError(reason instanceof Error ? reason.message : 'Market data temporarily unavailable.'); setScanMessage('Tarama başarısız')
      }
    } finally {
      window.clearTimeout(timeout)
      if (loadController.current === controller) { loadController.current = null; setLoading(false) }
      // Elle basılan taramada düğme en az yarım saniye 'Taranıyor' göstersin; basıldığı anlaşılsın.
      if (manual) window.setTimeout(() => setManualScan(false), Math.max(0, 700 - (Date.now() - startedAt)))
    }
  }
  useEffect(() => { if (!autoScan) return; void load(); const timer = window.setInterval(() => void load(),60000); return () => { window.clearInterval(timer); loadController.current?.abort() } },[interval,autoScan])
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedQuery(query.trim().toUpperCase()),250); return () => window.clearTimeout(timer) },[query])
  const matchesWith = (row:Row, filters:FilterState) => {
    const signalMatch = filters.signal === 'ALL' || row.direction === filters.signal
    const strengthMatch = filters.strength === 'ANY' || (filters.strength === 'MODERATE' && row.smart_score >= 60) || (filters.strength === 'STRONG' && row.smart_score >= 75) || (filters.strength === 'VERY_STRONG' && row.smart_score >= 90)
    const trendMatch = filters.trend === 'ALL' || (filters.trend === 'BULLISH' && row.trend.includes('yükseliş')) || (filters.trend === 'BEARISH' && row.trend.includes('düşüş')) || (filters.trend === 'NEUTRAL' && row.trend === 'Karışık')
    const mtfMatch = filters.mtf === 'ANY' || (filters.mtf === 'BULLISH_3' && row.mtf_timeframes.filter(item => item.direction === 'LONG').length >= 3) || (filters.mtf === 'BULLISH_4' && row.mtf_timeframes.filter(item => item.direction === 'LONG').length === 4) || (filters.mtf === 'BEARISH_3' && row.mtf_timeframes.filter(item => item.direction === 'SHORT').length >= 3) || (filters.mtf === 'BEARISH_4' && row.mtf_timeframes.filter(item => item.direction === 'SHORT').length === 4)
    const volatilityMatch = filters.volatility === 'ANY' || (filters.volatility === 'LOW' && row.volatility_pct < 1) || (filters.volatility === 'NORMAL' && row.volatility_pct >= 1 && row.volatility_pct < 3) || (filters.volatility === 'HIGH' && row.volatility_pct >= 3)
    return signalMatch && strengthMatch && trendMatch && mtfMatch && volatilityMatch && row.rsi >= filters.rsiMin && row.rsi <= filters.rsiMax && (filters.volume === 'ANY' || (filters.volume === 'INCREASING' && row.volume_ratio >= 1.05) || (filters.volume === 'STRONG' && row.volume_ratio >= 1.25)) && (!filters.ema20 || row.price > row.ema20) && (!filters.ema20_50 || row.ema20 > row.ema50) && (!filters.ema50_200 || row.ema50 > row.ema200) && (filters.minRR === 0 || row.risk_reward !== undefined && row.risk_reward >= filters.minRR)
  }
  const matches = (row:Row) => matchesWith(row,filters)
  const rankRows = (left:Row,right:Row) => right.final_decision_score - left.final_decision_score || right.confidence - left.confidence || right.smart_score - left.smart_score
  const visible = useMemo(() => rows.filter(row => row.display.toUpperCase().includes(debouncedQuery) && matches(row)).sort((left,right) => {
    if (sort === 'final_decision_score') return rankRows(left,right) * (ascending ? -1 : 1)
    const leftValue = left[sort], rightValue = right[sort]
    if (leftValue === undefined || leftValue === null) return rightValue === undefined || rightValue === null ? 0 : 1
    if (rightValue === undefined || rightValue === null) return -1
    return (leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0) * (ascending ? 1 : -1)
  }),[rows,debouncedQuery,filters,sort,ascending])
  const authorizedDetail = !credits.exhausted && detail?.userId === userId && detail?.row.symbol === selected && detail.timeframe === interval && detail.expiresAt > credits.now ? detail : null
  // Telefonda başka bir coinin verisi asla açılan coinin yerine geçmez.
  const active = authorizedDetail?.row || rows.find(row => row.symbol === selected) || (isPhone ? undefined : visible[0])
  const activeV2 = analystV2Of(active)
  const analystAnswer = premium || authorizedDetail ? storedAnalystAnswer : ''
  const activeSymbol = active?.symbol || (isPhone ? selected : '')
  const consensus = active ? {direction:active.mtf_direction,alignment:active.mtf_alignment,timeframes:active.mtf_timeframes} : null
  useEffect(() => {
    setAnalystSelection('')
    setAnalystAnswer('')
  },[activeSymbol])
  useEffect(() => {
    if (rows.length && analystLoading && !purchasing && analystTimer.current === null) setAnalystLoading(false)
  },[rows.length,analystLoading,purchasing])
  useEffect(() => {
    analysisController.current?.abort()
    setDetail(null); setAnalystAnswer(''); setAnalystMode(''); setPendingAction(null); setPurchasing(false); setAnalystLoading(false)
  }, [interval, userId])
  useEffect(() => () => {
    analysisController.current?.abort()
    if (analystTimer.current !== null) window.clearTimeout(analystTimer.current)
  }, [])
  // Telefonda detay paneli kendi içinde kayar (window değil): aşağı kaydırınca alt menü iner, yukarı kaydırınca geri gelir.
  useEffect(() => {
    if (!detailsOpen) return
    const panel = document.querySelector<HTMLElement>('.coinDetailPanel.mobileOpen')
    if (!panel) return
    let last = panel.scrollTop
    const setHidden = (hidden:boolean) => { if (hidden) document.body.setAttribute('data-panel-nav','hidden'); else document.body.removeAttribute('data-panel-nav') }
    const onScroll = () => {
      const y = panel.scrollTop
      const delta = y - last
      if (y <= 60) { last = y; setHidden(false); return }
      if (Math.abs(delta) < 6) return
      last = y
      setHidden(delta > 0)
    }
    panel.addEventListener('scroll', onScroll, {passive:true})
    return () => { panel.removeEventListener('scroll', onScroll); setHidden(false) }
  },[detailsOpen,activeSymbol])
  useEffect(() => {
    if (!activeSymbol) return
    const controller = new AbortController()
    const request = (path:string) => fetch(`${API_BASE}${path}`,{signal:controller.signal})
    Promise.all([
      request(`/signal-history/${activeSymbol}`).then(response => response.ok ? response.json() as Promise<{history?:SignalHistoryItem[]}> : {history:[]}),
      request(`/signal-performance/${activeSymbol}`).then(response => response.ok ? response.json() as Promise<SignalPerformance> : null),
      request('/scanner-alerts').then(response => response.ok ? response.json() as Promise<{alerts?:ScannerAlert[]}> : {alerts:[]}),
    ]).then(([historyPayload,performancePayload,alertPayload]) => {
      if (controller.signal.aborted) return
      setHistory(historyPayload.history || [])
      setPerformance(performancePayload)
      setAlerts((alertPayload.alerts || []).filter(item => item.symbol === activeSymbol))
    }).catch(reason => { if (reason?.name !== 'AbortError' && !controller.signal.aborted) { setHistory([]); setPerformance(null); setAlerts([]) } })
    return () => controller.abort()
  },[activeSymbol])
  const topLong = useMemo(() => rows.filter(row => row.direction === 'LONG').sort(rankRows).slice(0,5),[rows])
  const topShort = useMemo(() => rows.filter(row => row.direction === 'SHORT').sort(rankRows).slice(0,5),[rows])
  const anomalies = useMemo(() => rows.filter(row => row.anomaly).sort((left,right) => (right.anomaly?.strength || 0) - (left.anomaly?.strength || 0)).slice(0,5),[rows])
  const featured = useMemo(() => [...rows].filter(row => row.direction !== 'BEKLE').sort(rankRows).slice(0,5),[rows])
  const summary = useMemo(() => ({long:rows.filter(row => row.direction === 'LONG').length,short:rows.filter(row => row.direction === 'SHORT').length,watch:rows.filter(row => row.direction === 'BEKLE').length}),[rows])
  const hasMarketData = rows.length > 0
  const levelsLocked = Boolean(active) && !premium && [active?.entry,active?.tp1,active?.risk_pct].every(value => value === undefined || !Number.isFinite(value))
  const lockedOr = (value:number|undefined, render:() => ReactNode) => !premium && (value === undefined || !Number.isFinite(value)) ? <Locked/> : render()
  const rrText = (row:Row) => !premium && row.risk_reward === undefined ? '' : ` · R/R ${fmt(row.risk_reward)}`
  const selectorRows = useMemo(() => rows.filter(row => row.display.toUpperCase().includes(selectorQuery.trim().toUpperCase()) && (selectorDirection === 'ALL' || (selectorDirection === 'WATCH' ? row.direction === 'BEKLE' : row.direction === selectorDirection))),[rows,selectorQuery,selectorDirection])
  const selectorSignal = (direction:Direction) => direction === 'BEKLE' ? 'WATCH' : direction
  const chooseSort = (key:keyof Row) => { if (sort === key) setAscending(value => !value); else { setSort(key); setAscending(false) } }
  const sortIcon = (key:keyof Row) => sort === key ? ascending ? <ChevronUp/> : <ChevronDown/> : null
  const applyFilters = () => { setFilters(draftFilters); setFilterOpen(false) }
  const clearFilters = () => { setDraftFilters(emptyFilters); setFilters(emptyFilters) }
  const removeFilter = (key:keyof FilterState) => { const next = {...filters,[key]:emptyFilters[key]}; setFilters(next); setDraftFilters(next) }
  const filterNames:Record<string,string> = {signal:'Signal',strength:'Strength',trend:'Trend',rsiMin:'RSI',volume:'Volume',mtf:'MTF',volatility:'Volatility',ema20:'Price > EMA20',ema20_50:'EMA20 > EMA50',ema50_200:'EMA50 > EMA200',minRR:'R/R'}
  const savedCounts = useMemo(() => Object.fromEntries(savedFilters.map(item => [item.id, rows.filter(row => matchesWith(row,item.filters)).length])),[savedFilters,rows])
  const activeFilterCount = filterCount(filters)
  const saveCurrentFilter = () => {
    if (!activeFilterCount || isSaved(savedFilters,filters)) return
    const parts = Object.entries(filters).filter(([key,value]) => value !== emptyFilters[key as keyof FilterState] && value !== false).map(([key,value]) => key === 'minRR' ? `R/R > ${value}` : typeof value === 'boolean' ? filterNames[key] : key === 'rsiMin' ? `RSI > ${value}` : `${filterNames[key]}: ${value}`)
    persistSaved(addSaved(savedFilters,suggestName(parts,'Filtre'),filters,`f-${Date.now().toString(36)}`))
  }
  const movePlanToTrade = (row:Row) => {
    const side = row.direction === 'SHORT' ? 'SHORT' : row.direction === 'LONG' ? 'LONG' : null
    if (!side || !onOpenTrade) return
    if (writeHandoff({symbol:row.symbol,side,entry:row.entry ?? 0,stop:row.stop_loss ?? 0,target:row.tp1 ?? 0})) onOpenTrade(row.symbol)
  }
  const reasons = active ? [active.ema20 > active.ema50 ? 'EMA20, EMA50’nin üzerinde' : 'EMA20, EMA50’nin altında',active.ema50 > active.ema200 ? 'EMA50, EMA200’ün üzerinde' : 'EMA50, EMA200’ün altında',`RSI ${fmt(active.rsi)} ile teknik momentum ölçülüyor`,`Hacim ${volumeNote(active.volume_ratio)}`,`Sinyal skoru ${fmt(active.smart_score)} · ${scoreLabel(active.smart_score)}`,`Risk/Reward ${fmt(active.risk_reward)}`] : []
  const analystPrompts = useMemo(() => { const symbol = active?.symbol.replace(/USDT$/,'') || 'seçili coin'; return [`${symbol} neden hareket ediyor?`,`${symbol} trendi güçleniyor mu?`,`${symbol} desteği nerede?`,`${symbol} direnci nerede?`,`${symbol} momentumu nasıl?`,`${symbol} hacmi ne gösteriyor?`,`${symbol} riski nedir?`,`${symbol} neden ${active?.direction || 'LONG/SHORT'}?`] },[active?.direction,active?.symbol])
  const answerAnalyst = (question:string) => { if (!active) { setAnalystAnswer('Güncel piyasa verisiyle yanıt oluşturulamıyor.'); return }; const normalized = question.toLowerCase(); const volume = volumeNote(active.volume_ratio); const emaAligned = active.direction === 'LONG' ? active.ema20 > active.ema50 && active.ema50 > active.ema200 : active.direction === 'SHORT' ? active.ema20 < active.ema50 && active.ema50 < active.ema200 : false; let answer = `${active.display} şu anda ${active.direction}; Teknik Sinyal Skoru ${fmt(active.smart_score)}/100, yapı ${active.trend.toLowerCase()}, RSI ${fmt(active.rsi)}, MTF ${active.mtf_alignment} ve R/R ${fmt(active.risk_reward)}.`; if (normalized.includes('hareket')) answer = `${active.display}, ${active.direction} baskısıyla hareket ediyor: yapı ${active.trend.toLowerCase()}, RSI ${fmt(active.rsi)} ve hacim ${volume}.`; else if (normalized.includes('güçlen')) answer = `${active.display} trendi EMA yapısında ${emaAligned ? 'uyumlu' : 'tam uyumlu değil'}; MTF uyumu ${active.mtf_alignment} ve sinyal ${active.direction}.`; else if (normalized.includes('deste')) answer = `${active.display} desteği ${fmt(active.support)}, direnci ${fmt(active.resistance)} ve güncel fiyatı ${fmt(active.price)}.`; else if (normalized.includes('direnc')) answer = `${active.display} direnci ${fmt(active.resistance)}, desteği ${fmt(active.support)} ve güncel fiyatı ${fmt(active.price)}.`; else if (normalized.includes('risk')) answer = `${active.display} stop seviyesine göre ${pctTr(active.risk_pct)} model riski taşıyor; R/R ${fmt(active.risk_reward)} ve sinyal ${active.direction}.`; else if (normalized.includes('momentum')) answer = `${active.display} momentumu RSI ${fmt(active.rsi)} ile ${active.rsi >= 50 ? 'yukarı' : 'aşağı'} yönlü; güncel sinyal ${active.direction}.`; else if (normalized.includes('hacim')) answer = `${active.display} hacmi hareketi ${active.volume_ratio >= 1 ? 'doğruluyor' : 'doğrulamıyor'}: ${volume}.`; else if (normalized.includes('neden') && normalized.includes('long')) answer = `${active.display} LONG çünkü ${active.trend.toLowerCase()} yapı, ${active.mtf_alignment} MTF uyumu, RSI ${fmt(active.rsi)} ve R/R ${fmt(active.risk_reward)} sinyali destekliyor.`; else if (normalized.includes('neden') && normalized.includes('short')) answer = `${active.display} SHORT çünkü ${active.trend.toLowerCase()} yapı, ${active.mtf_alignment} MTF uyumu, RSI ${fmt(active.rsi)} ve R/R ${fmt(active.risk_reward)} sinyali destekliyor.`; setAnalystAnswer(answer) }
  const showAnalystResult = () => window.requestAnimationFrame(() => resultRef.current?.scrollIntoView({behavior:'smooth',block:'start'}))
  const renderAnalyst = (label:string, question:string) => {
    const mode:AnalystMode = label === 'Market Overview' ? 'market-overview' : label === 'Best LONG' ? 'best-long' : label === 'Best SHORT' ? 'best-short' : label === 'Why This Coin' ? 'why-coin' : ['Trend Analysis','Momentum','Volume Intelligence','EMA Structure','RSI / MACD','Support / Resistance','Volatility'].includes(label) ? 'technical' : ['Market Regime','Entry Analysis','Exit Analysis','Risk / R:R','Signal Confidence'].includes(label) ? 'decision' : 'prompt'
    const needsCoin = mode === 'technical' || mode === 'decision' || mode === 'why-coin' || mode === 'prompt'
    setAnalystSelection(label)
    setAnalystMode(mode)
    setAnalystError('')
    setAnalystAnswer('')
    if (needsCoin && !active) {
      setAnalystError(analystCopy.selectCoin)
      setSelectorPulse(true)
      window.setTimeout(() => setSelectorPulse(false), 1200)
      showAnalystResult()
      return
    }
    if (loading || !rows.length) {
      setAnalystLoading(true)
      showAnalystResult()
      return
    }
    setAnalystLoading(true)
    if (analystTimer.current !== null) window.clearTimeout(analystTimer.current)
    analystTimer.current = window.setTimeout(() => {
      setAnalystLoading(false)
      if (mode === 'why-coin' || mode === 'prompt') answerAnalyst(question)
      showAnalystResult()
    }, 220)
  }
  const requestAnalysis = async (symbol: string): Promise<Row | null> => {
    analysisController.current?.abort()
    const controller = new AbortController()
    analysisController.current = controller
    if (analystTimer.current !== null) { window.clearTimeout(analystTimer.current); analystTimer.current = null }
    setPendingAction(null); setPurchasing(true); setAnalystLoading(true); setAnalystError(''); setAnalystAnswer('')
    try {
      // Ziyaretçi yalnız okur: kredi harcanmaz, herkese açık tarama/analiz sonucu gösterilir.
      if (isGuest()) {
        const row = (rowsIntervalRef.current === interval ? rowsRef.current.find(item => item.symbol === symbol) : undefined) ?? await guestRow(symbol, interval, controller.signal)
        if (controller.signal.aborted) return null
        setDetail({userId, row, timeframe: interval, expiresAt: Date.now() + 600_000, cached: true})
        return row
      }
      const result = await credits.purchase<Row>(symbol, interval, controller.signal)
      if (controller.signal.aborted) return null
      if (result.result.symbol !== symbol) throw new Error('Analiz yanıtındaki sembol istekle eşleşmiyor.')
      setDetail({userId, row: result.result, timeframe: interval, expiresAt: Date.parse(result.cacheExpiresAt), cached: result.cached})
      return result.result
    } catch (reason: unknown) {
      if (!controller.signal.aborted) setAnalystError(reason instanceof Error ? reason.message : 'Analiz açılamadı.')
      return null
    } finally {
      if (analysisController.current === controller) { setPurchasing(false); setAnalystLoading(false) }
    }
  }
  const setSelected = (symbol: string) => { setSelectedSymbol(symbol); void requestAnalysis(symbol) }
  const runAnalyst = async (label: string, question: string) => {
    if (!active) { renderAnalyst(label, question); return }
    const row = await requestAnalysis(active.symbol)
    if (row) setPendingAction({label, question, symbol: row.symbol, timeframe: interval})
  }
  useEffect(() => {
    if (!pendingAction) return
    if (credits.exhausted) { setPendingAction(null); return }
    if (authorizedDetail?.row.symbol === pendingAction.symbol && interval === pendingAction.timeframe) {
      renderAnalyst(pendingAction.label, pendingAction.question)
      setPendingAction(null)
    }
  }, [pendingAction, authorizedDetail?.row, credits.exhausted, interval])
  const phoneInterval = useRef(interval)
  useEffect(() => {
    if (phoneInterval.current === interval) return
    phoneInterval.current = interval
    if (isPhone && document.querySelector('.apDetailHead')) void requestAnalysis(selected)
  }, [interval])
  // Bağlantıyla doğrudan coine gelen ziyaretçide analiz kendiliğinden açılır (yukarıdaki sıfırlama ilk isteği kesiyor).
  useEffect(() => { if (isGuest() && isPhone && document.querySelector('.apDetailHead')) void requestAnalysis(selected) }, [])
  const openStudio = (symbol:string) => { if (!premium && !isGuest()) { openUpgrade('Analiz Stüdyosu'); return } openStudioFromElsewhere(symbol) }
  const phoneDetail = (symbol:string) => {
    const row = active?.symbol === symbol ? active : undefined
    const v2 = analystV2Of(row)
    const opened = authorizedDetail?.row.symbol === symbol
    const compareRows = row && !rows.some(item => item.symbol === symbol) ? [row,...rows] : rows
    return <>
      <div className="apChips" role="group" aria-label="Zaman aralığı">{intervals.map(item => <button type="button" key={item} aria-pressed={interval === item} onClick={() => onIntervalChange(item)}>{item.toUpperCase()}</button>)}</div>
      {credits.exhausted && credits.budget ? <AnalystCreditsExhausted budget={credits.budget} now={credits.now}/>
        : analystError ? <div className="apCard" role="alert"><p>{analystError}</p><button type="button" className="apAction" onClick={() => void requestAnalysis(symbol)}>Tekrar dene</button></div>
        : !row || (!opened && (purchasing || analystLoading)) ? <div className="apCard" role="status"><p>{purchasing || analystLoading ? 'Analiz hazırlanıyor…' : 'Bu coin için analiz açılmadı.'}</p>{!purchasing && !analystLoading && <button type="button" className="apAction" onClick={() => void requestAnalysis(symbol)}>Analizi aç</button>}</div>
        : <>
          <CoinDetailPhone key={symbol} symbol={symbol} display={row.display} price={row.price} interval={interval} row={row} v2={v2} locked={levelsLocked}
            onUpgrade={() => openUpgrade('Seviyeler')} onPaper={onOpenTrade ? () => onOpenTrade(symbol) : undefined}
            why={v2 ? <div className="apCard" id="kaisAv2"><AnalystV2Panel v2={v2} only="why"/></div> : <div className="apCard"><p>{signalVerdict(row)}</p></div>}
            market={<>
              <details className="apFold"><summary>Karşılaştır</summary><CoinCompare selected={symbol} onOpen={next => { setSelected(next) }} rows={compareRows.map(item => ({symbol:item.symbol,display:item.display,price:item.price,change:item.change,rsi:item.rsi,volume_ratio:item.volume_ratio,mtf_timeframes:item.mtf_timeframes ?? [],analystScore:analystV2Of(item)?.analyst_score ?? null,analystDirection:analystV2Of(item)?.analyst_direction ?? null,score:item.smart_score,rr:item.risk_reward ?? null}))}/></details>
            </>}
            past={<>
              {v2 && <div className="apCard" id="kaisAv2"><AnalystV2Panel v2={v2} only="history"/></div>}
              <div className="apCard"><h4>Geçmiş sinyaller</h4>{history.length ? <><div className="apHistory">{history.slice(0,10).map(item => <p key={item.id}><b data-tone={item.signal === 'LONG' ? 'up' : 'down'}>{item.signal}</b><span>{fmt(item.entry)}</span><span>Skor {fmt(item.score)}</span><em>{item.status}</em></p>)}</div><SignalScorecard perf={performance}/></> : <p className="apEmpty">Henüz geçmiş sinyal yok.</p>}</div>
            </>}/>
        </>}
    </>
  }
  const selectAnalystCoin = (symbol:string) => {
    setSelected(symbol)
    setAnalystSelection('')
    setAnalystMode('coin-detail')
    setAnalystError('')
    setView('today')
    window.requestAnimationFrame(() => resultRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}))
  }
  const whySignal = active ? [{label:'Trend alignment',ok:active.direction === 'LONG' ? active.ema20 > active.ema50 && active.ema50 > active.ema200 : active.direction === 'SHORT' ? active.ema20 < active.ema50 && active.ema50 < active.ema200 : false},{label:'RSI confirmation',ok:active.direction === 'LONG' ? active.rsi > 50 : active.direction === 'SHORT' ? active.rsi < 50 : false},{label:'Multi-timeframe support',ok:active.mtf_direction === active.direction},{label:`Risk/Reward ${fmt(active.risk_reward)}`,ok:active.risk_reward !== undefined && active.risk_reward >= 2}].filter(item => item.ok) : []
  const createAlert = async () => { try { const response = await fetch(`${API_BASE}/scanner-alerts`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...alertDraft,symbol:selected})}); if (!response.ok) throw new Error('Alarm oluşturulamadı'); const item = await response.json() as ScannerAlert; setAlerts(current => [item,...current]); setAlertOpen(false) } catch { setError('Alarm oluşturulamadı; tekrar deneyin.') } }
  const openPaperTrade = async () => { if (!premium) { openUpgrade('Paper işlem'); return }; if (!active) return; setPaperBusy(true); try { const direction = active.direction === 'SHORT' ? 'SHORT' : 'LONG'; const response = await fetch(`${API_BASE}/paper/open`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol:active.symbol,direction,amount:100,stop_loss:active.stop_loss,take_profit:active.tp1,tp2:active.tp2,tp3:active.tp3,source:'MANUAL',signal_confidence:active.smart_score})}); if (!response.ok) throw new Error('Paper işlem açılamadı'); setPaperOpen(false); setAnalystAnswer('Paper position opened in the existing virtual wallet.') } catch (reason) { setError(reason instanceof Error ? reason.message : 'Paper işlem açılamadı.') } finally { setPaperBusy(false) } }
  const risingRows = useMemo(() => [...rows].sort((left,right) => right.change - left.change).slice(0,3),[rows])
  const fallingRows = useMemo(() => [...rows].sort((left,right) => left.change - right.change).slice(0,3),[rows])
  const marketDirection = summary.long > summary.short ? analystCopy.rising : summary.short > summary.long ? analystCopy.falling : analystCopy.balanced
  const technicalRows: Array<[string,string]> = active ? [
    [analystCopy.trend, active.trend],
    [analystCopy.momentum, `RSI ${fmt(active.rsi)} · ${active.rsi >= 50 ? 'yukarı' : 'aşağı'} yönlü`],
    [analystCopy.volume, volumeNote(active.volume_ratio)],
    [analystCopy.ema, `${fmt(active.ema20)} / ${fmt(active.ema50)} / ${fmt(active.ema200)}`],
    [analystCopy.oscillator, `RSI ${fmt(active.rsi)} · MTF ${fmt(active.mtf_alignment)}`],
    [analystCopy.supportResistance, `${fmt(active.support)} / ${fmt(active.resistance)}`],
    [analystCopy.volatility, `%${fmt(active.volatility_pct)}`],
  ] : []
  const decisionRows: Array<[string,ReactNode]> = active ? [
    [analystCopy.regime, active.trend],
    [analystCopy.entry, lockedOr(active.entry, () => fmt(active.entry))],
    [analystCopy.exit, lockedOr(active.tp1, () => `TP1 ${fmt(active.tp1)} · TP2 ${fmt(active.tp2)} · TP3 ${fmt(active.tp3)}`)],
    [analystCopy.risk, lockedOr(active.risk_reward, () => `R/R ${fmt(active.risk_reward)} · -%${fmt(active.risk_pct)}`)],
    [analystCopy.signalConfidence, `%${fmt(active.confidence)} · skor ${fmt(active.smart_score)}`],
  ] : []
  const resultRows = (items:Array<[string,ReactNode]>) => <div className="analystInsightRows">{items.map(([label,value]) => <div className="analystInsightRow" key={String(label)}><span>{label}</span><b>{value}</b></div>)}</div>
  const resultOpportunityRows = (items:Row[], empty:string) => items.length ? <div className="analystOpportunityList">{items.map((row,index) => <div className="analystOpportunityRow" key={row.symbol}><span className="analystOpportunityRank">{index + 1}</span><div><strong>{row.display}</strong><small>{row.direction} · RSI {fmt(row.rsi)}</small></div><span><b>{fmt(row.smart_score)}</b><small>{analystCopy.score}</small></span><span><b>{fmt(row.price)}</b><small>{analystCopy.price}</small></span><span><b>{fmt(row.risk_reward)}</b><small>{analystCopy.riskReward}</small></span><button type="button" onClick={() => selectAnalystCoin(row.symbol)}>{analystCopy.detail}</button></div>)}</div> : <p className="analystEmpty">{empty}</p>
  const analystCompactSnapshot = active ? <div className="analystCompactSnapshot"><div><small>SIGNAL</small><b className={tone(active.direction)}>{active.direction}</b></div><div><small>CONFIDENCE</small><b>{pctTr(active.confidence)}</b></div><div><small>TREND</small><b>{active.trend}</b></div><div><small>MOMENTUM</small><b>RSI {fmt(active.rsi)}</b></div><div><small>MTF</small><b>{fmt(active.mtf_alignment)}</b></div><div><small>R/R</small><b>{lockedOr(active.risk_reward, () => fmt(active.risk_reward))}</b></div></div> : null
  const renderAnalystResult = () => credits.exhausted && credits.budget ? <AnalystCreditsExhausted budget={credits.budget} now={credits.now}/> : <section className={`analystResultWorkspace${selectorPulse ? ' selectorPulse' : ''}`} aria-live="polite">
    <header><div><span>{analystCopy.analysisResult}</span><h3>{analystCopy.resultTitle}</h3></div>{active && <strong className={tone(active.direction)}>{active.display}</strong>}</header>
    {analystCompactSnapshot}
    {analystLoading ? <div className="analystInlineLoading"><i/><span>{analystCopy.loading}</span></div> : error ? <div className="analystDataError" role="alert"><strong>{analystCopy.dataUnavailable}</strong><p>{error}</p><button type="button" onClick={() => void load()}>{analystCopy.retry}</button></div> : analystError ? <div className="analystSelectionError" role="status"><strong>{analystError}</strong><button type="button" onClick={() => { setSelectorPulse(true); window.setTimeout(() => setSelectorPulse(false),1200) }}>{analystCopy.selector}</button></div> : !analystMode ? (active ? <><div className="analystSelectedHeading"><strong>{active.display}</strong><span>{analystCopy.technical}</span></div>{resultRows(technicalRows)}</> : <p className="analystEmpty">{analystCopy.resultEmpty}</p>) : analystMode === 'market-overview' ? <><div className="analystOverviewLead"><strong>{marketDirection}</strong><span>{summary.long} LONG · {summary.short} SHORT · {summary.watch} BEKLE</span></div>{resultRows([[analystCopy.opportunities, `${summary.long} LONG`],[analystCopy.declining, `${summary.short} SHORT`],[analystCopy.marketTrend, marketDirection]])}<div className="analystMoverGrid"><div><strong>{analystCopy.highest}</strong>{risingRows.map(row => <button type="button" key={row.symbol} onClick={() => selectAnalystCoin(row.symbol)}><span>{row.display}</span><b>+{pctTr(row.change)}</b></button>)}</div><div><strong>{analystCopy.lowest}</strong>{fallingRows.map(row => <button type="button" key={row.symbol} onClick={() => selectAnalystCoin(row.symbol)}><span>{row.display}</span><b>{pctTr(row.change)}</b></button>)}</div></div></> : analystMode === 'best-long' ? resultOpportunityRows(topLong.slice(0,3), analystCopy.noLong) : analystMode === 'best-short' ? resultOpportunityRows(topShort.slice(0,3), analystCopy.noShort) : analystMode === 'technical' ? <>{<div className="analystSelectedHeading"><strong>{active?.display || analystCopy.selectCoin}</strong><span>{analystCopy.technical}</span></div>}{resultRows(technicalRows)}</> : analystMode === 'decision' ? <>{<div className="analystSelectedHeading"><strong>{active?.display || analystCopy.selectCoin}</strong><span>{analystCopy.decision}</span></div>}{resultRows(decisionRows)}</> : <>{active && <div className="analystSelectedHeading"><strong>{active.display}</strong><span>{analystCopy.signalReason}</span></div>}{analystAnswer && <p className="analystResponseText">{analystAnswer}</p>}{active && resultRows([[analystCopy.trend,active.trend],[analystCopy.signalConfidence,`%${fmt(active.confidence)}`],[analystCopy.riskReward,fmt(active.risk_reward)]])}</>}
  </section>

  const stripRows = (() => { const top = [...rows].sort((left,right) => right.confidence - left.confidence).slice(0,8); if (active && !top.some(row => row.symbol === active.symbol)) top.unshift(active); return top })()
  if (isPhone) return <section className="coinAnalysisCenter" data-view="phone">
    <AnalystPhone fallback={rows} favorites={favorites} canFavorite={Boolean(userId)} onToggleFavorite={toggleFavorite}
      current={selected} onOpen={setSelected} onStudio={openStudio} detail={phoneDetail} initialSymbol={detailsOpen ? selected : null}
      watchExtra={<details className="apFold"><summary>Sabah özeti</summary><MorningDigest favorites={favorites} signedIn={Boolean(userId)}/></details>}/>
  </section>
  return <section className="coinAnalysisCenter" data-view={view}>
    <section className="analystWorkspace" aria-label={analystCopy.ariaLabel}>
      <header className="analystWorkspaceHeader">
        <div>
          <span className="analystEyebrow">{analystCopy.eyebrow}</span>
          <h2>{analystCopy.title}</h2>
          <p>{analystCopy.description}{!premium && credits.budget && !credits.budget.unlimited && <> {analystCopy.analysisCost(credits.budget.analysis_cost)}</>}</p>
        </div>
        <div className="analystHeaderControls">
          <AnalystCreditBadge budget={credits.budget} now={credits.now}/>
          {authorizedDetail?.cached && <small className="analystCached">Ücretsiz (son 15 dk)</small>}
          <div className="analystWorkspaceContext"><small>{analystCopy.selectedCoin}</small><strong>{active?.display || analystCopy.waiting}</strong></div>
          <label className="analystAutoScan"><input type="checkbox" checked={autoScan} onChange={event => setAutoScan(event.target.checked)}/><span><i className={loading ? 'scanDot' : autoScan ? 'liveDot' : 'idleDot'}/>{loading ? 'SCANNING' : autoScan ? 'AUTO SCAN' : 'PAUSED'}</span><small>{loading ? 'Market data updating' : autoScan ? <>{'Every 60s'}{' · '}{scanMessage}</> : 'Manual scan only'}</small></label>
        </div>
      </header>
      {credits.error && <div className="analystCreditError" role="alert"><span>{credits.error}</span><button type="button" onClick={() => void credits.refresh()}>Tekrar dene</button></div>}
      <div className="acViews" role="tablist" aria-label="Analist bölümleri">{ANALYST_VIEWS.map(([id,label,Icon]) => <button type="button" role="tab" key={id} aria-selected={view === id} className={view === id ? 'active' : ''} onClick={() => setView(id)}><Icon aria-hidden="true"/><span>{label}</span>{id === 'watch' && favorites.length > 0 && <em>{favorites.length}</em>}</button>)}</div>
      <div className="coinIntervals acIntervals" role="group" aria-label="Zaman aralığı">{intervals.map(item => <button type="button" key={item} className={`${interval === item ? 'active' : ''}${interval === item && rowsInterval !== interval && !switchFailed ? ' isLoading' : ''}`.trim()} aria-pressed={interval === item} onClick={() => onIntervalChange(item)}>{item.toUpperCase()}</button>)}</div>
      {rowsInterval !== interval && <p className="acSwitchNote" role="status" data-failed={switchFailed ? '1' : '0'}>{switchFailed ? <>{interval.toUpperCase()} şu an hazırlanamadı; {rowsInterval.toUpperCase()} verisi gösteriliyor. <button type="button" onClick={() => void load(true)}>Tekrar dene</button></> : <><i aria-hidden="true"/>{interval.toUpperCase()} analizi hazırlanıyor. İlk seferde 1 dakikaya kadar sürebilir; şimdilik {rowsInterval.toUpperCase()} verisi gösteriliyor.</>}</p>}
      {view === 'today' && <>
      <MarketCard/>
      {stripRows.length > 0 && <ScrollHintStrip className="analystCoinStrip" label="En güçlü sinyaller">{stripRows.map(row => <button type="button" key={row.symbol} data-on={row.symbol === active?.symbol ? '1' : '0'} aria-current={row.symbol === active?.symbol ? 'true' : undefined} onClick={() => selectAnalystCoin(row.symbol)}>{row.display}<em className={tone(row.direction)}>{fmt(row.confidence)}</em></button>)}</ScrollHintStrip>}
      {(credits.exhausted || analystError || analystLoading) && renderAnalystResult()}
      <div className="analystLowerGrid">
        <section className="analystCoinSelector" aria-label={analystCopy.selector}>
        <header><div><span>{analystCopy.selector}</span><strong>{rows.length ? `${selectorRows.length} / ${rows.length} piyasa` : analystCopy.scannerWaiting}</strong></div><small>Güncel tarama görünümünden seçim yapın</small></header>
        <div className="analystSelectorToolbar"><label><Search/><input value={selectorQuery} onChange={event => setSelectorQuery(event.target.value)} placeholder={analystCopy.searchCoin} aria-label="Tarama coinlerini ara"/></label><div className="analystSelectorFilters" role="group" aria-label="Tarama coinlerini filtrele">{[['ALL',analystCopy.all],['LONG','LONG'],['SHORT','SHORT'],['WATCH',analystCopy.watch]].map(([value,label]) => <button type="button" key={value} className={selectorDirection === value ? 'active' : ''} aria-pressed={selectorDirection === value} onClick={() => setSelectorDirection(value)}>{label}</button>)}</div></div>
        {loading ? <div className="analystSelectorSkeleton" aria-label="Tarama verileri yükleniyor"><i/><i/><i/><i/></div> : error ? <p className="analystSelectorEmpty">{analystCopy.dataUnavailable}</p> : <div className="analystSelectorList">{selectorRows.map(row => <button type="button" key={row.symbol} className={row.symbol === selected ? 'selected' : ''} onClick={() => selectAnalystCoin(row.symbol)} aria-pressed={row.symbol === selected}><span className="analystSelectorIdentity"><b>{row.symbol}</b><small>{row.display}</small></span><span className={`analystSelectorSignal ${tone(row.direction)}`}><strong>{selectorSignal(row.direction)}</strong><small>{pctTr(row.confidence)} {analystCopy.confidence}</small></span><span className="analystSelectorSnapshot"><b>{fmt(row.price)}</b><small>{row.trend}</small></span></button>)}{!selectorRows.length && <p className="analystSelectorEmpty">{analystCopy.noMatch}</p>}</div>}
        </section>
        <div className="analystDetailColumn">
          <section className="analystLegacyResultWorkspace" aria-live="polite" ref={resultRef} data-tone={active ? tone(activeV2 ? activeV2.analyst_direction : active.direction) : 'neutral'}>
            <header><div><span>{analystCopy.analysisResult}</span><h3>{active?.display || analystCopy.waiting}</h3></div><strong className={active ? tone(activeV2 ? activeV2.analyst_direction : active.direction) : 'neutral'}>{activeV2 ? activeV2.analyst_direction : active?.direction || analystCopy.waitingResult}</strong></header>
            {loading ? <div className="analystLoadingState" aria-label={analystCopy.loading}><i/><i/><i/><i/></div> : error ? <div className="analystDataError" role="alert"><strong>{analystCopy.dataUnavailable}</strong><p>{analystCopy.dataUnavailableHint}</p><button type="button" onClick={() => void load()}>{analystCopy.retry}</button></div> : active ? <>
              <CoinSnapshot input={{symbol:active.symbol,display:active.display,price:active.price,change:active.change,rsi:active.rsi,volume_ratio:active.volume_ratio,mtf_timeframes:active.mtf_timeframes ?? [],analystScore:activeV2?.analyst_score ?? null,analystDirection:activeV2?.analyst_direction ?? null}} favorite={favorites.includes(active.symbol)} canFavorite={Boolean(userId)} onToggleFavorite={() => toggleFavorite(active.symbol)} extra={<SignalScorecard perf={performance} compact/>} onStudio={() => { if (!premium) { openUpgrade('Analiz Stüdyosu'); return } openStudioFromElsewhere(active.symbol) }}/>
              {activeV2 ? <>
              <div id="kaisAv2">
              <AnalystV2Panel v2={activeV2}/>
              {activeV2.analyst_direction !== active.direction && <p className="av2PlanNote">Aşağıdaki giriş ve stop seviyeleri eski taramanın {active.direction} görünümüne göredir; analist görüşüyle uyuşmuyor.</p>}
              </div>
              </> : <>
              <div className="analystDetailHero"><strong className={tone(active.direction)}>{active.direction}</strong><span>{pctTr(active.confidence)} {analystCopy.confidence}</span></div>
              <div className="analystRing" style={{'--p':`${Math.max(0,Math.min(100,active.confidence))}%`} as CSSProperties} aria-hidden="true"><b>{pctTr(active.confidence)}</b></div>
              <p className="analystVerdict">{signalVerdict(active)}</p>
              <div className="analystFacts">{signalFacts(active).map(fact => <i key={fact.text} data-level={fact.level}>{fact.text}</i>)}</div>
              </>}
              {(() => { const plan = pricePlan(active); if (!plan) return null; const entryLeft = plan.find(point => point.key === 'entry')?.left ?? 50; const stopLeft = plan.find(point => point.key === 'stop')?.left ?? 0; const line = stopLeft < entryLeft ? `linear-gradient(90deg,#ff7b7b ${entryLeft}%,#3ddc97 ${entryLeft}%)` : `linear-gradient(90deg,#3ddc97 ${entryLeft}%,#ff7b7b ${entryLeft}%)`; return <div className="analystPriceLadder" aria-label="Fiyat planı"><div className="analystLadderLine" style={{background:line}}/>{plan.map(point => <div className={`analystLadderPoint ${point.key}`} key={point.key} style={{left:`${point.left}%`}}>{point.label}<b>{fmt(point.value)}</b></div>)}</div> })()}
              <div className="analystPlanStats"><div><small>Risk/Ödül</small><b>{lockedOr(active.risk_reward, () => `1 : ${fmt(active.risk_reward)}`)}</b></div>{!levelsLocked && <div><small>Stop mesafesi</small><b>{lockedOr(active.risk_pct, () => `-${pctTr(active.risk_pct)}`)}</b></div>}<div><small>{activeV2 ? 'Analist puanı' : analystCopy.signalConfidence}</small><b>{activeV2 ? `${activeV2.analyst_score}/100` : pctTr(active.confidence)}</b></div></div>
              {levelsLocked && <div className="analystLockCard"><LockKeyhole aria-hidden="true"/><div><strong>Giriş, stop ve hedef seviyeleri</strong><small>Master üyelikte açılır</small></div><button type="button" onClick={() => openUpgrade('Seviyeler')}>Master'ı gör</button></div>}
              <div className="analystMetricCards">
                <span><small>{analystCopy.regime}</small><b>{active.trend}</b></span>
                {!levelsLocked && <span><small>{analystCopy.entry}</small><b>{lockedOr(active.entry, () => fmt(active.entry))}</b></span>}
                {!levelsLocked && <span><small>{analystCopy.exit}</small><b>{lockedOr(active.tp1, () => `TP1 ${fmt(active.tp1)} · TP2 ${fmt(active.tp2)} · TP3 ${fmt(active.tp3)}`)}</b></span>}
                {!levelsLocked && <span><small>{analystCopy.risk}</small><b>{lockedOr(active.risk_reward, () => `R/R ${fmt(active.risk_reward)} · -${pctTr(active.risk_pct)}`)}</b></span>}
                <span><small>{activeV2 ? 'Analist puanı' : analystCopy.signalConfidence}</small><b>{activeV2 ? `${activeV2.analyst_score}/100` : pctTr(active.confidence)}</b></span>
                <span><small>{analystCopy.mtfAlignment}</small><b>{fmt(active.mtf_alignment)}</b></span>
                <span><small>{analystCopy.momentum}</small><b>RSI {fmt(active.rsi)}</b></span>
                <span><small>{analystCopy.volume}</small><b>{volumeNote(active.volume_ratio, true)}</b></span>
              </div>
              <div className={`analystWhyResult${analystAnswer ? '' : ' isGeneric'}`}><span>{analystCopy.whyResult}</span><p>{analystAnswer || (activeV2?.summary ?? `${active.display} şu anda ${active.direction}; güncel tarama görünümünde güven seviyesi ${pctTr(active.confidence)}. İşlem öncesi yapı ve risk metriklerini inceleyin.`)}</p></div>
            </> : <p className="analystEmpty">{analystCopy.resultEmpty}</p>}
          </section>
          <section className="analystAskBar">
        <div><span>{analystCopy.ask}</span><small>{analystCopy.askHint}</small></div>
        <div className="analystPromptChips">{analystPrompts.map(prompt => <button type="button" className={analystSelection === prompt ? 'active' : ''} aria-pressed={analystSelection === prompt} key={prompt} onClick={() => runAnalyst(prompt,prompt)}>{prompt}</button>)}</div>
          </section>
        </div>
      </div>
    <section className="marketSignalsRow"><article className="anomalyPanel"><header><div><span>PİYASA OLAYLARI</span><h3>Dikkat çeken hareketler</h3></div><small>{anomalies.length ? `${anomalies.length} önemli olay` : 'Olağan dışı hareket yok.'}</small></header>{anomalies.map(row => <button type="button" key={row.symbol} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><b>{row.display}</b><span>{row.anomaly?.label}</span><em>{row.anomaly?.strength}</em></button>)}</article><article className="heatmapPanel"><header><div><span>MARKET OVERVIEW</span><h3>Piyasa ısı haritası</h3></div><small>Volume-weighted scanner view</small></header><div className="heatmapGrid">{[...rows].sort((left,right) => right.change - left.change).map(row => <button type="button" key={row.symbol} className={heatClass(row.change)} style={{'--heat':heatLevel(row.change).toFixed(2)} as CSSProperties} title={`${row.display} · ${row.direction}`} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><b>{row.display.replace('/USDT','')}</b><small>{pctTr(row.change,true)}</small></button>)}</div></article></section>
      </>}
    </section>
    {view === 'watch' && <>
    <WatchlistTable rows={rows.map(row => ({symbol:row.symbol,display:row.display,price:row.price,change:row.change,rsi:row.rsi,volume_ratio:row.volume_ratio,mtf_timeframes:row.mtf_timeframes ?? [],analystScore:analystV2Of(row)?.analyst_score ?? null,analystDirection:analystV2Of(row)?.analyst_direction ?? null}))} favorites={favorites} selected={selected} signedIn={Boolean(userId)} onSelect={selectAnalystCoin} onRemove={toggleFavorite}/>
    <WeekCard favorites={favorites} signedIn={Boolean(userId)}/>
    <MorningDigest favorites={favorites} signedIn={Boolean(userId)}/>
    </>}
    {view === 'opps' && <>
    <header className="coinAnalysisHeader"><div><span><BarChart3/> {marketCopy.scanner}</span><h2>Coin Analiz Merkezi</h2><p>{marketCopy.subtitle}</p></div><div className="coinHeaderActions"><div className="coinHeaderStatus"><strong><i className={autoScan ? 'liveDot' : 'idleDot'}/>{autoScan ? marketCopy.live : marketCopy.paused}</strong><small>{rows.length} {marketCopy.assets}</small><small>{marketCopy.lastScan} · {scanMessage}</small></div><button type="button" onClick={() => void load(true)} disabled={loading || manualScan}><RefreshCw className={loading || manualScan ? 'spin' : ''}/>{loading || manualScan ? marketCopy.scanning : marketCopy.runScan}</button></div></header>
    <div className="coinAnalysisToolbar"><label><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search…"/>{query && <button type="button" className="searchClear" aria-label="Aramayı temizle" onClick={() => setQuery('')}><X/></button>}</label><button className="filterTrigger" type="button" onClick={() => { setDraftFilters(filters); setFilterOpen(true) }}><Filter/>FİLTRELER{filterCount(filters) ? ` · ${filterCount(filters)}` : ''}</button></div>
    <div className="activeFilterChips">{Object.entries(filters).filter(([key,value]) => value !== emptyFilters[key as keyof FilterState] && value !== false).map(([key,value]) => <button type="button" key={key} onClick={() => removeFilter(key as keyof FilterState)}>{filterNames[key]}{key === 'minRR' ? ` > ${value}` : `: ${value}`} <X/></button>)}</div>
    <SavedFilters saved={savedFilters} counts={savedCounts} canSave={activeFilterCount > 0 && !isSaved(savedFilters,filters)} onSave={saveCurrentFilter} onApply={next => { setFilters(next); setDraftFilters(next) }} onRemove={id => persistSaved(removeSaved(savedFilters,id))}/>
    <div className="marketPulse"><span className="marketPulseLabel">{marketCopy.overview}</span><div className="marketPulseCards"><article><b>{hasMarketData ? rows.length : '—'}</b><small>{marketCopy.assets}</small></article><article className="positive"><b>{hasMarketData ? summary.long : '—'}</b><small>LONG</small></article><article className="negative"><b>{hasMarketData ? summary.short : '—'}</b><small>SHORT</small></article><article className="neutral"><b>{hasMarketData ? summary.watch : '—'}</b><small>{analystCopy.watch}</small></article><article className={hasMarketData ? (summary.long >= summary.short ? 'regimeCard positive' : 'regimeCard negative') : 'regimeCard neutral'}><b>{hasMarketData ? (summary.long >= summary.short ? 'YÜKSELİŞ' : 'DÜŞÜŞ') : '—'}</b><small>PİYASA GENİŞLİĞİ</small></article></div></div>
    {error && <div className="coinAnalysisError">{error}<button type="button" onClick={() => void load()}>RETRY</button></div>}
    <section className="topOpportunityGrid"><article><header><span>YÜKSELİŞ ADAYLARI</span><h3>En güçlü LONG</h3><small className="sectionHint">Yükseliş sinyali en güçlü coinler. Tavsiye değil.</small></header>{topLong.length ? topLong.map(row => <button type="button" key={row.symbol} className={row.symbol === selected ? 'selectedRow' : ''} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><b>{row.display}</b><span className="rowBadges"><strong className="positive">LONG</strong><em>{fmt(row.smart_score)}</em></span><small>{fmt(row.price)} · RSI {fmt(row.rsi)}{rrText(row)} · MTF {row.mtf_direction}</small></button>) : <p className="emptyHint">{loading ? 'Scanning opportunities…' : 'No LONG setups yet.'}</p>}</article><article><header><span>DÜŞÜŞ ADAYLARI</span><h3>En güçlü SHORT</h3><small className="sectionHint">Düşüş sinyali en güçlü coinler. Tavsiye değil.</small></header>{topShort.length ? topShort.map(row => <button type="button" key={row.symbol} className={row.symbol === selected ? 'selectedRow' : ''} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><b>{row.display}</b><span className="rowBadges"><strong className="negative">SHORT</strong><em>{fmt(row.smart_score)}</em></span><small>{fmt(row.price)} · RSI {fmt(row.rsi)}{rrText(row)} · MTF {row.mtf_direction}</small></button>) : <p className="emptyHint">{loading ? 'Scanning opportunities…' : 'No SHORT setups yet.'}</p>}</article></section>
    <section className="featuredOpportunities"><header><div><span>EN GÜÇLÜ TEKNİK GÖRÜNÜMLER</span><h3>Öne Çıkan Fırsatlar</h3></div><small>Teknik sinyal skoru · olasılık değildir</small></header><div className="featuredList">{featured.map(row => <button type="button" key={row.symbol} className="featuredCard" style={{'--fscore':`${Math.max(0,Math.min(100,Number(row.smart_score) || 0))}%`} as CSSProperties} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}>
      <div className="featuredCardTop"><b className="featuredCardSymbol">{row.display}</b><strong className={`featuredCardBadge ${tone(row.direction)}`}>{row.direction}</strong></div>
      <div className="featuredCardScore"><b>{fmt(row.smart_score)}</b><small>/100</small></div>
      <div className="featuredCardMetrics">
        <span><small>Fiyat</small><b>{fmt(row.price)}<em className={row.change >= 0 ? 'positive' : 'negative'}>{row.change >= 0 ? ' +' : ' '}{pctTr(row.change)}</em></b></span>
        <span><small>RSI</small><b>{fmt(row.rsi)}</b></span>
        <span><small>Hacim</small><b>{row.volume_ratio >= 1 ? '↑' : '↓'} {pctTr(Math.abs(row.volume_ratio - 1) * 100)}</b></span>
      </div>
      <div className="featuredCardChips">{(premium || row.risk_reward !== undefined) && <span className="featuredChip">R/R {fmt(row.risk_reward)}</span>}<span className="featuredChip">{row.trend}</span></div>
      <span className="featuredCardCta">Detayları gör</span>
    </button>)}</div></section>
    <div className="coinAnalysisLayout"><div className="coinTablePanel"><div className="coinTableMeta"><div><span>COINLER</span><b>{visible.length} sonuç</b></div><small>Sinyal skoruna göre · tıklayarak detay aç</small></div><div className="coinTableScroll"><table><thead><tr>{[['symbol','COIN'],['price','PRICE'],['change','24H'],['direction','SIGNAL'],['smart_score','SCORE'],['rsi','RSI'],['trend','TREND'],['volume','VOLUME'],['risk_reward','R/R']].map(([key,label]) => <th key={key}><button type="button" onClick={() => chooseSort(key as keyof Row)}>{label}{sortIcon(key as keyof Row)}</button></th>)}</tr></thead><tbody>{visible.map(row => <tr key={row.symbol} className={row.symbol === selected ? 'selected' : ''} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><td><b>{row.display}</b></td><td>{fmt(row.price)}</td><td className={row.change >= 0 ? 'positive' : 'negative'}>{pctTr(row.change,true)}</td><td className={tone(row.direction)}><strong>{row.direction}</strong></td><td><strong className="scoreValue">{fmt(row.smart_score)}</strong></td><td>{fmt(row.rsi)}</td><td>{row.trend}</td><td>{fmt(row.volume)}</td><td>{fmt(row.risk_reward)}</td></tr>)}</tbody></table>{!loading && !visible.length && <div className="coinEmpty">{rows.length ? 'No matching coins found.' : 'Loading market data…'}</div>}{loading && <div className="coinEmpty">Scanning opportunities…</div>}</div></div>
      <aside className={`coinDetailPanel${detailsOpen ? ' mobileOpen' : ''}`}>{active ? <CoinDetailPanel
        data={{symbol:active.symbol,display:active.display,price:active.price,change:active.change,direction:active.direction,trend:active.trend,score:active.smart_score,scoreText:scoreLabel(active.smart_score),rsi:active.rsi,riskReward:active.risk_reward,volumeRatio:active.volume_ratio,riskPct:active.risk_pct,tp3Pct:active.potential_tp3_pct,support:active.support,resistance:active.resistance,entry:active.entry,stop:active.stop_loss,tp1:active.tp1,tp2:active.tp2,tp3:active.tp3,mtf:consensus?.timeframes || [],reasons,verdict:signalVerdict(active)}}
        premium={premium} showLevels={showLevels} showEma={showEma} onLevels={setShowLevels} onEma={setShowEma}
        chart={chart(active.symbol,interval,showLevels,showEma)}
        insight={<AnalystInsight symbol={active.symbol} display={active.display} price={active.price} interval={interval}/>}
        onClose={() => setDetailsOpen(false)}
        onTrade={onOpenTrade ? () => onOpenTrade(active.symbol) : undefined}
        onPlan={onOpenTrade && active.entry && active.stop_loss && active.tp1 && validHandoff({symbol:active.symbol,side:active.direction === 'SHORT' ? 'SHORT' : 'LONG',entry:active.entry,stop:active.stop_loss,target:active.tp1}) && (active.direction === 'LONG' || active.direction === 'SHORT') ? () => movePlanToTrade(active) : undefined}/> : <div className="coinEmpty">Coin seçildiğinde detay burada açılır.</div>}</aside></div>
    <div className="coinMobileCards">{visible.map(row => <button type="button" key={row.symbol} className={row.symbol === selected ? 'selectedRow' : ''} onClick={() => { setSelected(row.symbol); setDetailsOpen(true) }}><div><b>{row.display}</b><strong className={tone(row.direction)}>{row.direction}</strong></div><b className="mobileScore">{fmt(row.smart_score)}</b><div><span>{fmt(row.price)}</span><em className={row.change >= 0 ? 'positive' : 'negative'}>{pctTr(row.change,true)}</em></div><div><span>RSI {fmt(row.rsi)}</span><span>Volume {row.volume_ratio >= 1 ? '↑' : '↓'}{pctTr(Math.abs(row.volume_ratio - 1) * 100)}</span>{(premium || row.risk_reward !== undefined) && <span>R/R {fmt(row.risk_reward)}</span>}<span>{row.trend}</span></div><small>DETAYLARI GÖR</small></button>)}{!visible.length && <div className="coinEmpty">{loading ? 'Scanning opportunities…' : rows.length ? 'No matching coins found.' : 'Loading market data…'}</div>}</div>
    </>}
    {view === 'tools' && <>
    <section className="coinToolsGrid"><article className="coinHistoryPanel"><header className="coinToolsHeader"><h3>Sinyal geçmişi</h3><p className="coinToolsSubtitle">Son sinyaller · {performance?.available ? `${performance.total_signals} sonuç` : 'Gerçek kayıtlar'}</p></header>{history.length ? <><div className="historyList">{(historyExpanded ? history : history.slice(0,5)).map(item => <div className="historyItem" key={item.id}><b className={`historyDirection ${tone(item.signal)}`}>{item.signal}</b><span className="historySymbol">{item.symbol.replace('USDT','/USDT')} · {fmt(item.entry)}</span><strong className="historyScore">Skor {fmt(item.score)}</strong><em className="historyStatus">{item.status}</em></div>)}</div>{history.length > 5 && <button type="button" className="historyShowAll" onClick={() => setHistoryExpanded(value => !value)}>{historyExpanded ? 'Daha az göster' : `Tümünü gör (${history.length})`}</button>}<SignalScorecard perf={performance}/></> : <div className="coinEmpty">Henüz geçmiş sinyal yok.</div>}</article><article className="coinPaperPanel"><h3>Sanal cüzdan</h3><b className="paperBalance">—</b><p>Gerçek emir gönderilmez, paper pozisyon mevcut fiyatla takip edilir.</p><button type="button" className="paperTradeCta" onClick={() => { if (active && onOpenTrade) onOpenTrade(active.symbol); else setPaperOpen(true) }} disabled={!active}>Paper trade</button></article></section>
    <CoinCompare selected={selected} onOpen={symbol => { setSelected(symbol); setDetailsOpen(true) }} rows={rows.map(row => ({symbol:row.symbol,display:row.display,price:row.price,change:row.change,rsi:row.rsi,volume_ratio:row.volume_ratio,mtf_timeframes:row.mtf_timeframes ?? [],analystScore:analystV2Of(row)?.analyst_score ?? null,analystDirection:analystV2Of(row)?.analyst_direction ?? null,score:row.smart_score,rr:row.risk_reward ?? null}))}/>
    </>}
    {alertOpen && <div className="featureBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) setAlertOpen(false) }}><div className="featureDrawer" role="dialog" aria-modal="true" aria-label="Alarm kur"><header><div><span>ALARM</span><h3>Alarm kur · {active?.display}</h3></div><button type="button" aria-label="Alarm panelini kapat" onClick={() => setAlertOpen(false)}><X/></button></header><label>Signal<select value={alertDraft.signal} onChange={event => setAlertDraft({...alertDraft,signal:event.target.value})}><option value="ANY">ANY</option><option value="LONG">LONG</option><option value="SHORT">SHORT</option></select></label><label>Smart Score ≥ <input type="number" min="0" max="100" value={alertDraft.score_min} onChange={event => setAlertDraft({...alertDraft,score_min:Number(event.target.value)})}/></label><label>RSI ≥ <input type="number" min="0" max="100" value={alertDraft.rsi_min} onChange={event => setAlertDraft({...alertDraft,rsi_min:Number(event.target.value)})}/></label><label><input type="checkbox" checked={alertDraft.volume_spike} onChange={event => setAlertDraft({...alertDraft,volume_spike:event.target.checked})}/> Volume spike</label><label><input type="checkbox" checked={alertDraft.price_crosses_ema20} onChange={event => setAlertDraft({...alertDraft,price_crosses_ema20:event.target.checked})}/> Price above EMA20</label><label>MTF<select value={alertDraft.mtf} onChange={event => setAlertDraft({...alertDraft,mtf:event.target.value})}><option value="ANY">Any</option><option value="BULLISH_3">3/4 bullish</option><option value="BULLISH_4">4/4 bullish</option><option value="BEARISH_3">3/4 bearish</option><option value="BEARISH_4">4/4 bearish</option></select></label><button className="applyFeature" type="button" onClick={() => void createAlert()}>CREATE ALERT</button></div></div>}
    {analystOpen && <div className="featureBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) setAnalystOpen(false) }}><div className="featureDrawer analystDrawer" role="dialog" aria-modal="true" aria-label="Kais Analist"><header><div><span>KAIS ANALİST</span><h3>Piyasa yorumu</h3></div><button type="button" aria-label="Analyst panelini kapat" onClick={() => setAnalystOpen(false)}><X/></button></header><p className="contextNote">Analyst yalnızca mevcut scanner, MTF, RSI, EMA, volume ve R/R verisini kullanır.</p><div className="analystChips">{analystPrompts.map(prompt => <button type="button" className={analystSelection === prompt ? 'active' : ''} aria-pressed={analystSelection === prompt} key={prompt} onClick={() => runAnalyst(prompt,prompt)}>{prompt}</button>)}</div>{analystAnswer && active ? <div className="analystResult"><div className="analystResultMain"><div className="analystCoinHead"><b>{active.display}</b><strong className={tone(active.direction)}>{active.direction}</strong></div><p className="analystResponseText">{analystAnswer}</p>{whySignal.length > 0 && <div className="whySignalBlock"><span className="whySignalTitle">NEDEN BU SİNYAL?</span><ul className="whySignalList">{whySignal.map(item => <li key={item.label}><Check/>{item.label}</li>)}</ul></div>}</div><aside className="signalSummary"><span className="signalSummaryTitle">SİNYAL ÖZETİ</span><div className="signalSummaryRow"><span>Direction</span><b className={tone(active.direction)}>{active.direction}</b></div><div className="signalSummaryRow"><span>Signal Score</span><b>{fmt(active.smart_score)}</b></div><div className="signalSummaryRow"><span>RSI</span><b>{fmt(active.rsi)}</b></div><div className="signalSummaryRow"><span>MTF</span><b>{fmt(active.mtf_alignment)}</b></div><div className="signalSummaryRow"><span>R/R</span><b>{fmt(active.risk_reward)}</b></div></aside></div> : <p className="analystEmpty">No market analysis available yet. Select a question to get started.</p>}</div></div>}
    {paperOpen && active && <div className="featureBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) setPaperOpen(false) }}><div className="featureDrawer" role="dialog" aria-modal="true" aria-label="Paper Trade"><header><div><span>PAPER ONLY</span><h3>{active.display} Paper Trade</h3></div><button type="button" aria-label="Paper trade panelini kapat" onClick={() => setPaperOpen(false)}><X/></button></header><div className="paperPlanGrid"><Metric label="SIGNAL" value={active.direction}/><Metric label="ENTRY" value={fmt(active.entry)}/><Metric label="STOP" value={fmt(active.stop_loss)}/><Metric label="TP1" value={fmt(active.tp1)}/><Metric label="TP2" value={fmt(active.tp2)}/><Metric label="TP3" value={fmt(active.tp3)}/></div><button className="applyFeature" type="button" disabled={paperBusy} onClick={() => void openPaperTrade()}>{paperBusy ? 'OPENING…' : 'OPEN PAPER POSITION'}</button></div></div>}
    {filterOpen && <div className="filterBackdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) setFilterOpen(false) }}><div className="filterDrawer" role="dialog" aria-modal="true" aria-label="Coin filtreleri"><header><div><span>AKILLI FİLTRELER</span><h3>Filtreler</h3></div><button type="button" onClick={() => setFilterOpen(false)} aria-label="Filtreleri kapat"><X/></button></header><div className="filterGroup"><b>SIGNAL</b><div>{[['ALL','All'],['LONG','LONG'],['SHORT','SHORT'],['BEKLE','NEUTRAL']].map(([value,label]) => <button type="button" key={value} className={draftFilters.signal === value ? 'active' : ''} onClick={() => setDraftFilters({...draftFilters,signal:value})}>{label}</button>)}</div></div><div className="filterGroup"><b>STRENGTH</b><div>{[['ANY','Any'],['MODERATE','Moderate+'],['STRONG','Strong+'],['VERY_STRONG','Very Strong']].map(([value,label]) => <button type="button" key={value} className={draftFilters.strength === value ? 'active' : ''} onClick={() => setDraftFilters({...draftFilters,strength:value})}>{label}</button>)}</div></div><div className="filterGroup"><b>TREND</b><div>{[['ALL','All'],['BULLISH','Bullish'],['BEARISH','Bearish'],['NEUTRAL','Neutral']].map(([value,label]) => <button type="button" key={value} className={draftFilters.trend === value ? 'active' : ''} onClick={() => setDraftFilters({...draftFilters,trend:value})}>{label}</button>)}</div></div><div className="filterGroup"><b>RSI · {draftFilters.rsiMin}–{draftFilters.rsiMax}</b><div className="rangeRow"><input type="range" min="0" max="100" value={draftFilters.rsiMin} onChange={event => setDraftFilters({...draftFilters,rsiMin:Math.min(Number(event.target.value),draftFilters.rsiMax)})}/><input type="range" min="0" max="100" value={draftFilters.rsiMax} onChange={event => setDraftFilters({...draftFilters,rsiMax:Math.max(Number(event.target.value),draftFilters.rsiMin)})}/></div></div><div className="filterGroup"><b>VOLUME</b><div>{[['ANY','Any'],['INCREASING','Increasing'],['STRONG','Strong increase']].map(([value,label]) => <button type="button" key={value} className={draftFilters.volume === value ? 'active' : ''} onClick={() => setDraftFilters({...draftFilters,volume:value})}>{label}</button>)}</div></div><div className="filterChecks"><label><input type="checkbox" checked={draftFilters.ema20} onChange={event => setDraftFilters({...draftFilters,ema20:event.target.checked})}/> Price above EMA20</label><label><input type="checkbox" checked={draftFilters.ema20_50} onChange={event => setDraftFilters({...draftFilters,ema20_50:event.target.checked})}/> EMA20 &gt; EMA50</label><label><input type="checkbox" checked={draftFilters.ema50_200} onChange={event => setDraftFilters({...draftFilters,ema50_200:event.target.checked})}/> EMA50 &gt; EMA200</label></div><label className="rrField"><b>Minimum R/R</b><input type="number" min="0" step="0.1" value={draftFilters.minRR} onChange={event => setDraftFilters({...draftFilters,minRR:Number(event.target.value)})}/></label><footer><button type="button" onClick={clearFilters}>TEMİZLE</button><button type="button" className="applyFilters" onClick={applyFilters}>FİLTRELERİ UYGULA</button></footer></div></div>}
  </section>
}
