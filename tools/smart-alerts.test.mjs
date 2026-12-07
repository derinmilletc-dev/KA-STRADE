import test from 'node:test'
import assert from 'node:assert/strict'
import {describeAlert, thresholdValid, PRESETS, SMART_KINDS, kindHelp, kindLabel, frameLabel} from '../smart-alerts.ts'

test('eşik sınırları sunucuyla aynı', () => {
  for (const ok of ['70', '1', '99', '30,5']) assert.ok(thresholdValid('rsi_above', ok), ok)
  for (const bad of ['0', '100', '', 'x', 'NaN']) assert.ok(!thresholdValid('rsi_below', bad), bad)
  assert.ok(thresholdValid('volume_spike', '1.5')); assert.ok(thresholdValid('volume_spike', '20'))
  assert.ok(!thresholdValid('volume_spike', '1')); assert.ok(!thresholdValid('volume_spike', '21'))
})
test('hazır değerlerin hepsi geçerli', () => {
  for (const kind of SMART_KINDS) for (const value of PRESETS[kind]) assert.ok(thresholdValid(kind, String(value)))
})
test('sade anlatım iki dilde', () => {
  const a = {symbol: 'BTCUSDT', kind: 'rsi_above', timeframe: '1h', threshold: '70'}
  assert.equal(describeAlert(a, 'tr'), 'BTC · 1 saat · RSI 70 üstüne çıkınca')
  assert.equal(describeAlert({...a, kind: 'rsi_below', threshold: '30'}, 'en'), 'BTC · 1h · RSI falls below 30')
  assert.match(describeAlert({...a, kind: 'volume_spike', threshold: '3'}, 'tr'), /3 katına/)
})
test('etiket ve yardım metinleri boş değil', () => {
  for (const kind of SMART_KINDS) for (const lang of ['tr', 'en']) { assert.ok(kindLabel(kind, lang)); assert.ok(kindHelp(kind, lang)) }
  assert.equal(frameLabel('4h', 'tr'), '4 saat')
})
