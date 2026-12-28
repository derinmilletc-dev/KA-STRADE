// Pozisyonlar ekranının saf hesapları: canlı fiyatla kâr/zarar ve gösterilecek emirler. Ağ ve ekran yok.
import {closeEstimate, midPrice, type QuoteMap} from './frontend/src/live-quote.ts'

export type LiveTicket = {id: string; quantity: number; entry: number; pnl?: number}
export type LiveInput = {symbol: string; direction?: string; quantity?: number; unrealized_pnl?: number; entryValue?: number; markValue?: number; tickets?: LiveTicket[]}

/** Taze canlı fiyat varsa satırı onunla hesaplar (al → alış, sat → satış fiyatı); yoksa sunucudaki değer aynen kalır. */
export function liveRow<T extends LiveInput>(row: T, quotes: QuoteMap, nowMs: number): T {
  const long = row.direction === 'LONG'
  if (!long && row.direction !== 'SHORT') return row
  const at = (entry: number | undefined, quantity: number | undefined) => closeEstimate({long, entry: entry ?? null, quantity: quantity ?? null, quote: quotes[row.symbol], nowMs})
  const whole = at(row.entryValue, row.quantity)
  if (!whole) return row
  return {...row, markValue: whole.exitPrice, unrealized_pnl: whole.pnl, tickets: row.tickets?.map(item => ({...item, pnl: at(item.entry, item.quantity)?.pnl ?? item.pnl}))}
}

export type RawOrder = {symbol?: string; side?: string; type?: string; price?: number; trigger_price?: number; quantity?: number; reduce_only?: boolean}
export type OrderLine = {key: string; symbol: string; buy: boolean; kind: 'limit' | 'stop' | 'target' | 'other'; price: number; quantity: number | null; now: number | null}

/** Bekleyen giriş emirleri. Açık pozisyonun stop/hedefi kendi satırında yazdığı için burada tekrar edilmez;
 *  pozisyonu olmayan (boşta kalmış) stop/hedef ise gizlenmez. */
export function orderLines(open: readonly RawOrder[], algo: readonly RawOrder[], positionSymbols: readonly string[]): OrderLine[] {
  const held = new Set(positionSymbols.map(symbol => symbol.toUpperCase()))
  const isAlgo = new Set(algo)
  return [...open, ...algo].flatMap((order, index) => {
    const symbol = String(order.symbol || '').toUpperCase()
    const type = String(order.type || '').toUpperCase()
    const price = Number(order.price) || Number(order.trigger_price)
    if (!symbol || !(price > 0)) return []
    const closing = isAlgo.has(order) || order.reduce_only === true
    if (closing && held.has(symbol)) return []
    const quantity = Number(order.quantity)
    return [{key: `${symbol}-${type}-${index}`, symbol, buy: ['BUY', 'LONG'].includes(String(order.side || '').toUpperCase()), price, now: null,
      kind: type.includes('TAKE_PROFIT') ? 'target' as const : type.includes('STOP') ? 'stop' as const : type === 'LIMIT' ? 'limit' as const : 'other' as const, quantity: quantity > 0 ? quantity : null}]
  })
}

export const withNow = (line: OrderLine, quotes: QuoteMap, nowMs: number): OrderLine => ({...line, now: midPrice(quotes[line.symbol], nowMs)})

/** Ekrandaki bir satır: aynı coinde birden çok işlem varsa her işlem ayrı satırdır (MetaTrader gibi). */
/** Hedge açıkken aynı coinde al ve sat ayrı pozisyondur; anahtarlar ve kapatma sırası yönü de taşır. */
export const laneOf = (row: {symbol: string; direction?: string}) => row.direction ? `${row.symbol}:${row.direction}` : row.symbol
export type TradeRow<T> = {key: string; source: T; ticketId: string | null; quantity: number | undefined; entry: number | undefined; pnl: number | undefined}
export function tradeRows<T extends LiveInput>(rows: readonly T[]): TradeRow<T>[] {
  return rows.flatMap((source): TradeRow<T>[] => (source.tickets?.length ?? 0) > 1
    ? source.tickets!.map(item => ({key: `${laneOf(source)}:${item.id}`, source, ticketId: item.id, quantity: item.quantity, entry: item.entry, pnl: item.pnl}))
    : [{key: laneOf(source), source, ticketId: null, quantity: source.quantity, entry: source.entryValue, pnl: source.unrealized_pnl}])
}

export type CloseStep = {symbol: string; direction: string | undefined; ticketId: string | null; keys: string[]}
/** Seçilen satırlar en az emirle kapatılır: coinin bütün işlemleri seçildiyse tek emir, değilse işlem işlem. */
export function closeSteps<T extends LiveInput>(all: readonly TradeRow<T>[], chosen: readonly TradeRow<T>[]): CloseStep[] {
  const steps: CloseStep[] = []
  for (const lane of new Set(chosen.map(row => laneOf(row.source)))) {
    const mine = chosen.filter(row => laneOf(row.source) === lane)
    const {symbol, direction} = mine[0].source
    if (mine.length === all.filter(row => laneOf(row.source) === lane).length) steps.push({symbol, direction, ticketId: null, keys: mine.map(row => row.key)})
    else steps.push(...mine.map(row => ({symbol, direction, ticketId: row.ticketId, keys: [row.key]})))
  }
  return steps
}

// Sunucunun "bitti" saydığı durumlar (demo_manual.CLOSED) ve henüz dolmamış emir: bunlardan işlem satırı okunmaz.
const DEAD_PLAN = ['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL', 'GÜVENLİK İÇİN KAPATILDI', 'ACİL DURDURULDU', 'DOLUM BEKLİYOR']

/** Açık pozisyonun kendi planı: aynı coin ve yönde eski, ölü kayıtlar kalmış olabilir; açık olan önceliklidir. */
export function activePlan<T extends object>(plans: readonly T[], symbol: string, direction: string | undefined): T | null {
  const text = (value: unknown) => String(value ?? '').toUpperCase()
  const matches = plans.filter(item => {
    const plan = item as Record<string, unknown>
    return text(plan.symbol) === text(symbol) && text(plan.direction) === text(direction)
      && !DEAD_PLAN.includes(text(plan.status)) && text(plan.position_status) !== 'CLOSED'
  })
  return matches.find(item => text((item as Record<string, unknown>).position_status) === 'OPEN') ?? matches[0] ?? null
}
