// Grafik göstergeleri: yalnız hesap, ekran yok. Yeterli mum yoksa o nokta null döner.
export type Series = Array<number | null>

export function ema(values: number[], length: number): Series {
  const out: Series = values.map(() => null)
  if (length < 1 || values.length < length) return out
  let last = values.slice(0, length).reduce((sum, value) => sum + value, 0) / length
  out[length - 1] = last
  const k = 2 / (length + 1)
  for (let at = length; at < values.length; at += 1) { last = values[at] * k + last * (1 - k); out[at] = last }
  return out
}

export function bollinger(values: number[], length = 20, width = 2): {upper: Series; middle: Series; lower: Series} {
  const upper: Series = [], middle: Series = [], lower: Series = []
  values.forEach((_, at) => {
    if (at < length - 1) { upper.push(null); middle.push(null); lower.push(null); return }
    const part = values.slice(at - length + 1, at + 1)
    const mean = part.reduce((sum, value) => sum + value, 0) / length
    const spread = Math.sqrt(part.reduce((sum, value) => sum + (value - mean) ** 2, 0) / length) * width
    upper.push(mean + spread); middle.push(mean); lower.push(mean - spread)
  })
  return {upper, middle, lower}
}

/** Wilder yöntemi. */
export function rsi(values: number[], length = 14): Series {
  const out: Series = values.map(() => null)
  if (values.length <= length) return out
  let gain = 0, loss = 0
  for (let at = 1; at < values.length; at += 1) {
    const move = values[at] - values[at - 1], up = Math.max(move, 0), down = Math.max(-move, 0)
    if (at <= length) { gain += up / length; loss += down / length }
    else { gain = (gain * (length - 1) + up) / length; loss = (loss * (length - 1) + down) / length }
    if (at >= length) out[at] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss)
  }
  return out
}

export function macd(values: number[], fast = 12, slow = 26, smooth = 9): {line: Series; signal: Series; histogram: Series} {
  const quick = ema(values, fast), long = ema(values, slow)
  const line: Series = values.map((_, at) => quick[at] === null || long[at] === null ? null : (quick[at] as number) - (long[at] as number))
  const start = line.findIndex(value => value !== null)
  const signal: Series = values.map(() => null)
  if (start >= 0) ema(line.slice(start) as number[], smooth).forEach((value, at) => { signal[start + at] = value })
  const histogram: Series = line.map((value, at) => value === null || signal[at] === null ? null : value - (signal[at] as number))
  return {line, signal, histogram}
}
