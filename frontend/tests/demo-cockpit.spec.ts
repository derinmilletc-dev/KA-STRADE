import {expect, test, type Page} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'
import {demoStatus} from './helpers/demo-api'

// Güncel Demo İşlem ekranı: canlıyla aynı kokpit ve ayrı Bağlantı sekmesi (üretim derlemesi).
const root = 'http://127.0.0.1:4176'

async function openDemo(page: Page, configured: boolean, testStatus = 200, extra: Record<string, unknown> = {}) {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.fallback() : route.abort())
  await page.routeWebSocket('**/*', socket => socket.close())
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const state = await mockAssistant(page)
  await page.addInitScript(() => sessionStorage.setItem('protrebot-v25-session', 'cookie-session:assistant-member'))
  const mutations: string[] = []
  const live: string[] = []
  page.on('request', request => { if (request.url().includes('/api/v25/') && request.method() !== 'GET') live.push(request.url()) })
  await page.route('**/api/binance-demo/status', route => route.fulfill({json: {...demoStatus, configured, connected: configured}}))
  await page.route('**/api/binance-demo/cockpit/status', route => route.fulfill({json: {
    connected: configured, real_trading_locked: false, armed: false, live_auto_trade: false, recovery_ready: true,
    credentials: {configured}, stream: {status: 'DISCONNECTED'}, readiness: {ready: false, gates: []},
    policy: {allowed_symbols: ['BTCUSDT']}, scanner: {}, events: [], account: configured ? {wallet_balance: 1234.5, available_balance: 987.6} : {}, ...extra,
  }}))
  await page.route('**/api/exchange-connections/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api', '')
    if (route.request().method() === 'GET') return route.fallback()
    mutations.push(path)
    await route.fulfill(testStatus === 200 ? {json: {ok: true}} : {status: testStatus, json: {detail: 'Sentetik Demo bağlantı hatası'}})
  })
  await page.route('**/api/binance-demo/connect', async route => {
    mutations.push('/binance-demo/connect')
    await route.fulfill({json: {ok: true}})
  })
  if (Object.keys(extra).length) {
    // Master Trade üyesi: çalışan botun tam ekranı.
    const user = {id: 'assistant-member', role: 'CUSTOMER', active: true, email_verified: true, email: 'member@example.test', display_name: 'UI Test Member'}
    for (const path of ['session', 'profile']) await page.route(`**/api/v22/${path}`, route => route.fulfill({json: {user, access: {canAccessMasterTrade: true, canExecuteLive: true, canExecuteMasterTrade: true, isPremium: true}}}))
    await page.route('**/api/v22/subscription', route => route.fulfill({json: {status: 'ACTIVE', plan: 'MASTER_MODE', master_trade_access: true}}))
  }
  await page.goto(root)
  // Ana sayfa düzeni sık değiştiği için ekrana uygulamanın kendi gezinme olayıyla geçilir.
  await expect(page.locator('main.v26App')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('protrebot-navigate', {detail: 'trading'})))
  await expect(page.getByRole('region', {name: /Binance Futures Demo (Köprüsü|Bridge)/})).toBeVisible()
  return {state, mutations, live, errors}
}

async function openConnection(page: Page) {
  await page.getByRole('tab', {name: 'Bağlantı', exact: true}).click()
  const panel = page.getByRole('region', {name: 'Demo bağlantı', exact: true})
  await expect(panel).toBeVisible()
  return panel
}

for (const width of [1440, 390]) {
  test(`Demo cockpit at ${width}px opens without live requests or mutations`, async ({page}) => {
    const fixture = await openDemo(page, true)
    await page.setViewportSize({width, height: 900})
    await expect(page.getByRole('region', {name: 'Demo işlem kokpiti'})).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    expect(fixture.live).toEqual([])
    expect(fixture.mutations).toEqual([])
    expect(fixture.state.requests.filter(request => !request.startsWith('GET ') && /order|arm|auto\/start/.test(request))).toEqual([])
    expect(fixture.errors).toEqual([])
  })
}

test('Demo key form fits a phone and testing keys never saves or orders', async ({page}) => {
  const fixture = await openDemo(page, false)
  await page.setViewportSize({width: 390, height: 844})
  const panel = await openConnection(page)
  const fields = [panel.getByLabel('API anahtarı'), panel.getByPlaceholder('Gizli anahtarı yapıştır')]
  for (const field of fields) {
    await field.fill('SyntheticDemoKey1234567890')
    const bounds = (await field.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  }
  await panel.getByRole('checkbox').check()
  await panel.getByRole('button', {name: /test et/i}).click()
  await expect(panel).toContainText('Hesap bağlı değil')
  await expect.poll(() => fixture.mutations).toEqual(['/exchange-connections/test'])
  expect(fixture.live).toEqual([])
  expect(fixture.errors).toEqual([])
})

test('A failed Demo key check is shown as an error and nothing is saved', async ({page}) => {
  const fixture = await openDemo(page, false, 503)
  const panel = await openConnection(page)
  await panel.getByLabel('API anahtarı').fill('SyntheticDemoKey1234567890')
  await panel.getByPlaceholder('Gizli anahtarı yapıştır').fill('SyntheticDemoSecret1234567890')
  await panel.getByRole('checkbox').check()
  await panel.getByRole('button', {name: /test et/i}).click()
  await expect(page.locator('.demoMessage-error')).toContainText('Sentetik Demo bağlantı hatası')
  await expect(page.locator('.demoMessage-error')).toBeVisible()
  expect(fixture.mutations).toEqual(['/exchange-connections/test'])
  expect(fixture.errors).toEqual([])
})

for (const locale of ['tr', 'en']) {
  test(`Phone shows why no Demo trade was opened (${locale})`, async ({page}) => {
    await page.addInitScript(value => localStorage.setItem('kt_lang', value), locale)
    await page.setViewportSize({width: 390, height: 844})
    const now = Date.now()
    const scanner = {
      stage: 'SCAN_COMPLETE', last_scan_at: new Date(now - 60_000).toISOString(), scanned_symbol_count: 55, candidate_count: 0,
      last_24h: {scans: 10, candidates: 0, trades: 0}, rejection_counts: {signal_conditions: 50, market_shortlist: 5},
      near_misses: [{symbol: 'SOLUSDT', reason_code: 'signal_conditions', confidence: 79, confidence_threshold: 74, failed_checks: ['kais2_confidence', 'momentum_15m']}],
      check_counts: {direction: 30, kais2_confidence: 18, mtf: 12, trap: 2}, last_failure: null,
    }
    await openDemo(page, true, 200, {
      demo: true, armed: true, policy_acknowledged: true, execution_state: 'ARMED', daily: {realized_pnl: 0, entries: 0, unverified_closures: 0},
      consent: {active: true, scope_match: true}, authorization: {valid: true, scope_match: true}, readiness: {ready: true, gates: []}, live_auto_trade: true, auto_session_until: new Date(now + 3_600_000).toISOString(), scanner,
      original_v2_live: {available: true, demo: true, enabled: true, paused: false, symbols: [], fill_lock: null, risk_revision: 1, daily: {loss: 0, limit: 50, locked: false}, session: {active: true, remaining_seconds: 3600}, scanner},
    })
    const card = page.getByTestId('why-no-trade')
    await expect(card).toBeVisible()
    await expect(card).toContainText('SOL')
    await expect(card.getByRole('listitem')).toHaveCount(5)
    await expect(card).toContainText(locale === 'en' ? 'WHY WAS NO TRADE OPENED?' : 'NEDEN İŞLEM AÇILMADI?')
    await expect(card).toContainText('30/55')
    await expect(card).toContainText('79/100')
    await expect(card).toContainText(locale === 'en' ? 'Confidence score below 86' : 'Güven puanı 86 altında')
    if (locale === 'en') expect(await card.innerText()).not.toMatch(/[çğıöşüÇĞİÖŞÜ]/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({path: `/tmp/why-${locale}.png`})
  })
}
