import {expect, test, type Page} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'

// Güncel ödeme ekranı: BillingCenter planları + NOWPayments kripto ödemesi (eski Stripe / elle Binance ekranı kaldırıldı).
test.use({baseURL:'http://127.0.0.1:4174'})
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}

async function setup(page:Page,{enabled=true,invoiceUrl='https://nowpayments.io/payment/?iid=1',invoiceError='',status='',subscription={status:'EXPIRED',plan:null,master_trade_access:false} as Record<string,unknown>} = {}) {
  const assistant = await mockAssistant(page)
  const invoices:unknown[] = []
  await page.route('**/api/v22/subscription/config',route => route.fulfill({json:{stripe_enabled:false,binance_enabled:enabled,free_trial_enabled:false},headers}))
  await page.route('**/api/v22/subscription',route => route.fulfill({json:subscription,headers}))
  await page.route('**/api/v22/payments/nowpayments/**',route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({status:204,headers})
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/config')) return route.fulfill({json:{enabled},headers})
    if (path.endsWith('/current')) return route.fulfill({json:{payment:status ? {status,plan:'MASTER_MODE'} : null,period:null},headers})
    invoices.push(route.request().postDataJSON())
    if (invoiceError) return route.fulfill({status:409,json:{detail:invoiceError},headers})
    return route.fulfill({json:{invoice_url:invoiceUrl},headers})
  })
  await page.goto('/pricing',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('region',{name:'Planlar'})).toBeVisible()
  return {invoices,assistant}
}
const plan = (page:Page,name:string) => page.locator('.ktBillPlan').filter({has:page.getByRole('heading',{name,exact:true})})
const writes = (requests:string[]) => requests.filter(path => /^POST .*(subscription|activate|order)/.test(path))

async function openCheckout(page:Page,name='MASTER TRADE') {
  await plan(page,name).getByRole('button',{name:'Ödemeye geç'}).click()
  const dialog = page.getByRole('dialog',{name})
  await expect(dialog.getByRole('region',{name:'Kripto ile ödeme'})).toBeVisible()
  return dialog
}

test('Üç plan güncel fiyatlarla görünür, ödeme ekranı açılmadan fatura oluşmaz',async ({page}) => {
  const {invoices,assistant} = await setup(page)
  await expect(page.locator('.ktBillPlan')).toHaveCount(3)
  await expect(plan(page,'MASTER TRADE').locator('.ktBillPrice')).toContainText('119.90')
  await expect(plan(page,'SMART TRADE').getByRole('button',{name:'Ödemeye geç'})).toBeEnabled()
  await expect(page.getByRole('button',{name:'START FREE TRIAL'})).toHaveCount(0)
  await openCheckout(page)
  expect(invoices).toEqual([])
  expect(writes(assistant.requests)).toEqual([])
})

test('Ödeme yöntemi kapalıyken düğmeler kilitli kalır ve kripto kutusu açılmaz',async ({page}) => {
  const {invoices} = await setup(page,{enabled:false})
  await expect(plan(page,'MASTER TRADE').getByRole('button',{name:'Ödeme yakında açılacak'})).toBeDisabled()
  await expect(plan(page,'SMART TRADE').getByRole('button',{name:'Ödeme yakında açılacak'})).toBeDisabled()
  await expect(page.getByRole('region',{name:'Kripto ile ödeme'})).toHaveCount(0)
  expect(invoices).toEqual([])
})

test('Ödeme ayarı okunamazsa uydurma yöntem sunulmaz, yeniden deneme vardır',async ({page}) => {
  await setup(page)
  await page.route('**/api/v22/subscription/config',route => route.fulfill({status:503,json:{detail:'x'},headers}))
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(page.getByRole('alert')).toContainText('Ödeme yöntemleri yüklenemedi.')
  await expect(plan(page,'MASTER TRADE').getByRole('button',{name:'Ödeme bilgisi alınamadı'})).toBeDisabled()
  await expect(page.getByRole('button',{name:'Yeniden dene'})).toBeVisible()
})

for (const [name,code] of [['MASTER TRADE','MASTER_MODE'],['SMART TRADE','SMART_TRADE']] as const) {
  test(`${name} ödemesi yalnız seçilen plan için fatura açar ve NOWPayments sayfasına gider`,async ({page}) => {
    const {invoices,assistant} = await setup(page)
    await page.route('https://nowpayments.io/**',route => route.fulfill({contentType:'text/html',body:'<h1>ok</h1>'}))
    const dialog = await openCheckout(page,name)
    await dialog.getByRole('button',{name:'Kripto ile öde',exact:true}).click()
    await expect(page).toHaveURL(/^https:\/\/nowpayments\.io\/payment/)
    expect(invoices).toEqual([{plan:code}])
    expect(writes(assistant.requests)).toEqual([])
  })
}

test('nowpayments.io dışındaki fatura adresine gidilmez',async ({page}) => {
  await setup(page,{invoiceUrl:'https://nowpayments.io.evil.test/pay'})
  const dialog = await openCheckout(page)
  await dialog.getByRole('button',{name:'Kripto ile öde',exact:true}).click()
  await expect(dialog.getByRole('alert')).toContainText('doğrulanamadı')
  await expect(page).toHaveURL(/\/pricing$/)
})

test('Sunucu faturayı reddederse hata görünür',async ({page}) => {
  await setup(page,{invoiceError:'Açık bir ödemen var.'})
  const dialog = await openCheckout(page)
  await dialog.getByRole('button',{name:'Kripto ile öde',exact:true}).click()
  await expect(dialog.getByRole('alert')).toContainText('Açık bir ödemen var.')
})

test('Bekleyen ödeme erişim açmadan beklemede gösterilir',async ({page}) => {
  await setup(page,{status:'waiting'})
  const dialog = await openCheckout(page)
  await expect(dialog.getByText('Ödeme bekleniyor')).toBeVisible()
  await expect(page.getByRole('region',{name:'Mevcut abonelik'})).toContainText('Pasif')
})

test('Kripto ile ödenen aktif üyelik bitiş tarihini gösterir ve yeniden ödeme istemez',async ({page}) => {
  await setup(page,{subscription:{status:'ACTIVE',plan:'MASTER_MODE',master_trade_access:true,mode:'BINANCE_MANUAL',current_period_end:'2027-11-10T10:00:00Z'}})
  const status = page.getByRole('region',{name:'Mevcut abonelik'})
  await expect(status).toContainText('10 Kasım 2027')
  await expect(status).toContainText('Otomatik yenileme yok')
  await expect(plan(page,'MASTER TRADE').getByRole('button',{name:'Erişimin aktif'})).toBeDisabled()
})

test('Ödeme bildirimi faturalamayı açar; yalnız bildirim okunur',async ({page}) => {
  const {invoices,assistant} = await setup(page)
  const notification = {id:'binance:'+'f'.repeat(32),type:'BINANCE_APPROVED',severity:'success',
    title:'Ödemen onaylandı',message:'MASTER TRADE aktif.',timestamp:'2026-10-11T00:00:00Z',read:false,target:'/billing'}
  const reads:string[] = []
  await page.route('**/api/v21/notifications**',async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({status:204,headers})
    if (route.request().method() === 'POST') {reads.push(new URL(route.request().url()).pathname);notification.read=true}
    await route.fulfill({headers,json:{items:[notification],unread:notification.read ? 0 : 1}})
  })
  await page.goto('/dashboard')
  await page.getByRole('button',{name:/^Bildirimler(?:,|$)/}).click()
  await page.getByRole('dialog',{name:'Bildirimler',exact:true}).getByText('Ödemen onaylandı',{exact:true}).click()
  await expect(page).toHaveURL(/\/billing$/)
  await expect(page.getByRole('region',{name:'Planlar'})).toBeVisible()
  expect(reads).toEqual([`/api/v21/notifications/binance%3A${'f'.repeat(32)}/read`])
  expect(invoices).toEqual([])
  expect(writes(assistant.requests)).toEqual([])
})
