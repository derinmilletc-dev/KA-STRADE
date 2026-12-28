// Pozisyonlar ekranındaki toplu kapatma: hangi pozisyonların seçileceği ve her biri için hangi istek atılacağı.
export type BulkKind = 'all' | 'profit' | 'loss'
export type BulkPosition = {symbol: string; direction?: string; position_side?: string; quantity?: number; unrealized_pnl?: number}
export type BulkPlan = {id?: string; symbol?: string; direction?: string; status?: string}

const open = (item: BulkPosition) => Number(item.quantity || 0) > 0
const pnlOf = (item: BulkPosition) => typeof item.unrealized_pnl === 'number' && Number.isFinite(item.unrealized_pnl) ? item.unrealized_pnl : null

/** K/Z'si bilinmeyen veya tam sıfır olan pozisyon "kârda" da "zararda" da sayılmaz. */
export function pickPositions<T extends BulkPosition>(rows: readonly T[], kind: BulkKind): T[] {
  return rows.filter(item => {
    if (!open(item)) return false
    const pnl = pnlOf(item)
    return kind === 'all' || (pnl !== null && (kind === 'profit' ? pnl > 0 : pnl < 0))
  })
}

export const totalPnl = (rows: readonly BulkPosition[]) => rows.reduce((sum, item) => sum + (pnlOf(item) ?? 0), 0)

/** Canlı İşlem ekranındaki kuralın aynısı: coinin etkin planlarından yönü tutan, yoksa ilki. Plan yoksa dış pozisyon olarak kapatılır. */
export function closeRequest(position: BulkPosition, plans: readonly BulkPlan[], confirmation: string) {
  const active = plans.filter(item => String(item.symbol || '').toUpperCase() === position.symbol.toUpperCase() && !['CLOSED', 'CANCELLED', 'KAPANDI', 'İPTAL'].includes(String(item.status || '').toUpperCase()))
  const plan = active.find(item => String(item.direction || '').toUpperCase() === String(position.direction || '').toUpperCase())
    // Hedge: diğer yönün planıyla kapatmak yanlış tarafı kapatır; yön bilinmiyorsa ilk etkin plan kullanılır.
    ?? (position.direction ? active.find(item => !item.direction) : active[0])
  return plan?.id && plan.id.length >= 6
    ? {path: '/v25/position/close', body: {plan_id: plan.id, confirmation}}
    : {path: '/v25/position/close-external', body: {symbol: position.symbol, confirmation, ...(position.position_side && position.position_side !== 'BOTH' ? {position_side: position.position_side} : {})}}
}
