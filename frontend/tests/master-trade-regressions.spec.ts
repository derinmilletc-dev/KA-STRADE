import {expect, test, type Page} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'

test.use({baseURL:'http://127.0.0.1:4174'})
test.setTimeout(60000)

async function setup(page:Page) {
  await page.route('https://**', route => route.abort())
  await page.routeWebSocket('wss://**', socket => socket.close())
  const mock = await mockAssistant(page)
  const fixture = {statusCode:200, statusDetail:'Status unavailable', mutations:[] as string[], requests:mock.requests, liveFields:{} as Record<string,unknown>}
  const user = {id:'master-owner', role:'OWNER', active:true, email_verified:true}
  await page.route('**/api/v22/{profile,session}', route => route.fulfill({json:{user, access:{isPremium:true, canAccessMasterTrade:true}}}))
  await page.route('**/api/v25/status{,?*}', route => route.fulfill({status:fixture.statusCode, json:fixture.statusCode !== 200 ? {detail:fixture.statusDetail} : {
    connected:true, credentials:{configured:true,fingerprint:'SHA256:OFFLINE'}, real_trading_locked:false, armed:true, live_auto_trade:false,
    execution_state:'ARMED', recovery_ready:true, authorization:{valid:true}, policy_acknowledged:true,
    readiness:{ready:true,gates:[{key:'risk',passed:true},{key:'protection',passed:true}]},
    account:{positions:[],open_orders:[]}, events:[],
    ...fixture.liveFields,
  }}))
  await page.route('**/api/exchange-connections/status', route => route.fulfill({json:{vault:{ready:true},connections:{LIVE:{configured:true,active:true,fingerprint:'SHA256:OFFLINE'}}}}))
  await page.route('**/api/v25/auto/**', async route => {
    fixture.mutations.push(new URL(route.request().url()).pathname)
    await route.fulfill({json:{ok:true}})
  })
  return fixture
}

// Original V2 kapalıyken Canlı İşlem adım listesi görünür; başlat düğmesi "Otomatik işlem" adımının içindedir.
async function openAutoStep(page:Page) {
  const step = page.locator('.liveWsCardHead').filter({has:page.locator('b',{hasText:'Otomatik işlem'})})
  await expect(step).toBeVisible({timeout:30000})
  if (await step.getAttribute('aria-expanded') !== 'true') await step.click()
}

test('LIVE history excludes DEMO data and close confirmation uses fresh per-plan PnL exactly once', async ({page}) => {
  const fixture = await setup(page)
  const plan = {id:'live-plan',symbol:'BTCUSDT',side:'BUY',status:'KORUMA AKTİF'}
  const performance = {
    total_trades:2,wins:2,losses:0,win_rate:100,total_profit:1000,total_loss:0,net_profit:1000,
    average_trade:500,best_trade:993,worst_trade:7,profit_factor:null,average_win:500,
    average_loss:null,losing_streak:0,max_drawdown:0,history_quality:'VERIFIED',
  }
  fixture.liveFields = {
    plans:[plan],
    account:{positions:[{symbol:'BTCUSDT',direction:'LONG',quantity:1,entry_price:100,mark_price:105}],open_orders:[]},
    journal:[],performance,daily_performance:performance,
  }
  await page.route('**/api/v25/position/close', async route => {
    fixture.mutations.push('/api/v25/position/close')
    expect(route.request().postDataJSON().plan_id).toBe('live-plan')
    fixture.liveFields = {
      ...fixture.liveFields,
      account:{positions:[],open_orders:[]},
      journal:[{id:'live-plan',symbol:'BTCUSDT',side:'BUY',created_at:new Date().toISOString(),verified_realized:true,realized_pnl:7}],
    }
    await route.fulfill({json:{ok:true}})
  })
  await page.goto('/master-trade?tab=pozisyonlar',{waitUntil:'domcontentloaded'})
  await page.locator('.opxRow',{hasText:'BTC'}).click()
  await page.getByRole('button',{name:'Close BTCUSDT position',exact:true}).click()
  await page.getByRole('button',{name:'POZİSYONU KAPAT',exact:true}).evaluate(button => {
    button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
  })
  await expect(page.locator('.positionsPanel [role="status"]')).toContainText('POSITION CLOSED · PNL +$7.00')
  await expect(page.locator('.positionsPanel')).toContainText('Açık pozisyon yok.')
  expect(fixture.mutations).toEqual(['/api/v25/position/close'])
  expect(fixture.requests.filter(path => /\/v21\/(journal|performance)/.test(path))).toEqual([])
})

for (const statusCode of [403,429,503]) test(`HTTP ${statusCode} account polling invalidates stale LIVE authority rather than leaving start enabled`, async ({page}) => {
  test.setTimeout(150000)
  const fixture = await setup(page)
  await page.goto('/master-trade?tab=canli', {waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  const start = page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true})
  await expect(start).toBeEnabled()
  fixture.statusCode = statusCode
  if (statusCode === 403) {
    await expect(page.locator('.masterTradeLiveAssistantActions button:enabled')).toHaveCount(0, {timeout:15000})
  } else {
    // Kısa kopmada son doğrulanmış durum 45 sn korunur (MasterTrade.tsx); sürerse ekran "doğrulanamadı" olur ve başlatma kalkar.
    await expect(page.getByRole('heading',{name:'Hesap durumu doğrulanamadı'})).toBeVisible({timeout:75000})
    await expect(start).toHaveCount(0)
    fixture.statusCode = 200
    await expect(start).toBeEnabled({timeout:30000})
  }
  expect(fixture.mutations).toEqual([])
})

test('server safety cancellation displays the Turkish reason and leaves start locked', async ({page}) => {
  const fixture = await setup(page)
  await page.goto('/master-trade?tab=canli', {waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  const start = page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true})
  await expect(start).toBeEnabled()
  fixture.liveFields = {armed:false,real_trading_locked:true,emergency:{active:true,reason:'TRANSIENT_MARKET_DATA_FAILURE'},live_lock_reason:{code:'TRANSIENT_MARKET_DATA_FAILURE',message:'Piyasa verisi alınamadığı için ARM iptal edildi.',at:new Date().toISOString()}}
  await expect(page.getByTestId('live-arm-cancellation')).toContainText('Piyasa verisi alınamadığı için ARM iptal edildi.',{timeout:30000})
  await expect(start).toBeDisabled()
  await page.setViewportSize({width:390,height:844})
  await expect(page.getByTestId('live-arm-cancellation')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(fixture.mutations).toEqual([])
})

test('short account rate limit keeps ARM checked but blocks start until verified recovery', async ({page}) => {
  const fixture = await setup(page)
  await page.goto('/master-trade?tab=canli', {waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  const start = page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true})
  await expect(start).toBeEnabled()
  fixture.liveFields = {connected:false,readiness:{ready:false},account_rate_limit:{pending_verification:true,locked:false,message:'Binance hesap doğrulaması bekleniyor; ARM korunuyor, yeni girişler kapalı.'}}
  await expect(page.getByTestId('live-account-rate-limit-wait')).toContainText('ARM korunuyor',{timeout:30000})
  await expect(page.locator('.masterTradeLiveAssistantActions button:enabled')).toHaveCount(0)
  await page.setViewportSize({width:390,height:844})
  await expect(page.getByTestId('live-account-rate-limit-wait')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  fixture.liveFields = {account_rate_limit:null}
  await expect(page.getByTestId('live-account-rate-limit-wait')).toHaveCount(0,{timeout:30000})
  const autoStep = page.locator('.liveWsCardHead').filter({has:page.locator('b',{hasText:'Otomatik işlem'})})
  if (await autoStep.getAttribute('aria-expanded') !== 'true') await autoStep.click()
  await expect(start).toBeEnabled({timeout:30000})
  await expect(page.locator('.liveWsLaunchRow')).toContainText('Açık')
  expect(fixture.mutations).toEqual([])
})

test('cancelled live confirmation sends no request and double confirmation sends exactly one', async ({page}) => {
  const fixture = await setup(page)
  await page.goto('/master-trade?tab=canli', {waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  const start = page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true})
  await expect(start).toBeEnabled()
  await start.click()
  await page.locator('.liveConfirm').getByRole('button',{name:'HAYIR',exact:true}).click()
  expect(fixture.mutations).toEqual([])
  await start.click()
  await page.locator('.liveConfirm input[type="checkbox"]').check()
  await page.locator('.liveConfirm').getByRole('button',{name:'EVET',exact:true}).evaluate(button => {
    button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
  })
  await expect.poll(() => fixture.mutations.length).toBe(1)
  expect(fixture.mutations).toEqual(['/api/v25/auto/start'])
})

test('an accepted mutation with a failed status refresh is reported as unverified, never retried', async ({page}) => {
  const fixture = await setup(page)
  await page.setViewportSize({width:320,height:844})
  await page.route('**/api/v25/auto/start',async route => {
    fixture.mutations.push('/api/v25/auto/start')
    fixture.statusCode = 503
    await route.fulfill({json:{ok:true}})
  })
  await page.goto('/master-trade?tab=canli',{waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  await page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true}).click()
  await page.locator('.liveConfirm input[type="checkbox"]').check()
  await page.locator('.liveConfirm').getByRole('button',{name:'EVET',exact:true}).click()
  await expect(page.locator('.liveNotice.error').first()).toContainText('LIVE durumu doğrulanamadı',{timeout:20000})
  await expect(page.locator('.liveNotice.error').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(fixture.mutations).toEqual(['/api/v25/auto/start'])
})

test('LIVE auto needs the understanding checkbox and sends no 2FA code', async ({page}) => {
  const fixture = await setup(page)
  const bodies:unknown[] = []
  await page.route('**/api/v25/auto/start', async route => {
    bodies.push(route.request().postDataJSON())
    await route.fulfill({json:{ok:true}})
  })
  await page.goto('/master-trade?tab=canli',{waitUntil:'domcontentloaded'})
  await openAutoStep(page)
  await page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true}).click()
  await expect(page.locator('.liveConfirm').getByRole('button',{name:'EVET',exact:true})).toBeDisabled()
  await expect(page.locator('.liveConfirm input[type="password"]')).toHaveCount(0)
  expect(bodies).toEqual([])
  await page.locator('.liveConfirm input[type="checkbox"]').check()
  await page.locator('.liveConfirm').getByRole('button',{name:'EVET',exact:true}).click()
  await expect.poll(() => bodies).toEqual([{understood:true}])
  expect(fixture.mutations).toEqual([])
})

test('connection keys stay masked and are cleared once saved even if activation fails', async ({page}) => {
  await setup(page)
  const key = 'offline-private-api-key', secret = 'offline-private-secret'
  const calls:string[] = []
  await page.route('**/api/exchange-connections/{save,activate}', async route => {
    const path = new URL(route.request().url()).pathname
    calls.push(path)
    if (path.endsWith('/save')) {
      expect(route.request().postDataJSON()).toEqual({
        mode:'LIVE',api_key:key,secret_key:secret,confirmation:'CANLI KASAYA KAYDET',totp_code:'123456',
      })
      await route.fulfill({json:{
        connections:{LIVE:{configured:true,active:true,last_test_ok:true,fingerprint:'SHA256:OFFLINE'}},
        verification:{readback_verified:true,submitted_fingerprint:'SHA256:OFFLINE',stored_fingerprint:'SHA256:OFFLINE'},
      }})
    } else {
      expect(route.request().postDataJSON()).toEqual({
        mode:'LIVE',confirmation:'CANLI SALT OKUNUR BAĞLANTIYI AÇ',expected_fingerprint:'SHA256:OFFLINE',
      })
      await route.fulfill({status:502,json:{detail:'Binance Futures yetkisi doğrulanamadı.'}})
    }
  })
  await page.goto('/master-trade?tab=baglanti',{waitUntil:'domcontentloaded'})
  const card = page.locator('.liveWsConnect')
  await card.getByRole('button',{name:'Anahtarı değiştir',exact:true}).click()
  const apiInput = card.getByPlaceholder('API anahtarını yapıştır')
  const secretInput = card.getByPlaceholder('Gizli anahtarı yapıştır')
  await expect(apiInput).toHaveAttribute('type','password')
  await expect(secretInput).toHaveAttribute('type','password')
  await apiInput.fill(key)
  await secretInput.fill(secret)
  await card.getByLabel('2FA kodu', {exact:true}).fill('123456')
  const connectButton = card.getByRole('button',{name:'Kaydet ve bağlan',exact:true})
  await connectButton.click()
  await expect(page.locator('.liveConfirm')).toHaveCount(0)
  await expect(apiInput).toHaveValue('')
  await expect(secretInput).toHaveValue('')
  await expect(page.locator('.liveNotice.error').first()).toContainText('Futures yetkisi')
  const text = await page.locator('body').innerText()
  expect(text).not.toContain(key)
  expect(text).not.toContain(secret)
  expect(calls).toEqual(['/api/exchange-connections/save','/api/exchange-connections/activate'])
})

for (const activationStatus of [403,500]) test(`activation HTTP ${activationStatus} with ownership rejection shows session recovery without enabling LIVE`, async ({page}) => {
  const fixture = await setup(page)
  fixture.statusDetail = 'LIVE kontrolü başka bir kullanıcı veya oturuma ait.'
  await page.route('**/api/exchange-connections/{save,activate}', async route => {
    const path = new URL(route.request().url()).pathname
    fixture.mutations.push(path)
    if (path.endsWith('/save')) {
      await route.fulfill({json:{
        connections:{LIVE:{configured:true,active:true,last_test_ok:true,fingerprint:'SHA256:OFFLINE'}},
        verification:{readback_verified:true,submitted_fingerprint:'SHA256:OFFLINE',stored_fingerprint:'SHA256:OFFLINE'},
      }})
    } else {
      fixture.statusCode = 403
      await route.fulfill({
        status:activationStatus,
        json:{detail:activationStatus === 403 ? `${fixture.statusDetail} Aynı OWNER hesabındaysanız 'LIVE oturumunu geri bağla' düğmesini kullanın; güncel 2FA gerekir.` : 'Internal server error.'},
      })
    }
  })
  await page.goto('/master-trade?tab=baglanti',{waitUntil:'domcontentloaded'})
  const card = page.locator('.liveWsConnect')
  await card.getByRole('button',{name:'Anahtarı değiştir',exact:true}).click()
  await card.getByPlaceholder('API anahtarını yapıştır').fill('offline-private-api-key')
  await card.getByPlaceholder('Gizli anahtarı yapıştır').fill('offline-private-secret')
  await card.getByLabel('2FA kodu', {exact:true}).fill('123456')
  await card.getByRole('button',{name:'Kaydet ve bağlan',exact:true}).click()
  await expect.poll(() => fixture.mutations.length).toBe(2)
  const recovery = page.getByTestId('live-status-unverified').getByRole('button',{name:'LIVE oturumunu geri bağla',exact:true})
  await expect(recovery).toBeVisible()
  await expect(card.getByPlaceholder('API anahtarını yapıştır')).toHaveValue('')
  await expect(card.getByPlaceholder('Gizli anahtarı yapıştır')).toHaveValue('')
  // Canlı İşlem sekmesi: hesap doğrulanamadı ekranı; geri bağlama düğmesi "Ayarlar ve gelişmiş" çekmecesinde.
  await page.goto('/master-trade?tab=canli',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('heading',{name:'Hesap durumu doğrulanamadı'})).toBeVisible()
  await expect(page.locator('.masterTradeLiveAssistantActions')).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'Hesap durumu doğrulanamadı'})).toBeVisible()
  await page.locator('#lc-drawer > summary').evaluate(summary => (summary as HTMLElement).click())
  const cockpitRecovery = page.locator('#lc-drawer').getByRole('button',{name:'Oturumu geri bağla'})
  await expect(cockpitRecovery).toBeVisible()
  await page.setViewportSize({width:390,height:844})
  await expect(cockpitRecovery).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(fixture.mutations).toEqual(['/api/exchange-connections/save','/api/exchange-connections/activate'])
})

test('Master Trade connection deletion requires deactivation and explicit confirmation without any order request', async ({page}) => {
  const fixture = await setup(page)
  let active = true, configured = true
  const writes:string[] = []
  await page.route('**/api/exchange-connections/status', route => route.fulfill({
    json:{vault:{ready:true},connections:{LIVE:{active,configured,fingerprint:'SHA256:OFFLINE'}}},
  }))
  await page.route('**/api/exchange-connections/{deactivate,credentials}', async route => {
    const path = new URL(route.request().url()).pathname
    writes.push(path)
    if (path.endsWith('/deactivate')) {
      expect(route.request().postDataJSON()).toEqual({mode:'LIVE',confirmation:'BAĞLANTIYI KAPAT'})
      active = false
      fixture.liveFields = {connected:false,real_trading_locked:true,live_auto_trade:false,armed:false,credentials:{configured:false}}
    } else {
      expect(active).toBe(false)
      expect(route.request().method()).toBe('DELETE')
      expect(route.request().postDataJSON()).toEqual({mode:'LIVE',confirmation:'ANAHTARI KALICI SİL'})
      configured = false
      fixture.liveFields = {...fixture.liveFields,credentials:{configured:false}}
    }
    await route.fulfill({json:{ok:true}})
  })

  await page.goto('/master-trade?tab=baglanti',{waitUntil:'domcontentloaded'})
  const card = page.locator('.liveWsConnect')
  await expect(card).toContainText('Hesap bağlı')
  await expect(card.locator('.liveWsDot.on')).toBeVisible()
  await card.locator('.liveWsDisconnect').click()
  const confirm = page.locator('.liveConfirm').getByRole('button',{name:/^(CONFIRM|ONAYLA)$/})
  await expect(confirm).toBeDisabled()
  expect(writes).toEqual([])
  await page.locator('.liveConfirm input').fill('BAĞLANTIYI KES')
  await confirm.click()
  await expect.poll(() => configured).toBe(false)
  expect(writes).toEqual(['/api/exchange-connections/deactivate','/api/exchange-connections/credentials'])
  expect(fixture.mutations).toEqual([])
})

for (const failure of ['futures', 'invalid-key', 'ip', 'server', 'network', 'reflected-credentials'] as const) {
    test(`connection ${failure} failure is shown next to credentials even when status refresh hangs`, async ({page}) => {
      const fixture = await setup(page)
      let failed = false
      let release: (() => void) | undefined
      const writes: string[] = []
      const reasons = {
        futures: 'Binance Futures yetkisi kapalı; API anahtarında Futures işlem iznini açın.',
        'invalid-key': 'Binance API anahtarı geçersiz; API Key ve Secret Key bilgilerini kontrol edin.',
        ip: 'Binance API anahtarı, IP izni veya Futures yetkisi doğrulanamadı. IP kısıtlaması varsa şu IP’yi ekleyin: 8.8.8.8.',
        server: 'Sunucu hatası (HTTP 500)',
        network: 'Bağlantı servisine ulaşılamadı',
        'reflected-credentials': 'Key veya secret hatalı. [GİZLİ] [GİZLİ]',
      }
      await page.route('**/api/v25/status{,?*}', async route => {
        if (failed) await new Promise<void>(resolve => {release = resolve})
        await route.fallback()
      })
      await page.route('**/api/exchange-connections/save', async route => {
        writes.push(new URL(route.request().url()).pathname)
        failed = true
        if (failure === 'network') await route.abort('failed')
        else if (failure === 'server') await route.fulfill({status: 500, contentType: 'text/html', body: '<html>Internal Server Error</html>'})
        else await route.fulfill({status: 502, json: {detail: failure === 'reflected-credentials'
          ? 'Key veya secret hatalı. offline-private-api-key offline-private-secret' : reasons[failure]}})
      })
      await page.goto('/master-trade?tab=baglanti', {waitUntil: 'domcontentloaded'})
      const card = page.locator('.liveWsConnect')
      await card.getByRole('button',{name:'Anahtarı değiştir',exact:true}).click()
      await card.getByPlaceholder('API anahtarını yapıştır').fill('offline-private-api-key')
      await card.getByPlaceholder('Gizli anahtarı yapıştır').fill('offline-private-secret')
      await card.getByLabel('2FA kodu', {exact:true}).fill('123456')
      try {
        await card.getByRole('button', {name: 'Kaydet ve bağlan', exact: true}).click()
        const alert = card.getByRole('alert')
        await expect(alert).toContainText(reasons[failure])
        await expect(alert).toBeInViewport()
        expect(writes).toEqual(['/api/exchange-connections/save'])
        expect(fixture.mutations).toEqual([])
        const body = await page.locator('body').innerText()
        expect(body).not.toContain('offline-private-api-key')
        expect(body).not.toContain('offline-private-secret')
        await expect(card.getByPlaceholder('Gizli anahtarı yapıştır')).toHaveAttribute('type', 'password')
      } finally {release?.()}
    })
  }

test('LIVE maximum loss is labelled in USDT and emergency close warning is explicit before any request', async ({page}) => {
  const fixture = await setup(page)
  const emergencies:unknown[] = []
  await page.route('**/api/v25/emergency', async route => {
    emergencies.push(route.request().postDataJSON())
    await route.fulfill({json:{ok:true}})
  })
  await page.goto('/master-trade?tab=canli',{waitUntil:'domcontentloaded'})
  const risk = page.locator('.liveWsGrid label').filter({hasText:'İşlem başı risk'}).first()
  await expect(risk).toContainText('USDT')
  await expect(risk).not.toContainText('%')
  await page.getByRole('button',{name:'ACİL DURDUR',exact:true}).first().click()
  await expect(page.locator('.liveConfirm')).toContainText('açık bot pozisyonları reduce-only emirle kapatılır')
  await page.locator('.liveConfirm').getByRole('button',{name:'İPTAL',exact:true}).click()
  expect(fixture.mutations).toEqual([])
  expect(emergencies).toEqual([])
})

test('new scanner and market generations start immediately while old JSON remains pending', async ({page}) => {
  await setup(page)
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    let holdMarkets = true
    window.addEventListener('allow-new-master-market',() => {holdMarkets = false})
    window.fetch = async (input,init) => {
      const response = await original(input,init)
      const url = String(input)
      const holdMarket = holdMarkets && url.includes('/markets?limit=50')
      if (holdMarket || url.includes('/analysis-universe?interval=15m')) {
        const read = response.json.bind(response)
        response.json = async () => {
          const payload:unknown = await read()
          if (holdMarket) document.documentElement.dataset.masterMarketHeld = 'true'
          await new Promise<void>(resolve => window.addEventListener('release-old-master-json',() => resolve(),{once:true}))
          return payload
        }
      }
      return response
    }
  })
  let marketRequests = 0
  const scannerIntervals:string[] = []
  await page.route('**/api/markets**',route => {
    if (new URL(route.request().url()).searchParams.get('limit') === '50') marketRequests++
    return route.fulfill({json:['BTCUSDT','ETHUSDT'].map(symbol => ({symbol,display:symbol,price:symbol === 'BTCUSDT' ? 100 : 200,volume:1000000,change:1}))})
  })
  await page.route('**/api/analysis-universe**',route => {
    const interval = new URL(route.request().url()).searchParams.get('interval') || ''
    scannerIntervals.push(interval)
    const symbol = interval === '15m' ? 'BTCUSDT' : 'ETHUSDT'
    return route.fulfill({json:{results:[{symbol,display:symbol,price:200,direction:'LONG',confidence:88,final_decision_score:88,smart_score:88}]}})
  })
  await page.goto('/master-trade?tab=analiz',{waitUntil:'domcontentloaded'})
  await expect(page.locator('html')).toHaveAttribute('data-master-market-held','true')
  await expect.poll(() => [...new Set(scannerIntervals)]).toEqual(['15m'])
  // Zaman dilimi seçici artık Analiz Stüdyosu'nun içinde.
  await page.locator('.kfsStudioBtn').click()
  await page.getByRole('combobox',{name:'Zaman dilimi'}).first().selectOption('5m')
  await page.keyboard.press('Escape')
  await expect.poll(() => scannerIntervals.filter(interval => interval === '5m').length).toBe(1)
  const initialMarketRequests = marketRequests
  await page.evaluate(() => window.dispatchEvent(new Event('allow-new-master-market')))
  await page.locator('.refWatchlist [data-symbol="ETHUSDT"] .refMarketSelect').dispatchEvent('click')
  await expect.poll(() => marketRequests).toBe(initialMarketRequests + 1)
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('release-old-master-json'))
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await expect(page.locator('.refReportSymbol strong')).toHaveText('ETHUSDT')
  await expect(page.locator('.refWatchlist [data-symbol="ETHUSDT"]')).toHaveCount(1)
  await expect(page.locator('.refWatchlist [data-symbol="BTCUSDT"]')).toHaveCount(1)
  await expect(page.locator('.refWatchlist [data-symbol="BTCUSDT"] .refMarketScore')).toHaveCount(0)
  await expect(page.locator('.refWatchlist [data-symbol="ETHUSDT"] .refMarketScore')).toContainText('88')
})

test('LIVE session recovery requires explicit confirmation and MFA without starting entries', async ({page}) => {
  const fixture = await setup(page)
  fixture.statusCode = 403
  fixture.statusDetail = 'LIVE kontrolü başka bir kullanıcı veya oturuma ait.'
  fixture.liveFields = {armed:false,real_trading_locked:true,live_auto_trade:false}
  await page.route('**/api/v25/session/recover', async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().postDataJSON()).toEqual({confirmation:'LIVE OTURUMUNU GERİ BAĞLA',totp_code:'123456'})
    fixture.mutations.push('/api/v25/session/recover')
    fixture.statusCode = 200
    await route.fulfill({json:{ok:true,entries_enabled:false,orders_created:false}})
  })
  await page.goto('/master-trade?tab=baglanti',{waitUntil:'domcontentloaded'})
  await page.getByTestId('live-status-unverified').getByRole('button',{name:'LIVE oturumunu geri bağla',exact:true}).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Emir gönderilmez')
  await expect(dialog.getByRole('button',{name:/^(CONFIRM|ONAYLA)$/})).toBeDisabled()
  await dialog.locator('input').first().fill('LIVE OTURUMUNU GERİ BAĞLA')
  await expect(dialog.getByRole('button',{name:/^(CONFIRM|ONAYLA)$/})).toBeDisabled()
  await dialog.locator('input[type="password"]').fill('123456')
  await dialog.getByRole('button',{name:/^(CONFIRM|ONAYLA)$/}).click()
  await expect(page.getByTestId('live-status-unverified')).toHaveCount(0)
  await page.getByRole('tab',{name:'Canlı İşlem'}).click()
  await openAutoStep(page)
  await expect(page.locator('.masterTradeLiveAssistantActions').getByRole('button',{name:'OTOMATİK İŞLEMİ BAŞLAT',exact:true})).toBeDisabled()
  expect(fixture.mutations).toEqual(['/api/v25/session/recover'])
})

// Original V2 canlı kartının testleri original-v2-live.spec.ts içinde (LiveCockpit).

test('a superseded analysis JSON response cannot overwrite the selected symbol snapshot', async ({page}) => {
  await setup(page)
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      const url = String(input)
      if (url.includes('/analysis/BTCUSDT')) {
        const read = response.json.bind(response)
        response.json = async () => {
          const payload:unknown = await read()
          await new Promise<void>(resolve => window.addEventListener('master-release-old-analysis', () => resolve(), {once:true}))
          return payload
        }
      }
      return response
    }
  })
  await page.route('**/api/markets**', route => route.fulfill({json:['BTCUSDT','ETHUSDT'].map(symbol => ({symbol,display:symbol,price:symbol === 'BTCUSDT' ? 100 : 200,volume:1000000,change:1}))}))
  await page.route('**/api/analysis/**', route => {
    const price = route.request().url().includes('ETHUSDT') ? 200 : 100
    return route.fulfill({json:{direction:'LONG',confidence:80,entry:price,stop_loss:price-5,tp1:price+5,tp2:price+10,tp3:price+15}})
  })
  await page.route('**/api/klines/**', route => {
    const price = route.request().url().includes('ETHUSDT') ? 200 : 100
    return route.fulfill({json:Array.from({length:160},(_,index)=>({time:1790185500+index*900,open:price,high:price+1,low:price-1,close:price,volume:1000}))})
  })
  await page.goto('/master-trade?tab=analiz', {waitUntil:'domcontentloaded'})
  await page.locator('.refWatchlist [data-symbol="ETHUSDT"] .refMarketSelect').dispatchEvent('click')
  await expect(page.locator('.refMetrics article:first-child strong')).toContainText('200,00')
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('master-release-old-analysis'))
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await expect(page.locator('.refMetrics article:first-child strong')).toContainText('200,00')
})
