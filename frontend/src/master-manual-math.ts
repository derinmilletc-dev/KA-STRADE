// Master Canlı İşlem > Manuel ekranının saf hesapları. Ağ, emir ve ekran yok; test edilebilir.

export type Side = 'LONG' | 'SHORT'

export const STOP_CHOICES = [0, 1, 2, 3, 5] as const          // 0 = stopsuz
export const TARGET_CHOICES = [[1, 2, 3], [2, 4, 6], [3, 6, 9]] as const  // fiyat hareketi, % (TP1, TP2, TP3)

const sig = (value: number) => Number(value.toPrecision(7))

/** Girişten yüzde uzakta fiyat: yöne göre stop ters, hedef aynı tarafta. */
export function levelFrom(entry: number, side: Side, pct: number, kind: 'stop' | 'target'): number {
  const up = (side === 'LONG') === (kind === 'target')
  return sig(entry * (1 + (up ? 1 : -1) * pct / 100))
}

export type Draft = {stop: number | null; targets: [number, number, number] | null}   // targets null: hedefsiz emir

export function buildDraft(entry: number, side: Side, stopPct: number, targetPct: readonly [number, number, number] | null): Draft | null {
  if (!(entry > 0) || !Number.isFinite(entry)) return null
  return {
    stop: stopPct > 0 ? levelFrom(entry, side, stopPct, 'stop') : null,
    targets: targetPct === null ? null : [levelFrom(entry, side, targetPct[0], 'target'), levelFrom(entry, side, targetPct[1], 'target'), levelFrom(entry, side, targetPct[2], 'target')],
  }
}

// ---- Stop ve hedefi fiyat olarak yazma ----
export const MAX_LEVEL_DISTANCE = 0.5   // girişten en çok %50 uzak; binlik noktayla yazılan "98.500" gibi hatalar buraya takılır

/** Yazılan fiyat: virgül de ondalık sayılır. Okunamıyorsa NaN. */
export function parsePrice(text: string): number {
  const clean = text.trim().replace(',', '.')
  return /^(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : NaN
}

/** Hedef 2 ve 3 boşsa Hedef 1 uzaklığının 2 ve 3 katı alınır. */
export function fillTargets(entry: number, first: number, second: number, third: number): [number, number, number] {
  const step = first - entry
  return [sig(first), sig(Number.isNaN(second) ? entry + step * 2 : second), sig(Number.isNaN(third) ? entry + step * 3 : third)]
}

/** Yazılan fiyatlar bu yön için geçerli mi? Geçerliyse null. Yalnız elle yazılan alanlar denetlenir. */
export function levelProblem(entry: number, side: Side, draft: Draft, typed: {stop: boolean; targets: boolean}): string | null {
  if (!(entry > 0)) return null
  const long = side === 'LONG'
  const far = (value: number) => !(value > 0) || Math.abs(value - entry) / entry > MAX_LEVEL_DISTANCE
  if (typed.stop) {
    const stop = draft.stop
    if (stop === null || !Number.isFinite(stop)) return 'Stop fiyatını yaz.'
    if (far(stop)) return 'Stop fiyatı çok uzak; binlik nokta kullanmadan yaz.'
    if (long ? stop >= entry : stop <= entry) return long ? 'Al için stop, fiyatın altında olmalı.' : 'Sat için stop, fiyatın üstünde olmalı.'
  }
  if (typed.targets) {
    const targets = draft.targets
    if (!targets || !targets.every(Number.isFinite)) return 'Hedef 1 fiyatını yaz.'
    if (targets.some(far)) return 'Hedef fiyatı çok uzak; binlik nokta kullanmadan yaz.'
    if (targets.some(value => long ? value <= entry : value >= entry)) return long ? 'Al için hedef, fiyatın üstünde olmalı.' : 'Sat için hedef, fiyatın altında olmalı.'
    if (targets.some((value, index) => index > 0 && (long ? value <= targets[index - 1] : value >= targets[index - 1]))) return 'Hedefler sırayla uzaklaşmalı.'
  }
  return null
}

/** Stopta tahmini zarar (USDT) = pozisyon büyüklüğü × stop yüzdesi. Stop yoksa null. */
export function lossAtStop(margin: number, leverage: number, stopPct: number): number | null {
  if (!(margin > 0) || !(leverage > 0) || !(stopPct > 0)) return null
  return margin * leverage * stopPct / 100
}

export type Check = {ok: true} | {ok: false; reason: string}

/** Emir göndermeden önce ekranda yakalanabilen hatalar; kalan kurallar sunucuda denetlenir. */
export function checkTicket(margin: number, leverage: number, available: number | null): Check {
  if (!Number.isFinite(margin) || margin < 5) return {ok: false, reason: 'Marjin en az 5 USDT olmalı.'}
  if (!Number.isFinite(leverage) || leverage < 1 || leverage > 50 || !Number.isInteger(leverage)) return {ok: false, reason: 'Kaldıraç 1 ile 50 arasında tam sayı olmalı.'}
  if (available !== null && Number.isFinite(available) && margin > available) return {ok: false, reason: 'Kullanılabilir bakiye bu marjin için yetmiyor.'}
  return {ok: true}
}

export type OpenPosition = {symbol: string; side: Side; quantity: number; liquidation: number; entry: number; mark: number; pnl: number; leverage: number | null; planKey: string}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : NaN }

/** Sunucu pozisyon satırını ekranın okuyabildiği biçime çevirir; okunamayan satır atılır (uydurma değer yok). */
export function readPositions(rows: ReadonlyArray<Record<string, unknown>>): OpenPosition[] {
  const result: OpenPosition[] = []
  for (const row of rows) {
    const symbol = String(row.symbol ?? '').toUpperCase()
    const side = String(row.direction ?? '').toUpperCase()
    if (!symbol || (side !== 'LONG' && side !== 'SHORT')) continue
    const leverage = num(row.leverage)
    const liquidation = num(row.liquidation_price)
    result.push({symbol, side, quantity: Math.abs(num(row.quantity)), liquidation: liquidation > 0 ? liquidation : NaN, entry: num(row.entry_price), mark: num(row.mark_price), pnl: num(row.unrealized_pnl), leverage: Number.isFinite(leverage) ? leverage : null, planKey: `${symbol}|${side}`})
  }
  return result
}

/** Çakışma: otomatik işlem açıkken seçili coinde zaten açık pozisyon varsa uyarı metni; yoksa null.
 *  Yalnız manuel pozisyon varsa uyarı yok: aynı coine kendi pozisyonunu büyütmek normaldir. */
export function conflictNote(symbol: string, positions: readonly OpenPosition[], autoRunning: boolean): string | null {
  if (!autoRunning) return null
  const open = positions.filter(item => item.symbol === symbol.toUpperCase())
  if (open.length === 0) return null
  const sides = open.map(item => item.side === 'LONG' ? 'Long' : 'Short').join(', ')
  return `${symbol.replace('USDT', '')} için açık pozisyon var (${sides}) ve otomatik işlem açık. Otomatik işlem bu coine de işlem açıyor olabilir.`
}

// Sayılar ekranın diliyle yazılır (i18n dili bildirir); bildirilmemişse eski varsayılan korunur.
const numberLocale = (fallback: string) => { const lang = (globalThis as {ktLang?: string}).ktLang; return lang === 'en' ? 'en-US' : lang === 'tr' ? 'tr-TR' : fallback }
export const formatUsd = (value: number, digits = 2) => Number.isFinite(value) ? value.toLocaleString(numberLocale('tr-TR'), {minimumFractionDigits: digits, maximumFractionDigits: digits}) : '—'
/** Grafiğin fiyat basamağı: ucuz coinde (PUMP, PEPE) 2 hane "0.00" gösterir. */
export function chartPriceFormat(price: number): {type: 'price'; precision: number; minMove: number} {
  const precision = !(price > 0) || price >= 100 ? 2 : price >= 1 ? 4 : Math.min(10, 3 - Math.floor(Math.log10(price)))
  return {type: 'price', precision, minMove: Number((10 ** -precision).toFixed(precision))}
}

export const formatPx = (value: number) => Number.isFinite(value) ? value.toLocaleString(numberLocale('tr-TR'), {maximumFractionDigits: value < 0.001 ? 10 : value < 1 ? 6 : value < 100 ? 4 : 2}) : '—'

// ---- Limit emri ----
export const EXPIRY_CHOICES = [[null, 'Süresiz'], [60, '1 sa'], [240, '4 sa'], [1440, '24 sa']] as const
export type Expiry = (typeof EXPIRY_CHOICES)[number][0]

/** Limit fiyatını piyasadan yüzde uzağa koyar (negatif: aşağı). */
export const limitFromPct = (price: number, pct: number): number => Number((price * (1 + pct / 100)).toPrecision(7))

/** Limit fiyatı için ekranda gösterilen bilgi: geçersizse neden, piyasanın yanlış tarafındaysa uyarı, yoksa null.
 *  Al limiti piyasanın altında, Sat limiti üstünde beklenir; ters taraf hemen dolar. */
export function limitProblem(side: Side, limit: number, price: number): {block: boolean; text: string} | null {
  if (!Number.isFinite(limit) || limit <= 0) return {block: true, text: 'Limit fiyatı gir.'}
  if (!(price > 0)) return null
  if (side === 'LONG' && limit > price) return {block: false, text: 'Al limiti piyasanın üstünde: emir hemen dolabilir.'}
  if (side === 'SHORT' && limit < price) return {block: false, text: 'Sat limiti piyasanın altında: emir hemen dolabilir.'}
  return null
}

// ---- Grafikte sürüklenen seviyeler ----
export type HandleKind = 'stop' | 'tp1' | 'tp2' | 'tp3'

/** Sürüklenen seviye yöne göre doğru tarafta mı? Yanlışsa neden; doğruysa null. Sıra ve risk kuralları sunucuda denetlenir. */
export function handleProblem(kind: HandleKind, side: Side, mark: number, price: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Geçersiz fiyat.'
  if (!(mark > 0)) return 'Güncel fiyat yok; biraz sonra tekrar dene.'
  const below = price < mark
  if (kind === 'stop') {
    if (side === 'LONG' && !below) return 'Long için stop, fiyatın altında olmalı.'
    if (side === 'SHORT' && below) return 'Short için stop, fiyatın üstünde olmalı.'
    return null
  }
  if (side === 'LONG' && below) return 'Long için hedef, fiyatın üstünde olmalı.'
  if (side === 'SHORT' && !below) return 'Short için hedef, fiyatın altında olmalı.'
  return null
}

export type PlanView = {id: string; side: Side; stop: number | null; targets: Array<number | null>; manual: boolean; trailPct: number | null}

/** Sunucu planını ekranın okuyabildiği biçime çevirir. Okunamayan alan null kalır, uydurma değer yok. */
export function readPlan(plan: Record<string, unknown>): PlanView | null {
  const id = String(plan.id ?? '')
  const side = String(plan.direction ?? '').toUpperCase()
  if (id.length < 6 || (side !== 'LONG' && side !== 'SHORT')) return null
  const stop = Number(plan.stop_loss)
  const raw = Array.isArray(plan.targets) ? plan.targets : []
  return {id, side, stop: Number.isFinite(stop) && stop > 0 ? stop : null,
    targets: [0, 1, 2].map(index => { const value = Number(raw[index]); return Number.isFinite(value) && value > 0 ? value : null }),
    manual: String(plan.source ?? '') === 'MANUAL',
    trailPct: (() => { const trail = plan.trail as Record<string, unknown> | undefined; const pct = Number(trail?.pct); return trail && Number.isFinite(pct) && pct > 0 ? pct : null })()}
}

export type PendingView = {id: string; symbol: string; side: Side; price: number; margin: number | null; goodTill: number | null}

/** Dolum bekleyen manuel limit emirleri (sunucudaki durum metni "DOLUM BEKLİYOR"). */
export function readPending(plans: ReadonlyArray<Record<string, unknown>>): PendingView[] {
  const result: PendingView[] = []
  for (const plan of plans) {
    if (String(plan.status ?? '').toUpperCase() !== 'DOLUM BEKLİYOR' || String(plan.source ?? '') !== 'MANUAL' || String(plan.order_type ?? '').toUpperCase() !== 'LIMIT') continue
    const view = readPlan(plan)
    const price = Number(plan.entry_price)
    if (!view || !Number.isFinite(price) || price <= 0) continue
    const margin = Number(plan.margin_usdt)
    const until = Number(plan.good_till_ms)
    result.push({id: view.id, symbol: String(plan.symbol ?? '').toUpperCase(), side: view.side, price, margin: Number.isFinite(margin) ? margin : null, goodTill: Number.isFinite(until) && until > 0 ? until : null})
  }
  return result
}

// ---- Aynı coinde ayrı işlemler (MetaTrader tarzı) ----
// Sunucudaki manual_tickets.reconcile ile aynı kural: liste yoksa pozisyonun tamamı tek işlem; borsadaki miktar
// küçükse en eski işlemden düşülür; büyükse fark ortalamayı tutturan bir işlem olarak gösterilir.
export type Ticket = {id: string; quantity: number; entry: number; pnl: number; unmatched: boolean}

export function readTickets(plan: Record<string, unknown> | null, position: OpenPosition, step = 0): Ticket[] {
  const quantity = position.quantity, entry = position.entry, mark = position.mark
  if (!(quantity > 0) || !(entry > 0)) return []
  const sign = position.side === 'LONG' ? 1 : -1
  const raw = plan && Array.isArray(plan.tickets) ? plan.tickets as Array<Record<string, unknown>> : []
  let rows = raw.map(item => ({id: String(item?.id ?? ''), quantity: num(item?.quantity), entry: num(item?.entry_price), unmatched: item?.unmatched === true}))
    .filter(item => item.id && item.quantity > 0 && item.entry > 0)
  if (!rows.length) rows = [{id: 't1', quantity, entry, unmatched: false}]
  const tolerance = step / 2 + 1e-12
  const total = rows.reduce((sum, item) => sum + item.quantity, 0)
  if (total - quantity > tolerance) {
    let excess = total - quantity
    const trimmed: typeof rows = []
    for (const item of rows) {
      if (excess >= item.quantity - 1e-12) { excess -= item.quantity; continue }
      trimmed.push(excess > 0 ? {...item, quantity: item.quantity - excess} : item)
      excess = 0
    }
    rows = trimmed
  } else if (quantity - total > tolerance) {
    const missing = quantity - total
    const cost = rows.reduce((sum, item) => sum + item.quantity * item.entry, 0)
    const price = (entry * quantity - cost) / missing
    const ids = rows.map(item => Number(item.id.slice(1))).filter(Number.isFinite)
    rows = [...rows, {id: `t${Math.max(0, ...ids) + 1}`, quantity: missing, entry: price > 0 && Number.isFinite(price) ? price : entry, unmatched: true}]
  }
  return rows.map(item => ({...item, pnl: Number.isFinite(mark) ? (mark - item.entry) * item.quantity * sign : NaN}))
}

/** Bu coinde yeni Al/Sat basışı ne olur: yeni pozisyon, aynı yöne yeni işlem ya da engel (neden). */
export function pressOutcome(side: Side, orderType: 'MARKET' | 'LIMIT', open: readonly OpenPosition[], pendingOnCoin: boolean, foreignOrders: boolean):
  {kind: 'new'} | {kind: 'add'} | {kind: 'blocked'; text: string} {
  if (pendingOnCoin) return {kind: 'blocked', text: 'Bu coinde bekleyen limit emir var; dolmasını bekle ya da iptal et.'}
  const position = open[0]
  if (!position) return foreignOrders ? {kind: 'blocked', text: 'Bu coinde borsada açık bir emir var; önce Pozisyonlar sekmesinden kontrol et.'} : {kind: 'new'}
  if (position.side !== side) return {kind: 'blocked', text: `Bu coinde açık ${position.side === 'LONG' ? 'Long' : 'Short'} işlemler var; ters yön için önce onları kapat.`}
  if (orderType === 'LIMIT') return {kind: 'blocked', text: 'Aynı coinde ek işlemler piyasa emriyle açılır; Piyasa seç.'}
  return {kind: 'add'}
}

// ---- Pozisyon araçları ----
/** Likidasyona güncel fiyattan yüzde uzaklık; bilinmiyorsa null. */
export function liquidationGap(position: OpenPosition): number | null {
  if (!(position.liquidation > 0) || !(position.mark > 0)) return null
  return Math.abs(position.mark - position.liquidation) / position.mark * 100
}

/** Stopu girişe çekmek ancak pozisyon kârdayken mümkün (yoksa stop hemen tetiklenir). */
export function breakevenReady(position: OpenPosition, stop: number | null): boolean {
  if (!(position.entry > 0) || !(position.mark > 0)) return false
  const inProfit = position.side === 'LONG' ? position.mark > position.entry : position.mark < position.entry
  const alreadyThere = stop !== null && (position.side === 'LONG' ? stop >= position.entry : stop <= position.entry)
  return inProfit && !alreadyThere
}

export const TRAIL_CHOICES = [0.5, 1, 2] as const

/** Bekleyen limit emrin yeni fiyatı: stopun ve ilk hedefin arasında kalmalı. Sorun yoksa null. */
export function repriceProblem(side: Side, price: number, stop: number | null, firstTarget: number | null): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Geçersiz fiyat.'
  if (stop !== null && (side === 'LONG' ? stop >= price : stop <= price)) return 'Limit fiyatı stopun öbür tarafında olmalı.'
  if (firstTarget !== null && (side === 'LONG' ? firstTarget <= price : firstTarget >= price)) return 'Limit fiyatı ilk hedefin önünde kalmalı.'
  return null
}

/** Basit hareketli ortalama (kapanışlar). İlk (length-1) mum için değer üretilmez. */
export function movingAverage(closes: readonly number[], length: number): Array<number | null> {
  const out: Array<number | null> = []
  let sum = 0
  for (let index = 0; index < closes.length; index++) {
    sum += closes[index]
    if (index >= length) sum -= closes[index - length]
    out.push(index >= length - 1 ? sum / length : null)
  }
  return out
}

// ---- Canlı fiyat tazeliği ve kayma koruması ----
export const SLIPPAGE_CHOICES = [0.05, 0.1, 0.3, 0.5] as const   // % cinsinden izin verilen en kötü kayma
export const DEFAULT_SLIPPAGE = 0.1
export const PRICE_QUIET_MS = 5000     // bundan sonra "sessiz" (sarı)
export const PRICE_STALE_MS = 15000    // bundan sonra fiyat bayat sayılır: Al/Sat kilitlenir
export type Freshness = 'live' | 'quiet' | 'stale'

// En son fiyat mesajının yaşına göre durum. Hiç mesaj yoksa ya da bağlantı yoksa bayat.
export function priceFreshness(lastUpdate: number, now: number, connected: boolean): Freshness {
  if (!connected || !(lastUpdate > 0)) return 'stale'
  const age = now - lastUpdate
  if (age > PRICE_STALE_MS) return 'stale'
  return age > PRICE_QUIET_MS ? 'quiet' : 'live'
}

// Emrin "gördüğün fiyatı": Al için satış (ask), Sat için alış (bid); yayın yoksa son işlem fiyatı.
export function seenPrice(side: Side, bid: number | null, ask: number | null, last: number): number {
  const picked = side === 'LONG' ? ask : bid
  return picked !== null && Number.isFinite(picked) && picked > 0 ? picked : last
}

// Dolumdaki kayma, % (artı = senin aleyhine). Sunucudan gelen değer geçersizse null.
export type Fill = {avg_price: number | null; seen_price: number | null; slippage_pct: number | null}
export function fillNote(fill: unknown): string | null {
  if (!fill || typeof fill !== 'object') return null
  const raw = fill as Record<string, unknown>
  const avg = Number(raw.avg_price)
  if (!(avg > 0)) return null
  const slip = raw.slippage_pct === null || raw.slippage_pct === undefined ? NaN : Number(raw.slippage_pct)
  if (!Number.isFinite(slip)) return `Ortalama dolum ${formatPx(avg)}.`
  const rounded = Math.abs(slip) < 0.005 ? 0 : slip
  const text = rounded === 0 ? 'kayma yok' : rounded > 0 ? `gördüğün fiyattan %${rounded.toFixed(2).replace('.', ',')} kötü` : `gördüğün fiyattan %${Math.abs(rounded).toFixed(2).replace('.', ',')} iyi`
  return `Ortalama dolum ${formatPx(avg)}, ${text}.`
}

/* ---- Emir ön hesabı (sunucu /ticket/preview ile aynı alanlar). Sunucu cevabı asıl kaynaktır; yerel hesap yalnız sunucuya
   ulaşılamazken ya da cevap beklenirken "≈" işaretiyle gösterilir ve aynı formülleri kullanır. ---- */
export type PreviewBlocker = {code: string; text: string; need_notional_usdt?: number; need_margin_usdt?: number}
export type PreviewSide = {
  direction: Side; fill_price: number; quantity: number; notional_usdt: number; margin_usdt: number
  liquidation_price: number | null; max_leverage: number | null; stop_price: number | null
  loss_at_stop_usdt: number | null; max_loss_usdt: number | null; targets: number[]; profit_at_targets_usdt: number | null
  reward_risk: number | null; fees_usdt: number | null; required_usdt: number | null; blockers: PreviewBlocker[]
  next_step_margin_usdt?: number | null; funding_8h_usdt?: number | null
}
export type Preview = {
  orders_created: false; symbol: string; order_type: 'MARKET' | 'LIMIT'; fee_rate: number; min_notional: number
  available_balance: number | null; long: PreviewSide; short: PreviewSide; notes?: string[]
  qty_step?: number; funding_rate?: number | null
}
export type PreviewRequest = {
  symbol: string; order_type: 'MARKET' | 'LIMIT'; margin_usdt: number; leverage: number; reference_price: number
  limit_price: number | null; stop_pct: number; tp_pcts: number[]; tp_split: '60-20-20'; max_slippage_pct: number
}
export const DEFAULT_FEE_RATE = 0.0005      // sunucu varsayılanı: işlem başına 5 baz puan (Binance taker)
export const DEFAULT_EXIT_SLIP_BPS = 3      // sunucu varsayılanı: stopta çıkış kayması
const SPLIT = [0.6, 0.2, 0.2] as const

const round4 = (value: number) => Math.round(value * 10000) / 10000

function localSide(side: Side, request: PreviewRequest, fill: number, available: number | null, fee: number, exitSlipBps: number, step: number): PreviewSide {
  const sign = side === 'LONG' ? 1 : -1
  const raw = request.margin_usdt * request.leverage / fill
  const quantity = step > 0 ? Math.floor(raw / step + 1e-9) * step : raw
  const notional = quantity * fill
  const entryFee = notional * fee
  const entrySlip = request.order_type === 'MARKET' ? notional * request.max_slippage_pct / 100 : 0
  const required = notional / request.leverage + entryFee
  const blockers: PreviewBlocker[] = []
  if (available !== null && Number.isFinite(available) && available < required) {
    blockers.push({code: 'balance', text: `Bakiye yetmiyor: ${required.toFixed(2)} USDT gerekiyor, kullanılabilir ${available.toFixed(2)} USDT.`})
  }
  let stop: number | null = null, loss: number | null = null, maxLoss: number
  if (request.stop_pct > 0) {
    stop = request.reference_price * (1 - sign * request.stop_pct / 100)
    loss = quantity * Math.abs(fill - stop) + entryFee + quantity * stop * fee + quantity * stop * exitSlipBps / 10000 + entrySlip
    maxLoss = loss
  } else {
    maxLoss = notional / request.leverage + entryFee + entrySlip
  }
  let targets: number[] = [], profit: number | null = null, rr: number | null = null
  if (request.tp_pcts.length === 3) {
    let total = -entryFee - entrySlip
    targets = request.tp_pcts.map(pct => request.reference_price * (1 + sign * pct / 100))
    targets.forEach((price, index) => { const part = quantity * SPLIT[index]; total += part * (price - fill) * sign - part * price * fee })
    profit = round4(total)
    if (loss !== null && loss > 0 && total > 0) rr = Math.round(total / round4(loss) * 100) / 100
  }
  return {
    direction: side, fill_price: fill, quantity, notional_usdt: round4(notional), margin_usdt: round4(notional / request.leverage),
    liquidation_price: null, max_leverage: null, stop_price: stop, loss_at_stop_usdt: loss === null ? null : round4(loss),
    max_loss_usdt: round4(maxLoss), targets, profit_at_targets_usdt: profit, reward_risk: rr, fees_usdt: round4(entryFee * 2),
    required_usdt: round4(required), blockers,
  }
}

/** Sunucu cevabı gelene kadar (ya da gelmezse) aynı formüllerle yerel tahmin. Tasfiye fiyatı yerelde hesaplanmaz (borsa kademesi gerekir). */
export function localPreview(request: PreviewRequest, bid: number | null, ask: number | null, available: number | null,
  fee = DEFAULT_FEE_RATE, exitSlipBps = DEFAULT_EXIT_SLIP_BPS, step = 0): Preview | null {
  if (!(request.reference_price > 0) || !(request.margin_usdt > 0) || !(request.leverage >= 1)) return null
  const limit = request.order_type === 'LIMIT' ? request.limit_price : null
  if (request.order_type === 'LIMIT' && !(limit && limit > 0)) return null
  const longFill = limit ?? (ask && ask > 0 ? ask : request.reference_price)
  const shortFill = limit ?? (bid && bid > 0 ? bid : request.reference_price)
  return {
    orders_created: false, symbol: request.symbol, order_type: request.order_type, fee_rate: fee, min_notional: 0, available_balance: available,
    long: localSide('LONG', request, longFill, available, fee, exitSlipBps, step), short: localSide('SHORT', request, shortFill, available, fee, exitSlipBps, step),
  }
}

/** İki yönün engellerinden ekranda gösterilecek tek satır (aynı sebep iki yönde de varsa bir kez). */
export function blockerLine(preview: Preview | null): {long: string | null; short: string | null; text: string | null} {
  if (!preview) return {long: null, short: null, text: null}
  const long = preview.long.blockers[0]?.text ?? null
  const short = preview.short.blockers[0]?.text ?? null
  const text = long && short ? (long === short ? long : `Al: ${long} Sat: ${short}`) : long ? `Al: ${long}` : short ? `Sat: ${short}` : null
  return {long, short, text}
}


export const MARGIN_MIN = 1
/** −/+ ile marjin: küçük tutarlarda 5'er, büyüklerde 10, 50 ve 100'er (ara değerden en yakın düzgün değere yuvarlar). */
export function stepMargin(value: number, direction: 1 | -1): number {
  const current = Number.isFinite(value) && value > 0 ? value : 0
  const step = (amount: number) => amount < 50 ? 5 : amount < 200 ? 10 : amount < 1000 ? 50 : 100
  if (direction > 0) { const size = step(current); return Math.floor(current / size + 1e-9) * size + size }
  const size = step(Math.max(MARGIN_MIN, current - 1e-9))
  const next = Math.ceil(current / size - 1e-9) * size - size
  return Math.max(MARGIN_MIN, next)
}
