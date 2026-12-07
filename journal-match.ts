// İşlem günlüğü ↔ borsa geçmişi eşleştirmesi. Yalnız GÖSTERİM. Eşleşme yoksa sonuç uydurulmaz ("bekliyor / bulunamadı").
import type {JournalEntry} from './studio-quick-trade'

export type HistoryTrade = {id: string; symbol: string; side: string; openTime: string; closeTime: string; realizedPnl: number; closeReason: string | null}
export const MATCH_WINDOW_MS = 15 * 60 * 1000

const time = (value: string) => { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null }

/** Aynı sembol ve yön, açılış zamanı günlük kaydından en çok 15 dakika uzakta olan, en yakın işlem. */
export function matchOutcome(entry: JournalEntry, history: readonly HistoryTrade[]): HistoryTrade | null {
  let best: HistoryTrade | null = null
  let bestGap = Infinity
  for (const trade of history) {
    if (trade.symbol !== entry.symbol || String(trade.side).toUpperCase() !== entry.side) continue
    const opened = time(trade.openTime)
    if (opened === null) continue
    const gap = Math.abs(opened - entry.ts)
    if (gap <= MATCH_WINDOW_MS && gap < bestGap) { best = trade; bestGap = gap }
  }
  return best
}

export type Outcome = {state: 'WIN' | 'LOSS' | 'FLAT' | 'PENDING'; pnl: number | null}
export const outcomeOf = (trade: HistoryTrade | null): Outcome =>
  trade === null ? {state: 'PENDING', pnl: null} : {state: trade.realizedPnl > 0 ? 'WIN' : trade.realizedPnl < 0 ? 'LOSS' : 'FLAT', pnl: trade.realizedPnl}

export type JournalStats = {total: number; matched: number; wins: number; losses: number; followed: {count: number; pnl: number} | null; against: {count: number; pnl: number} | null}

/** Analize uyan ve uymayan kayıtların gerçekleşen toplam sonucu yan yana (örnek sayısı küçükse yorum yapılmaz). */
export function journalStats(entries: readonly JournalEntry[], history: readonly HistoryTrade[]): JournalStats {
  let matched = 0, wins = 0, losses = 0
  const follow = {count: 0, pnl: 0}, against = {count: 0, pnl: 0}
  for (const entry of entries) {
    const trade = matchOutcome(entry, history)
    if (!trade) continue
    matched++
    if (trade.realizedPnl > 0) wins++
    else if (trade.realizedPnl < 0) losses++
    const bucket = entry.followedAnalysis === true ? follow : entry.followedAnalysis === false ? against : null
    if (bucket) { bucket.count++; bucket.pnl += trade.realizedPnl }
  }
  return {total: entries.length, matched, wins, losses, followed: follow.count ? follow : null, against: against.count ? against : null}
}
