import test from 'node:test'
import assert from 'node:assert/strict'
import {readCoinParam} from '../deeplink.ts'

test('coin parametresi okunur ve büyütülür', () => {
  assert.equal(readCoinParam('?coin=btcusdt'), 'BTCUSDT')
  assert.equal(readCoinParam('?x=1&coin=SOLUSDT'), 'SOLUSDT')
})
test('geçersiz ya da yok ise null', () => {
  for (const search of ['', '?coin=', '?coin=BTC', '?coin=<script>', '?coin=BTCUSDT;DROP', '?coin=' + 'A'.repeat(40) + 'USDT']) assert.equal(readCoinParam(search), null)
})
