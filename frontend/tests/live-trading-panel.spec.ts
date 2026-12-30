import {expect, Page, test} from '@playwright/test'

type LiveStatus = {
  live_auto_trade: boolean
  real_trading_locked: boolean
  armed: boolean
  readinessReady: boolean
  policyAcknowledged?: boolean
  authorizationValid?: boolean
  authorizationReason?: string
  interval?: string
}

// Gerçek ürün yolu kök uygulamadır (4174); frontend/ kabuğu yalnız geliştirme düzeneği.
test.use({baseURL: 'http://127.0.0.1:4174'})

const statusFixture = (state: LiveStatus) => ({
  live_auto_trade: state.live_auto_trade,
  real_trading_locked: state.real_trading_locked,
  armed: state.armed,
  connected: true,
  recovery_ready: true,
  recovery_error: null,
  reconciliation_required: false,
  execution_state: 'READY',
  emergency: {active: false},
  readiness: {
    ready: state.readinessReady,
    gates: [
      {key: 'policy', label: 'policy', passed: state.policyAcknowledged === true},
      {key: 'risk', label: 'risk', passed: state.readinessReady},
      {key: 'protection', label: 'protection', passed: state.readinessReady},
    ],
  },
  account: {positions: [], open_orders: []},
  plans: [],
  stream: {status: 'CANLI'},
  credentials: {configured: true, fingerprint: 'fixture'},
  consent: {active: true, expires_at: '2099-01-01T00:00:00Z'},
  authorization: {valid: state.authorizationValid !== false, expires_at: '2099-01-01T00:00:00Z', reason: state.authorizationReason || 'NONE', scope_match: state.authorizationValid !== false},
  policy_acknowledged: state.policyAcknowledged === true,
  policy: {interval: state.interval || '15m'},
  auto: {enabled: state.live_auto_trade},
})

const pill = (page: Page) => page.locator('.liveWsPill').first()
const openStep = async (page: Page, title: 'İzinler' | 'Otomatik işlem') => {
  const button = page.locator('.liveWsCardHead', {has: page.locator('b', {hasText: new RegExp(`^${title}$`)})})
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
}
const startButton = (page: Page) => page.locator('.masterTradeLiveAssistantActions').getByRole('button', {name: 'OTOMATİK İŞLEMİ BAŞLAT', exact: true})

const openPanelWithStatus = async (page: Page, state: LiveStatus, mutations: string[] = []) => {
  await page.addInitScript(() => sessionStorage.setItem('protrebot-v25-session', 'live-state-ui-test-session'))
  await page.routeWebSocket('**/*', socket => socket.close())
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      await route.abort()
      return
    }
    const path = url.pathname
    if (route.request().method() !== 'GET' && path.startsWith('/api/') && path !== '/api/v25/risk/preview') mutations.push(path)
    const user = {id: 'live-state-ui-owner', role: 'OWNER', active: true, email_verified: true}
    if (path === '/api/v22/session' || path === '/api/v22/profile') {
      await route.fulfill({json: {user, access: {canAccessMasterTrade: true, isPremium: true}}})
      return
    }
    if (route.request().url().includes('/v25/status')) {
      await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(statusFixture(state))})
      return
    }
    if (route.request().url().includes('/exchange-connections/status')) {
      await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({connections: {LIVE: {configured: true, active: true, fingerprint: 'fixture'}}, testnet: {configured: true}})})
      return
    }
    if (path.startsWith('/api/')) {
      await route.fulfill({json: path === '/api/markets' || path.startsWith('/api/klines/') ? [] : {}})
      return
    }
    await route.continue()
  })
  await page.goto('/master-trade?tab=canli')
  await expect(page.locator('.liveWsHero')).toBeVisible({timeout: 15000})
}

test('shows scanning-only while Auto Trade is enabled but execution is locked', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: true, real_trading_locked: true, armed: false, readinessReady: true})

  await expect(pill(page)).toHaveText('Sadece tarıyor')
})

test('shows running only when Auto Trade is enabled and execution is unlocked', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: true, real_trading_locked: false, armed: true, readinessReady: true})

  await expect(pill(page)).toHaveText('Çalışıyor')
})

test('shows ARMED before Auto Trade starts when the live lock is released', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: false, armed: true, readinessReady: true})

  await expect(pill(page)).toHaveText('Hazır (ARM açık)')
})

test('shows locked when Auto Trade is disabled and the live lock is closed', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false})

  await expect(pill(page)).toHaveText('Kilitli')
  await openStep(page, 'Otomatik işlem')
  await expect(startButton(page)).toBeDisabled()
})

test('uses the shared exposure ceiling and configurable liquidation buffer without implicit mutations', async ({page}) => {
  const mutations: string[] = []
  await openPanelWithStatus(page, {
    live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false,
  }, mutations)
  await openStep(page, 'Otomatik işlem')
  const exposure = page.getByRole('spinbutton', {name: /^En fazla maruziyet/})
  await expect(exposure).toHaveValue('350')
  await expect(exposure).toHaveAttribute('max', '1000')
  await page.getByRole('button', {name: 'Gelişmiş ayarlar', exact: true}).click()
  const buffer = page.getByRole('spinbutton', {name: /Tasfiye tamponu/})
  await expect(buffer).toHaveValue('0.5')
  await expect(buffer).toHaveAttribute('min', '0.05')
  await expect(buffer).toHaveAttribute('max', '5')
  await buffer.fill('0.75')
  await expect(buffer).toHaveValue('0.75')
  expect(mutations).toEqual([])
  const saving = page.waitForRequest(request => request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/v25/policy'))
  await page.getByRole('button', {name: 'Ayarları kaydet', exact: true}).click()
  await page.getByRole('dialog').getByLabel(/Riski anladım/).check()
  await page.getByRole('dialog').getByRole('button', {name: 'EVET', exact: true}).click()
  const request = await saving
  expect(request.postDataJSON().liquidation_buffer_pct).toBe(0.75)
  expect(request.postDataJSON().understood).toBe(true)
  expect(request.postDataJSON()).not.toHaveProperty('totp_code')
  expect(mutations.filter(path => !path.endsWith('/v25/policy'))).toEqual([])
})

test('keeps the consent action inactive while scoped authorization is valid', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false, authorizationValid: true})

  await openStep(page, 'İzinler')
  await expect(page.getByRole('button', {name: 'İzin verildi', exact: true})).toBeDisabled()
})

test('offers the consent action again when scoped authorization is invalid', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false, authorizationValid: false, authorizationReason: 'EXPIRED'})

  await openStep(page, 'İzinler')
  await expect(page.getByRole('button', {name: '24 SAAT İZİN VER', exact: true})).toBeEnabled()
  await expect(page.getByRole('button', {name: 'İzin verildi', exact: true})).toHaveCount(0)
})

test('shows policy acknowledgement unchecked until backend state is true', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false, policyAcknowledged: false})

  await openStep(page, 'İzinler')
  const checkbox = page.getByRole('checkbox', {name: 'Mevcut risk limitlerini onaylıyorum'})
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByRole('button', {name: 'LİMİTLERİ ONAYLA', exact: true})).toBeEnabled()
})

test('shows backend-acknowledged policy checked and prevents acknowledging it again', async ({page}) => {
  await openPanelWithStatus(page, {live_auto_trade: false, real_trading_locked: true, armed: false, readinessReady: false, policyAcknowledged: true})
  await openStep(page, 'İzinler')
  const checkbox = page.getByRole('checkbox', {name: 'Mevcut risk limitlerini onaylıyorum'})
  await expect(checkbox).toBeChecked()
  await expect(checkbox).toBeDisabled()
  await expect(page.getByRole('button', {name: 'Onaylandı', exact: true})).toBeDisabled()
  await openStep(page, 'Otomatik işlem')
  await expect(startButton(page)).toBeDisabled()
})

for (const interval of ['1m', '5m', '1h', '4h']) {
  test(`warns and prevents LIVE Auto Trade start at ${interval}`, async ({page}) => {
    const mutations: string[] = []
    await openPanelWithStatus(page, {
      live_auto_trade: false, real_trading_locked: false, armed: true,
      readinessReady: true, policyAcknowledged: true, interval,
    }, mutations)
    const warning = page.getByTestId('live-auto-timeframe-warning').first()
    await expect(warning).toBeVisible()
    await expect(warning).toHaveAttribute('role', 'alert')
    await expect(warning).toContainText('yalnızca 15m')
    await expect(warning).toContainText(`Zaman dilimi: ${interval}.`)
    await openStep(page, 'Otomatik işlem')
    await expect(startButton(page)).toBeDisabled()
    expect(mutations.filter(path => path.endsWith('/auto/start'))).toEqual([])
  })
}

test('15m legacy Auto Trade uses an understanding checkbox without another MFA prompt', async ({page}) => {
  const mutations: string[] = []
  await openPanelWithStatus(page, {
    live_auto_trade: false, real_trading_locked: false, armed: true,
    readinessReady: true, policyAcknowledged: true, interval: '15m',
  }, mutations)
  await expect(page.getByTestId('live-auto-timeframe-warning')).toHaveCount(0)
  await openStep(page, 'Otomatik işlem')
  await expect(startButton(page)).toBeEnabled()
  await startButton(page).click()
  await expect(page.getByRole('dialog').getByPlaceholder('CANLI OTOMATİK')).toHaveCount(0)
  await expect(page.getByRole('dialog').getByLabel(/Riski anladım/)).not.toBeChecked()
  await expect(page.getByRole('dialog').getByRole('button', {name: 'EVET', exact: true})).toBeDisabled()
  expect(mutations.filter(path => path.endsWith('/auto/start'))).toEqual([])
})

test('unsaved timeframe changes warn without mutating the saved policy', async ({page}) => {
  const mutations: string[] = []
  await openPanelWithStatus(page, {
    live_auto_trade: false, real_trading_locked: false, armed: true,
    readinessReady: true, policyAcknowledged: true, interval: '15m',
  }, mutations)
  await openStep(page, 'Otomatik işlem')
  const timeframe = page.getByRole('combobox', {name: /^Zaman dilimi/})
  await timeframe.selectOption('1h')
  await expect(page.getByTestId('live-auto-timeframe-warning').first()).toBeVisible()
  await expect(startButton(page)).toBeDisabled()
  await timeframe.selectOption('15m')
  await expect(page.getByTestId('live-auto-timeframe-warning')).toHaveCount(0)
  await expect(startButton(page)).toBeEnabled()
  expect(mutations.filter(path => path.endsWith('/policy') || path.endsWith('/auto/start'))).toEqual([])
})

test('selecting 15m does not hide a saved unsupported timeframe before policy save', async ({page}) => {
  await openPanelWithStatus(page, {
    live_auto_trade: false, real_trading_locked: false, armed: true,
    readinessReady: true, policyAcknowledged: true, interval: '1h',
  })
  await openStep(page, 'Otomatik işlem')
  await page.getByRole('combobox', {name: /^Zaman dilimi/}).selectOption('15m')
  await expect(page.getByTestId('live-auto-timeframe-warning').first()).toContainText('Zaman dilimi: 1h.')
  await expect(startButton(page)).toBeDisabled()
})

test('unsupported timeframe does not disable stopping an existing Auto Trade session', async ({page}) => {
  await openPanelWithStatus(page, {
    live_auto_trade: true, real_trading_locked: false, armed: true,
    readinessReady: true, policyAcknowledged: true, interval: '1h',
  })
  await expect(page.getByTestId('live-auto-timeframe-warning').first()).toBeVisible()
  await openStep(page, 'Otomatik işlem')
  await expect(page.locator('.masterTradeLiveAssistantActions').getByRole('button', {name: 'OTOMATİK İŞLEMİ DURDUR', exact: true})).toBeEnabled()
})
