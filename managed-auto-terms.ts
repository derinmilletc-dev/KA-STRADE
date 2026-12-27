// Kais Yönetsin sade kurulum: üye yalnız tutarı ve aylık hedefi yazar; günlük kayıp limiti ve kaldıraç buradan dolar.
// Hepsi sunucu tavanlarının altındadır (günlük %5).
export const MIN_AMOUNT = 150
export const AMOUNT_PICKS = [150, 250, 500, 750, 1000, 1250, 1500, 1750, 2000]
export const FEE_PCT = 12                              // sunucudaki aylık ücretle aynı
export const MONTHLY_TARGET_MAX_PCT = 20
// Üye yalnız bütçesini seçer; ücretten sonra ona kalacak aylık hedef bu orandan hesaplanır.
export const MAX_AMOUNT_PICK = AMOUNT_PICKS[AMOUNT_PICKS.length - 1]
export const netTargetFor = (amount: number) => Math.floor(amount * MONTHLY_TARGET_MAX_PCT + 1e-6) / 100
export const AUTO_LEVERAGE = 5

// monthlyTarget üyeye ücretten sonra kalacak kazançtır; ekibin hedefi bunun üstüne ücreti ekler.
export function autoTerms(amount: number | null, monthlyTarget: number | null, balance: number | null | undefined) {
  if (amount === null || !Number.isFinite(amount) || amount < MIN_AMOUNT) return null
  const base = typeof balance === 'number' ? Math.min(balance, amount) : amount
  const cents = (value: number) => Math.floor(value * 100 + 1e-6) / 100
  const monthly = monthlyTarget !== null && Number.isFinite(monthlyTarget) && monthlyTarget > 0 ? monthlyTarget : null
  return {
    dailyTarget: monthly === null ? null : cents((monthly + amount * FEE_PCT / 100) / 30),
    dailyLoss: cents(base * 0.035),     // aylık kayıp sınırı konmaz: ekran paranın tamamının gidebileceğini söyler
    leverage: base < 500 ? 3 : AUTO_LEVERAGE,
    targetMax: cents(base * MONTHLY_TARGET_MAX_PCT / 100),
  }
}

export function monthlyFromDaily(daily: number | null, amount: number | null) {
  if (daily === null || amount === null) return ''
  const value = daily * 30 - amount * FEE_PCT / 100
  const shown = Math.abs(value - Math.round(value)) < 0.31 ? Math.round(value) : Math.round(value * 100) / 100
  return shown > 0 ? String(shown) : ''
}
