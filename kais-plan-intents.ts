// Kais ajanı — aşama 3, adım 1: çok adımlı sesli/yazılı komutu bir PLANA çevirir.
// Bu dosya yalnızca metni çözer: veri okumaz, ağa istek atmaz, emir vermez, hiçbir adımı çalıştırmaz.
// Plan her zaman "ekranda onay ister" ve "çalıştırmaz" olarak işaretlenir; sesle onay yoktur.
import {accountOf, foldCommand} from './kais-text.ts'

export type PlanStepKind = 'analysis' | 'scan' | 'prepare' | 'target_profit' | 'follow'
export type PlanAccount = 'demo' | 'live' | ''

export type PlanStep = {kind: PlanStepKind; params: Record<string, number | string>}

export type CommandPlan = {
  steps: PlanStep[]
  account: PlanAccount
  /** Net kâr hedefini fiyata çevirmek için gereken büyüklük bilgisi; söylenmediyse null (varsayılan uydurulmaz). */
  marginUsdt: number | null
  leverage: number | null
  /** Kais'in eksik bilgi olarak sorması gerekenler (kod). Eksik varken plan çalıştırılamaz. */
  missing: Array<'account' | 'count' | 'confidence' | 'target_profit' | 'margin' | 'leverage'>
  /** Anlaşılamayan ya da geçersiz değerler (ör. %250, 0 dolar); varsayılan uydurulmaz. */
  invalid: string[]
  /** Sabit güvenlik işaretleri: bu aşama hiçbir şeyi çalıştırmaz ve her emir ekranda onay ister. */
  executes: false
  requiresScreenConfirmation: true
}

const WORD_NUMBERS: Record<string, number> = {bir: 1, iki: 2, uc: 3, dort: 4, bes: 5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10}
export const MAX_PLAN_TRADES = 5
export const MAX_TARGET_PROFIT_USDT = 1000

function confidence(text: string): {value: number | null; invalid: boolean} {
  const hit = text.match(/%\s?(\d{1,3}(?:\.\d+)?)|yuzde\s?(\d{1,3}(?:\.\d+)?)|(\d{1,3}(?:\.\d+)?)\s?(?:%|yuzde|percent\b|pct\b)/)
    ?? text.match(/\bconfidence\s+(?:score\s+)?(?:of\s+)?(?:above|over|at least|minimum|min)\s+()()(\d{1,3}(?:\.\d+)?)(?!\d)/)
  if (!hit) return {value: null, invalid: false}
  const value = Number(hit[1] || hit[2] || hit[3])
  return value >= 50 && value <= 100 ? {value, invalid: false} : {value: null, invalid: true}
}

function count(text: string): {value: number | null; invalid: boolean} {
  const hit = text.match(/\b(\d+|bir|iki|uc|dort|bes)\s+(?:adet\s+)?(?:islem|firsat|coin|sinyal|pozisyon)/)
    // İngilizce: "three trades", "3 demo setups", "top 2 live opportunities". Sayı ile ad arasında yalnız bilinen sıfatlar olabilir.
    ?? text.match(/(?<![\d.])\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:demo|live|real|new|best|top|strong|good|long|short|high[\s-]confidence)\s+){0,3}(?:trades?|opportunit(?:y|ies)|setups?|signals?|coins?|positions?)\b/)
  if (!hit) return {value: null, invalid: false}
  const value = /^\d+$/.test(hit[1]) ? Number(hit[1]) : WORD_NUMBERS[hit[1]]
  return Number.isInteger(value) && value >= 1 && value <= MAX_PLAN_TRADES ? {value, invalid: false} : {value: null, invalid: true}
}

export const MIN_PLAN_MARGIN_USDT = 5
export const MAX_PLAN_MARGIN_USDT = 100
export const MAX_PLAN_LEVERAGE = 125

function margin(text: string): {value: number | null; invalid: boolean} {
  // Üç söyleniş biçimi: "20 dolar marjin", "30 teminat", "marjin 25". Biçimler farklı sayı veriyorsa belirsizdir: tahmin edilmez, geçersiz sayılır.
  const found = [
    text.match(/(\d+(?:\.\d+)?)\s*(?:dolar|usdt|\$)\s*(?:marjin|teminat)/)?.[1],
    text.match(/(\d+(?:\.\d+)?)\s*(?:marjin|teminat)/)?.[1],
    text.match(/\b(?:marjin|teminat)\w*\s*(\d+(?:\.\d+)?)(?!\d|\s*(?:x\b|kat\b))/)?.[1],
    text.match(/(\d+(?:\.\d+)?)\s*(?:(?:dolar|usdt)\s*)?(?:of\s+|as\s+)?(?:margin|collateral)\b(?!\s*(?:of\s+|at\s+|is\s+)?\d)/)?.[1],
    text.match(/\b(?:margin|collateral)\s*(?:of\s+|at\s+|is\s+|=\s*|:\s*)?(\d+(?:\.\d+)?)(?!\d|\.\d|\s*(?:x\b|times\b|%))/)?.[1],
  ].filter((entry): entry is string => entry !== undefined).map(Number)
  const distinct = [...new Set(found)]
  if (distinct.length === 0) return {value: null, invalid: false}
  const value = distinct[0]
  return distinct.length === 1 && value >= MIN_PLAN_MARGIN_USDT && value <= MAX_PLAN_MARGIN_USDT ? {value, invalid: false} : {value: null, invalid: true}
}

function leverage(text: string): {value: number | null; invalid: boolean} {
  // "kaldıraç 5" (sayı sözcükten sonra) önce denenir: "marjin 25 kaldıraç 5" cümlesinde 25 marjindir, kaldıraç değil.
  const hit = text.match(/\bkaldirac\s*(\d{1,3})\b/) ?? text.match(/\bleverage\s*(?:of\s+|at\s+|is\s+|to\s+|=\s*|:\s*)?(\d{1,3})\b/)
    ?? text.match(/(\d{1,3})\s*(?:x\b|kat\b|kaldirac|times\s+leverage\b|leverage\b)/)
  if (!hit) return {value: null, invalid: false}
  const value = Number(hit[1])
  return Number.isInteger(value) && value >= 1 && value <= MAX_PLAN_LEVERAGE ? {value, invalid: false} : {value: null, invalid: true}
}

function targetProfit(text: string): {value: number | null; invalid: boolean; present: boolean} {
  // "take profit" bir TP fiyatıdır, net kâr hedefi değil.
  const profit = text.replace(/\btake[\s-]?profits?\b/g, ' ')
  const hit = profit.match(/\bkar\w*\s+(\d+(?:\.\d+)?)\s*(?:dolar|usdt|\$)/) ?? profit.match(/\b(\d+(?:\.\d+)?)\s*(?:dolar|usdt|\$)\s+(?:kar|hedef)/)
    ?? profit.match(/\bprofit(?:\s+target)?\s*(?:of\s+|to\s+|at\s+|is\s+|should be\s+|=\s*|:\s*)?(\d+(?:\.\d+)?)\s*(?:dolar|usdt)/)
    ?? profit.match(/\b(\d+(?:\.\d+)?)\s*(?:dolar|usdt)\s+(?:(?:of|as|in)\s+)?(?:net\s+)?profit\b/)
  const wanted = (/\bkar\w*\b/.test(profit) && /\b(olsun|ayarla|hedef\w*|koy|yap)\b/.test(profit))
    || /\b(?:set|target|aim|make|want)\b(?:\s+\w+){0,3}?\s+(?:net\s+)?profit\b|\bprofit target\b/.test(profit)
  if (!hit) return {value: null, invalid: false, present: wanted}
  const value = Number(hit[1])
  return value > 0 && value <= MAX_TARGET_PROFIT_USDT ? {value, invalid: false, present: true} : {value: null, invalid: true, present: true}
}

/** Zincirleme komut → plan. Tek adımlık ya da plan olmayan cümle için null (mevcut yerel komutlar çalışmaya devam eder). */
export function parseCommandPlan(message: string): CommandPlan | null {
  const text = foldCommand(message)
  if (!text.trim() || text.split(/\s+/).length > 60) return null
  // İngilizce bilgi soruları ("how do I find…") komut değildir; modele gider.
  if (/^\s*(?:(?:hey|hi)\s+)?(?:kais\W+)?(?:how|why|what|when|which|explain|does|do i|is|should)\b/.test(text)) return null
  const steps: PlanStep[] = []
  const invalid: string[] = []

  const analysis = /\banaliz\w*\s+(?:ekran\w*\s+)?(?:gir|ac|baslat|yap)\w*|\banaliz\w*\s+gir/.test(text)
    || /\b(?:open|enter|start|run|go to)\s+(?:the\s+)?analy(?:sis|st|ze|zer)\b/.test(text)
  const conf = confidence(text)
  const cnt = count(text)
  const wantsScan = (/\b(bul|sec|tara|listele|getir)\w*/.test(text) || /\b(?:find|scan|search|pick|select|list|get|fetch|show|look for)\b/.test(text)) && (conf.value !== null || cnt.value !== null || conf.invalid || cnt.invalid)
  // "setups" (fırsat adı) hazırlama isteği sayılmaz; yalnız "set up them/it" gibi eylem biçimi sayılır.
  const wantsPrepare = /\b(hazirla\w*|hazir et\w*|taslak\w*)\b/.test(text)
    || /\b(?:prepare|drafts?)\b|\bset\s?up\s+(?:them|it|the|those|these)\b|\bset\s+(?:them|it)\s+up\b|\bget\s+(?:them|it)\s+ready\b/.test(text)
  const target = targetProfit(text)
  const sizeMargin = margin(text)
  const sizeLeverage = leverage(text)
  const wantsFollow = /\b(takip et\w*|izle\w*|haber ver\w*|bildir\w*)\b/.test(text)
    || /\b(?:follow|track|watch|monitor|notify me|alert me|let me know|keep me posted)\b/.test(text)

  if (analysis) steps.push({kind: 'analysis', params: {}})
  if (wantsScan) {
    steps.push({kind: 'scan', params: {...(conf.value !== null ? {min_confidence: conf.value} : {}), ...(cnt.value !== null ? {count: cnt.value} : {})}})
    if (conf.invalid) invalid.push('confidence')
    if (cnt.invalid) invalid.push('count')
  }
  if (wantsPrepare) steps.push({kind: 'prepare', params: {}})
  if (target.present) {
    steps.push({kind: 'target_profit', params: target.value !== null ? {usdt: target.value} : {}})
    if (target.invalid) invalid.push('target_profit')
  }
  if (wantsFollow) steps.push({kind: 'follow', params: {}})
  if (sizeMargin.invalid) invalid.push('margin')
  if (sizeLeverage.invalid) invalid.push('leverage')

  // Plan olması için en az iki farklı adım gerekir; tek komutlar mevcut yerel çözümleyicilere kalır.
  if (steps.length < 2) return null

  const account: PlanAccount = accountOf(text)
  const missing: CommandPlan['missing'] = []
  const has = (kind: PlanStepKind) => steps.some(step => step.kind === kind)
  if (account === '' && (has('prepare') || has('scan'))) missing.push('account')
  if (has('prepare') && !has('scan')) missing.push('count')
  if (has('scan') && cnt.value === null && !cnt.invalid) missing.push('count')
  if (has('scan') && conf.value === null && !conf.invalid) missing.push('confidence')
  if (has('target_profit') && target.value === null && !target.invalid) missing.push('target_profit')
  // Net kâr hedefi fiyata çevrilecekse marjin ve kaldıraç şart: Kais bunları uydurmaz, sorar.
  if (has('target_profit') && target.value !== null && sizeMargin.value === null && !sizeMargin.invalid) missing.push('margin')
  if (has('target_profit') && target.value !== null && sizeLeverage.value === null && !sizeLeverage.invalid) missing.push('leverage')
  return {steps, account, marginUsdt: sizeMargin.value, leverage: sizeLeverage.value, missing, invalid, executes: false, requiresScreenConfirmation: true}
}

const STEP_TEXT = {
  tr: {
    analysis: () => 'analiz ekranına girerim',
    scan: (p: PlanStep['params']) => `${p.min_confidence ? `%${p.min_confidence} ve üstü ` : ''}${p.count ? `${p.count} ` : ''}fırsatı bulurum`,
    prepare: () => 'işlemleri taslak olarak hazırlarım',
    target_profit: (p: PlanStep['params']) => (p.usdt ? `net kâr hedefini ${p.usdt} dolara göre hesaplarım` : 'net kâr hedefini hesaplarım'),
    follow: () => 'açılan işlemi takip edip haber veririm',
  },
  en: {
    analysis: () => 'open the analysis screen',
    scan: (p: PlanStep['params']) => `find ${p.count ? `${p.count} ` : ''}setups${p.min_confidence ? ` at ${p.min_confidence}%+` : ''}`,
    prepare: () => 'prepare them as drafts',
    target_profit: (p: PlanStep['params']) => (p.usdt ? `size the target for ${p.usdt} USD net profit` : 'size the net profit target'),
    follow: () => 'follow the opened trade and tell you about it',
  },
} as const

const ASK = {
  tr: {account: 'Demo mu Canlı mı?', count: 'Kaç işlem hazırlayayım?', confidence: 'Hangi güven oranının üstü?', target_profit: 'Hedef kâr kaç dolar?', margin: 'Marjin kaç dolar?', leverage: 'Kaç kat kaldıraç?'},
  en: {account: 'Demo or Live?', count: 'How many trades?', confidence: 'What minimum confidence?', target_profit: 'How many dollars of profit?', margin: 'How many dollars of margin?', leverage: 'Which leverage?'},
} as const

const INVALID = {
  tr: {confidence: 'Güven oranı %50–%100 arasında olmalı.', count: `İşlem sayısı 1–${MAX_PLAN_TRADES} arasında olmalı.`, target_profit: `Hedef kâr 0'dan büyük, en fazla ${MAX_TARGET_PROFIT_USDT} dolar olmalı.`,
    margin: `Marjin ${MIN_PLAN_MARGIN_USDT}–${MAX_PLAN_MARGIN_USDT} dolar arasında olmalı.`, leverage: `Kaldıraç 1–${MAX_PLAN_LEVERAGE} arasında tam sayı olmalı.`},
  en: {confidence: 'Confidence must be 50–100%.', count: `Trade count must be 1–${MAX_PLAN_TRADES}.`, target_profit: `Target profit must be above 0 and at most ${MAX_TARGET_PROFIT_USDT} USD.`,
    margin: `Margin must be ${MIN_PLAN_MARGIN_USDT}–${MAX_PLAN_MARGIN_USDT} USD.`, leverage: `Leverage must be a whole number 1–${MAX_PLAN_LEVERAGE}.`},
} as const

/** Kullanıcıya söylenecek/gösterilecek plan metni. Hiçbir şey çalıştırılmadığını ve onayın ekranda olduğunu her zaman söyler. */
export function describePlan(plan: CommandPlan, language: 'tr' | 'en' = 'tr'): string {
  const steps = plan.steps.map((step, index) => `${index + 1}) ${(STEP_TEXT[language][step.kind] as (p: PlanStep['params']) => string)(step.params)}`).join('; ')
  const account = plan.account === 'live' ? (language === 'en' ? 'Live' : 'Canlı') : plan.account === 'demo' ? 'Demo' : ''
  const head = language === 'en' ? `My plan${account ? ` (${account})` : ''}: ${steps}.` : `Planım${account ? ` (${account})` : ''}: ${steps}.`
  const problems = plan.invalid.map(key => INVALID[language][key as keyof typeof INVALID['tr']]).filter(Boolean)
  const questions = plan.missing.map(key => ASK[language][key])
  const safety = language === 'en'
    ? 'I have not done anything yet. Every order needs your confirmation on the screen; voice cannot confirm.'
    : 'Henüz hiçbir şey yapmadım. Her emir için onayı ekranda vereceksin; sesle onay yok.'
  return [head, ...problems, ...(questions.length ? [language === 'en' ? `I need: ${questions.join(' ')}` : `Eksik: ${questions.join(' ')}`] : []), safety].join(' ')
}

/** Canlı sıradaki taslağa geçiş komutu: yalnız tek başına söylenen kısa biçimler. */
export function isNextDraftCommand(message: string): boolean {
  const text = foldCommand(message).replace(/[.!]+$/, '').trim()
  return /^(siradaki|sonraki)( taslak| islem| firsat)?$/.test(text) || /^next(?: (?:one|draft|trade|setup))?(?: please)?$/.test(text)
}
