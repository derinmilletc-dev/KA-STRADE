/** Emir cevabı işlemin kaydını zaten taşır: liste yenilenene kadar (ikinci bir tur beklemeden) ekrana bindirilir. */
export type Opened = {plan: Record<string, unknown>; at: number}
export const OVERLAY_MS = 15000

const text = (value: unknown) => String(value ?? '').toUpperCase()
const ticketIds = (plan: Record<string, unknown>) => (Array.isArray(plan.tickets) ? plan.tickets as Array<{id?: unknown}> : []).map(item => String(item.id))

export function applyOpened<P extends object, Q extends object>(positions: readonly P[], plans: readonly Q[], opened: readonly Opened[], now: number): {positions: P[]; plans: Q[]} {
  const nextPositions = [...positions]
  const nextPlans = [...plans]
  // Aynı planın birden çok cevabı gelebilir (art arda basış): en çok işlemi taşıyan en günceldir.
  const latest = new Map<string, Record<string, unknown>>()
  for (const {plan, at} of opened) {
    const id = String(plan.id ?? '')
    if (!id || now - at > OVERLAY_MS || plan.position_status !== 'OPEN') continue
    const have = latest.get(id)
    if (!have || ticketIds(plan).length >= ticketIds(have).length) latest.set(id, plan)
  }
  for (const [id, plan] of latest) {
    const index = nextPlans.findIndex(item => String((item as Record<string, unknown>).id) === id)
    const served = index < 0 ? null : nextPlans[index] as Record<string, unknown>
    // Sunucu yetiştiyse (ya da daha ilerideyse) dokunulmaz.
    if (served && served.position_status === 'OPEN' && ticketIds(plan).every(ticket => ticketIds(served).includes(ticket))) continue
    if (index < 0) nextPlans.push(plan as Q)
    else nextPlans[index] = plan as Q
    const at = nextPositions.findIndex(item => {
      const row = item as Record<string, unknown>
      return text(row.symbol) === text(plan.symbol) && text(row.direction) === text(plan.direction)
    })
    const change = {quantity: Number(plan.quantity), entry_price: Number(plan.entry_price)}
    if (!(change.quantity > 0) || !(change.entry_price > 0)) continue
    if (at >= 0) nextPositions[at] = {...nextPositions[at], ...change}
    else nextPositions.push({symbol: plan.symbol, direction: plan.direction, ...change, mark_price: change.entry_price, unrealized_pnl: 0, leverage: plan.leverage, position_side: plan.position_side ?? 'BOTH'} as P)
  }
  return {positions: nextPositions, plans: nextPlans}
}

// Bütün ekranlar aynı listeyi okur: işlem ekranında açılan, Pozisyonlar sekmesine de aynı anda düşer.
let store: readonly Opened[] = []
const listeners = new Set<() => void>()
const publish = (next: readonly Opened[]) => { store = next; listeners.forEach(listener => listener()) }

export const openedNow = (): readonly Opened[] => store
export const subscribeOpened = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
/** Kapatma ya da koruma değişikliğinden önce: eski kayıt kapanan işlemi geri getirmesin. */
export const clearOpened = () => { if (store.length) publish([]) }
export function addOpened(plan: Record<string, unknown>) {
  const entry = {plan: {...plan}, at: Date.now()}
  publish([...store, entry])
  setTimeout(() => { if (store.includes(entry)) publish(store.filter(item => item !== entry)) }, OVERLAY_MS)
}
