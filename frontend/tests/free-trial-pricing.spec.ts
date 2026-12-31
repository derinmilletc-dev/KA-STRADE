import {expect,test,type Page} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'

test.use({baseURL:'http://127.0.0.1:4174'})
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}

async function setup(page:Page,{verified=true,expired=false}={}) {
  const assistant = await mockAssistant(page)
  const calls:string[] = []
  const now = Date.now()
  let active = false
  const state = () => ({enabled:true,used:active || expired,active:active && !expired,
    started_at:active || expired ? new Date(now-(expired ? 8 : 0)*86400000).toISOString() : null,
    ends_at:active || expired ? new Date(now+(expired ? -1 : 7)*86400000).toISOString() : null})
  await page.route('**/api/v22/subscription/config',route => route.fulfill({json:{stripe_enabled:false,binance_enabled:true,free_trial_enabled:true},headers}))
  await page.route('**/api/v22/subscription',route => route.fulfill({json:{status:'EXPIRED',plan:null,master_trade_access:false},headers}))
  await page.route('**/api/v22/free-trial**',route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({status:204,headers})
    if (route.request().method() === 'POST') {
      calls.push(route.request().url())
      if (!verified) return route.fulfill({status:403,json:{detail:'Deneme için e-posta adresinizi doğrulayın.'},headers})
      active = true
    }
    return route.fulfill({json:state(),headers})
  })
  await page.goto('/pricing',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('heading',{name:'1 Hafta Ücretsiz Deneme',exact:true})).toBeVisible()
  const card = page.locator('.ktBillPlan').filter({has:page.getByRole('heading',{name:'1 Hafta Ücretsiz Deneme',exact:true})})
  return {calls,assistant,card}
}

test('Deneme ödeme bilgisi istemeden bir kez başlar',async ({page}) => {
  const {calls,assistant,card} = await setup(page)
  await expect(card.getByRole('button',{name:'Ücretsiz denemeyi başlat'})).toBeEnabled()
  await card.getByRole('button',{name:'Ücretsiz denemeyi başlat'}).click()
  await expect(card.getByText('Kalan süre:')).toContainText('7 gün')
  await expect(card.getByRole('button',{name:/Deneme aktif/})).toBeDisabled()
  expect(calls).toHaveLength(1)
  expect(assistant.requests.filter(path => /^POST .*subscription/.test(path))).toEqual([])
})

test('Doğrulanmamış hesap açık bir ret mesajı alır',async ({page}) => {
  const {card} = await setup(page,{verified:false})
  await card.getByRole('button',{name:'Ücretsiz denemeyi başlat'}).click()
  await expect(card.getByRole('alert')).toContainText('e-posta adresinizi doğrulayın')
  await expect(card.getByRole('button',{name:/Deneme aktif/})).toHaveCount(0)
})

test('Süresi dolan deneme tekrar başlatılamaz ve ücretli planlara yönlendirir',async ({page}) => {
  const {calls,card} = await setup(page,{expired:true})
  await expect(card.getByRole('button',{name:'Deneme hakkı kullanıldı'})).toBeDisabled()
  await expect(card.getByText(/Deneme sona erdi/)).toBeVisible()
  expect(calls).toEqual([])
})
