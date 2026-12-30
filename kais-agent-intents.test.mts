import test from 'node:test'
import assert from 'node:assert/strict'
import {parseNavigation} from './kais-agent-intents.ts'
import {quickAsks} from './kais-quick-asks.ts'

test('hazır sorular sayfa açma komutu sayılmaz', () => {
  for (const language of ['tr', 'en'] as const)
    for (const view of ['dashboard', 'analyst', 'master-trade', 'trading', 'performance', 'pricing', 'billing', 'setup'])
      for (const ask of quickAsks(view, language)) assert.equal(parseNavigation(ask.text, language), null, ask.text)
})

test('açma komutları çalışmaya devam eder', () => {
  assert.equal(parseNavigation('open analyst', 'en')?.view, 'analyst')
  assert.equal(parseNavigation('can you open settings', 'en')?.view, 'setup')
  assert.equal(parseNavigation('show my open positions', 'en')?.tab, 'pozisyonlar')
  assert.equal(parseNavigation('analist aç', 'tr')?.view, 'analyst')
})
