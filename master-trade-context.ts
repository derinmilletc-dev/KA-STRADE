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
  frames: {m15: DecisionDirection | null; h1: DecisionDirection | null; h4: DecisionDirection | null}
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
  const unavailable: ContextRead = {state: 'UNAVAILABLE', bigTrend: null, shortTerm: m15, title: copy.na[0], text: copy.na[1], agree: null, total: 3, frames: {m15, h1, h4}}
  if (h1 === null || h4 === null || m15 === null) return unavailable
  const bigTrend: DecisionDirection | 'MIXED' = h1 === h4 && h1 !== 'NEUTRAL' ? h1 : 'MIXED'
  const votes = [m15, h1, h4].filter(item => item !== 'NEUTRAL')
  const longs = votes.filter(item => item === 'LONG').length
  const agree = Math.max(longs, votes.length - longs)
  const make = (state: ContextState, pair: readonly [string, string]): ContextRead => ({state, bigTrend, shortTerm: m15, title: pair[0], text: pair[1], agree, total: 3, frames: {m15, h1, h4}})
  if (bigTrend === 'MIXED') return make('MIXED', copy.mixed)
  if (bigTrend === 'LONG') return m15 === 'LONG' ? make('WITH_TREND', copy.upWith) : m15 === 'SHORT' ? make('PULLBACK', copy.upPull) : make('WAITING', copy.upWait)
  return m15 === 'SHORT' ? make('WITH_TREND', copy.downWith) : m15 === 'LONG' ? make('PULLBACK', copy.downPull) : make('WAITING', copy.downWait)
}

// ---- Titremeyi kesme: yeni durum, 15 dakikalık en az iki farklı dilimde görülmeden ekrana geçmez.
export type StableContext = {
  shown: ContextRead
  shownKey: string
  since: number            // ms: bu durumun ekranda ilk göründüğü an (bu oturumda)
  candidateKey: string | null
  candidateSlots: number
  lastSlot: number | null
  pending: boolean
}
export const SLOT_MS = 15 * 60 * 1000
export const slotOf = (nowMs: number) => Math.floor(nowMs / SLOT_MS)
const keyOf = (read: ContextRead) => read.state === 'UNAVAILABLE' ? 'NA' : `${read.state}|${read.bigTrend}`
const fresh = (read: ContextRead, now: number): StableContext => ({shown: read, shownKey: keyOf(read), since: now, candidateKey: null, candidateSlots: 0, lastSlot: null, pending: false})

export function stabilizeContext(prev: StableContext | null, read: ContextRead, nowMs: number): StableContext {
  const key = keyOf(read)
  if (!prev || key === 'NA' || prev.shownKey === 'NA') return key === prev?.shownKey && prev ? {...prev, shown: read} : fresh(read, nowMs)
  if (key === prev.shownKey) return {...prev, shown: read, candidateKey: null, candidateSlots: 0, lastSlot: null, pending: false}
  const slot = slotOf(nowMs)
  const same = prev.candidateKey === key
  const slots = same ? prev.candidateSlots + (prev.lastSlot !== null && slot !== prev.lastSlot ? 1 : 0) : 1
  if (slots >= 2) return fresh(read, nowMs)
  return {...prev, candidateKey: key, candidateSlots: slots, lastSlot: same ? prev.lastSlot : slot, pending: true}
}

export function durationLabel(sinceMs: number, nowMs: number, lang: Lang = 'tr'): string {
  const minutes = Math.floor(Math.max(0, nowMs - sinceMs) / 60000)
  if (minutes < 1) return ''
  const text = minutes < 60 ? `${minutes} ${lang === 'en' ? 'min' : 'dk'}` : `${Math.floor(minutes / 60)} ${lang === 'en' ? 'h' : 'sa'} ${minutes % 60} ${lang === 'en' ? 'min' : 'dk'}`
  return lang === 'en' ? `Unchanged for ${text}` : `${text}'dır aynı`
}

// Yakın seviye: yükseliş yönündeyse destek, düşüş yönündeyse direnç (analiz çıktısındaki son ~20 saatlik dip/tepe).
export function contextLevel(read: ContextRead, support: number | undefined, resistance: number | undefined, lang: Lang = 'tr') {
  if (read.state === 'UNAVAILABLE' || read.state === 'MIXED' || read.bigTrend === null || read.bigTrend === 'MIXED' || read.bigTrend === 'NEUTRAL') return null
  const wantsSupport = read.bigTrend === 'LONG'
  const value = wantsSupport ? support : resistance
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return {value, label: wantsSupport ? (lang === 'en' ? 'Nearby support' : 'Yakın destek') : (lang === 'en' ? 'Nearby resistance' : 'Yakın direnç')}
}

const arrow = (value: DecisionDirection | 'MIXED' | null) => value === 'LONG' ? 'yukarı' : value === 'SHORT' ? 'aşağı' : value === 'MIXED' ? 'karışık' : 'belirsiz'
const arrowEn = (value: DecisionDirection | 'MIXED' | null) => value === 'LONG' ? 'up' : value === 'SHORT' ? 'down' : value === 'MIXED' ? 'mixed' : 'unclear'
// Kais AI'ya hazır soru. Yatırım tavsiyesi istemez; durumu sade anlatmasını ister.
export function kaisContextQuestion(symbol: string, read: ContextRead, lang: Lang = 'tr'): string {
  const word = lang === 'en' ? arrowEn : arrow
  return lang === 'en'
    ? `${symbol}: big trend (1h+4h) is ${word(read.bigTrend)}, short term (15m) is ${word(read.shortTerm)}. Status: ${read.title}. Explain this simply and what I should watch.`
    : `${symbol}: büyük trend (1s+4s) ${word(read.bigTrend)}, kısa vade (15 dk) ${word(read.shortTerm)}. Durum: ${read.title}. Bunu sade anlat, neye dikkat etmeliyim?`
}
