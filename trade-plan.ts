// Grafik üstü "Plan önizleme": giriş, stop ve hedefi sürükleyip risk/ödülü anında görmek için.
// YALNIZ HESAP: emir göndermez, hesaba dokunmaz. Gerçek emir Studio'dan, mevcut güvenlik kapılarıyla açılır.
export type PlanSide = 'LONG' | 'SHORT'
export type Plan = {side: PlanSide; entry: number; stop: number; target: number; riskUsdt: number}
export type PlanIssue = 'STOP_SIDE' | 'TARGET_SIDE' | 'TOO_CLOSE' | 'INVALID'
export type PlanMetrics = {
  valid: boolean; issues: PlanIssue[]
  stopPct: number; targetPct: number; rewardRisk: number | null
  quantity: number | null; loss: number | null; gain: number | null
}

const ok = (value: number) => Number.isFinite(value) && value > 0
export const MIN_DISTANCE_PCT = 0.05

export function defaultPlan(price: number, side: PlanSide, riskUsdt = 10): Plan | null {
  if (!ok(price)) return null
  const stopFraction = 0.015, targetFraction = 0.03
  const sign = side === 'LONG' ? 1 : -1
  return {side, entry: price, stop: price * (1 - sign * stopFraction), target: price * (1 + sign * targetFraction), riskUsdt}
}

export function planMetrics(plan: Plan): PlanMetrics {
  const empty: PlanMetrics = {valid: false, issues: ['INVALID'], stopPct: 0, targetPct: 0, rewardRisk: null, quantity: null, loss: null, gain: null}
  if (!ok(plan.entry) || !ok(plan.stop) || !ok(plan.target) || !Number.isFinite(plan.riskUsdt) || plan.riskUsdt < 0) return empty
  const sign = plan.side === 'LONG' ? 1 : -1
  const stopDistance = (plan.entry - plan.stop) * sign        // doğru tarafta pozitif
  const targetDistance = (plan.target - plan.entry) * sign
  const stopPct = stopDistance / plan.entry * 100
  const targetPct = targetDistance / plan.entry * 100
  const issues: PlanIssue[] = []
  if (stopDistance <= 0) issues.push('STOP_SIDE')
  if (targetDistance <= 0) issues.push('TARGET_SIDE')
  if (issues.length === 0 && (stopPct < MIN_DISTANCE_PCT || targetPct < MIN_DISTANCE_PCT)) issues.push('TOO_CLOSE')
  if (issues.length) return {valid: false, issues, stopPct, targetPct, rewardRisk: null, quantity: null, loss: null, gain: null}
  const quantity = plan.riskUsdt / stopDistance
  return {valid: true, issues, stopPct, targetPct, rewardRisk: targetDistance / stopDistance, quantity, loss: plan.riskUsdt, gain: quantity * targetDistance}
}

/** Yön değişince stop ve hedef girişin öbür tarafına aynalanır. */
export function flipSide(plan: Plan): Plan {
  const side: PlanSide = plan.side === 'LONG' ? 'SHORT' : 'LONG'
  return {...plan, side, stop: 2 * plan.entry - plan.stop, target: 2 * plan.entry - plan.target}
}

export function planQuestion(symbol: string, plan: Plan, m: PlanMetrics, lang: 'tr' | 'en' = 'tr'): string {
  const r = m.rewardRisk === null ? '—' : m.rewardRisk.toFixed(2)
  return lang === 'en'
    ? `${symbol}: I am planning a ${plan.side} with entry ${plan.entry}, stop ${plan.stop}, target ${plan.target} (risk/reward 1:${r}). Is this plan sensible? What could make it fail?`
    : `${symbol}: ${plan.side} planı düşünüyorum. Giriş ${plan.entry}, stop ${plan.stop}, hedef ${plan.target} (risk/ödül 1:${r}). Bu plan mantıklı mı, neyi yanlış gidebilir?`
}
