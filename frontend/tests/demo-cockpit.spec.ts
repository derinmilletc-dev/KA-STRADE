import {expect, test, type Page} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'
import {demoStatus} from './helpers/demo-api'

// Güncel Demo İşlem ekranı: canlıyla aynı kokpit ve ayrı Bağlantı sekmesi (üretim derlemesi).
const root = 'http://127.0.0.1:4176'

async function openDemo(page: Page, configured: boolean, testStatus = 200) {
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
    policy: {allowed_symbols: ['BTCUSDT']}, scanner: {}, events: [], account: configured ? {wallet_balance: 1234.5, available_balance: 987.6} : {},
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
  await page.goto(root)
  // Ana sayfa düzeni sık değiştiği için ekrana uygulamanın kendi gezinme olayıyla geçilir.
  await expect(page.locator('main.v26App')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('protrebot-navigate', {detail: 'trading'})))
  await expect(page.getByRole('region', {name: 'Binance Futures Demo Köprüsü'})).toBeVisible()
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
