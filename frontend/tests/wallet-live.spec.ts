import {expect, test} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'

// Canlı işlem ekranının cüzdan seçeneği: aynı ekran, emirler cüzdan borsasına gider (cüzdan ve borsa taklit).
test.use({baseURL: 'http://127.0.0.1:4174', viewport: {width: 390, height: 844}, locale: 'tr-TR'})
test.setTimeout(90000)

test('same live screen trades through a wallet', async ({page}, testInfo) => {
  const sent: any[] = []
  const serverOrders: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let agent = ''
  let position: any = null
  let orders: any[] = []
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket('**', socket => socket.onMessage(() => {}))
  await page.addInitScript(() => {
    sessionStorage.setItem('protrebot-v25-session', 'wallet-test-session')
    localStorage.setItem('kt_exchange', 'wallet')
    const provider = {request: async ({method}: {method: string}) => method === 'eth_chainId' ? '0x66eee'
      : method === 'eth_signTypedData_v4' ? `0x${'11'.repeat(32)}${'22'.repeat(32)}1b` : ['0x1111111111111111111111111111111111111111']}
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {detail: Object.freeze({info: {uuid: 'test', name: 'MetaMask', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'io.metamask'}, provider})}))
    window.addEventListener('eip6963:requestProvider', announce)
    ;(window as any).ethereum = provider
  })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') serverOrders.push(path)
    const user = {id: 'wallet-ui-user', role: 'OWNER', email: 'owner@example.com', display_name: 'UI Owner', active: true, email_verified: true}
    const fixtures: Record<string, unknown> = {'/api/v22/profile': {access: {canAccessMasterTrade: true}, user}, '/api/v22/session': {user}}
    await route.fulfill({json: fixtures[path] ?? {}})
  })
  await mockAssistant(page).catch(() => undefined)
  await page.route('https://api.hyperliquid.xyz/**', async route => {
    const body = route.request().postDataJSON()
    if (route.request().url().endsWith('/exchange')) {
      sent.push(body.action)
      if (body.action.type === 'approveAgent') { agent = body.action.agentAddress; return route.fulfill({json: {status: 'ok', response: {type: 'default'}}}) }
      if (body.action.type === 'order') {
        const [first, ...rest] = body.action.orders
        if (first.r === false) {
          position = {coin: 'BTC', szi: first.b ? first.s : `-${first.s}`, entryPx: '60000', unrealizedPnl: '1.5', positionValue: String(Number(first.s) * 60000), liquidationPx: '50000', leverage: {value: 5}}
          orders = rest.map((item: any, index: number) => ({coin: 'BTC', oid: index + 10, side: item.b ? 'B' : 'A', sz: item.s, isTrigger: true, triggerPx: item.t.trigger.triggerPx, limitPx: item.p, orderType: item.t.trigger.tpsl === 'sl' ? 'Stop Market' : 'Take Profit Market'}))
          return route.fulfill({json: {status: 'ok', response: {type: 'order', data: {statuses: [{filled: {totalSz: first.s, avgPx: '60000', oid: 1}}, ...rest.map(() => 'waitingForTrigger')]}}}})
        }
        if (!first.t.trigger) { position = null }
        return route.fulfill({json: {status: 'ok', response: {type: 'order', data: {statuses: [{filled: {totalSz: first.s, avgPx: '60000', oid: 2}}]}}}})
      }
      if (body.action.type === 'cancel') { orders = []; return route.fulfill({json: {status: 'ok', response: {type: 'cancel', data: {statuses: body.action.cancels.map(() => 'success')}}}}) }
      return route.fulfill({json: {status: 'ok', response: {type: 'default'}}})
    }
    const now = Date.now()
    const replies: Record<string, unknown> = {
      metaAndAssetCtxs: [{universe: [{name: 'BTC', szDecimals: 5, maxLeverage: 40}, {name: 'ETH', szDecimals: 4, maxLeverage: 25}]}, [{midPx: '60000', markPx: '60000', prevDayPx: '59000', dayNtlVlm: '1000000'}, {midPx: '3000', markPx: '3000', prevDayPx: '3000', dayNtlVlm: '10'}]],
      allMids: {BTC: '60000', ETH: '3000'},
      l2Book: {levels: [[{px: '59999'}], [{px: '60001'}]]},
      candleSnapshot: Array.from({length: 160}, (_, i) => ({t: now - (160 - i) * 900000, o: String(59800 + i), h: String(60100 + i % 7 * 20), l: String(59700 + i), c: i === 159 ? '60000' : String(59850 + i), v: '10'})),
      extraAgents: agent ? [{address: agent}] : [],
      clearinghouseState: {marginSummary: {accountValue: '1000'}, withdrawable: '900', assetPositions: position ? [{position}] : []},
      frontendOpenOrders: orders,
      spotClearinghouseState: {balances: []},
    }
    await route.fulfill({json: replies[body.type] ?? {}})
  })
  await page.goto('/master-trade?tab=canli', {waitUntil: 'domcontentloaded'})
  const bar = page.getByTestId('wallet-bar')
  await page.screenshot({path: testInfo.outputPath('start.png')})
  await bar.getByRole('button', {name: /Cüzdan bağla|Connect wallet/}).click()
  await page.getByRole('button', {name: /MetaMask/}).first().click()
  await bar.getByRole('button', {name: /İşlem izni ver|Allow trading/}).click()
  await expect(bar.getByRole('button', {name: /İşlem izni ver|Allow trading/})).toHaveCount(0)
  await expect(page.locator('.mmt .mmtCoin')).toContainText('BTC')
  await expect(page.locator('.mmt .mmtCoin small')).toHaveText('/USDC')
  await expect(page.getByRole('combobox', {name: 'Borsa seçimi'})).toHaveValue('wallet')
  await expect(page.locator('.mmt .mmtLiveDot')).toHaveAttribute('data-state', 'live')
  await page.waitForTimeout(6000)
  await page.screenshot({path: testInfo.outputPath('connected.png')})
  const trade = page.locator('.mmt .mt5Bar').first()
  await trade.locator('button').filter({hasText: /^(AL|BUY)/i}).first().click()
  const confirm = page.locator('.mmtAsk button.go')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect.poll(() => sent.filter(a => a.type === 'order').length).toBe(1)
  await page.waitForTimeout(4500)
  await page.screenshot({path: testInfo.outputPath('position.png'), fullPage: true})
  const list = page.getByTestId('wallet-positions')
  await expect(list).toContainText('BTC')
  await list.scrollIntoViewIfNeeded()
  await page.screenshot({path: testInfo.outputPath('list.png')})
  await list.getByRole('button', {name: /Kapat|Close/}).click()
  await list.getByRole('button', {name: /Emin misin|Sure/}).click()
  await expect(list).toContainText(/Açık işlem yok|No open trades/)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  expect(serverOrders.filter(path => /v25|order|ticket/.test(path))).toEqual([])
  expect(errors).toEqual([])
  console.log(JSON.stringify(sent.map(a => a.type === 'order' ? {type: a.type, n: a.orders.length} : a.type)))
})

test('home wallet button opens the wallet screen with three clear steps', async ({page}, testInfo) => {
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket('**', socket => socket.onMessage(() => {}))
  await page.addInitScript(() => sessionStorage.setItem('protrebot-v25-session', 'wallet-test-session'))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const user = {id: 'wallet-ui-user', role: 'OWNER', email: 'owner@example.com', display_name: 'UI Owner', active: true, email_verified: true}
    const fixtures: Record<string, unknown> = {'/api/v22/profile': {access: {canAccessMasterTrade: true}, user}, '/api/v22/session': {user},
      '/api/exchange-connections/status': {vault: {ready: true}, connections: {}}}
    await route.fulfill({status: /v25\/status|binance-demo|coinbase/.test(path) ? 404 : 200, json: fixtures[path] ?? {}})
  })
  await page.goto('/', {waitUntil: 'domcontentloaded'})
  await page.locator('.khActions button[data-main]').click()
  const entry = page.getByTestId('home-wallet')
  await expect(entry).toBeVisible()
  await page.screenshot({path: testInfo.outputPath('home.png')})
  await entry.click()
  await expect(page.getByTestId('wallet-bar').getByRole('button', {name: /Cüzdan bağla|Connect wallet/})).toBeVisible()
  await expect(page).toHaveURL(/master-trade\?tab=canli/)
  await page.waitForTimeout(6000)
  await page.screenshot({path: testInfo.outputPath('start2.png')})
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})
