// Talebe eklenen teknik bilgi. Şifre ve API anahtarı hiçbir zaman eklenmez; müşteri gönderilecek metni görür.
type Connection = {last_error?: unknown}
export type DiagnosticInput = {plan?: unknown; userAgent: string; lang: 'tr' | 'en'; connections?: {LIVE?: Connection; DEMO?: Connection}}

export function deviceName(userAgent: string): string {
  const device = /iPhone/.test(userAgent) ? 'iPhone' : /iPad/.test(userAgent) ? 'iPad' : /Android/.test(userAgent) ? 'Android' : /Windows/.test(userAgent) ? 'Windows' : /Mac OS/.test(userAgent) ? 'Mac' : /Linux/.test(userAgent) ? 'Linux' : '?'
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /SamsungBrowser/.test(userAgent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(userAgent) ? 'Firefox' : /Chrome|CriOS/.test(userAgent) ? 'Chrome' : /Safari/.test(userAgent) ? 'Safari' : '?'
  return `${device} · ${browser}`
}

// Uzun harf-rakam dizileri anahtar olabilir; her ihtimale karşı gizlenir.
const clean = (value: unknown) => String(value ?? '').replace(/[A-Za-z0-9+/_=-]{24,}/g, '***').replace(/\s+/g, ' ').trim().slice(0, 180)

export function diagnosticText({plan, userAgent, lang, connections}: DiagnosticInput): string {
  const tx = (tr: string, en: string) => lang === 'en' ? en : tr
  const lines = [
    `Plan: ${clean(plan) || tx('yok', 'none')}`,
    `${tx('Cihaz', 'Device')}: ${deviceName(userAgent)}`,
    `${tx('Site dili', 'Site language')}: ${lang.toUpperCase()}`,
  ]
  for (const [mode, label] of [['LIVE', tx('Canlı', 'Live')], ['DEMO', 'Demo']] as const) {
    const error = clean(connections?.[mode]?.last_error)
    if (error) lines.push(`${label} ${tx('bağlantı hatası', 'connection error')}: ${error}`)
  }
  return `\n\n— ${tx('Otomatik bilgi', 'Automatic details')} —\n${lines.join('\n')}`
}
