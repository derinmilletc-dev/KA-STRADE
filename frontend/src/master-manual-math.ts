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

export type Draft = {stop: number | null; targets: [number, number, number]}

export function buildDraft(entry: number, side: Side, stopPct: number, targetPct: readonly [number, number, number]): Draft | null {
  if (!(entry > 0) || !Number.isFinite(entry)) return null
  return {
    stop: stopPct > 0 ? levelFrom(entry, side, stopPct, 'stop') : null,
    targets: [levelFrom(entry, side, targetPct[0], 'target'), levelFrom(entry, side, targetPct[1], 'target'), levelFrom(entry, side, targetPct[2], 'target')],
  }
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

export type OpenPosition = {symbol: string; side: Side; entry: number; mark: number; pnl: number; leverage: number | null; planKey: string}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : NaN }

/** Sunucu pozisyon satırını ekranın okuyabildiği biçime çevirir; okunamayan satır atılır (uydurma değer yok). */
export function readPositions(rows: ReadonlyArray<Record<string, unknown>>): OpenPosition[] {
  const result: OpenPosition[] = []
  for (const row of rows) {
    const symbol = String(row.symbol ?? '').toUpperCase()
    const side = String(row.direction ?? '').toUpperCase()
    if (!symbol || (side !== 'LONG' && side !== 'SHORT')) continue
    const leverage = num(row.leverage)
    result.push({symbol, side, entry: num(row.entry_price), mark: num(row.mark_price), pnl: num(row.unrealized_pnl), leverage: Number.isFinite(leverage) ? leverage : null, planKey: `${symbol}|${side}`})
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

export const formatUsd = (value: number, digits = 2) => Number.isFinite(value) ? value.toLocaleString('tr-TR', {minimumFractionDigits: digits, maximumFractionDigits: digits}) : '—'
export const formatPx = (value: number) => Number.isFinite(value) ? value.toLocaleString('tr-TR', {maximumFractionDigits: value < 1 ? 6 : value < 100 ? 4 : 2}) : '—'
