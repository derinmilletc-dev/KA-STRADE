// Bakiye kartındaki kâr özeti: yalnız gerçekten kapanmış işlemlerden hesaplanır (Performans sayfasıyla aynı kayıtlar).
export type ClosedRow = {created_at?: string; realized_pnl?: unknown; verified_realized?: boolean}

const DAY = 86_400_000

export function profitTrend(rows: ClosedRow[] | undefined, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Array<number>(7).fill(0)
  let count = 0
  for (const row of rows ?? []) {
    const at = Date.parse(row.created_at ?? '')
    if (!Number.isFinite(at) || typeof row.realized_pnl !== 'number' || !Number.isFinite(row.realized_pnl)) continue
    const day = at >= start ? 6 : 6 - Math.ceil((start - at) / DAY)
    if (day < 0) continue
    days[day] += row.realized_pnl
    count += 1
  }
  if (!count) return null
  let total = 0
  const line = [0, ...days.map(value => (total += value))]
  return {today: days[6], total, line}
}

export default function BalanceTrend({line, total, label}: {line: number[]; total: string; label: string}) {
  const low = Math.min(...line), span = Math.max(...line) - low
  const points = line.map((value, i) => `${2 + i * (116 / (line.length - 1))},${span ? 34 - (value - low) / span * 30 : 19}`).join(' ')
  const tone = line[line.length - 1] < 0 ? 'down' : 'up'
  return <div className={`khTrend ${tone}`}>
    <svg viewBox="0 0 120 38" preserveAspectRatio="none" aria-hidden="true"><polyline points={points}/></svg>
    <small>{label} <b>{total}</b></small>
  </div>
}
