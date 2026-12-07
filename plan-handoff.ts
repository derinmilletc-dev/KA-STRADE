// Analizden Master Trade'e plan taşıma: giriş/stop/hedef kısa süreliğine saklanır, Master Trade ekranı bir kez okur ve plan önizlemesini açar.
export const HANDOFF_KEY = 'kaistrade-plan-handoff'
export const HANDOFF_TTL_MS = 2 * 60_000
export type Handoff = {symbol: string; side: 'LONG' | 'SHORT'; entry: number; stop: number; target: number; at: number}

const good = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** Plan geçerli mi: stop kaybeden tarafta, hedef kazanan tarafta olmalı. */
export function validHandoff(plan: Omit<Handoff, 'at'>): boolean {
  if (!/^[A-Z0-9]{2,30}USDT$/.test(plan.symbol) || !good(plan.entry) || !good(plan.stop) || !good(plan.target)) return false
  return plan.side === 'LONG' ? plan.stop < plan.entry && plan.target > plan.entry : plan.stop > plan.entry && plan.target < plan.entry
}

export function writeHandoff(plan: Omit<Handoff, 'at'>, now = Date.now(), storage: Pick<Storage, 'setItem'> = sessionStorage): boolean {
  if (!validHandoff(plan)) return false
  try { storage.setItem(HANDOFF_KEY, JSON.stringify({...plan, at: now})); return true } catch { return false }
}

/** Bir kez okur ve siler. Süresi geçmişse ya da başka coin içinse null döner. */
export function takeHandoff(symbol: string, now = Date.now(), storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): Handoff | null {
  try {
    const raw = storage.getItem(HANDOFF_KEY)
    if (!raw) return null
    const plan = JSON.parse(raw) as Handoff
    if (plan.symbol !== symbol) return null          // başka coin için kalmış olabilir; silme, o coin açılınca okunur
    storage.removeItem(HANDOFF_KEY)
    if (!Number.isFinite(plan.at) || now - plan.at > HANDOFF_TTL_MS || !validHandoff(plan)) return null
    return plan
  } catch { return null }
}
