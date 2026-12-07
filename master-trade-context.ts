import type {DecisionDirection, MtfRow} from './masterTradeDecision'

// Sadece GÖSTERİM: büyük trend (1s + 4s) ile kısa vadeyi (15m) ayrı okur.
// Giriş kararına, puana, stop/hedefe ya da emir akışına hiçbir etkisi yoktur.
// Neden: eski güven puanı bütün göstergeleri tek grafikten hesaplar; 15 dakikalık küçük bir düşüş bile SHORT gibi görünür.
// Üç yıllık testte bu puanın ileri getiriyi tahmin etmediği görüldü; bu yüzden burada tahmin değil, durum anlatılır.
export type ContextState = 'WITH_TREND' | 'PULLBACK' | 'WAITING' | 'MIXED' | 'UNAVAILABLE'
export type ContextRead = {
  state: ContextState
  bigTrend: DecisionDirection | 'MIXED' | null
  shortTerm: DecisionDirection | null
  title: string
  text: string
  agree: number | null
  total: number
}
type Lang = 'tr' | 'en'

const direction = (rows: MtfRow[], timeframe: string): DecisionDirection | null => {
  const row = rows.find(item => item.timeframe === timeframe)
  return row && row.available ? row.direction : null
}

const COPY = {
  tr: {
    na: ['Veri yok', '1 saatlik, 4 saatlik ve 15 dakikalık okuma birlikte gelince gösterilir.'],
    mixed: ['Karışık', '1 saatlik ve 4 saatlik yön aynı değil; kısa vadeli yön tek başına güvenilir bir işaret değildir.'],
    upWith: ['Yükseliş yönünde', 'Büyük trend yukarı, kısa vade de yukarı.'],
    upPull: ['Yükselişte geri çekilme', 'Büyük trend yukarı. Kısa vadedeki düşüş geri çekilme olabilir; tek başına SHORT işareti değildir.'],
    upWait: ['Yükselişte bekleme', 'Büyük trend yukarı, kısa vade net değil.'],
    downWith: ['Düşüş yönünde', 'Büyük trend aşağı, kısa vade de aşağı.'],
    downPull: ['Düşüşte tepki yükselişi', 'Büyük trend aşağı. Kısa vadedeki yükseliş tepki olabilir; tek başına LONG işareti değildir.'],
    downWait: ['Düşüşte bekleme', 'Büyük trend aşağı, kısa vade net değil.'],
  },
  en: {
    na: ['No data', 'Shown once the 1h, 4h and 15m readings are available.'],
    mixed: ['Mixed', '1h and 4h disagree; the short-term direction alone is not a reliable sign.'],
    upWith: ['With the uptrend', 'Big trend is up and the short term is up too.'],
    upPull: ['Pullback in an uptrend', 'Big trend is up. The short-term drop may be a pullback; it is not a SHORT signal on its own.'],
    upWait: ['Waiting in an uptrend', 'Big trend is up, short term is unclear.'],
    downWith: ['With the downtrend', 'Big trend is down and the short term is down too.'],
    downPull: ['Bounce in a downtrend', 'Big trend is down. The short-term rise may be a bounce; it is not a LONG signal on its own.'],
    downWait: ['Waiting in a downtrend', 'Big trend is down, short term is unclear.'],
  },
} as const

export function buildContextRead(rows: MtfRow[], lang: Lang = 'tr'): ContextRead {
  const copy = COPY[lang]
  const h1 = direction(rows, '1h')
  const h4 = direction(rows, '4h')
  const m15 = direction(rows, '15m')
  const unavailable: ContextRead = {state: 'UNAVAILABLE', bigTrend: null, shortTerm: m15, title: copy.na[0], text: copy.na[1], agree: null, total: 3}
  if (h1 === null || h4 === null || m15 === null) return unavailable
  const bigTrend: DecisionDirection | 'MIXED' = h1 === h4 && h1 !== 'NEUTRAL' ? h1 : 'MIXED'
  const votes = [m15, h1, h4].filter(item => item !== 'NEUTRAL')
  const longs = votes.filter(item => item === 'LONG').length
  const agree = Math.max(longs, votes.length - longs)
  const make = (state: ContextState, pair: readonly [string, string]): ContextRead => ({state, bigTrend, shortTerm: m15, title: pair[0], text: pair[1], agree, total: 3})
  if (bigTrend === 'MIXED') return make('MIXED', copy.mixed)
  if (bigTrend === 'LONG') return m15 === 'LONG' ? make('WITH_TREND', copy.upWith) : m15 === 'SHORT' ? make('PULLBACK', copy.upPull) : make('WAITING', copy.upWait)
  return m15 === 'SHORT' ? make('WITH_TREND', copy.downWith) : m15 === 'LONG' ? make('PULLBACK', copy.downPull) : make('WAITING', copy.downWait)
}
