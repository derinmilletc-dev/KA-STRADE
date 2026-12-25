// Hata uyarısına ya da güvenlik maddesine basınca sorunun çözüleceği ekran.
export type FixTarget = 'connect' | 'permission' | 'limits' | 'positions'

export const FIX_BY_CHECK: Record<string, FixTarget> = {
  Account: 'connect', Risk: 'limits', Exposure: 'positions', Protection: 'positions',
  'LIVE lock': 'permission', 'Demo lock': 'connect', Execution: 'permission',
}

/** Uyarı metninden hedef ekran; emin olunamıyorsa null (düğme gösterilmez). */
export function fixTargetFor(text: string): FixTarget | null {
  if (/api|anahtar|-2015|credential|bağlantı|bağla|secret/i.test(text)) return 'connect'
  if (/24 saat|izin|consent|authorization|ARM\b|EXPIRED/i.test(text)) return 'permission'
  if (/risk|limit|günlük (zarar|sınır)|policy/i.test(text)) return 'limits'
  if (/stop|koruma|pozisyon|position/i.test(text)) return 'positions'
  return null
}
