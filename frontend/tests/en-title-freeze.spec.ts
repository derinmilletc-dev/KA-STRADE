import {expect, test} from '@playwright/test'
import {mockAssistant} from './helpers/assistant-api'

// İngilizcede sözlükte olmayan Türkçe sayfa başlığı sonsuz döngüye girip ekranı donduruyordu.
test.use({viewport: {width: 430, height: 932}, isMobile: true, hasTouch: true, baseURL: 'http://127.0.0.1:4174'})

test('English: menu Support and public pages stay responsive', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('kt_lang', 'en'))
  await mockAssistant(page)
  await page.goto('/')
  await page.locator('.v26MobileBottomNav > button[aria-expanded]').last().click()
  await page.locator('.kmDock > button').nth(2).click()
  await expect(page).toHaveURL(/\/support$/)
  expect(await page.evaluate(() => 1)).toBe(1)
  for (const path of ['/support', '/privacy', '/terms', '/risk']) {
    await page.goto(path)
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => 1)).toBe(1)
  }
})
