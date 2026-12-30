import {expect, test, type Page} from '@playwright/test'
import {previewAnalysis, previewCandles, previewMarkets} from './helpers/master-trade-preview-data'

test.use({baseURL: 'http://127.0.0.1:4174', locale: 'tr-TR'})

/** Ziyaretçi: yalnız herkese açık uçlar cevap verir; diğer her istek kayda geçer. */
async function prepare(page: Page, size: {width: number; height: number}) {
  await page.setViewportSize(size)
  await page.addInitScript(() => localStorage.setItem('kt-e2e-guest', '1'))
  const api: string[] = []
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket(/binance/, socket => { void socket.close() })
  await page.route(/\/api\//, route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.continue()
    api.push(`${route.request().method()} ${url.pathname}`)
    const guest = url.pathname.replace('/api/public/guest/', '')
    if (guest === 'markets') return route.fulfill({json: previewMarkets})
    if (guest.startsWith('klines/')) return route.fulfill({json: previewCandles(guest.split('/')[1], Date.now())})
    if (guest.startsWith('analysis/')) return route.fulfill({json: previewAnalysis(guest.split('/')[1])})
    if (guest === 'analysis-universe') return route.fulfill({json: {results: []}})
    if (guest === 'market-signals') return route.fulfill({json: {signals: {BTCUSDT: ['LONG', 80], ETHUSDT: ['SHORT', 70]}, updated_at: Math.floor(Date.now() / 1000), scanning: false, progress: 2, progress_total: 2, interval_minutes: 15}})
    if (guest === 'market-calendar') return route.fulfill({json: {covered: true, items: [{kind: 'fomc', name: 'FOMC', at: new Date(Date.now() + 172_800_000).toISOString(), minutes: 2880}]}})
    if (url.pathname === '/api/health') return route.fulfill({json: {status: 'ok'}})
    return route.fulfill({status: 401, json: {detail: 'Oturum gerekli.'}})
  })
  return api
}

/** Sunucuya giden, ziyaretçiye ait olmaması gereken istekler. */
const memberCalls = (api: string[]) => api.filter(call => /\/api\//.test(call) && !call.includes('/api/public/guest/') && !call.endsWith('/api/health') && !call.includes('client-errors') && !call.includes('/api/v2/networks/'))
const sheet = (page: Page) => page.getByRole('dialog', {name: 'Giriş gerekli'})
const loginButton = (page: Page) => page.locator('button.guestLogin:not(.guestRegister):visible').first()

/** "Giriş yap" ekranın içinde ve üstüne hiçbir şey binmiyor. */
async function expectLoginFits(page: Page) {
  await expect(loginButton(page)).toBeVisible()
  await expect.poll(() => loginButton(page).evaluate(button => {
    const box = button.getBoundingClientRect()
    const free = [box.left + 6, box.left + box.width / 2, box.right - 6].every(x => document.elementFromPoint(x, box.top + box.height / 2) === button)
    // Bulanık bir kutu üstünde durmasın (tıklamayı engellemese de yazıyı gizler).
    const covered = [...document.querySelectorAll('body *')].some(other => {
      if (other.contains(button) || button.contains(other)) return false
      const style = getComputedStyle(other), rect = other.getBoundingClientRect()
      return style.backdropFilter !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.left < box.right - 2 && rect.right > box.left + 2 && rect.top < box.bottom - 2 && rect.bottom > box.top + 2
    })
    return !covered && free && box.left >= 0 && box.right <= window.innerWidth - 8 && button.scrollWidth <= button.clientWidth
  }), {message: new URL(page.url()).pathname}).toBe(true)
}

test('ziyaretçi üyenin ekranlarını görür: menü aynı, hata bandı ve yatay taşma yok', async ({page}) => {
  test.setTimeout(120000)
  const api = await prepare(page, {width: 390, height: 844})
  for (const path of ['/', '/master-trade', '/master-trade?tab=analiz', '/analist', '/pricing', '/support']) {
    await page.goto(path)
    await expect(page.locator('main.v26App')).toBeVisible()
    await expect(page.getByRole('button', {name: 'Ana sayfa', exact: true}).first()).toBeVisible()
    // Ziyaretçiye Master Trade analiz ekranı gösterilmez; Analist açılır.
    await expect.poll(() => new URL(page.url()).pathname).toBe(path.startsWith('/master-trade') ? '/analist' : path)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expectLoginFits(page)
    // Dil tarayıcıdan seçilir; ekranın üstünde yüzen seçici yok.
    await expect(page.locator('.langToggle:visible')).toHaveCount(0)
  }
  expect(memberCalls(api)).toEqual([])
})

for (const width of [320, 375, 390, 430]) test(`Giriş yap ${width} genişlikte tam görünür, üye ekranları açılmaz`, async ({page}) => {
  test.setTimeout(120000)
  const api = await prepare(page, {width, height: 760})
  for (const path of ['/', '/master-trade', '/analist', '/pricing', '/support']) {
    await page.goto(path)
    await expectLoginFits(page)
  }
  for (const path of ['/performans', '/ayarlar']) {
    await page.goto(path)
    await expect(sheet(page)).toBeVisible()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
  }
  expect(memberCalls(api)).toEqual([])
})

test('alt menü ve menü üyedekiyle aynı; Kais, Performans ve Manage Me giriş ister', async ({page}) => {
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/')
  const nav = page.locator('.v26MobileBottomNav')
  await expect(nav.locator(':scope > button > span, :scope > div > span')).toHaveText(['Ana sayfa', 'Analist', 'Asistan', 'Performans', 'Menü'])
  await page.screenshot({path: 'test-results/guest-nav.png'})
  for (const open of [() => nav.locator('.assistantLauncher').click(), () => nav.getByRole('button', {name: 'Performans'}).click()]) {
    await open()
    await expect(sheet(page)).toBeVisible()
    await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
  }
  await nav.getByRole('button', {name: 'Menü'}).click()
  await page.waitForTimeout(500)
  await page.screenshot({path: 'test-results/guest-menu.png'})
  await page.getByRole('button', {name: 'Manage Me'}).click()
  await expect(sheet(page)).toBeVisible()
  expect(memberCalls(api)).toEqual([])
})

test('ana sayfa üyedekiyle aynı: takvim görünür, platform bağlama ve demo giriş ister', async ({page}) => {
  test.setTimeout(90000)
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/')
  const home = page.locator('.mobileHome')
  await expect(home.locator('.hmCal')).toBeVisible()
  await expect(home).not.toContainText(/alınamıyor|üyelikle açılır|okunamadı/)
  await page.screenshot({path: 'test-results/guest-home.png'})
  await expect(home).not.toContainText('Platform bağla')
  expect(memberCalls(api)).toEqual([])
})

for (const width of [320, 390]) for (const screen of ['Canlı işlem', 'Demo işlem']) test(`ziyaretçi ${screen} ekranını görür, işlem ve seçim giriş ister (${width})`, async ({page}) => {
  const api = await prepare(page, {width, height: 844})
  await page.goto('/')
  await page.locator('.mobileHome .khActions').getByRole('button', {name: screen}).click()
  const terminal = page.locator('.mmt')
  await expect(terminal).toBeVisible()
  await page.waitForTimeout(4000)
  await page.screenshot({path: `test-results/guest-${screen === 'Canlı işlem' ? 'live' : 'demo'}-${width}.png`})
  await expect(sheet(page)).toHaveCount(0)
  await expect(terminal).not.toContainText(/Sunucu hesabı|Server estimate|güncelleniyor/)
  const gated = [terminal.locator('.mt5Bar .mt5Key.buy').first(), terminal.locator('.mt5Bar .mt5Key.sell').first(), page.locator('.mmtTopRow .mmtMode button').last()]
  if (screen === 'Canlı işlem') gated.push(page.locator('.mmtTopRow .exPickGuest'))
  for (const button of gated) {
    await button.click()
    await expect(sheet(page)).toBeVisible()
    await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  expect(memberCalls(api)).toEqual([])
})

test('eski sunucu takvim vermezse ana sayfada hata yazısı olmaz', async ({page}) => {
  await prepare(page, {width: 390, height: 844})
  await page.route(/guest\/market-calendar/, route => route.fulfill({status: 401, json: {}}))
  await page.goto('/')
  await expect(page.locator('.mobileHome .khActions').first()).toBeVisible()
  await expect(page.locator('.mobileHome .hmCal')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
})

test('giriş düğmesi pencereyi açar; giriş sonrası dönülecek ekran saklanır', async ({page}) => {
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/')
  await loginButton(page).click()
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
  await expect(sheet(page)).toHaveCount(0)
  await page.goto('/master-trade?tab=analiz')
  await expect(page).toHaveURL(/\/analist$/)
  await loginButton(page).click()
  await sheet(page).getByRole('button', {name: 'Giriş yap'}).click()
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => sessionStorage.getItem('kt-return'))).toBe('/analist')
  expect(memberCalls(api)).toEqual([])
})

test('düğmelere basmak sunucuya üye isteği ya da emir göndermez, sayfa hatası vermez', async ({page}) => {
  test.setTimeout(400000)
  const api = await prepare(page, {width: 390, height: 844})
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', dialog => void dialog.dismiss())
  for (const path of ['/', '/analist', '/pricing', '/support']) {
    await page.goto(path)
    await page.waitForTimeout(2500)
    const count = Math.min(await page.locator('main button, main summary').count(), 60)
    for (let index = 0; index < count; index += 1) {
      if (new URL(page.url()).pathname !== path.split('?')[0]) await page.goto(path)
      const button = page.locator('main button, main summary').nth(index)
      if (!await button.isVisible().catch(() => false) || !await button.isEnabled().catch(() => false)) continue
      if (/kfsStudioBtn/.test(await button.getAttribute('class').catch(() => '') ?? '')) continue
      await button.click({timeout: 700}).catch(() => undefined)
      if (await sheet(page).count()) await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
      await page.keyboard.press('Escape')
    }
    expect(memberCalls(api), path).toEqual([])
  }
  expect(errors.filter(message => !/WebSocket/.test(message))).toEqual([])
})

test('yatay stüdyoda AL giriş ister, emir gitmez', async ({page}) => {
  const api = await prepare(page, {width: 844, height: 390})
  await page.goto('/analist')
  await page.getByRole('button', {name: /Analiz Stüdyosu/}).first().click()
  await expect(page.locator('.refChart[data-fs="on"]')).toBeVisible()
  await page.waitForTimeout(1500)
  await page.screenshot({path: 'test-results/guest-studio.png'})
  await page.getByRole('button', {name: 'BTCUSDT AL (LONG)'}).click()
  await expect(sheet(page)).toBeVisible()
  await page.screenshot({path: 'test-results/guest-studio-sheet.png'})
  expect(memberCalls(api)).toEqual([])
})

// 4174 test kipi girişsiz oturum açtığı için giriş kapısı 4175'te (gerçek kapı) denetlenir.
test.describe('giriş kapısı', () => {
  test.use({baseURL: 'http://127.0.0.1:4175'})
  test('giriş ve doğrulama bağlantıları ziyaretçi ekranına düşmez', async ({page}) => {
  await prepare(page, {width: 390, height: 844})
  for (const path of ['/login', '/register', '/?google=abc', '/?mfa=abc']) {
    await page.goto(path)
    await expect(page.locator('input').first()).toBeVisible()
    await expect(page.locator('button.guestLogin')).toHaveCount(0)
  }
})
})

test('sunucu ziyaretçi uçlarını bilmiyorsa giriş sayfasına düşer', async ({page}) => {
  await prepare(page, {width: 390, height: 844})
  await page.route(/\/api\/public\/guest\//, route => route.fulfill({status: 401, json: {detail: 'Oturum gerekli.'}}))
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
})

test('Briefs sırası: BTC, Altın, Nvidia, ETH, sonra diğerleri', async ({page}) => {
  await prepare(page, {width: 390, height: 844})
  const market = (symbol: string, volume: number, category?: string) => ({symbol, display: `${symbol.replace('USDT', '')}/USDT`, price: 100, change: 1, volume, ...(category ? {category} : {})})
  await page.route(/\/api\/public\/guest\/markets/, route => route.fulfill({json: [market('SOLUSDT', 900), market('ETHUSDT', 800), market('BTCUSDT', 700), market('XRPUSDT', 600),
    market('XAGUSDT', 500, 'TRADFI'), market('NVDAUSDT', 400, 'TRADFI'), market('XAUUSDT', 300, 'TRADFI')]}))
  await page.route(/\/api\/public\/guest\/klines/, route => route.fulfill({json: previewCandles('BTCUSDT', Date.now())}))
  await page.goto('/')
  const names = page.locator('.hcoins li span b')
  await expect(names).toHaveText(['BTC', 'XAU', 'NVDA', 'ETH', 'SOL', 'XRP', 'XAG'])
  await page.locator('.hcoins').scrollIntoViewIfNeeded()
  await expect(page.locator('.khBadge')).toHaveCount(0)
  await expect(page.locator('.mobileHome')).not.toContainText('Demo hesap')
  await page.screenshot({path: 'test-results/guest-briefs.png'})
})

test('ziyaretçi coin analizini ve stüdyoyu görür; çizim giriş ister', async ({page}) => {
  test.setTimeout(90000)
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/analist?coin=ETHUSDT')
  await expect(page.locator('.apDetailHead')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.locator('.apPage')).not.toContainText(/Üyelik yetkisi|analiz açılmadı|Analiz açılamadı/)
  await expect(page.getByRole('button', {name: 'Tekrar dene'})).toHaveCount(0)
  await expect(page.locator('button.guestRegister:visible')).toBeVisible()
  await page.screenshot({path: 'test-results/guest-coin.png'})
  await page.getByRole('button', {name: 'Alarm kur'}).first().click()
  await page.waitForTimeout(400)
  await expect(sheet(page)).toBeVisible()
  await page.goto('/analist?coin=ETHUSDT')
  await page.locator('.apStudioMini').click()
  await expect(sheet(page)).toHaveCount(0)
  await page.setViewportSize({width: 844, height: 390})
  await expect(page.locator('.masterReferenceAnalysis')).toBeVisible()
  await page.waitForTimeout(1500)
  await page.screenshot({path: 'test-results/guest-coin-studio.png'})
  await page.getByRole('button', {name: 'Trend çizgisi', exact: true}).click()
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
  await page.getByRole('button', {name: 'Grid paneli'}).click()
  await expect(sheet(page)).toBeVisible()
  await page.screenshot({path: 'test-results/guest-coin-studio-draw.png'})
  expect(memberCalls(api).filter(call => !call.startsWith('GET'))).toEqual([])
})

test('menüden KAIS coin ve Manage Me üyelik ister', async ({page}) => {
  await prepare(page, {width: 390, height: 844})
  await page.goto('/')
  for (const name of ['KAIS Coin', 'Manage Me']) {
    await page.locator('.v26MobileBottomNav').getByRole('button', {name: 'Menü'}).click()
    await page.getByRole('button', {name}).click()
    await expect(sheet(page), name).toBeVisible()
    await sheet(page).getByRole('button', {name: 'Gezmeye devam et'}).click()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('.kaisPage')).toHaveCount(0)
  }
})

test('Analistten açılan stüdyo kapanınca ziyaretçi Analiste döner', async ({page}) => {
  await prepare(page, {width: 844, height: 390})
  await page.goto('/analist')
  await page.getByRole('button', {name: /Analiz Stüdyosu/}).first().click()
  await expect(page.locator('.refChart[data-fs="on"]')).toBeVisible()
  await page.getByRole('button', {name: 'Tam ekrandan çık'}).click()
  await expect(page).toHaveURL(/\/analist$/)
  await expect(page.locator('.masterReferenceAnalysis')).toHaveCount(0)
})

test.describe('iPhone ana ekran bildirimi', () => {
  test.use({userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', hasTouch: true})
  test('telefon yan çevrildikten sonra Sonra düğmesi bildirimi kapatır', async ({page}) => {
    await prepare(page, {width: 390, height: 844})
    // iPhone Safari'de gerçek tam ekran yok.
    await page.addInitScript(() => { Object.defineProperty(Element.prototype, 'requestFullscreen', {value: undefined}); Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', {value: undefined}) })
    await page.goto('/analist?coin=ETHUSDT')
    await page.locator('.apStudioMini').click()
    const tip = page.locator('.ktA2hs')
    await expect(tip).toBeVisible()
    await page.setViewportSize({width: 844, height: 390})
    await expect(page.locator('.kfsOverlay')).toHaveCount(0)
    await page.screenshot({path: 'test-results/a2hs.png'})
    await tip.getByRole('button', {name: 'Sonra'}).click({timeout: 5000})
    await expect(tip).toHaveCount(0)
  })
})

test('ziyaretçi Analist listesinde sinyalleri görür; yükleniyor yazısı takılı kalmaz', async ({page}) => {
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/analist')
  await expect(page.locator('.apMood')).toContainText('1 Long')
  await expect(page.locator('.apMood')).not.toContainText('Sinyaller hazırlanıyor')
  expect(api).toContain('GET /api/public/guest/market-signals')
})

test('destek sayfası ziyaretçiye kendi sorularını gösterir; talep formu yerine üyelik ve e-posta vardır', async ({page}) => {
  const api = await prepare(page, {width: 390, height: 844})
  await page.goto('/support')
  const card = page.locator('#support-card')
  await expect(card.getByRole('button', {name: 'KaisTrade nedir?'})).toBeVisible()
  await expect(card.getByRole('button', {name: 'Bot neden işlem açmıyor?'})).toHaveCount(0)
  await expect(card.getByRole('button', {name: 'Destek ekibine yaz'})).toHaveCount(0)
  await expect(card.getByRole('link', {name: 'privacykais@gmail.com'})).toBeVisible()
  await page.screenshot({path: 'test-results/guest-support.png', fullPage: true})
  await card.getByRole('button', {name: 'Tümünü gör'}).click()
  await expect(card.locator('.scFaq article')).toHaveCount(26)
  await card.getByRole('tab', {name: 'Fiyat ve ödeme'}).click()
  await card.getByRole('button', {name: 'Planlar ve fiyatlar neler?'}).click()
  await expect(card.getByText('39,90 USDT')).toBeVisible()
  await card.getByRole('textbox').fill('coinbase')
  await expect(card.getByRole('button', {name: 'Hangi borsalarla çalışıyor?'})).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await card.getByRole('button', {name: 'Giriş yap veya üye ol'}).click()
  await expect(sheet(page)).toBeVisible()
  expect(memberCalls(api)).toEqual([])
})
