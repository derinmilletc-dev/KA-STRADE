// Kais AI boş ekranında gösterilen hazır sorular: kullanıcının bulunduğu sayfaya göre değişir.
export type QuickAskIcon = 'chart' | 'wallet' | 'bell' | 'key' | 'shield' | 'book' | 'sparkles' | 'gauge'
export type QuickAsk = {icon: QuickAskIcon; text: string}
type Lang = 'tr' | 'en'

const ASKS: Record<string, Record<Lang, QuickAsk[]>> = {
  trade: {
    tr: [
      {icon: 'chart', text: 'BTC için analiz durumu ne?'},
      {icon: 'wallet', text: 'Açık pozisyonlarım nasıl?'},
      {icon: 'bell', text: 'Fiyat alarmı nasıl kurarım?'},
      {icon: 'shield', text: 'Stop ve hedef nasıl çalışır?'},
    ],
    en: [
      {icon: 'chart', text: 'What is the analysis status for BTC?'},
      {icon: 'wallet', text: 'How are my open positions?'},
      {icon: 'bell', text: 'How do I set a price alert?'},
      {icon: 'shield', text: 'How do stop and target work?'},
    ],
  },
  analysis: {
    tr: [
      {icon: 'chart', text: 'BTC için analiz durumu ne?'},
      {icon: 'gauge', text: 'Analist puanı ne anlama geliyor?'},
      {icon: 'sparkles', text: 'Takip listesi nasıl yapılır?'},
      {icon: 'book', text: 'Plan önizleme nedir?'},
    ],
    en: [
      {icon: 'chart', text: 'What is the analysis status for BTC?'},
      {icon: 'gauge', text: 'What does the analyst score mean?'},
      {icon: 'sparkles', text: 'How do I make a watchlist?'},
      {icon: 'book', text: 'What is plan preview?'},
    ],
  },
  account: {
    tr: [
      {icon: 'wallet', text: 'Açık pozisyonlarım nasıl?'},
      {icon: 'shield', text: 'Risk ayarlarım nasıl çalışır?'},
      {icon: 'gauge', text: 'Günlük kullanım limitim ne kadar?'},
      {icon: 'key', text: 'API anahtarlarımı nasıl girerim?'},
    ],
    en: [
      {icon: 'wallet', text: 'How are my open positions?'},
      {icon: 'shield', text: 'How do my risk settings work?'},
      {icon: 'gauge', text: 'What is my daily usage limit?'},
      {icon: 'key', text: 'How do I enter my API keys?'},
    ],
  },
  plans: {
    tr: [
      {icon: 'sparkles', text: 'Premium üyelik ne kadar?'},
      {icon: 'gauge', text: 'Günlük kullanım limitim ne kadar?'},
      {icon: 'key', text: 'API anahtarlarımı nasıl girerim?'},
      {icon: 'chart', text: 'BTC için analiz durumu ne?'},
    ],
    en: [
      {icon: 'sparkles', text: 'How much is Premium?'},
      {icon: 'gauge', text: 'What is my daily usage limit?'},
      {icon: 'key', text: 'How do I enter my API keys?'},
      {icon: 'chart', text: 'What is the analysis status for BTC?'},
    ],
  },
}

const GROUP: Record<string, keyof typeof ASKS> = {
  'master-trade': 'trade', trading: 'trade',
  analyst: 'analysis', scanner: 'analysis',
  dashboard: 'account', risk: 'account', performance: 'account', ops: 'account', setup: 'account',
  pricing: 'plans', billing: 'plans', support: 'plans',
}

const LABELS: Record<string, Record<Lang, string>> = {
  'master-trade': {tr: 'Master Trade', en: 'Master Trade'}, trading: {tr: 'İşlem ekranı', en: 'Trading'},
  analyst: {tr: 'Analist', en: 'Analyst'}, scanner: {tr: 'Tarayıcı', en: 'Scanner'},
  dashboard: {tr: 'Ana sayfa', en: 'Home'}, risk: {tr: 'Risk', en: 'Risk'}, performance: {tr: 'Performans', en: 'Performance'},
  ops: {tr: 'Operasyon', en: 'Operations'}, setup: {tr: 'Kurulum', en: 'Setup'},
  pricing: {tr: 'Planlar', en: 'Plans'}, billing: {tr: 'Ödeme', en: 'Billing'}, support: {tr: 'Destek', en: 'Support'},
}

export function quickAsks(view: string, lang: Lang): QuickAsk[] {
  return ASKS[GROUP[view] ?? 'plans'][lang]
}

export function viewLabel(view: string, lang: Lang): string | null {
  return LABELS[view]?.[lang] ?? null
}
