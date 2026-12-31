import {expect, test, type Page} from '@playwright/test'

test.use({baseURL: 'http://127.0.0.1:4174'})
test.setTimeout(90000)

const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT']
async function fixture(page: Page, {owner = true, available = true, armed = true, enabled = false, liveAutoTrade = enabled, locked = false, dailyLossLocked = false, readinessFailure = false, rejectApproval = false, binanceBan = false, pauseReason = '', expired = false, missingBalance = false, rejectRiskSave = false, consentActive = true, policyAcknowledged = true, withPosition = false, missingTp = false, pendingAccountCheck = false, externalPosition = false, sharedDailyLimit = 10, statusFingerprintMismatch = false, statusUnavailable = false, connectionConfigured = true, saveFailure = '', saveResponseMismatch = false, activateFailure = false, activateUnverified = false, vaultStatusUnavailable = false, firstVaultUnavailable = false, firstBalanceMissing = false, sessionHours = 1, riskSaved = false} = {}) {
  const writes: Array<{path: string; body: unknown}> = []
  let riskPercent = 0.5, dailyPercent = 5, riskRevision = riskSaved ? 1 : 0
  let vaultFingerprint = 'saved-fixture-fingerprint'
  let vaultConfigured = connectionConfigured, vaultActive = connectionConfigured, vaultTestOk = connectionConfigured
  let connectionConnected = connectionConfigured
  let vaultReads = 0, balanceReads = 0
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket('**', socket => socket.close())
  await page.addInitScript(() => sessionStorage.setItem('protrebot-v25-session', 'original-live-ui'))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const user = {id: owner ? 'owner' : 'member', role: owner ? 'OWNER' : 'CUSTOMER', email: 'user@example.com', active: true, email_verified: true}
    const connectionStatus = {
      vault: {ready: true}, connections: {LIVE: {
        configured: vaultConfigured, active: vaultActive, last_test_ok: vaultTestOk, fingerprint: vaultConfigured ? vaultFingerprint : null,
        last_test_at: new Date().toISOString(),
        account: {api_permissions: {withdrawal_check: 'VERIFIED', enableWithdrawals: false}},
      }},
    }
    const fillLock = {id: 'fill-lock-1', active: locked, symbol: 'BTCUSDT',
      violations: ['Stop mesafesi %6 sınırını aştı'], evidence: {stop_percent: '7.84', risk_usdt: '41.02', risk_budget_usdt: '30', margin_usdt: '170'}}
    const original = {
      available, enabled, paused: locked || !!pauseReason, pause_reason: pauseReason, risk_percent: riskPercent, daily_loss_percent: dailyPercent, risk_revision: riskRevision, symbols, fill_lock: fillLock,
      risk_limits: {max_loss_per_trade_usdt: 3, daily_loss_limit_usdt: 10, max_margin_usdt: 25, min_margin_usdt: 5, leverage: 3},
      session: {hours: sessionHours, expires_at: enabled || pauseReason || expired ? new Date(Date.now() + (expired ? -3600000 : sessionHours * 3600000)).toISOString() : null, remaining_seconds: enabled && !expired ? sessionHours * 3600 : 0, authority_limited: false, warning_sent: false},
      daily: {day: new Date().toISOString().slice(0, 10), loss: dailyLossLocked ? 50 : 0, limit: 50, locked: dailyLossLocked},
      universe: {
        requested_count: 40, selected_count: 40, eligible_count: 46, minimum_age_days: 45,
        filter_counts: {
          active_contracts: 650, age_below_required_history: 20, market_data_missing: 0,
          invalid_market_data: 1, volume_below_minimum: 500, spread_too_wide: 83, eligible: 46,
        },
      },
      scanner: {
        stage: 'SCAN_COMPLETE', scanned_symbol_count: 40, candidate_count: 0,
        rejection_counts: {
          data_missing: 1, invalid_market_data: 0, market_volume: 0, market_move: 0,
          market_filter: 0, market_shortlist: 0, signal_conditions: 20, confidence_low: 19,
          spread_wide: 0, stop_too_wide: 0, minimum_margin: 0, minimum_trade_size: 1, position_limit: 0,
          daily_limit: 0, risk_or_account_limit: 0,
        },
        near_misses: [
          {symbol: 'LINKUSDT', reason_code: 'confidence_low', confidence: 78, confidence_threshold: 80, failed_checks: ['confidence']},
          {symbol: 'ARBUSDT', reason_code: 'minimum_trade_size', confidence: 76, failed_checks: [],
            total_quantity: '0.4', total_notional_usdt: '4', tp1_quantity: '0.2', tp1_notional_usdt: '2',
            remaining_quantity: '0.2', remaining_notional_usdt: '2', min_qty: '0.001', min_notional_usdt: '5'},
          {symbol: 'OPUSDT', reason_code: 'market_move', market_move_percent: 0.12},
        ],
        last_24h: {scans: 3, candidates: 2, trades: 1},
      },
    }
    if (request.method() === 'POST' && path.startsWith('/api/v25/original-v2/')) {
      writes.push({path, body: request.postData() ? request.postDataJSON() : null})
      if (path.endsWith('/risk-settings')) {
        if (rejectRiskSave) {
          await route.fulfill({status: 503, json: {detail: 'Risk ayarı ve onay kaydı birlikte kaydedilemedi; eski ayarlar korundu.'}})
          return
        }
        const body = request.postDataJSON()
        riskPercent = body.risk_percent
        dailyPercent = body.daily_loss_percent
        riskRevision += 1
        await route.fulfill({json: {...original, risk_percent: riskPercent, daily_loss_percent: dailyPercent, risk_revision: riskRevision}})
        return
      }
      if (path.endsWith('/fill-lock/approve')) {
        if (rejectApproval) {
          await route.fulfill({status: 401, json: {detail: 'Oturum geçersiz.'}})
          return
        }
        locked = false
        armed = false
        enabled = false
        await route.fulfill({json: {...original, enabled: false, fill_lock: {...fillLock, active: false}}})
        return
      }
      enabled = path.endsWith('/start')
      liveAutoTrade = enabled
      await route.fulfill({json: {...original, enabled}})
      return
    }
    if (request.method() === 'POST' && path.startsWith('/api/v25/')) {
      if (!path.endsWith('/risk/preview')) writes.push({path, body: request.postData() ? request.postDataJSON() : null})
      if (path.endsWith('/arm')) armed = true
      if (path.endsWith('/consent')) consentActive = true
      if (path.endsWith('/policy/acknowledge')) policyAcknowledged = true
      if (!['/api/v25/arm', '/api/v25/consent', '/api/v25/policy/acknowledge', '/api/v25/risk/preview'].includes(path)) {
        await route.fulfill({status: 405, json: {detail: 'Unexpected LIVE mutation in an offline fixture.'}})
        return
      }
      await route.fulfill({json: {ok: true, armed, authorization: {valid: consentActive}, policy_acknowledged: policyAcknowledged}})
      return
    }
    if (request.method() === 'POST' && path.startsWith('/api/exchange-connections/')) {
      writes.push({path, body: request.postDataJSON()})
      if (path.endsWith('/test')) {
        await route.fulfill({json: {ok: true, message: 'Salt-okunur test başarılı.', account: {wallet_balance: 1000}, fingerprint: 'tested-unsaved-fingerprint'}})
      } else {
        if (path.endsWith('/save')) {
          connectionConnected = false
          armed = enabled = liveAutoTrade = consentActive = policyAcknowledged = false
          if (saveFailure) {
            const status = saveFailure === 'mfa' ? 401 : saveFailure === 'vault' ? 503 : 502
            const message = saveFailure === 'mfa' ? '2FA kodu geçersiz.'
              : saveFailure === 'vault' ? 'Anahtar kasaya kaydedilemedi; önceki kayıt korundu ve LIVE emir kilidi kapalı kaldı.'
              : 'API izinleri kontrolü başarısız (HTTP 400, Binance kodu -2008). Binance API anahtar kimliğini geçersiz buldu; bu hata Futures izninin kapalı olduğunu kanıtlamaz.'
            await route.fulfill({status, json: {detail: {message, endpoint: '/sapi/v1/account/apiRestrictions', exchange_code: -2008}}})
            return
          }
          vaultFingerprint = 'replacement-fixture-fingerprint'
          vaultConfigured = vaultActive = vaultTestOk = true
          await route.fulfill({json: {
            ...connectionStatus, connections: {LIVE: {...connectionStatus.connections.LIVE, configured: true, active: true, last_test_ok: true, fingerprint: vaultFingerprint}},
            verification: {readback_verified: true, submitted_fingerprint: vaultFingerprint, stored_fingerprint: saveResponseMismatch ? 'different-fixture-fingerprint' : vaultFingerprint},
          }})
          return
        }
        if (path.endsWith('/activate')) {
          if (activateFailure) {
            vaultActive = vaultTestOk = false
            await route.fulfill({status: 502, json: {detail: {message: 'Kayıtlı anahtarın salt-okunur Futures hesap doğrulaması başarısız.'}}})
            return
          }
          connectionConnected = !activateUnverified
        }
        await route.fulfill({json: {connected: connectionConnected, ...connectionStatus, connections: {LIVE: {...connectionStatus.connections.LIVE, fingerprint: vaultFingerprint}}}})
      }
      return
    }
    if (path === '/api/v25/status' && statusUnavailable) {
      await route.abort('failed')
      return
    }
    if (path === '/api/exchange-connections/status' && vaultStatusUnavailable) {
      await route.abort('failed')
      return
    }
    if (path === '/api/exchange-connections/status' && ++vaultReads === 1 && firstVaultUnavailable) {
      await route.fulfill({status: 503, json: {detail: 'Şifreli kasa veritabanı hazır değil.'}})
      return
    }
    const transientMissingBalance = path === '/api/v25/status' && ++balanceReads === 1 && firstBalanceMissing
    const bodies: Record<string, unknown> = {
      '/api/v22/profile': {user, access: {canAccessMasterTrade: true, isPremium: true, canExecuteLive: true}},
      '/api/v22/session': {user},
      '/api/markets': [{symbol: 'BTCUSDT', display: 'BTC/USDT', price: 90000, change: 1, volume: 1000000, status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDT'}],
      '/api/v25/status': {
        connected: connectionConnected, real_trading_locked: !armed, execution_state: 'LOCKED', armed,
        recovery_ready: true, credentials: {configured: vaultActive, fingerprint: statusFingerprintMismatch ? 'stale-fixture-fingerprint' : vaultFingerprint}, live_auto_trade: liveAutoTrade,
        auto_session_until: liveAutoTrade ? new Date(Date.now() + 3600000).toISOString() : null,
        readiness: {ready: !readinessFailure, gates: readinessFailure ? [{key: 'policy', label: 'Risk policy', passed: false}] : []}, authorization: {valid: consentActive, scope_match: true}, consent: {active: consentActive}, policy_acknowledged: policyAcknowledged,
        policy: {allowed_symbols: symbols, interval: '15m', daily_trade_limit: 3, daily_loss_limit: sharedDailyLimit, consecutive_loss_limit: 3, max_positions: 5},
        account_rate_limit: {pending_verification: pendingAccountCheck},
        daily: {entries: 0, realized_pnl: 0, consecutive_losses: 0, unverified_closures: 0},
        emergency: {active: false}, reconciliation_required: false,
        account: {wallet_balance: missingBalance || transientMissingBalance ? null : 1000, available_balance: 1000, unrealized_pnl: 0, positions: withPosition ? [{symbol: 'BTCUSDT', direction: 'LONG', entry_price: '100', quantity: '1', unrealized_pnl: 2}] : [], open_orders: []},
        plans: withPosition ? [{symbol: 'BTCUSDT', direction: 'LONG', status: 'AÇIK', provenance_state: externalPosition ? 'READ_ONLY_EXTERNAL' : 'CONFIRMED', stop_loss: '90', targets: ['110', '115', '120'], exchange_protection: {stop: true, tp1: !missingTp, tp3: !missingTp}}] : [],
        ...(owner && available ? {original_v2_live: original} : {}),
      },
      '/api/exchange-connections/status': {
        ...connectionStatus,
        binance_ban: binanceBan ? {
          active: true,
          blocked_until: new Date(Date.now() + 4_881_000).toISOString(),
          remaining_seconds: 4881,
          source: 'original_warmer',
          egress_route: 'render_direct',
          status_code: 418,
          exchange_code: -1003,
          used_weight_1m: 1660,
        } : {active: false, remaining_seconds: 0},
      },
      '/api/v21/journal': {items: []},
      '/api/analysis-universe': {results: []},
    }

    const body = path.startsWith('/api/analysis/')
      ? {direction: 'WAIT', confidence: 80, entry: 90000, stop_loss: 88000, tp1: 92000, tp2: 94000, tp3: 96000}
      : path.startsWith('/api/klines/') ? [] : bodies[path] ?? {}
    await route.fulfill({json: body})
  })
  await page.goto('/master-trade?tab=canli', {waitUntil: 'domcontentloaded'})
  await expect(page.locator('.masterTradePage').first()).toBeVisible()
  if (owner && available) await expect(page.locator('.lcRoot')).toBeVisible()
  return writes
}

// Canlı İşlem kokpiti (LiveCockpit). Güvenlik davranışları: onaysız istek yok, risk uyarı kapıları,
// dolum kilidi yalnız kilidi açar, doğrulanmayan durumda başlatma yok, anahtarlar gizli.
const writePaths = (writes: Array<{path: string}>) => writes.map(write => write.path)
const launch = async (page: Page) => {
  await page.getByTestId('launch-open').click()
  await expect(page.getByTestId('launch-wizard')).toBeVisible()
}
// Sihirbazın onay adımlarını "Başlat" özetine kadar geçer; bu adımlar sunucuya istek göndermez.
const approveSteps = async (page: Page) => {
  const final = page.getByTestId('launch-final')
  for (let step = 0; step < 6 && !(await final.isVisible()); step++) {
    await page.locator('[data-testid^="launch-approve-"]').click()
    await page.waitForTimeout(300)
  }
  await expect(final).toBeVisible()
}
const openConnection = async (page: Page, editSaved = true) => {
  await page.getByRole('tab', {name: 'Bağlantı', exact: true}).click()
  const card = page.locator('.liveWsConnect')
  if (editSaved) await card.getByRole('button', {name: 'Anahtarı değiştir', exact: true}).click()
  return card
}
const fillKeys = async (card: ReturnType<Page['locator']>) => {
  await card.getByPlaceholder('API anahtarını yapıştır').fill('offline-new-key')
  await card.getByPlaceholder('Gizli anahtarı yapıştır').fill('offline-new-secret')
  await card.getByLabel('2FA kodu', {exact: true}).fill('123456')
}

for (const delayed of ['vault', 'balance'] as const) {
  test(`initial ${delayed} delay recovers automatically without mutations`, async ({page}) => {
    const writes = await fixture(page, {firstVaultUnavailable: delayed === 'vault', firstBalanceMissing: delayed === 'balance', riskSaved: true})
    await expect(page.getByTestId('launch-open')).toBeEnabled({timeout: 25000})
    await expect(page.locator('.lcRoot')).not.toContainText('Hesap durumu doğrulanamadı')
    expect(writes).toEqual([])
  })
}

test('status reader waits for vault and retries an empty balance exactly once', async ({page}) => {
  const reads: string[] = []
  let balanceReads = 0
  await page.route('**/initial-read-fixture', route => route.fulfill({contentType: 'text/html', body: '<html><body>Offline fixture</body></html>'}))
  await page.route('**/api/exchange-connections/status', route => {
    reads.push('vault')
    return route.fulfill({json: {vault: {ready: true}, connections: {LIVE: {configured: true, active: true, fingerprint: 'offline'}}}})
  })
  await page.route('**/api/v25/status{,?*}', route => {
    reads.push('balance')
    return route.fulfill({json: {connected: true, credentials: {configured: true, fingerprint: 'offline'}, account: {wallet_balance: ++balanceReads === 1 ? null : 1000}}})
  })
  await page.goto('/initial-read-fixture')
  const result = await page.evaluate(async () => {
    const {readLiveStatusResponses} = await import(window.location.origin + '/frontend/src/live-status-read.ts')
    const started = performance.now()
    const [response] = await readLiveStatusResponses()
    return {elapsed: performance.now() - started, status: await response.json()}
  })
  expect(reads).toEqual(['vault', 'balance', 'vault', 'balance'])
  expect(result.elapsed).toBeGreaterThanOrEqual(350)
  expect(result.status.account.wallet_balance).toBe(1000)
})

test('OWNER sees rejection stages, nearest symbols and 24-hour conversions', async ({page}) => {
  await fixture(page, {enabled: true})
  const root = page.locator('.lcRoot')
  await expect(root).toContainText('3 tarama')
  await expect(root).toContainText('2 aday · 1 işlem')
  await expect(root).toContainText('güven skoru düşük')
  for (const symbol of ['LINK', 'ARB', 'OP']) await expect(root).toContainText(symbol)
  await expect(root).toContainText('%78 / %80')
})

test('running dashboard shows the session, hides key inputs and never offers a second start', async ({page}) => {
  const writes = await fixture(page, {enabled: true, riskSaved: true, withPosition: true})
  await expect(page.getByTestId('original-session-remaining')).toContainText('1 sa')
  await expect(page.getByRole('button', {name: 'Durdur', exact: true}).first()).toBeEnabled()
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  await expect(page.locator('input[type="password"]:visible')).toHaveCount(0)
  expect(writes).toEqual([])
})

for (const [name, options, reason] of [
  ['missing automation', {armed: true, liveAutoTrade: false}, /otomasyon oturumu/i],
  ['failed policy readiness', {armed: true, readinessFailure: true}, /risk politikası/i],
] as const) test(`running entry status names ${name} as the blocker`, async ({page}) => {
  await fixture(page, {enabled: true, ...options})
  await expect(page.getByTestId('original-entry-status')).toContainText('Yeni giriş beklemede')
  await expect(page.getByTestId('original-entry-status')).toContainText(reason)
})

test('daily loss lock is shown and offers no start', async ({page}) => {
  const writes = await fixture(page, {dailyLossLocked: true, riskSaved: true})
  await expect(page.getByTestId('live-guide')).toContainText(/günlük/i)
  await expect(page.locator('.lcRoot')).toContainText(/kayıp/i)
  expect(writes).toEqual([])
})

test('a paused session shows the safety stop reason and sends nothing', async ({page}) => {
  await page.setViewportSize({width: 320, height: 844})
  const writes = await fixture(page, {pauseReason: 'INCOMPLETE_ORIGINAL_LIVE_HISTORY', riskSaved: true})
  await expect(page.locator('.lcRoot')).toContainText(/durdu|durduruldu/i)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(writes).toEqual([])
})

test('fill latch survives reload; OWNER approval only unlocks the latch and never starts trading', async ({page}) => {
  const writes = await fixture(page, {locked: true, riskSaved: true})
  await page.reload()
  await expect(page.getByTestId('live-guide')).toContainText('Dolum güvenlik kilidi')
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  await page.getByTestId('live-guide-action').click()
  const sheet = page.getByRole('dialog')
  const approve = sheet.getByRole('button', {name: 'Kilidi kaldır', exact: true})
  await expect(approve).toBeDisabled()
  await sheet.getByRole('checkbox').check()
  await approve.click()
  await expect.poll(() => writePaths(writes)).toEqual(['/api/v25/original-v2/fill-lock/approve'])
  expect(writes[0].body).toEqual({lock_id: 'fill-lock-1', confirmation: 'DOLUM RİSKİNİ İNCELEDİM'})
  await page.waitForTimeout(1000)
  expect(writes).toHaveLength(1)
})

test('rejected fill approval shows the error and keeps the lock', async ({page}) => {
  const writes = await fixture(page, {locked: true, rejectApproval: true, riskSaved: true})
  await page.getByTestId('live-guide-action').click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('checkbox').check()
  await sheet.getByRole('button', {name: 'Kilidi kaldır', exact: true}).click()
  await expect(page.locator('body')).toContainText('Oturum geçersiz')
  await expect(page.getByTestId('live-guide')).toContainText('Dolum güvenlik kilidi')
  expect(writePaths(writes)).toEqual(['/api/v25/original-v2/fill-lock/approve'])
})

for (const percent of [1, 3, 10]) test(`risk ${percent} percent has its exact approval gate and sends nothing before launch`, async ({page}) => {
  const writes = await fixture(page)
  await launch(page)
  // %1 ve %10 hazır paketlerdir; %3 kaydırıcıdan seçilir.
  if (percent === 3) {
    await page.getByTestId('launch-risk-custom').click()
    await page.getByTestId('launch-risk-range').fill('6')
    await expect(page.getByTestId('launch-risk-range')).toHaveAttribute('aria-valuetext', '%3')
  } else await page.getByTestId('launch-wizard').getByRole('radio', {name: percent === 1 ? /Dengeli/ : /Agresif/}).click()
  const panel = page.getByTestId('launch-wizard')
  const next = page.getByTestId('launch-approve-risk')
  if (percent > 5) {
    await expect(next).toBeDisabled()
    const phrase = panel.getByLabel(/YÜKSEK RİSKİ KABUL EDİYORUM/)
    await phrase.fill('YANLIŞ')
    await expect(next).toBeDisabled()
    await phrase.fill('YÜKSEK RİSKİ KABUL EDİYORUM')
    const daily = page.getByTestId('launch-daily-own')
    if (await next.isDisabled()) await daily.fill('25')
  } else if (percent > 2) {
    await expect(next).toBeDisabled()
    await panel.getByRole('checkbox', {name: /yüksek olduğunu anladım/}).check()
  }
  await expect(next).toBeEnabled()
  expect(writes).toEqual([])
})

test('full setup launch saves risk, consent, policy and ARM before Original start, only after the typed confirmation', async ({page}) => {
  const writes = await fixture(page, {armed: false, consentActive: false, policyAcknowledged: false})
  await launch(page)
  await approveSteps(page)
  const run = page.getByTestId('launch-run')
  await expect(run).toBeDisabled()
  expect(writes).toEqual([])
  await page.getByTestId('launch-final').locator('input').fill('ONAYLIYORUM')
  await run.click()
  await expect.poll(() => writePaths(writes), {timeout: 20000}).toEqual([
    '/api/v25/original-v2/risk-settings', '/api/v25/consent',
    '/api/v25/policy/acknowledge', '/api/v25/arm', '/api/v25/original-v2/start',
  ])
  for (const write of writes) {
    expect(write.body).toMatchObject({understood: true})
    expect(write.body).not.toHaveProperty('totp_code')
  }
})

for (const hours of [1, 4, 12, 24]) test(`the selected ${hours} hour session is what Original start receives`, async ({page}) => {
  const writes = await fixture(page)
  await launch(page)
  await page.getByTestId('launch-risk-custom').click()
  await page.getByTestId('launch-wizard').getByRole('group', {name: 'Oturum süresi'}).getByRole('button', {name: `${hours} saat`, exact: true}).click()
  await approveSteps(page)
  await page.getByTestId('launch-final').locator('input').fill('ONAYLIYORUM')
  await page.getByTestId('launch-run').click()
  await expect.poll(() => writePaths(writes), {timeout: 20000}).toContain('/api/v25/original-v2/start')
  expect(writes.find(write => write.path.endsWith('/start'))!.body).toMatchObject({session_hours: hours, understood: true})
})

test('a failed risk save stops the launch: no consent, ARM or start follows', async ({page}) => {
  const writes = await fixture(page, {rejectRiskSave: true, armed: false, consentActive: false, policyAcknowledged: false})
  await launch(page)
  await approveSteps(page)
  await page.getByTestId('launch-final').locator('input').fill('ONAYLIYORUM')
  await page.getByTestId('launch-run').click()
  await expect(page.getByTestId('launch-wizard')).toContainText('eski ayarlar korundu')
  expect(writePaths(writes)).toEqual(['/api/v25/original-v2/risk-settings'])
})

test('unverified balance never allows launch and invents no amounts', async ({page}) => {
  const writes = await fixture(page, {missingBalance: true})
  await expect(page.locator('.lcRoot')).not.toContainText('1.000,00 USDT')
  const open = page.getByTestId('launch-open')
  if (await open.count() && await open.isEnabled()) {
    await open.click()
    await expect(page.getByTestId('launch-run')).toHaveCount(0)
  }
  expect(writes).toEqual([])
})

test('Stop asks first, keeps positions and protections, and only stops new entries', async ({page}) => {
  const writes = await fixture(page, {enabled: true, riskSaved: true, withPosition: true})
  await page.getByRole('button', {name: 'Durdur', exact: true}).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Stop ve hedefleri Binance’te kalır')
  await sheet.getByRole('button', {name: 'Vazgeç', exact: true}).click()
  expect(writes).toEqual([])
  await page.getByRole('button', {name: 'Durdur', exact: true}).first().click()
  await sheet.getByRole('button', {name: 'Yeni işlemleri durdur', exact: true}).click()
  await expect.poll(() => writePaths(writes)).toContain('/api/v25/original-v2/stop')
  expect(writes.some(write => /emergency|close/.test(write.path))).toBe(false)
})

test('mobile running dashboard has no horizontal overflow and Stop stays reachable', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844})
  await fixture(page, {enabled: true, riskSaved: true, withPosition: true})
  await expect(page.getByRole('button', {name: 'Durdur', exact: true}).first()).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('unverified account snapshots never invent wallet values or offer a start', async ({page}) => {
  const writes = await fixture(page, {pendingAccountCheck: true, riskSaved: true})
  await expect(page.locator('.lcRoot')).toContainText('Binance hesap doğrulaması bekleniyor')
  await expect(page.locator('.lcRoot')).not.toContainText('1.000,00 USDT')
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  expect(writes).toEqual([])
})

test('LIVE credential fingerprint mismatch stays fail closed', async ({page}) => {
  const writes = await fixture(page, {statusFingerprintMismatch: true})
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  await openConnection(page, false)
  await expect(page.locator('body')).toContainText('LIVE durumu ile kayıtlı Binance anahtarı uyuşmuyor')
  expect(writes).toEqual([])
})

test('a failing LIVE status request keeps trading closed', async ({page}) => {
  const writes = await fixture(page, {statusUnavailable: true})
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  await openConnection(page, false)
  await expect(page.getByTestId('live-status-unverified')).toContainText('Güncel LIVE durumu doğrulanamadı')
  expect(writes).toEqual([])
})

test('only Connections mounts key inputs; saving a changed key sends one current MFA code and clears the fields', async ({page}) => {
  const writes = await fixture(page)
  await expect(page.getByPlaceholder('API anahtarını yapıştır')).toHaveCount(0)
  const card = await openConnection(page)
  await fillKeys(card)
  const save = card.getByRole('button', {name: 'Kaydet ve bağlan', exact: true})
  await card.getByRole('checkbox').check()
  await save.click()
  await expect.poll(() => writePaths(writes)).toEqual(['/api/exchange-connections/save', '/api/exchange-connections/activate'])
  expect(writes[0].body).toMatchObject({mode: 'LIVE', totp_code: '123456'})
  expect(writes[1].body).not.toHaveProperty('totp_code')
  expect(writes[1].body).toMatchObject({expected_fingerprint: 'replacement-fixture-fingerprint'})
  await expect(page.locator('body')).not.toContainText('offline-new-secret')
  // Kayıttan sonra alanlar kapanabilir; açık kalan hiçbir girişte anahtar kalmamalı.
  await expect.poll(() => page.locator('input').evaluateAll(inputs => inputs.some(input => /offline-new|123456/.test((input as HTMLInputElement).value)))).toBe(false)
})

for (const [name, options, expected] of [
  ['mfa rejection', {saveFailure: 'mfa'}, ['save']],
  ['vault rejection', {saveFailure: 'vault'}, ['save']],
  ['Binance rejection', {saveFailure: 'binance'}, ['save']],
  ['contradictory fingerprint proof', {saveResponseMismatch: true}, ['save']],
  ['failed read-only activation', {activateFailure: true}, ['save', 'activate']],
  ['unverified activation', {activateUnverified: true}, ['save', 'activate']],
] as const) test(`connection ${name} is reported beside the form and never claims success`, async ({page}) => {
  const writes = await fixture(page, {connectionConfigured: false, armed: false, ...options})
  const card = await openConnection(page, false)
  await fillKeys(card)
  await card.getByRole('checkbox').check()
  await card.getByRole('button', {name: 'Kaydet ve bağlan', exact: true}).click()
  await expect(card.getByRole('alert')).toContainText(expected.length === 1 ? 'Yeni anahtar kaydı doğrulanamadı' : 'salt-okunur bağlantı doğrulanamadı')
  await expect(card.locator('.liveNotice.ok')).toHaveCount(0)
  expect(writePaths(writes)).toEqual(expected.map(step => `/api/exchange-connections/${step}`))
})

test('unavailable vault status is not presented as an unsaved key and allows no write', async ({page}) => {
  const writes = await fixture(page, {vaultStatusUnavailable: true})
  await expect(page.getByTestId('launch-open')).toHaveCount(0)
  const card = await openConnection(page, false)
  await expect(page.getByTestId('live-status-unverified')).toBeVisible()
  await expect(card.getByRole('button', {name: 'Bağlantıyı test et'})).toBeDisabled()
  expect(writes).toEqual([])
})

test('global Binance ban disables connection test and save', async ({page}) => {
  await fixture(page, {binanceBan: true})
  const card = await openConnection(page)
  await fillKeys(card)
  await card.getByRole('checkbox').check()
  await expect(card.getByRole('button', {name: 'Bağlantıyı test et'})).toBeDisabled()
  await expect(card.getByRole('button', {name: 'Kaydet ve bağlan', exact: true})).toBeDisabled()
})

for (const options of [{owner: false}, {available: false}]) {
  test(`Original V2 is hidden when ${JSON.stringify(options)}`, async ({page}) => {
    const writes = await fixture(page, options)
    await expect(page.locator('#master-trade-live-terminal')).toBeVisible()
    await expect(page.getByTestId('launch-open')).toHaveCount(0)
    expect(writes).toEqual([])
  })
}

test('strategy picker switches Kais Rehber between Kais Long and DCA and remembers the choice', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844})
  await fixture(page)
  await page.addStyleTag({content: '.ktTour{display:none !important}'})
  const picker = page.getByTestId('strategy-picker').first()
  await expect(picker).toBeVisible()
  await expect(page.getByTestId('live-guide')).toBeVisible()
  await expect(page.getByTestId('strategy-name')).toContainText('Kais Long')
  await page.getByTestId('strategy-dca').first().click()
  await expect(page.getByTestId('dca-guide')).toBeVisible()
  await expect(page.getByTestId('live-guide')).toHaveCount(0)
  await expect(page.getByTestId('strategy-name')).toContainText('DCA')
  await expect(page.getByTestId('dca-open')).toBeEnabled()
  await page.getByTestId('dca-guide').scrollIntoViewIfNeeded()
  await page.screenshot({path: '/tmp/dca-guide.png'})
  await page.getByTestId('dca-guide').scrollIntoViewIfNeeded()
  await page.reload()
  await page.addStyleTag({content: '.ktTour{display:none !important}'})
  await expect(page.getByTestId('dca-guide')).toBeVisible()
  await page.getByTestId('strategy-long').first().click()
  await expect(page.getByTestId('live-guide')).toBeVisible()
  await expect(page.getByTestId('dca-guide')).toHaveCount(0)
})

test('DCA wizard: coin suggestions fit the live limit, plan is auto-picked, story is plain and server verifies', async ({page}) => {
  test.setTimeout(170000)
  await page.setViewportSize({width: 390, height: 844})
  await fixture(page)
  await page.route(/\/api\/markets\?all=true/, route => route.fulfill({json: [
    {symbol: 'BTCUSDT', display: 'BTC/USDT', price: 90000, change: 1, volume: 9e9},
    {symbol: 'XRPUSDT', display: 'XRP/USDT', price: 2.5, change: 0.5, volume: 5e9},
    {symbol: 'DOGEUSDT', display: 'DOGE/USDT', price: 0.2, change: -0.4, volume: 4e9},
  ]}))
  await page.route('**/api/v25/grid/filters**', route => {
    const symbol = new URL(route.request().url()).searchParams.get('symbol')
    return route.fulfill({json: symbol === 'BTCUSDT' ? {tickSize: 0.1, stepSize: 0.001, minNotional: 100} : {tickSize: 0.0001, stepSize: 0.1, minNotional: 5}})
  })
  let started = false
  await page.route('**/api/v25/dca/live/status', route => route.fulfill({json: {enabled: true, live_max_margin_usdt: 10, grids: started ? [{grid_id: 'g1', kind: 'DCA', symbol: 'XRPUSDT', side: 'LONG', status: 'RUNNING', position_qty: '2.4', stats: {stages_total: 4, stages_filled: 1, avg_entry: '2.5', tp_price: '2.53', stop_price: '2.35', cycle: 1, realized_usdt: '0'}}] : []}}))
  await page.route('**/api/v25/dca/live/start', route => {
    const body = route.request().postDataJSON() as {preview?: boolean}
    if (!body.preview) started = true
    return route.fulfill({json: {plan: {worst_loss_usdt: '0.9', total_margin_usdt: '9.0'}}})
  })
  await page.addStyleTag({content: '.ktTour{display:none !important}'})
  await page.getByTestId('strategy-dca').first().click()
  await page.getByTestId('dca-open').click()
  const panel = page.getByRole('region', {name: 'DCA botu'})
  await expect(panel.getByTestId('dca-step-1')).toBeVisible()
  await expect(page.getByRole('group', {name: 'Emir türü'})).toHaveCount(0)
  await expect(panel.getByRole('button', {name: 'Demo', exact: true})).toHaveCount(0)
  const list = panel.getByTestId('dca-suggestions')
  await expect(list).toBeVisible()
  await expect(list).not.toContainText('BTC/USDT')
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await page.screenshot({path: '/tmp/dcaw-1.png'})
  await list.getByRole('listitem').first().getByRole('button').click()
  const step2 = panel.getByTestId('dca-step-2')
  await expect(step2).toBeVisible()
  await expect(step2.getByTestId('dca-risk-slider')).toBeVisible()
  await expect(step2.getByTestId('dca-price-line')).toContainText('Stop')
  await page.screenshot({path: '/tmp/dcaw-2.png'})
  await expect(step2).toContainText('Sunucu onayladı')
  await expect(panel.getByTestId('dca-start')).toBeEnabled()
  await page.screenshot({path: '/tmp/dcaw-3.png'})
  await panel.getByTestId('dca-start').click()
  await page.screenshot({path: '/tmp/dcaw-confirm.png'})
  const phrase = page.getByRole('textbox').last()
  await phrase.fill('CANLI DCA BAŞLAT')
  await page.getByRole('button', {name: /CANLI DCA BAŞLAT|Onayla|Confirm|Başlat/i}).last().click()
  const step4 = panel.getByTestId('dca-step-4')
  await expect(step4).toContainText('DCA botu başlatıldı')
  await expect(step4).toContainText('XRPUSDT')
  await expect(step4.getByTestId('dca-goto-positions')).toBeVisible()
  await page.screenshot({path: '/tmp/dcaw-4.png'})
})

test('a cancelled live order permission shows its reason on the cockpit and sends nothing', async ({page}) => {
  const writes = await fixture(page, {armed: false, riskSaved: true})
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (!String(input).includes('/api/v25/status')) return response
      const payload = await response.json()
      return new Response(JSON.stringify({...payload, armed: false, live_lock_reason: {code: 'TRANSIENT_MARKET_DATA_FAILURE', message: 'Piyasa verisi alınamadığı için ARM iptal edildi.', at: new Date().toISOString()}}), {status: response.status, headers: {'Content-Type': 'application/json'}})
    }
  })
  await page.reload()
  await expect(page.getByTestId('live-arm-cancellation')).toContainText('Piyasa verisi alınamadığı için ARM iptal edildi.', {timeout: 30000})
  expect(writes).toEqual([])
})
