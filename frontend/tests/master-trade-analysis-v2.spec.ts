import {expect, test, type Page} from '@playwright/test'
import {join} from 'node:path'
import {mockAssistant} from './helpers/assistant-api'
import {previewAnalysis, previewCandles, previewMarkets, previewPrice, previewUniverse} from './helpers/master-trade-preview-data'
import {analysisPrice, analysisValue} from '../../master-trade-presentation'
import coinManifest from '../../src/assets/coins/manifest.json' with {type: 'json'}
import freshLogos from '../../src/assets/coins/logo-manifest.json' with {type: 'json'}

test.use({baseURL: 'http://127.0.0.1:4174'})
test.setTimeout(60000)
const NOW = new Date('2026-10-05T12:00:00Z')
const root = (page: Page) => page.locator('.masterReferenceAnalysis')
const panel = (page: Page) => root(page).getByRole('complementary', {name: /Analiz karar paneli|Analysis decision panel/})

async function prepare(page: Page, options: {lang?: 'en'; width?: number; height?: number; universe?: boolean; nativeFrames?: boolean; authenticated?: boolean; userId?: string; premium?: boolean; connected?: boolean; running?: boolean; ready?: boolean; unavailable?: boolean; legacy?: boolean; fields?: Record<string, unknown>; levelOverrides?: Partial<ReturnType<typeof previewAnalysis>>} = {}) {
  await page.setViewportSize({width: options.width ?? 1440, height: options.height ?? 900})
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket('wss://**', socket => socket.close())
  await page.route('**/api/**', route => route.fulfill({status: 501, json: {detail: 'Offline API fixture missing'}}))
  if (!options.nativeFrames) {
    await page.clock.install({time: NOW})
    await page.clock.pauseAt(NOW)
  }
  await page.emulateMedia({reducedMotion: 'reduce'})
  await mockAssistant(page)
  // Ayrıntı panelinin beklentileri İngilizce metinlerle yazılı; o testler arayüzü İngilizce açar.
  if (options.lang) await page.addInitScript(lang => localStorage.setItem('kt_lang', lang), options.lang)
  const premium = options.premium !== false
  const user = {id: options.userId ?? 'analysis-layout-member', email: 'member@example.test', display_name: 'Analysis Member', role: premium ? 'OWNER' : 'CUSTOMER', active: true, email_verified: true}
  await page.route('**/api/v22/{profile,session}', route => route.fulfill({json: {user, access: {canAccessMasterTrade: true, isPremium: premium}}}))
  const live = {
    connected: options.ready || options.connected || false, real_trading_locked: !options.ready, armed: Boolean(options.ready),
    execution_state: options.ready ? 'ARMED' : 'LOCKED', live_auto_trade: options.running ?? false,
    recovery_ready: true, credentials: {configured: Boolean(options.ready || options.connected), fingerprint: options.ready || options.connected ? 'SHA256:OFFLINE' : null},
    readiness: {ready: Boolean(options.ready), gates: [{key: 'risk', passed: Boolean(options.ready)}, {key: 'protection', passed: true}]},
    authorization: {valid: Boolean(options.ready)}, consent: {active: Boolean(options.ready)}, policy_acknowledged: Boolean(options.ready),
    account: {positions: [], open_orders: []}, plans: [], events: [], ...options.fields,
  }
  await page.route('**/api/v25/status{,?*}', route => route.fulfill({json: live}))
  await page.route('**/api/exchange-connections/status', route => route.fulfill({json: {connections: {LIVE: {configured: live.connected, active: live.connected, fingerprint: live.connected ? 'SHA256:OFFLINE' : null}}}}))
  await page.route('**/api/v25/risk/preview', route => route.fulfill({json: {estimated_stop_loss_usdt: 1, stop_distance_pct: 1}}))
  await page.route('**/api/markets**', route => route.fulfill({json: options.unavailable ? [] : options.universe && new URL(route.request().url()).searchParams.get('all') === 'true' ? previewUniverse() : previewMarkets}))
  await page.route('**/api/analysis-universe**', route => route.fulfill({json: {results: options.unavailable ? [] : previewMarkets.map((market, index) => ({...market, direction: 'LONG', confidence: 94 - index, final_decision_score: 94 - index, smart_score: 94 - index}))}}))
  await page.route('**/api/analysis/**', route => route.fulfill({status: options.unavailable ? 503 : 200, json: options.unavailable ? {detail: 'Unavailable'} : {...previewAnalysis(new URL(route.request().url()).pathname.split('/').pop()), ...options.levelOverrides}}))
  await page.route('**/api/klines/**', route => route.fulfill({json: options.unavailable ? [] : previewCandles(new URL(route.request().url()).pathname.split('/').pop(), options.nativeFrames ? Date.now() : NOW.getTime())}))
  const requests: string[] = []
  page.on('request', request => {if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`)})
  if (options.authenticated) await page.addInitScript(() => localStorage.setItem('protrebot-v25-session', 'cookie-session:analysis-layout-member'))
  await page.goto(`/master-trade?tab=analiz${options.legacy ? '&masterLayoutV2=0' : ''}`, {waitUntil: 'domcontentloaded'})
  await expect.poll(async () => {if (!options.nativeFrames) await page.clock.runFor(100); return page.locator('#master-panel-analiz:not([hidden])').count().then(count => count > 0)}).toBe(true)
  if (!options.nativeFrames) await page.clock.runFor(1000)
  if (!options.unavailable && !options.legacy) await expect(root(page).locator('.refReportSymbol')).toContainText('89%')
  return {requests, live}
}

async function geometry(page: Page) {
  const values = await panel(page).evaluate(element => {
    const css = getComputedStyle(element), box = element.getBoundingClientRect()
    return {x: css.overflowX, y: css.overflowY, width: element.clientWidth, scrollWidth: element.scrollWidth,
      bottom: box.bottom, viewport: window.innerHeight,
      nested: Array.from(element.querySelectorAll<HTMLElement>('*')).filter(child => child.checkVisibility() && ['auto','scroll'].includes(getComputedStyle(child).overflowY) && child.scrollHeight > child.clientHeight).map(child => child.className),
      horizontal: Array.from(element.querySelectorAll<HTMLElement>('*')).filter(child => child.checkVisibility() && child.clientWidth > 0 && child.scrollWidth > child.clientWidth + 1).map(child => child.className)}
  })
  expect(values.x).toBe('hidden')
  expect(values.y).toBe('auto')
  expect(values.scrollWidth).toBeLessThanOrEqual(values.width)
  expect(values.bottom).toBeLessThanOrEqual(values.viewport - 16)
  expect(values.nested).toEqual([])
  expect(values.horizontal).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test('Master Trade keeps price labels but removes analysis level lines from both chart layouts', async ({page}) => {
  await prepare(page, {levelOverrides: {
    entry: previewPrice * .999, stop_loss: previewPrice * .997,
    tp1: previewPrice * .9995, tp2: previewPrice, tp3: previewPrice * 1.0005,
    support: previewPrice * .996, resistance: previewPrice * .9998,
  }})
  const chart = root(page).locator('.refChartCanvas')
  await expect(chart.locator('.masterTradeChartLabels .chartLevel:not(.level-current)')).toHaveCount(0)
  await expect(chart.locator('.masterTradeChartLabels .chartLevel.level-current')).toHaveCount(0)
  const pills = root(page).locator('.masterTradeChartPills')
  await expect(pills.locator('.level-stop')).toContainText('SL ')
  await expect(pills.locator('.level-resistance')).toContainText('DİR ')
  await expect(pills.locator('.level-entry')).toContainText('GİR ')
  await expect(pills.locator('.level-tp')).toHaveCount(3)
  await expect(pills.locator('.level-trigger')).toContainText(/(TET|TRIG)/)
  await expect(pills.locator('.level-support')).toContainText('DST ')

  await prepare(page, {legacy: true, levelOverrides: {
    entry: previewPrice * .999, stop_loss: previewPrice * .997,
    tp1: previewPrice * .9995, tp2: previewPrice, tp3: previewPrice * 1.0005,
    support: previewPrice * .996, resistance: previewPrice * .9998,
  }})
  const legacyChart = page.locator('.masterTradePage .marketOhlcChart')
  await expect(legacyChart.locator('.masterTradeChartLabels .chartLevel:not(.level-current)')).toHaveCount(0)
  await expect(legacyChart.locator('.masterTradeChartLabels .chartLevel.level-current')).toHaveCount(0)
  const legacyPills = legacyChart.locator('.masterTradeChartPills')
  await expect(legacyPills.locator('.level-stop')).toContainText('SL ')
  await expect(legacyPills.locator('.level-resistance')).toContainText('DİRENÇ ')
  await expect(legacyPills.locator('.level-entry')).toContainText(/GİR|ENTRY/)
  await expect(legacyPills.locator('.level-tp')).toHaveCount(3)
  await expect(legacyPills.locator('.level-trigger')).toContainText(/tet|trig/i)
  await expect(legacyPills.locator('.level-support')).toContainText(/DES|DST|SUP/)
})

test('Master Trade profile button opens the shared account menu', async ({page}) => {
  test.skip(!process.env.PLAYWRIGHT_AUTH_MODE, 'Requires AuthGate session flow rather than the audit config auth bypass.')
  await prepare(page, {authenticated: true})
  const profileButton = root(page).locator('.masterTradeProfileSlot').getByRole('button', {name: 'Profil menüsünü aç'})
  await expect(profileButton).toBeVisible()
  await profileButton.click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', {name: 'Profile & Settings'})).toBeVisible()
  await menu.getByRole('menuitem', {name: 'Profile & Settings'}).click()
  await expect(page).toHaveURL(/\/settings$/)
  await page.goto('/')
  const dashboardProfileButton = page.locator('.v26HeaderProfileSlot').getByRole('button', {name: 'Profil menüsünü aç'})
  await expect(dashboardProfileButton).toBeVisible()
  await dashboardProfileButton.click()
  await expect(page.getByRole('menu').getByRole('menuitem', {name: 'Profile & Settings'})).toBeVisible()
})

// Analiz ekranı yalın düzende: gösterge ızgarası ve tetik izleyici (ayrıntı akordeonları) bilerek gizli.
for (const [width, height] of [[1440, 900], [1891, 953]]) test(`Slim analysis layout shows chart, report and auto card at ${width}px`, async ({page}) => {
  await prepare(page, {width, height})
  await expect(root(page)).toHaveAttribute('data-slim', 'true')
  for (const card of ['.refChart', '.refReport', '.refAutoTrade']) await expect(root(page).locator(card)).toBeVisible()
  for (const hidden of ['.refIndicatorGrid', '.refTrigger']) await expect(root(page).locator(hidden)).toBeHidden()
  await expect(root(page).locator('.refMetrics > article')).toHaveCount(5)
  await expect(root(page).locator('.kfsStudioBtn')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('Extreme target and stop values remain honest edge pills and never expand the candle scale', async ({page}) => {
  await prepare(page, {levelOverrides: {tp3: previewPrice * 2, stop_loss: previewPrice / 2}})
  const canvas = root(page).locator('.refChartCanvas')
  await expect(canvas.locator('[data-edge="above"]', {hasText: 'TP3'})).toHaveText(/^↑ TP3 170\.72[12]/)
  await expect(canvas.locator('[data-edge="below"]', {hasText: 'SL'})).toHaveText(/^↓ SL 42\.68/)
  await expect(canvas.locator('.chartLevel[data-level="TP3"], .chartLevel[data-level="SL"]')).toHaveCount(0)
  const before = await canvas.locator('svg').first().evaluate(svg => [svg.getAttribute('data-axis-low'), svg.getAttribute('data-axis-high')])
  expect(await canvas.locator('svg').first().evaluate(svg => [svg.getAttribute('data-axis-low'), svg.getAttribute('data-axis-high')])).toEqual(before)
})

for (const connected of [false, true]) test(`Locked navigation preserves all requests and authority, connected=${connected}`, async ({page}) => {
  const {requests, live} = await prepare(page, {connected})
  const toggle = root(page).getByRole('switch', {name: 'Otomatik işlem', exact: true})
  await expect(toggle).toBeDisabled()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(root(page).locator('.refConnection')).toContainText(connected ? 'BAĞLI' : 'BAĞLANTI YOK')
  if (!connected) await expect(root(page).locator('.refConnection i')).toHaveCSS('background-color', 'rgb(137, 154, 156)')
  const before = [...requests], serialized = JSON.stringify(live)
  await root(page).getByRole('button', {name: 'Auto Trade neden kilitli?'}).click()
  await expect(root(page).locator('.refNotice')).toBeVisible()
  await expect(root(page).locator('.refNotice')).toContainText(connected ? '24 saatlik izin sona erdi.' : 'Canlı hesap bağlantısı gerekli.')
  expect(requests).toEqual(before)
  await root(page).getByRole('button', {name: 'Otomatik işlemi aç', exact: true}).click()
  await expect(page).toHaveURL(/tab=canli/)
  await expect(page.locator('#master-trade-auto-trade')).toBeFocused()
  await expect(page.locator('#master-trade-auto-trade')).toContainText('ŞİMDİ YAPMAN GEREKEN')
  await expect(page.locator('.liveConfirm')).toHaveCount(0)
  expect(requests).toEqual(before)
  expect(JSON.stringify(live)).toBe(serialized)
})

test('Running but locked automation never shows a green active switch', async ({page}) => {
  await prepare(page, {running: true})
  await expect(root(page).getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(root(page).getByRole('switch')).toBeDisabled()
  await expect(root(page).locator('.refAutoTrade')).toContainText('YALNIZCA TARAMA · KİLİTLİ')
})

test('Ready toggle is navigation only even with all existing gates satisfied', async ({page}) => {
  const {requests, live} = await prepare(page, {ready: true})
  await expect(root(page).getByRole('switch')).toBeEnabled()
  const before = [...requests], serialized = JSON.stringify(live)
  await root(page).getByRole('switch').click()
  await expect(page.locator('#master-trade-auto-trade')).toBeFocused()
  expect(requests).toEqual(before)
  expect(JSON.stringify(live)).toBe(serialized)
  await expect(page.locator('.liveConfirm')).toHaveCount(0)
})

for (const fields of [{armed: false}, {consent: {active: false}}, {authorization: {valid: false}}, {policy_acknowledged: false}, {emergency: {active: true}}]) test(`Missing safety gate disables the presentation toggle: ${JSON.stringify(fields)}`, async ({page}) => {
  await prepare(page, {ready: true, running: true, fields})
  await expect(root(page).getByRole('switch')).toBeDisabled()
  await expect(root(page).getByRole('switch')).toHaveAttribute('aria-checked', 'false')
})

test('Non-premium levels remain blurred and open only the existing premium card', async ({page}) => {
  const {requests} = await prepare(page, {premium: false, ready: true})
  await expect(root(page).locator('.refAdvisoryAccordion, .refConditionRow, .refCheckRow, .refScoreGrid, .refCaseTabs')).toHaveCount(0)
  await expect(root(page).getByRole('switch')).toBeDisabled()
  await expect(root(page).locator('.refTargets')).toHaveAttribute('data-locked', 'true')
  await expect(root(page).locator('.refTargets strong').first()).toHaveCSS('filter', 'blur(3px)')
  await expect(root(page).locator('.masterTradeChartPills > span')).toHaveCount(1)
  const before = [...requests]
  await root(page).getByRole('button', {name: 'Olası hedefler · Premium'}).click()
  await expect(page.getByRole('dialog', {name: /Giriş \/ SL \/ TP seviyeleri .*açılır/})).toBeVisible()
  expect(requests).toEqual(before)
})

test('Actual targets, two-decimal prices and the safety note remain honest', async ({page}) => {
  await prepare(page, {lang: 'en'})
  const analysis = previewAnalysis()
  expect(await root(page).locator('.refTargets strong').allTextContents()).toEqual([analysis.tp1, analysis.tp2, analysis.tp3, analysis.stop_loss].map(value => value!.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})))
  await expect(panel(page)).toContainText(analysisPrice(previewPrice).slice(0, 2))
})

test('Unavailable data explicitly shows no analysis without fictitious report bullets or meters', async ({page}) => {
  await prepare(page, {unavailable: true})
  await expect(root(page).locator('.refDecisionBadge')).toHaveText('Analiz yok')
  await page.clock.runFor(60000)
  await expect(root(page).locator('.refChartEmpty')).toContainText('Bu sembol için yeterli veri yok')
  await expect(root(page).locator('.refChartCanvas svg[aria-label]')).toHaveCount(0)
  await expect(root(page).locator('.refReasons')).toHaveText('—')
  for (const label of ['TEKNİK SKOR', 'FIRSAT']) {
    const tile = root(page).locator('.masterTradeMetricTile').filter({hasText: label})
    await expect(tile.locator('strong')).toHaveText('—')
    await expect(tile.locator('.masterTradeMetricVisual')).toHaveText('—')
    await expect(tile.locator('.masterTradeMiniMeter')).toHaveCount(0)
  }
})

for (const failure of [
  {name: 'short candle history', status: 422, detail: 'Analiz için yeterli mum verisi yok', message: 'Bu sembol için yeterli veri yok (Analiz için yeterli mum verisi yok).'},
  {name: 'inactive exchange symbol', status: 400, detail: 'Invalid symbol.', message: 'borsada aktif sembol bulunamadı'},
  {name: 'backend unavailable', status: 503, detail: 'Binance Futures sunucusuna ulaşılamadı', message: 'Binance Futures sunucusuna ulaşılamadı'},
  {name: 'preview without fixture', status: 422, detail: 'Önizleme: bu sembol için örnek veri yok', code: 'PREVIEW_DATA_UNAVAILABLE', message: 'Önizleme: bu sembol için örnek veri yok'},
]) test(`Missing data has an honest placeholder and no action badge: ${failure.name}`, async ({page}) => {
  const {requests, live} = await prepare(page, {universe: true})
  await page.route('**/api/analysis/1000PEPEUSDT?**', route => route.fulfill({status: failure.status, json: {detail: failure.detail, ...('code' in failure ? {code: failure.code} : {})}}))
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('1000PEPE')
  await page.clock.runFor(150)
  await watch.locator('[data-symbol="1000PEPEUSDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refError')).toContainText(failure.message)
  await expect(root(page).locator('.refChartEmpty')).toContainText(failure.message)
  await expect(root(page).locator('.refDecisionBadge')).toHaveText('Analiz yok')
  await expect(root(page).locator('.refTargets strong')).toHaveText(['—', '—', '—', '—'])
  await expect(root(page).locator('.refChartCanvas svg[aria-label]')).toHaveCount(0)
  await expect(root(page).locator('.refReasons')).toHaveText('—')
  expect(live.armed).toBe(false)
  expect(live.real_trading_locked).toBe(true)
  expect(requests.filter(request => /^(POST|PUT|PATCH|DELETE) /.test(request) && !['POST /api/v25/risk/preview', 'POST /api/assistant/proactive/check-in'].includes(request))).toEqual([])
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('ETHUSDT')
  await page.clock.runFor(150)
  await watch.locator('[data-symbol="ETHUSDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refReportSymbol')).toContainText('ETHUSDT89%')
  await expect(root(page).locator('.refChartEmpty')).toHaveCount(0)
  await expect(root(page).locator('.refError')).toHaveCount(0)
})

test('Missing 4h history is an explicit partial MTF warning, not fabricated confirmation or missing main analysis', async ({page}) => {
  await prepare(page, {universe: true})
  await page.route('**/api/analysis/ETHUSDT?interval=4h', route => route.fulfill({status: 422, json: {detail: 'Analiz için yeterli mum verisi yok'}}))
  const watch = root(page).locator('.refMarketUniverse')
  await watch.locator('[data-symbol="ETHUSDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refReportSymbol')).toContainText('ETHUSDT89%')
  await expect(root(page).locator('.refError')).toContainText('MTF 4h: Bu sembol için yeterli veri yok')
  await expect(root(page).locator('.refMtfPills > span').last()).toContainText('4h —')
  await expect(root(page).locator('.refMtfStrip')).toContainText('4 / 4')
  await expect(root(page).locator('.refMtfPills > span')).toHaveCount(5)
  await expect(root(page).locator('.refDecisionBadge')).not.toHaveText('Analiz yok')
  await expect(root(page).locator('.refChartCanvas svg[aria-label]')).toHaveCount(1)
  await expect(root(page).locator('.refTargets strong').first()).toHaveText(analysisPrice(previewAnalysis('ETHUSDT').tp1))
})

for (const width of [1024, 390]) test(`Responsive reference layout at ${width}px keeps controls and all data reachable`, async ({page}) => {
  await prepare(page, {width})
  await expect(root(page)).toBeVisible()
  await expect(root(page).locator('.refMarketSearch')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (width === 390) {
    await expect(root(page).locator('.refRight')).toHaveCSS('max-height', 'none')
  } else await expect(root(page).locator('.refMarkets')).toHaveCSS('display', 'flex')
})

test('Explicit masterLayoutV2=0 preserves the original presentation', async ({page}) => {
  await prepare(page, {legacy: true})
  await expect(root(page)).toHaveCount(0)
  await expect(page.locator('.masterTradePage')).toBeVisible()
  await expect(page.locator('.decisionMtf')).toBeVisible()
})

test.describe('Shipping market scroll performance', () => {
for (const [width, height] of [[1440, 900], [1891, 953]]) test(`650-symbol universe stays virtual, lazily loads logos and scrolls at ${width}px`, async ({page}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-master-analysis-production', 'The native frame budget targets the shipping build, not development JSX stack instrumentation.')
  const assets = new Set<string>()
  const names = new Set([...coinManifest.map(coin => coin.symbol.toLowerCase()), ...Object.values(freshLogos.assets).map(entry => entry.file.split('/').pop()!.replace(/\.(svg|webp)$/, ''))])
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    const chunk = path.split('/').pop()?.match(/^(.+)-[\w-]{8}\.js$/)?.[1]
    if (/\/assets\/coins\/.*\.svg/.test(path) || chunk && names.has(chunk)) assets.add(path)
  })
  await prepare(page, {width, height, universe: true, nativeFrames: true})
  const watch = root(page).locator('.refMarketUniverse')
  const viewport = watch.locator('.refMarketViewport')
  await expect(watch.locator('.refMarketSearch h2')).toContainText('Tümü · 650')
  const extent = await viewport.evaluate(element => element.clientHeight)
  const bound = Math.ceil(extent / 52) + 5
  expect(await watch.locator('.refMarketRow').count()).toBeLessThanOrEqual(bound)
  expect(await watch.locator('.refMarketRow').evaluateAll(elements => elements.every(element => element.getBoundingClientRect().height === 52))).toBe(true)
  await expect.poll(() => watch.locator('img.coinIcon').count()).toBeGreaterThanOrEqual(10)
  expect(assets.size).toBeGreaterThanOrEqual(10)
  expect(assets.size).toBeLessThanOrEqual(bound + 2)
  const metrics = await viewport.evaluate(async element => {
    const deltas: number[] = [], mounted: number[] = [], baseline: number[] = [], work: number[] = []
    let previous = performance.now()
    for (let index = 0; index < 20; index++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const now = performance.now()
      baseline.push(now - previous); previous = now
    }
    const maxScroll = element.scrollHeight - element.clientHeight
    for (let index = 0; index < 60; index++) {
      const start = performance.now()
      element.scrollTop = index / 59 * maxScroll
      work.push(performance.now() - start)
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const now = performance.now()
      deltas.push(now - previous); previous = now
      mounted.push(element.querySelectorAll('.refMarketRow').length)
    }
    const sorted = deltas.slice(1).sort((a, b) => a - b)
    return {frames: deltas.length, p95FrameMs: sorted[Math.floor(sorted.length * .95)], maxFrameMs: Math.max(...sorted), maxMounted: Math.max(...mounted), total: 650, nativeClock: /\[native code\]/.test(performance.now.toString()), baselineP95Ms: baseline.sort((a, b) => a - b)[18], maxScrollWriteMs: Math.max(...work)}
  })
  await testInfo.attach('market-scroll-metrics', {body: Buffer.from(JSON.stringify(metrics)), contentType: 'application/json'})
  console.log(`MARKET_SCROLL_${width} ${JSON.stringify(metrics)}`)
  expect(metrics.nativeClock).toBe(true)
  expect(metrics.maxMounted).toBeLessThanOrEqual(bound)
  expect(metrics.p95FrameMs).toBeLessThan(50)
  await expect(watch.locator('[data-symbol="TOKEN0636USDT"]')).toBeVisible()
  await viewport.evaluate(element => {element.scrollTop = 0})
  await expect(watch.locator('[data-symbol="BTCUSDT"]')).toBeVisible()
  await geometry(page)
  const directory = process.env.MASTER_ANALYSIS_SCREENSHOTS
  const greeting = page.getByRole('button', {name: 'Kais AI karşılama balonunu kapat'})
  if (await greeting.isVisible()) await greeting.click()
  if (directory) await page.screenshot({path: join(directory, `master-market-universe-${width}.png`)})
})
})

test('Universe search is debounced, full names work, filters and sorts never invent scanner scores', async ({page}) => {
  await prepare(page, {universe: true})
  const watch = root(page).locator('.refMarketUniverse'), input = watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/})
  expect(await watch.locator('.refMarketFilters').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await input.fill('btc')
  await expect(watch.locator('.refMarketSearch h2')).toContainText('650')
  await page.clock.runFor(149)
  await expect(watch.locator('.refMarketSearch h2')).toContainText('650')
  await page.clock.runFor(1)
  await expect(watch.locator('.refMarketRow')).toHaveCount(2)
  await expect(watch.locator('[data-symbol="BTCDOMUSDT"] .refMarketScore')).toHaveText('—')
  await input.fill('ethereum'); await page.clock.runFor(150)
  await expect(watch.locator('.refMarketRow')).toHaveCount(1)
  await expect(watch.locator('[data-symbol="ETHUSDT"]')).toBeVisible()
  await input.fill('1000'); await page.clock.runFor(150)
  await expect(watch.locator('[data-symbol="1000SHIBUSDT"] .coinIcon')).toHaveAttribute('data-asset', 'SHIB')
  await expect(watch.locator('[data-symbol="1000PEPEUSDT"] .coinIcon')).toHaveAttribute('data-asset', 'PEPE')
  await expect(watch.locator('[data-symbol="1000SHIBUSDT"] .refMarketPrice strong')).toHaveText('$0.01913')
  await input.fill('unknown-absent'); await page.clock.runFor(150)
  await expect(watch.getByText('Sonuç bulunamadı')).toBeVisible()
  await input.fill(''); await page.clock.runFor(150)
  await watch.getByRole('button', {name: 'Skorlu', exact: true}).click()
  await expect(watch.locator('.refMarketSearch h2')).toContainText('Skorlu · 10')
  await expect(watch.locator('.refMarketScore i')).toHaveCount(10)
  for (const [filter, predicate] of [['Yükselenler', (row: ReturnType<typeof previewUniverse>[number]) => row.change > 0], ['Düşenler', (row: ReturnType<typeof previewUniverse>[number]) => row.change < 0]] as const) {
    await watch.getByRole('button', {name: filter, exact: true}).click()
    await expect(watch.locator('.refMarketSearch h2')).toContainText(`${filter} · ${previewUniverse().filter(predicate).length}`)
  }
  await watch.getByRole('button', {name: 'Tümü', exact: true}).click()
  await watch.getByRole('button', {name: 'BTCUSDT favori', exact: true}).focus()
  await watch.locator('.refMarketViewport').evaluate(element => {element.scrollTop = 5000})
  await expect(watch.locator('.refMarketViewport')).toBeFocused()
  for (const sort of ['24s %', 'Hacim', 'A-Z']) {
    await watch.getByRole('combobox', {name: 'Piyasa sıralaması'}).selectOption(sort)
    const rows = previewUniverse().sort((a, b) => sort === 'A-Z' ? a.symbol.localeCompare(b.symbol, 'en') : (sort === '24s %' ? b.change - a.change : b.volume - a.volume) || a.symbol.localeCompare(b.symbol, 'en'))
    await watch.locator('.refMarketViewport').evaluate(element => {element.scrollTop = 0})
    await expect(watch.locator('.refMarketRow').first()).toHaveAttribute('data-symbol', rows[0].symbol)
  }
})

test('Bundled manifest resolves multiplier logos and explicit index proxy without changing the symbol', async ({page}) => {
  const {requests} = await prepare(page, {universe: true})
  const watch = root(page).locator('.refMarketUniverse')
  const input = watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/})
  await input.fill('1000'); await page.clock.runFor(150)
  for (const [symbol, asset] of [['1000PEPEUSDT', 'PEPE'], ['1000SHIBUSDT', 'SHIB']]) {
    const image = watch.locator(`[data-symbol="${symbol}"] img.coinIcon`)
    await expect(image).toHaveAttribute('data-asset', asset)
    await expect(image).toHaveAttribute('data-logo-source', 'manifest')
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(64)
    await expect(image).toHaveAttribute('loading', 'lazy')
    expect(await image.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  }
  await input.fill('btc'); await page.clock.runFor(150)
  const index = watch.locator('[data-symbol="BTCDOMUSDT"] img.coinIcon')
  await expect(index).toHaveAttribute('data-asset', 'BTCDOM')
  await expect(index).toHaveAttribute('data-logo-asset', 'BTC')
  await expect(index).toHaveAttribute('title', /dominance index/)
  await watch.locator('[data-symbol="BTCDOMUSDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refReportSymbol')).toContainText('BTCDOMUSDT')
  await expect.poll(() => requests.includes('GET /api/analysis/BTCDOMUSDT')).toBe(true)
  expect(requests.includes('POST /api/v25/auto/start')).toBe(false)
})

test('Failed images descend from generated to legacy to centered avatar without changing authority', async ({page}) => {
  const {requests, live} = await prepare(page)
  const row = root(page).locator('[data-symbol="BTCUSDT"]')
  await expect(row.locator('img.coinIcon')).toHaveAttribute('data-logo-source', 'manifest')
  await row.locator('img.coinIcon').evaluate(element => element.dispatchEvent(new Event('error')))
  await expect(row.locator('img.coinIcon')).toHaveAttribute('data-logo-source', 'legacy')
  await row.locator('img.coinIcon').evaluate(element => element.dispatchEvent(new Event('error')))
  await expect(row.locator('svg.coinIcon[data-fallback]')).toBeVisible()
  await expect(row.locator('svg.coinIcon text')).toHaveAttribute('dominant-baseline', 'central')
  await expect(row.locator('.refMarketSelect')).toHaveAttribute('aria-pressed', 'true')
  expect(live.real_trading_locked).toBe(true)
  expect(requests.filter(request => /^POST .*\/(?:auto|arm|orders|execute|consent)/.test(request))).toEqual([])
})

test('Synthetic performance symbols are labeled TEST and fixtures never enter the real logo manifest', async ({page}) => {
  await prepare(page, {universe: true})
  const watch = root(page).locator('.refMarketUniverse')
  await expect(watch.getByRole('note')).toContainText('OFFLINE TEST')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('TOKEN0000')
  await page.clock.runFor(150)
  await expect(watch.locator('[data-symbol="TOKEN0000USDT"] small').first()).toContainText('TEST ·')
  await expect(watch.locator('[data-symbol="TOKEN0000USDT"] svg.coinIcon[data-fallback]')).toBeVisible()
  expect(freshLogos.symbols.every(symbol => !/^TOKEN\d{4}USDT$/.test(symbol))).toBe(true)
})

test('Unavailable local logo module uses the same deterministic avatar in list and report', async ({page}) => {
  let failures = 0
  await page.route('**/src/assets/coins/generated/pepe.svg*', route => {failures++; return route.abort()})
  await prepare(page, {universe: true})
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('1000PEPE')
  await page.clock.runFor(150)
  await expect.poll(() => failures).toBeGreaterThan(0)
  const avatar = watch.locator('[data-symbol="1000PEPEUSDT"] svg.coinIcon[data-fallback]')
  await expect(avatar).toBeVisible()
  await expect(avatar.locator('text')).toHaveText('P')
  await watch.locator('[data-symbol="1000PEPEUSDT"] .refMarketSelect').click()
  const report = root(page).locator('.refReportSymbol svg.coinIcon[data-fallback]')
  await expect(report).toHaveAttribute('data-asset', 'PEPE')
  expect(await avatar.locator('circle').getAttribute('fill')).toBe(await report.locator('circle').getAttribute('fill'))
})

test('Market favorites persist only for the authenticated owner and denied storage is explicit', async ({page}) => {
  await prepare(page, {universe: true, userId: 'favorite-owner-a'})
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('button', {name: 'BTCUSDT favori', exact: true}).click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('protrebot:master-market-favorites:favorite-owner-a')!))).toEqual(['BTCUSDT'])
  await watch.getByRole('button', {name: 'Favoriler', exact: true}).click()
  await expect(watch.locator('.refMarketRow')).toHaveCount(1)
  await page.reload({waitUntil: 'domcontentloaded'})
  await expect.poll(async () => {await page.clock.runFor(100); return watch.getByRole('button', {name: 'BTCUSDT favori', exact: true}).isVisible()}).toBe(true)
  await expect(watch.getByRole('button', {name: 'BTCUSDT favori', exact: true})).toHaveAttribute('aria-pressed', 'true')
  await page.route('**/api/v22/{profile,session}', route => route.fulfill({json: {user: {id: 'favorite-owner-b', role: 'OWNER', active: true, email_verified: true}, access: {canAccessMasterTrade: true, isPremium: true}}}))
  await page.reload({waitUntil: 'domcontentloaded'})
  await expect.poll(async () => {await page.clock.runFor(100); return watch.getByRole('button', {name: 'BTCUSDT favori', exact: true}).isVisible()}).toBe(true)
  await expect(watch.getByRole('button', {name: 'BTCUSDT favori', exact: true})).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => {Storage.prototype.setItem = () => {throw new DOMException('Storage denied', 'SecurityError')}})
  await watch.getByRole('button', {name: 'BTCUSDT favori', exact: true}).click()
  await expect(watch.getByRole('alert')).toContainText('Storage denied')
  await expect(watch.getByRole('button', {name: 'BTCUSDT favori', exact: true})).toHaveAttribute('aria-pressed', 'false')
})

test('Selecting a previously unscored symbol uses the existing locked premium analysis flow without orders', async ({page}) => {
  const {requests} = await prepare(page, {universe: true, premium: false})
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('TOKEN0636')
  await page.clock.runFor(150)
  await expect(watch.locator('[data-symbol="TOKEN0636USDT"] .refMarketScore')).toHaveText('—')
  await watch.locator('[data-symbol="TOKEN0636USDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refReportSymbol')).toContainText('TOKEN0636USDT')
  await expect.poll(() => requests.includes('GET /api/analysis/TOKEN0636USDT')).toBe(true)
  await expect.poll(() => requests.includes('GET /api/klines/TOKEN0636USDT')).toBe(true)
  await expect(root(page).locator('.refMetrics > article').first()).toContainText('$64.60')
  await expect(watch.locator('.refWatchlist h2')).toContainText('TOKEN0636USDT')
  await expect(root(page).locator('.refAutoTrade')).toContainText('Kilitli')
  await expect(root(page).locator('.refTargets')).toHaveAttribute('data-locked', 'true')
  await expect(root(page).locator('.refTargets strong').first()).toHaveCSS('filter', 'blur(3px)')
  expect(requests.filter(request => /^(POST|PUT|PATCH|DELETE) /.test(request) && !['POST /api/v25/risk/preview', 'POST /api/assistant/proactive/check-in'].includes(request))).toEqual([])
})

test('Bulk quote polling respects stale errors, retry delay and unchanged scanner scope', async ({page}) => {
  const urls: URL[] = []
  page.on('request', request => {if (new URL(request.url()).pathname.startsWith('/api/')) urls.push(new URL(request.url()))})
  await prepare(page, {universe: true})
  const bulk = () => urls.filter(url => url.pathname === '/api/markets' && url.searchParams.get('all') === 'true').length
  const before = bulk()
  await page.route('**/api/markets?all=true', route => route.fulfill({status: 503, headers: {'Retry-After': '120'}, json: {detail: 'Offline outage'}}))
  await page.clock.runFor(3000)
  await expect(root(page).locator('.refMarketUniverse').getByRole('status')).toContainText('HTTP 503')
  await expect(root(page).locator('.refMarketSearch h2')).toContainText('650')
  expect(bulk()).toBe(before + 1)
  await page.clock.runFor(9000)
  expect(bulk()).toBe(before + 1)
  expect(urls.filter(url => url.pathname === '/api/analysis-universe').every(url => url.searchParams.get('limit') === '40')).toBe(true)
  expect(urls.filter(url => url.pathname.startsWith('/api/analysis/')).every(url => url.pathname.endsWith('/BTCUSDT'))).toBe(true)
  expect(urls.some(url => url.pathname === '/api/markets' && url.searchParams.get('limit') === '50')).toBe(true)
  expect(urls.filter(url => url.pathname === '/api/markets').every(url => !url.searchParams.has('symbol'))).toBe(true)
})

test('Bulk updates pause offscreen and never overlap a slow request', async ({page}) => {
  await prepare(page, {universe: true})
  let count = 0
  let release: (() => void) | undefined
  await page.route('**/api/markets?all=true', async route => {
    count++
    await new Promise<void>(resolve => {release = resolve})
    await route.fulfill({json: previewUniverse()})
  })
  await page.evaluate(() => Object.defineProperty(document, 'hidden', {configurable: true, get: () => true}))
  await page.clock.runFor(9000)
  expect(count).toBe(0)
  await page.evaluate(() => {Object.defineProperty(document, 'hidden', {configurable: true, get: () => false}); document.dispatchEvent(new Event('visibilitychange'))})
  await expect.poll(() => count).toBe(1)
  await page.clock.runFor(9000)
  expect(count).toBe(1)
  expect(release).toBeDefined()
  release?.()
  await expect(root(page).locator('.refMarketSearch h2')).toContainText('650')
  await page.route('**/api/markets?all=true', route => route.fulfill({headers: {'X-Market-Stale': '1'}, json: previewUniverse()}))
  await page.clock.runFor(3000)
  await expect(root(page).locator('.refMarketUniverse').getByRole('status')).toContainText('güncel değil')
})

for (const symbol of ['1000PEPEUSDT', '1000SHIBUSDT', 'BTCDOMUSDT']) test(`Non-scanner ${symbol} shares its bulk quote, full report and guarded order symbol`, async ({page}) => {
  const urls: URL[] = []
  page.on('request', request => {if (new URL(request.url()).pathname.startsWith('/api/')) urls.push(new URL(request.url()))})
  const {requests, live} = await prepare(page, {universe: true})
  const rows = previewUniverse()
  const row = rows.find(item => item.symbol === symbol)!
  const price = row.price * 1.0123
  await page.route('**/api/markets?all=true', route => route.fulfill({json: rows.map(item => item.symbol === symbol ? {...item, price, change: -3.75, volume: 987654321} : item)}))
  await page.route(`**/api/analysis/${symbol}?**`, route => route.fulfill({json: {...previewAnalysis(symbol), confidence: 73}}))
  await page.clock.runFor(3000)
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill(symbol)
  await page.clock.runFor(150)
  await expect(watch.locator(`[data-symbol="${symbol}"] .refMarketScore`)).toHaveText('—')
  await watch.locator(`[data-symbol="${symbol}"] .refMarketSelect`).click()
  await expect(root(page).locator('.refReportSymbol')).toContainText(`${symbol}73%`)
  const priceCard = root(page).locator('.refMetrics > article').first()
  await expect(priceCard).toContainText(analysisPrice(price))
  await expect(priceCard).toContainText('-3.75%')
  await expect(priceCard.getByLabel('24 saat hacim')).toHaveAttribute('title', '987,654,321.00 USDT · 24h')
  await expect(root(page).locator('.refOhlc')).toContainText(`${symbol} · 15m`)
  await expect(root(page).getByLabel(`${symbol} 15m candlestick chart`)).toBeVisible()
  await expect(root(page).locator('.refTargets strong').first()).toHaveText(analysisPrice(previewAnalysis(symbol).tp1))
  await expect(root(page).locator('.refIndicatorGrid')).toContainText('58.00')
  await expect(root(page).locator('.refIndicatorGrid > article').nth(3)).toContainText(analysisValue(previewAnalysis(symbol).macd))
  await expect(root(page).locator('.refMtfStrip')).toContainText('5 / 5')
  const intervals = urls.filter(url => url.pathname === `/api/analysis/${symbol}`).map(url => url.searchParams.get('interval'))
  expect(new Set(intervals)).toEqual(new Set(['1m', '5m', '15m', '1h', '4h']))
  expect(urls.filter(url => url.pathname === '/api/analysis-universe').every(url => url.searchParams.get('limit') === '40')).toBe(true)
  expect(urls.filter(url => url.pathname.startsWith('/api/analysis/')).every(url => ['/api/analysis/BTCUSDT', `/api/analysis/${symbol}`].includes(url.pathname))).toBe(true)
  await root(page).getByRole('tab', {name: 'Canlı İşlem', exact: true}).click()
  await page.locator('.liveWsStepper button').nth(3).click()
  await expect(page.locator('.liveUxManual .liveWsCoinBtn b')).toHaveText(symbol)
  await expect(page.locator('.liveUxManual')).toHaveAttribute('data-locked', 'true')
  expect(live.armed).toBe(false)
  expect(live.real_trading_locked).toBe(true)
  expect(requests.filter(request => /^(POST|PUT|PATCH|DELETE) /.test(request) && !['POST /api/v25/risk/preview', 'POST /api/assistant/proactive/check-in'].includes(request))).toEqual([])
})

test('Changing coins hides the old report immediately and ignores its late response', async ({page}) => {
  await prepare(page, {universe: true})
  let release: (() => void) | undefined
  let pending = false
  await page.route('**/api/analysis/1000PEPEUSDT?**', async route => {
    if (new URL(route.request().url()).searchParams.get('interval') === '15m') {
      pending = true
      await new Promise<void>(resolve => {release = resolve})
    }
    await route.fulfill({json: {...previewAnalysis('1000PEPEUSDT'), confidence: 61}})
  })
  const watch = root(page).locator('.refMarketUniverse')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('1000')
  await page.clock.runFor(150)
  await watch.locator('[data-symbol="1000PEPEUSDT"] .refMarketSelect').click()
  await expect.poll(() => pending).toBe(true)
  await expect(root(page).locator('.refReportSymbol')).toContainText('1000PEPEUSDT—')
  await expect(root(page).locator('.refTargets strong').first()).toHaveText('—')
  await expect(root(page).locator('.refOhlc')).not.toContainText('BTCUSDT')
  await expect(root(page).locator('.refMtfStrip')).not.toContainText('5 / 5')
  await watch.getByRole('textbox', {name: /^(Search markets|Piyasa ara)$/}).fill('1000SHIB')
  await page.clock.runFor(150)
  await watch.locator('[data-symbol="1000SHIBUSDT"] .refMarketSelect').click()
  await expect(root(page).locator('.refReportSymbol')).toContainText('1000SHIBUSDT89%')
  expect(release).toBeDefined()
  release?.()
  await page.clock.runFor(1000)
  await expect(root(page).locator('.refReportSymbol')).toContainText('1000SHIBUSDT89%')
  await expect(root(page).locator('.refTargets strong').first()).toHaveText(analysisPrice(previewAnalysis('1000SHIBUSDT').tp1))
})

for (const width of [1024, 390]) test(`650-symbol universe uses a bounded horizontal strip at ${width}px`, async ({page}) => {
  await prepare(page, {width, universe: true})
  const watch = root(page).locator('.refMarketUniverse'), viewport = watch.locator('.refMarketViewport')
  await expect(viewport).toHaveCSS('overflow-x', 'auto')
  await expect(viewport).toHaveCSS('overflow-y', 'hidden')
  expect(await watch.locator('.refMarketRow').count()).toBeLessThanOrEqual(Math.ceil(await viewport.evaluate(element => element.clientWidth) / 260) + 5)
  await viewport.evaluate(element => {element.scrollLeft = element.scrollWidth})
  await expect(watch.locator('[data-symbol="TOKEN0636USDT"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const positions = await watch.evaluate(element => ({search: element.querySelector('.refMarketSearch')!.getBoundingClientRect().bottom, strip: element.querySelector('.refVirtualWatchlist')!.getBoundingClientRect().top}))
  expect(positions.search).toBeLessThanOrEqual(positions.strip)
})
