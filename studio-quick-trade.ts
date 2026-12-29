// Analysis Studio hızlı AL / SAT: yalnız hesap ve yardımcı işlevler (ekran yok, ağ yok).
// Seviyeler, risk özeti ve hata metinleri burada; bu yüzden birim testle doğrulanabilir.

export type Side = 'LONG' | 'SHORT'
export type LevelSource = 'analysis' | 'mirror' | 'default' | 'capped'
export type Levels = {stop: number; tp1: number; tp2: number; tp3: number; source: LevelSource; cappedFrom?: number}
export type AnalysisLevels = {direction?: string | null; entry?: number | null; stop_loss?: number | null; tp1?: number | null; tp2?: number | null; tp3?: number | null} | null | undefined

/** Dil okuyucusu: ekran bileşeni yükleyince gerçek dili bildirir; testlerde Türkçe kalır. */
let readEnglish: () => boolean = () => false
export const setLanguageReader = (reader: () => boolean) => { readEnglish = reader }
export const tx = (tr: string, en: string): string => readEnglish() ? en : tr

export const LIVE_PHRASE = 'CANLI EMİR GÖNDER'
export const DEMO_PHRASE = 'DEMO'
export const LIVE_CLOSE_PHRASE = 'CANLI POZİSYONU KAPAT'
export const LIVE_REDUCE_PHRASE = 'KISMİ KAPAT'
export const LIVE_ADD_PHRASE = 'EK ALIM'
export const DEMO_CLOSE_PHRASE = 'DEMO KAPAT'
export const DEMO_STOP_PHRASE = 'DEMO STOP GÜNCELLE'
export const DEMO_TRAIL_PHRASE = 'DEMO İZ SÜREN'
export const LIVE_TRAIL_PHRASE = 'İZ SÜREN STOP'
export const TRAIL_CHOICES = [.5, 1, 2, 3] as const
export const DEMO_REDUCE_PHRASE = 'DEMO AZALT'

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const round = (value: number) => Number(value.toPrecision(6))

/** Analizin yönüne göre mutlak seviyeler bu fiyat için tutarlı mı? (LONG: stop < fiyat < TP1 < TP2 < TP3) */
function coherent(side: Side, entry: number, stop: number, tp1: number, tp2: number, tp3: number): boolean {
  return side === 'LONG' ? stop < entry && entry < tp1 && tp1 < tp2 && tp2 < tp3 : stop > entry && entry > tp1 && tp1 > tp2 && tp2 > tp3
}

/** Öntanımlı mesafeler (fiyatın yüzdesi): stop %1,5 · hedefler %1,5 / %3 / %4,5. */
const DEFAULT_PCT = {stop: 1.5, tp1: 1.5, tp2: 3, tp3: 4.5}

/**
 * Seçilen yön için stop ve hedefleri hazırlar.
 * 1) Analiz aynı yönde ve seviyeleri bu fiyata uyuyorsa analizin kendi seviyeleri.
 * 2) Analiz ters yönde ya da fiyat seviyeyi geçtiyse: analizin mesafeleri bu yöne çevrilir (ayna).
 * 3) Analiz yoksa sabit yüzdeler.
 * Çıktı her zaman yön için tutarlıdır; tutarlı üretilemezse null döner (emir gönderilmez).
 */
/** Stop bundan uzaksa (giriş fiyatının %'si) güvenilmez sayılır ve bu mesafeye çekilir; hedefler aynı oranda yaklaşır. */
export const MAX_STOP_PCT = 12

export function levelsFor(side: Side, price: number | null | undefined, analysis: AnalysisLevels): Levels | null {
  const raw = rawLevelsFor(side, price, analysis)
  if (!raw || !finite(price)) return raw
  const stopPct = Math.abs(price - raw.stop) / price * 100
  if (!(stopPct > MAX_STOP_PCT)) return raw
  const k = MAX_STOP_PCT / stopPct, sign = side === 'LONG' ? 1 : -1
  const at = (level: number) => round(price + (level - price) * k)
  const next = {stop: round(price - sign * price * MAX_STOP_PCT / 100), tp1: at(raw.tp1), tp2: at(raw.tp2), tp3: at(raw.tp3)}
  return coherent(side, price, next.stop, next.tp1, next.tp2, next.tp3) ? {...next, source: 'capped', cappedFrom: stopPct} : fallback(side, price)
}

/** Stopun likidasyondan önce çalışması için seçilebilecek en yüksek kaldıraç (0 = 1x bile yetmez). */
export function safeLeverage(stopPct: number): number {
  return finite(stopPct) && stopPct > 0 ? Math.max(0, Math.ceil(90 / stopPct) - 1) : 0
}

function rawLevelsFor(side: Side, price: number | null | undefined, analysis: AnalysisLevels): Levels | null {
  if (!finite(price)) return null
  const entry = price
  const sign = side === 'LONG' ? 1 : -1
  const a = analysis
  const analysisSide: Side | null = a?.direction === 'LONG' || a?.direction === 'SHORT' ? a.direction : null
  if (a && finite(a.stop_loss) && finite(a.tp1) && finite(a.tp2) && finite(a.tp3)) {
    if (analysisSide === side && coherent(side, entry, a.stop_loss, a.tp1, a.tp2, a.tp3)) {
      return {stop: round(a.stop_loss), tp1: round(a.tp1), tp2: round(a.tp2), tp3: round(a.tp3), source: 'analysis'}
    }
    const base = finite(a.entry) ? a.entry : entry
    // Analizin kendi seviyeleri kendi içinde tutarlı değilse (ör. LONG'da hedef girişin altında) hiç kullanılmaz.
    const own: Side = analysisSide ?? (a.stop_loss < base ? 'LONG' : 'SHORT')
    if (!coherent(own, base, a.stop_loss, a.tp1, a.tp2, a.tp3)) return fallback(side, entry)
    const dStop = Math.abs(base - a.stop_loss), d1 = Math.abs(a.tp1 - base), d2 = Math.abs(a.tp2 - base), d3 = Math.abs(a.tp3 - base)
    if (dStop > 0 && d1 > 0 && d1 < d2 && d2 < d3) {
      // Mesafe, mevcut fiyatın %0,2'sinden küçük ya da %30'undan büyükse güvenilmez: sabit yüzdelere düşülür.
      const pct = (distance: number) => distance / entry * 100
      if (pct(dStop) >= .2 && pct(dStop) <= 30 && pct(d3) <= 60) {
        const next = {stop: round(entry - sign * dStop), tp1: round(entry + sign * d1), tp2: round(entry + sign * d2), tp3: round(entry + sign * d3)}
        if (next.stop > 0 && next.tp1 > 0 && coherent(side, entry, next.stop, next.tp1, next.tp2, next.tp3)) return {...next, source: 'mirror'}
      }
    }
  }
  return fallback(side, entry)
}

function fallback(side: Side, entry: number): Levels | null {
  const sign = side === 'LONG' ? 1 : -1
  const next = {
    stop: round(entry * (1 - sign * DEFAULT_PCT.stop / 100)), tp1: round(entry * (1 + sign * DEFAULT_PCT.tp1 / 100)),
    tp2: round(entry * (1 + sign * DEFAULT_PCT.tp2 / 100)), tp3: round(entry * (1 + sign * DEFAULT_PCT.tp3 / 100)),
  }
  return coherent(side, entry, next.stop, next.tp1, next.tp2, next.tp3) ? {...next, source: 'default'} : null
}

export type RiskSummary = {notional: number; lossAtStop: number; gainAtTp1: number; rewardRisk: number | null; stopPct: number; liquidationPct: number; stopBeforeLiquidation: boolean}

/** Teminat ve kaldıraca göre tahmini sonuç. Komisyon ve kayma dahil değildir; sunucu kendi risk kontrolünü ayrıca yapar. */
export function riskSummary(entry: number, levels: Levels, margin: number, leverage: number): RiskSummary | null {
  if (!finite(entry) || !finite(margin) || !finite(leverage)) return null
  const notional = margin * leverage
  const stopPct = Math.abs(entry - levels.stop) / entry * 100
  const lossAtStop = notional * stopPct / 100
  const gainAtTp1 = notional * Math.abs(levels.tp1 - entry) / entry
  // İzole pozisyonda likidasyon kabaca 100/kaldıraç % uzaktadır (bakım marjini hariç); yalnız karşılaştırma için kullanılır.
  const liquidationPct = 100 / leverage
  return {notional, lossAtStop, gainAtTp1, rewardRisk: lossAtStop > 0 ? gainAtTp1 / lossAtStop : null, stopPct, liquidationPct, stopBeforeLiquidation: stopPct < liquidationPct * .9}
}

export const MARGIN_CHOICES = [10, 25, 50, 100] as const
export const LEVERAGE_CHOICES = [1, 2, 3] as const

/** Kullanıcı sınırlarına uyan seçenekler; hiçbiri uymazsa en küçük geçerli değer tek seçenek olur. */
export function allowedMargins(max: number | null | undefined, min = 5): number[] {
  const cap = finite(max) ? Math.min(max, 300) : 100
  const list = MARGIN_CHOICES.filter(value => value >= min && value <= cap)
  return list.length ? [...list] : [Math.max(min, Math.floor(Math.min(cap, 100)))]
}
export function allowedLeverages(max: number | null | undefined): number[] {
  const cap = typeof max === 'number' && Number.isFinite(max) ? Math.floor(max) : 3
  const list = LEVERAGE_CHOICES.filter(value => value <= cap)
  return list.length ? [...list] : [1]
}
/** Kaydırıcı ve yazı girişinin tavanları; hesap limiti bunun altında kalabilir (marginCap/leverageCap). */
export const MARGIN_MIN = 5
export const MARGIN_UI_MAX = 10000
export const LEVERAGE_UI_MAX = 50
export const clampMargin = (value: number): number => finite(value) ? Math.min(MARGIN_UI_MAX, Math.max(MARGIN_MIN, Math.round(value))) : 25
export const clampLeverage = (value: number): number => finite(value) ? Math.min(LEVERAGE_UI_MAX, Math.max(1, Math.round(value))) : 2
/** Hesabın izin verdiği tavan: demo sabit güvenlik sınırı, canlı kullanıcı politikası (en çok 10.000 USDT / 50x). */
export const marginCap = (demo: boolean, policyMax: unknown): number => demo ? 300 : Math.min(Number(policyMax) > 0 ? Number(policyMax) : 100, 10000)
export const leverageCap = (demo: boolean, policyMax: unknown): number => demo ? 50 : Math.min(Number(policyMax) >= 1 ? Math.floor(Number(policyMax)) : 3, 50)
/** Teminat kaydırıcısı karekök ölçeklidir: küçük tutarlarda ince, büyüklerde hızlı ayar. */
export const SLIDER_STEPS = 1000
export const marginToSlider = (value: number, max: number = MARGIN_UI_MAX): number => Math.round(SLIDER_STEPS * Math.min(1, Math.sqrt((clampMargin(value) - MARGIN_MIN) / Math.max(1, max - MARGIN_MIN))))
export function marginFromSlider(position: number, max: number = MARGIN_UI_MAX): number {
  const ratio = Math.min(1, Math.max(0, position / SLIDER_STEPS))
  const raw = MARGIN_MIN + Math.max(0, max - MARGIN_MIN) * ratio * ratio
  const step = raw < 100 ? 1 : raw < 500 ? 5 : raw < 2500 ? 25 : 100
  return Math.min(clampMargin(ratio === 1 ? max : Math.round(raw / step) * step), max)
}
export const nearestChoice = (value: number, choices: readonly number[]): number =>
  choices.includes(value) ? value : choices.reduce((best, item) => Math.abs(item - value) < Math.abs(best - value) ? item : best, choices[0])

export const newIntentId = () => `studio-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

/** FastAPI hata gövdesinden okunur Türkçe metin çıkarır. */
export function errorText(payload: unknown, fallback: string): string {
  const detail = payload && typeof payload === 'object' ? (payload as {detail?: unknown; message?: unknown}).detail ?? (payload as {message?: unknown}).message : payload
  if (typeof detail === 'string' && detail.trim()) return detail.trim()
  if (Array.isArray(detail)) {
    const parts = detail.map(item => item && typeof item === 'object' && typeof (item as {msg?: unknown}).msg === 'string' ? String((item as {msg: string}).msg) : typeof item === 'string' ? item : '').filter(Boolean)
    if (parts.length) return parts.join(' · ')
  }
  if (detail && typeof detail === 'object' && typeof (detail as {message?: unknown}).message === 'string') return String((detail as {message: string}).message)
  return fallback
}

export type CallResult<T> = {ok: true; data: T} | {ok: false; message: string; uncertain: boolean; status: number}

/**
 * Emir uçları için tek istek işlevi. `uncertain`: sunucudan yanıt gelmedi (zaman aşımı/ağ) ya da 5xx;
 * emir gitmiş olabilir, bu yüzden aynı emir otomatik tekrarlanmaz — önce pozisyonlar kontrol edilir.
 */
export async function postJson<T>(url: string, body: unknown, timeoutMs = 45000, fetcher: typeof fetch = fetch): Promise<CallResult<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: controller.signal})
    let payload: unknown = null
    try { payload = await response.json() } catch { payload = null }
    if (response.ok) return {ok: true, data: payload as T}
    const serverFault = response.status >= 500 && response.status !== 503
    const label = response.status === 423 ? tx('Kilitli: ', 'Locked: ') : response.status === 503 ? tx('Bakım / geçici kapalı: ', 'Maintenance / temporarily closed: ') : ''
    return {ok: false, status: response.status, uncertain: serverFault, message: `${label}${errorText(payload, tx(`İstek reddedildi (HTTP ${response.status}).`, `Request rejected (HTTP ${response.status}).`))}`}
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'
    return {ok: false, status: 0, uncertain: true, message: aborted ? tx('Sunucu zamanında yanıt vermedi.', 'The server did not respond in time.') : tx('Sunucuya ulaşılamadı.', 'Could not reach the server.')}
  } finally {
    clearTimeout(timer)
  }
}

export type PositionLike = {symbol: string; quantity?: number; position_side?: string; direction?: string; entry_price?: number; mark_price?: number; unrealized_pnl?: number; leverage?: number | null}
export const isOpen = (position: PositionLike) => Math.abs(Number(position.quantity) || 0) > 0
export const sideOf = (position: PositionLike): Side => position.direction === 'SHORT' || position.position_side === 'SHORT' || Number(position.quantity) < 0 ? 'SHORT' : 'LONG'

/** Canlı: pozisyonun açık planı (kapat/azalt için plan numarası gerekir). */
const TERMINAL = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL']
export type PlanLike = Record<string, unknown>
export function activePlan(plans: readonly PlanLike[] | undefined, symbol: string): PlanLike | undefined {
  return plans?.find(plan => String(plan.symbol || '').toUpperCase() === symbol.toUpperCase() && !TERMINAL.includes(String(plan.status || '').toUpperCase()))
}
/** Yalnız sahipliği doğrulanmış plan kapatılabilir; kısmi kapatma yalnız MANUEL planlarda. */
export function planRights(plan: PlanLike | undefined): {id: string; close: boolean; reduce: boolean} {
  const id = plan && typeof plan.id === 'string' ? plan.id : ''
  const confirmed = Boolean(plan) && plan?.provenance_state === 'CONFIRMED' && plan?.source !== 'READ_ONLY_EXTERNAL' && plan?.mutation_policy !== 'READ_ONLY_EXTERNAL'
  return {id, close: confirmed && id.length >= 6, reduce: confirmed && id.length >= 6 && plan?.source === 'MANUAL'}
}

// ---------------------------------------------------------------- emir tipi: piyasa / limit
export type OrderKind = 'MARKET' | 'LIMIT'
export const LIMIT_OFFSETS = [.25, .5, 1, 2] as const
export const LIMIT_MAX_DISTANCE_PCT = 15
export const LIMIT_EXPIRY_CHOICES = [60, 240, 1440] as const
export type LimitExpiry = typeof LIMIT_EXPIRY_CHOICES[number] | null

/** Limit giriş önerileri: piyasadan pasif tarafta (AL: altta, SAT: üstte). Analizin giriş seviyesi uygunsa ilk sırada. */
export function limitPresets(side: Side, price: number | null | undefined, analysisEntry?: number | null): number[] {
  if (!finite(price)) return []
  const sign = side === 'LONG' ? -1 : 1
  const list: number[] = []
  if (finite(analysisEntry) && sign * (analysisEntry - price) > 0 && Math.abs(analysisEntry - price) / price * 100 <= LIMIT_MAX_DISTANCE_PCT) list.push(round(analysisEntry))
  for (const offset of LIMIT_OFFSETS) list.push(round(price * (1 + sign * offset / 100)))
  return [...new Set(list)]
}

/** Limit fiyat geçerli mi? Piyasa fiyatına göre pasif tarafta olmalı (aksi halde emir anında dolar; bunun için Piyasa seçilir). */
export function limitIssue(side: Side, price: number | null | undefined, limit: number | null | undefined): string | null {
  if (!finite(price)) return tx('Fiyat verisi hazır değil.', 'Price data is not ready.')
  if (!finite(limit)) return tx('Limit fiyatı gir.', 'Enter a limit price.')
  const passive = side === 'LONG' ? limit < price * .9995 : limit > price * 1.0005
  if (!passive) return side === 'LONG'
    ? tx('Limit fiyat piyasanın altında olmalı. Hemen almak için Piyasa emrini seç.', 'The limit price must be below the market. Choose Market to buy right away.')
    : tx('Limit fiyat piyasanın üstünde olmalı. Hemen satmak için Piyasa emrini seç.', 'The limit price must be above the market. Choose Market to sell right away.')
  if (Math.abs(limit - price) / price * 100 > LIMIT_MAX_DISTANCE_PCT) return tx(`Limit fiyat piyasadan çok uzak (en fazla %${LIMIT_MAX_DISTANCE_PCT}).`, `The limit price is too far from the market (max ${LIMIT_MAX_DISTANCE_PCT}%).`)
  return null
}

// ---------------------------------------------------------------- riske göre pozisyon büyüklüğü
export const RISK_PCT_CHOICES = [.5, 1, 2] as const
export type RiskSizing = {margin: number; riskUsdt: number; actualRisk: number; capped: boolean; tooSmall: boolean}

/**
 * Hesabın yüzdesi kadar risk alacak şekilde teminatı bulur: teminat = risk ÷ (stop mesafesi × kaldıraç).
 * Üst sınırı aşarsa sınıra çekilir (capped), asgari teminatın altında kalırsa tooSmall olur.
 */
export function sizeByRisk(opts: {balance: number | null | undefined; riskPct: number; entry: number; stop: number; leverage: number; maxMargin: number; minMargin?: number}): RiskSizing | null {
  const {balance, riskPct, entry, stop, leverage, maxMargin, minMargin = 5} = opts
  if (!finite(balance) || !finite(riskPct) || !finite(entry) || !finite(stop) || !finite(leverage) || !finite(maxMargin)) return null
  const stopFraction = Math.abs(entry - stop) / entry
  if (!(stopFraction > 0)) return null
  const riskUsdt = balance * riskPct / 100
  const raw = Math.floor(riskUsdt / (stopFraction * leverage) * 100) / 100
  const capped = raw > maxMargin
  const margin = capped ? Math.floor(maxMargin * 100) / 100 : raw
  return {margin, riskUsdt, actualRisk: margin * leverage * stopFraction, capped, tooSmall: margin < minMargin}
}

// ---------------------------------------------------------------- komisyon dahil net kâr/zarar
/** Binance USDⓈ-M standart taker komisyonu (taraf başına). Gerçek oran hesaba göre değişir (VIP, BNB indirimi); bu bir tahmindir. */
export const TAKER_FEE_RATE = 0.0005

/**
 * Komisyon dahil net tahmin: brüt kâr/zarardan giriş ve çıkış komisyonu düşülür. Ekrandaki brüt sayı "kapatırsam ne olur"
 * sorusunu yanıtlamaz, çünkü Binance kapanışta iki taraf komisyonunu da keser. Veri eksikse null (tahmin uydurulmaz).
 */
export function netOfFees(gross: number | null | undefined, entry: number | null | undefined, exit: number | null | undefined, quantity: number | null | undefined, rate = TAKER_FEE_RATE): number | null {
  if (typeof gross !== 'number' || !Number.isFinite(gross)) return null // brüt zarar negatif olabilir; finite() yalnız pozitif kabul eder
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity === 0) return null
  if (!finite(entry) || !finite(exit)) return null
  return gross - Math.abs(quantity) * (entry + exit) * rate
}

// ---------------------------------------------------------------- açık pozisyonda stop yönetimi
/** Başa baş: girişin biraz ötesi (iki yön komisyon + kayma payı). Fiyat henüz oraya gelmediyse null. */
export function breakEvenStop(side: Side, entry: number | null | undefined, mark: number | null | undefined, feePct = .12): number | null {
  if (!finite(entry) || !finite(mark)) return null
  const stop = round(side === 'LONG' ? entry * (1 + feePct / 100) : entry * (1 - feePct / 100))
  return side === 'LONG' ? (stop < mark ? stop : null) : (stop > mark ? stop : null)
}

/** Stopu fiyatın pct kadar gerisine çeker; yalnız kâr yönünde (mevcut stoptan daha iyi) ve fiyatın zarar tarafında geçerli. */
export function tightenStop(side: Side, mark: number | null | undefined, currentStop: number | null | undefined, pct: number): number | null {
  if (!finite(mark) || !finite(pct)) return null
  const next = round(side === 'LONG' ? mark * (1 - pct / 100) : mark * (1 + pct / 100))
  if (side === 'LONG') return next < mark && (!finite(currentStop) || next > currentStop) ? next : null
  return next > mark && (!finite(currentStop) || next < currentStop) ? next : null
}

/** Elle yazılan stop: zarar tarafında ve mevcut stoptan geriye (riski artıracak yönde) gitmiyorsa geçerli; aksi halde neden yazar. */
export function stopIssue(side: Side, mark: number | null | undefined, currentStop: number | null | undefined, next: number | null | undefined): string | null {
  if (!finite(mark)) return tx('Fiyat verisi hazır değil.', 'Price data is not ready.')
  if (!finite(next)) return tx('Stop fiyatını gir.', 'Enter a stop price.')
  if (side === 'LONG' ? next >= mark : next <= mark) return tx('Stop, güncel fiyatın zarar tarafında olmalı (yoksa hemen tetiklenir).', 'The stop must be on the loss side of the current price (otherwise it triggers immediately).')
  if (finite(currentStop) && (side === 'LONG' ? next < currentStop : next > currentStop)) return tx('Stopu uzaklaştırarak riski büyütemezsin; yalnız yaklaştırabilirsin.', 'You cannot widen the stop to increase risk; you can only tighten it.')
  return null
}

// ---------------------------------------------------------------- işlem günlüğü (yalnız bu tarayıcıda)
export type JournalEntry = {
  id: string; ts: number; account: 'LIVE' | 'DEMO'; symbol: string; side: Side; kind: OrderKind
  entry: number; stop: number; tp1: number; tp2: number; tp3: number; margin: number; leverage: number
  riskUsdt: number; rewardRisk: number | null; analysis: string; followedAnalysis: boolean | null; note: string
}
export const JOURNAL_KEY = 'kaistrade-studio-journal'
export const JOURNAL_MAX = 200

export function parseJournal(raw: string | null): JournalEntry[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(list)) return []
    return list.filter((item): item is JournalEntry => !!item && typeof item === 'object' && typeof (item as JournalEntry).id === 'string'
      && typeof (item as JournalEntry).symbol === 'string' && Number.isFinite((item as JournalEntry).ts)).slice(0, JOURNAL_MAX)
  } catch { return [] }
}
/** Yeni kayıt başa eklenir; aynı id tekrar eklenmez (yeniden deneme iki kayıt üretmesin); en fazla JOURNAL_MAX tutulur. */
export const addJournal = (list: readonly JournalEntry[], entry: JournalEntry): JournalEntry[] =>
  list.some(item => item.id === entry.id) ? [...list] : [entry, ...list].slice(0, JOURNAL_MAX)
export const setJournalNote = (list: readonly JournalEntry[], id: string, note: string): JournalEntry[] =>
  list.map(item => item.id === id ? {...item, note: note.slice(0, 280)} : item)

export type JournalSummary = {count: number; followedPct: number | null; avgRisk: number | null; avgRewardRisk: number | null}
export function summarizeJournal(list: readonly JournalEntry[]): JournalSummary {
  const judged = list.filter(item => item.followedAnalysis !== null)
  const rr = list.filter(item => item.rewardRisk !== null)
  return {
    count: list.length,
    followedPct: judged.length ? judged.filter(item => item.followedAnalysis).length / judged.length * 100 : null,
    avgRisk: list.length ? list.reduce((s, item) => s + item.riskUsdt, 0) / list.length : null,
    avgRewardRisk: rr.length ? rr.reduce((s, item) => s + (item.rewardRisk as number), 0) / rr.length : null,
  }
}

/** Canlı risk izni süre seçenekleri (saat): sunucu yalnız bunları kabul eder; 24 saatten uzun izin yoktur. */
export const CONSENT_HOURS = [1, 4, 8, 12, 24] as const
/** İzin bittiği için engel varsa panelde "İzni yenile" düğmesi gösterilir. */
export const consentRenewable = (blocker: string) => blocker === '24 saatlik izin sona erdi.' || blocker === '24 saatlik LIVE authorization gerekli.'
