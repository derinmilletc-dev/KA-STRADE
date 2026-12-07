import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

test('analist ekranı yeni bileşenleri gerçekten kullanıyor', () => {
  const center = read('CoinAnalysisCenter.tsx')
  for (const part of ['<SignalScorecard', '<CoinCompare', '<SavedFilters', 'movePlanToTrade', 'matchesWith']) assert.ok(center.includes(part), part)
  assert.ok(read('MasterTradeReference.tsx').includes('takeHandoff(props.symbol)'))
  assert.ok(read('CoinDetailPanel.tsx').includes('onPlan'))
})
test('eski İngilizce başlıklar sade Türkçeye çevrildi ve İngilizce sözlükte karşılığı var', () => {
  const center = read('CoinAnalysisCenter.tsx')
  for (const old of ['TOP LONG', 'TOP SHORT', 'WHY THIS SIGNAL', 'SIGNAL SUMMARY', 'Market Heatmap', 'Create Alert']) assert.ok(!center.includes(old), old)
  const en = JSON.parse(read('i18n-en.json'))
  for (const key of ['En güçlü LONG', 'En güçlü SHORT', 'NEDEN BU SİNYAL?', 'SİNYAL ÖZETİ', 'Piyasa ısı haritası', 'Dikkat çeken hareketler']) assert.ok(en.e[key], key)
})
