// Analiz stüdyosu göstergeleri: saf hesap (React yok), grafikteki mumlarla aynı uzunlukta diziler döner.
// Isınma süresindeki değerler null'dır (çizilmez). Hesaplar TradingView/Wilder tanımlarıyla uyumludur.
export type IndicatorCandle = {time: number; open: number; high: number; low: number; close: number; volume: number}
export type Series = Array<number | null>

export function sma(values: readonly number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  if (!Number.isInteger(period) || period < 1) return out
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

// İlk değer = ilk `period` mumun ortalaması (TradingView ile aynı tohumlama), sonra üstel ağırlık.
export function ema(values: readonly number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  if (!Number.isInteger(period) || period < 1 || values.length < period) return out
  const k = 2 / (period + 1)
  let prev = 0
  for (let i = 0; i < period; i++) prev += values[i]
  prev /= period
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

/** Wilder ATR (ortalama gerçek aralık). Isınma değerleri null. */
export function atr(candles: readonly IndicatorCandle[], period = 14): Series {
  const out: Series = new Array(candles.length).fill(null)
  if (candles.length <= period) return out
  const tr = candles.map((c, i) => i === 0 ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close)))
  let prev = tr.slice(1, period + 1).reduce((sum, v) => sum + v, 0) / period
  out[period] = prev
  for (let i = period + 1; i < candles.length; i++) { prev = (prev * (period - 1) + tr[i]) / period; out[i] = prev }
  return out
}

export type BollingerBands = {mid: Series; upper: Series; lower: Series}
export function bollinger(values: readonly number[], period = 20, mult = 2): BollingerBands {
  const mid = sma(values, period)
  const upper: Series = new Array(values.length).fill(null)
  const lower: Series = new Array(values.length).fill(null)
  for (let i = period - 1; i < values.length; i++) {
    const m = mid[i]
    if (m === null) continue
    let variance = 0
    for (let j = i - period + 1; j <= i; j++) variance += (values[j] - m) ** 2
    const deviation = Math.sqrt(variance / period)
    upper[i] = m + mult * deviation
    lower[i] = m - mult * deviation
  }
  return {mid, upper, lower}
}

const toMs = (time: number) => time < 1e12 ? time * 1000 : time

// Günlük (UTC 00:00) sıfırlanan VWAP: tipik fiyat (H+L+C)/3 × hacim.
export function vwap(candles: readonly IndicatorCandle[]): Series {
  const out: Series = new Array(candles.length).fill(null)
  let day = -1, volume = 0, value = 0
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]
    const d = Math.floor(toMs(candle.time) / 86_400_000)
    if (d !== day) { day = d; volume = 0; value = 0 }
    const typical = (candle.high + candle.low + candle.close) / 3
    volume += candle.volume
    value += typical * candle.volume
    out[i] = volume > 0 ? value / volume : typical
  }
  return out
}

// Wilder RSI.
export function rsi(values: readonly number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null)
  if (values.length <= period || period < 1) return out
  let gain = 0, loss = 0
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1]
    if (change >= 0) gain += change; else loss -= change
  }
  gain /= period; loss /= period
  const at = (g: number, l: number) => l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l)
  out[period] = at(gain, loss)
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1]
    gain = (gain * (period - 1) + Math.max(change, 0)) / period
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period
    out[i] = at(gain, loss)
  }
  return out
}

export type Macd = {macd: Series; signal: Series; histogram: Series}
export function macd(values: readonly number[], fast = 12, slow = 26, signalPeriod = 9): Macd {
  const fastLine = ema(values, fast), slowLine = ema(values, slow)
  const line: Series = values.map((_, i) => fastLine[i] !== null && slowLine[i] !== null ? (fastLine[i] as number) - (slowLine[i] as number) : null)
  const first = line.findIndex(value => value !== null)
  const signal: Series = new Array(values.length).fill(null)
  if (first >= 0) {
    const compact = ema(line.slice(first) as number[], signalPeriod)
    for (let i = 0; i < compact.length; i++) signal[first + i] = compact[i]
  }
  const histogram: Series = line.map((value, i) => value !== null && signal[i] !== null ? value - (signal[i] as number) : null)
  return {macd: line, signal, histogram}
}

export type Stochastic = {k: Series; d: Series}
/** Yavaş Stokastik (14, 3, 3): ham %K → 3'lük ortalama = %K, onun 3'lük ortalaması = %D. */
export function stochastic(candles: readonly IndicatorCandle[], period = 14, smooth = 3, signalPeriod = 3): Stochastic {
  const n = candles.length
  const k: Series = new Array(n).fill(null), d: Series = new Array(n).fill(null)
  if (n < period) return {k, d}
  const raw: number[] = []
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity, lo = Infinity
    for (let j = i - period + 1; j <= i; j++) { hi = Math.max(hi, candles[j].high); lo = Math.min(lo, candles[j].low) }
    raw.push(hi === lo ? 50 : (candles[i].close - lo) / (hi - lo) * 100)
  }
  const slowK = sma(raw, smooth)
  const firstK = slowK.findIndex(value => value !== null)
  if (firstK < 0) return {k, d}
  const slowD = sma(slowK.slice(firstK) as number[], signalPeriod)
  for (let i = 0; i < slowK.length; i++) k[period - 1 + i] = slowK[i]
  for (let i = 0; i < slowD.length; i++) d[period - 1 + firstK + i] = slowD[i]
  return {k, d}
}

export type SupertrendResult = {line: Series; up: Array<boolean | null>}
/** Supertrend (10, 3): ATR bandı; fiyat bandı aşınca yön değişir. `up` true ise çizgi fiyatın altında (yükseliş). */
export function supertrend(candles: readonly IndicatorCandle[], period = 10, mult = 3): SupertrendResult {
  const n = candles.length
  const line: Series = new Array(n).fill(null), up: Array<boolean | null> = new Array(n).fill(null)
  const range = atr(candles, period)
  let upper = 0, lower = 0, trendUp = true, started = false
  for (let i = 0; i < n; i++) {
    const a = range[i]
    if (a === null) continue
    const mid = (candles[i].high + candles[i].low) / 2
    const basicUpper = mid + mult * a, basicLower = mid - mult * a
    if (!started) { upper = basicUpper; lower = basicLower; trendUp = candles[i].close >= mid; started = true }
    else {
      const prevClose = candles[i - 1].close
      upper = basicUpper < upper || prevClose > upper ? basicUpper : upper
      lower = basicLower > lower || prevClose < lower ? basicLower : lower
      if (trendUp && candles[i].close < lower) trendUp = false
      else if (!trendUp && candles[i].close > upper) trendUp = true
    }
    line[i] = trendUp ? lower : upper
    up[i] = trendUp
  }
  return {line, up}
}

/** On-Balance Volume: yükselen mumda hacmi ekler, düşende çıkarır. */
export function obv(candles: readonly IndicatorCandle[]): Series {
  const out: Series = new Array(candles.length).fill(null)
  let total = 0
  for (let i = 0; i < candles.length; i++) {
    if (i > 0) total += candles[i].close > candles[i - 1].close ? candles[i].volume : candles[i].close < candles[i - 1].close ? -candles[i].volume : 0
    out[i] = total
  }
  return out
}

export type IndicatorId = 'ema9' | 'ema20' | 'ema50' | 'ema200' | 'bollinger' | 'vwap' | 'supertrend' | 'rsi' | 'macd' | 'stoch' | 'atr' | 'obv'
export type IndicatorInfo = {id: IndicatorId; label: string; pane: 'price' | 'sub'; hint: string}
export const INDICATORS: readonly IndicatorInfo[] = [
  {id: 'ema9', label: 'EMA 9', pane: 'price', hint: 'Çok kısa vadeli üstel ortalama; hızlı tepki verir'},
  {id: 'ema20', label: 'EMA 20', pane: 'price', hint: 'Kısa vadeli üstel ortalama'},
  {id: 'ema50', label: 'EMA 50', pane: 'price', hint: 'Orta vadeli üstel ortalama'},
  {id: 'ema200', label: 'EMA 200', pane: 'price', hint: 'Uzun vadeli trend çizgisi'},
  {id: 'bollinger', label: 'Bollinger (20, 2)', pane: 'price', hint: 'Oynaklık bandı'},
  {id: 'vwap', label: 'VWAP (günlük)', pane: 'price', hint: 'Hacim ağırlıklı ortalama fiyat; her gün 00:00 UTC sıfırlanır'},
  {id: 'supertrend', label: 'Supertrend (10, 3)', pane: 'price', hint: 'Trend takipçisi: yeşil çizgi yükseliş, kırmızı düşüş; renk değişince yön değişmiş olabilir'},
  {id: 'rsi', label: 'RSI (14)', pane: 'sub', hint: 'Momentum; 70 üstü aşırı alım, 30 altı aşırı satım'},
  {id: 'macd', label: 'MACD (12, 26, 9)', pane: 'sub', hint: 'Trend ve momentum kesişimi'},
  {id: 'stoch', label: 'Stokastik (14, 3, 3)', pane: 'sub', hint: 'Fiyatın son aralıktaki yeri; 80 üstü aşırı alım, 20 altı aşırı satım'},
  {id: 'atr', label: 'ATR (14)', pane: 'sub', hint: 'Ortalama mum boyu; oynaklığı ölçer, stop mesafesi seçmeye yarar'},
  {id: 'obv', label: 'OBV (hacim akışı)', pane: 'sub', hint: 'Hacmin yükselişte mi düşüşte mi biriktiğini gösterir'},
]
const IDS = new Set<string>(INDICATORS.map(item => item.id))
export const MAX_ACTIVE_INDICATORS = 10
export const MAX_SUB_PANES = 3 // ekran daralmasın: aynı anda en fazla 3 alt panel
export const isIndicatorId = (value: unknown): value is IndicatorId => typeof value === 'string' && IDS.has(value)
export function sanitizeIndicators(value: unknown): IndicatorId[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<IndicatorId>()
  for (const item of value) if (isIndicatorId(item)) seen.add(item)
  return INDICATORS.filter(item => seen.has(item.id)).map(item => item.id)
}

export type IndicatorSet = {
  ema9?: Series; ema20?: Series; ema50?: Series; ema200?: Series
  bollinger?: BollingerBands; vwap?: Series; supertrend?: SupertrendResult
  rsi?: Series; macd?: Macd; stoch?: Stochastic; atr?: Series; obv?: Series
}
// Yalnız açık olanlar hesaplanır; tam mum geçmişi üzerinden (ısınma için) hesaplanıp görünür pencereye kesilir.
export function computeIndicators(candles: readonly IndicatorCandle[], enabled: readonly IndicatorId[]): IndicatorSet {
  const on = new Set(enabled)
  const closes = candles.map(candle => candle.close)
  const out: IndicatorSet = {}
  if (on.has('ema9')) out.ema9 = ema(closes, 9)
  if (on.has('ema20')) out.ema20 = ema(closes, 20)
  if (on.has('ema50')) out.ema50 = ema(closes, 50)
  if (on.has('ema200')) out.ema200 = ema(closes, 200)
  if (on.has('bollinger')) out.bollinger = bollinger(closes, 20, 2)
  if (on.has('vwap')) out.vwap = vwap(candles)
  if (on.has('rsi')) out.rsi = rsi(closes, 14)
  if (on.has('macd')) out.macd = macd(closes, 12, 26, 9)
  if (on.has('supertrend')) out.supertrend = supertrend(candles, 10, 3)
  if (on.has('stoch')) out.stoch = stochastic(candles, 14, 3, 3)
  if (on.has('atr')) out.atr = atr(candles, 14)
  if (on.has('obv')) out.obv = obv(candles)
  return out
}

// Eksen aralığını görünür pencerede gösterge çizgilerini de kapsayacak şekilde genişletmek için en düşük/en yüksek.
export function overlayExtent(set: IndicatorSet, from: number, to: number): {low: number; high: number} | null {
  let low = Infinity, high = -Infinity
  const scan = (series: Series | undefined) => {
    if (!series) return
    for (let i = Math.max(0, from); i < Math.min(series.length, to); i++) {
      const value = series[i]
      if (value !== null && Number.isFinite(value)) { if (value < low) low = value; if (value > high) high = value }
    }
  }
  scan(set.ema9); scan(set.ema20); scan(set.ema50); scan(set.ema200); scan(set.vwap); scan(set.supertrend?.line)
  scan(set.bollinger?.upper); scan(set.bollinger?.lower)
  return Number.isFinite(low) && Number.isFinite(high) ? {low, high} : null
}
