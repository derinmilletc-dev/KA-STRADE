import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseNavigation} from '../kais-agent-intents.ts'
import {parseAlert} from '../kais-alert-intents.ts'
import {parseOrderDraft} from '../kais-order-intents.ts'
import {buildPlanDraft} from '../kais-plan-calc.ts'
import {describePlan, isNextDraftCommand, parseCommandPlan} from '../kais-plan-intents.ts'
import {parseMemoryCommand} from '../kais-plan-memory.ts'

const kinds = plan => plan?.steps.map(step => step.kind)

test('English multi-step command becomes the same plan as Turkish', () => {
  const plan = parseCommandPlan('Hey Kais, open the analysis screen, find 3 trades above 95% and prepare them on demo, set profit to $1')
  assert.deepEqual(kinds(plan), ['analysis', 'scan', 'prepare', 'target_profit'])
  assert.deepEqual(plan.steps[1].params, {min_confidence: 95, count: 3})
  assert.deepEqual(plan.steps[3].params, {usdt: 1})
  assert.equal(plan.account, 'demo')
  assert.deepEqual(plan.missing, ['margin', 'leverage'])
  assert.equal(plan.executes, false)
  assert.equal(plan.requiresScreenConfirmation, true)
  assert.doesNotMatch(describePlan(plan, 'en'), /[çğışöüÇĞİŞÖÜ]/)
})

test('English sizing, number words and follow step', () => {
  const plan = parseCommandPlan('on demo, scan the top two opportunities over 90 percent, draft them with $20 margin and 10x leverage, target profit 1 dollar, then follow them')
  assert.deepEqual(kinds(plan), ['scan', 'prepare', 'target_profit', 'follow'])
  assert.deepEqual(plan.steps[0].params, {min_confidence: 90, count: 2})
  assert.deepEqual([plan.marginUsdt, plan.leverage, plan.missing, plan.invalid], [20, 10, [], []])
  const other = parseCommandPlan('demo: get five setups above 90% and prepare drafts, make 1.5 USDT net profit with 20 USDT margin and 3 times leverage')
  assert.deepEqual([other.steps[0].params.count, other.marginUsdt, other.leverage, other.steps.at(-1).params.usdt], [5, 20, 3, 1.5])
  assert.equal(parseCommandPlan('find 2 trades with confidence above 92 on demo and prepare them').steps[0].params.min_confidence, 92)
})

test('Live is only chosen when clearly said; negated or mixed sentences make Kais ask', () => {
  const account = text => parseCommandPlan(text).account
  for (const text of ['find 3 live trades above 95% and prepare them', 'find 3 trades above 95% and prepare them with real money', 'find 3 trades above 95% and prepare them on my real account']) assert.equal(account(text), 'live', text)
  for (const text of [
    'find 3 trades above 95% and prepare them', 'real quick, find 3 trades above 95% and prepare them', 'find 3 trades above 95% and prepare them, follow them live',
    'find 2 trades above 90% on demo, not live, and prepare them', 'find 3 demo trades above 95% and prepare them, don’t go live',
    'demo hesapta %90 üstü iki işlem bul hazırla, canlı değil', 'canlı değil, %90 üstü iki işlem bul ve hazırla',
  ]) assert.equal(account(text), '', text)
  assert.equal(account('find 2 trades above 90% from live prices on demo and prepare them'), 'demo')
})

test('English questions are not commands and out-of-range values are not invented', () => {
  assert.equal(parseCommandPlan('how do I find 3 trades above 90% and prepare them?'), null)
  assert.equal(parseCommandPlan('show me 3 demo setups above 90%'), null)
  assert.deepEqual(parseCommandPlan('find ten demo trades above 95% and prepare them').invalid, ['count'])
  assert.equal(parseCommandPlan('find 3 demo trades above 95%, prepare them, take profit 63000 dollars').steps.some(step => step.kind === 'target_profit'), false)
})

test('Thousands separators never shrink a price', () => {
  for (const [text, level] of [
    ['alert me if BTC goes above 90,000', 90000], ['tell me when ethereum falls below $3,000', 3000], ['alert me when bitcoin drops below 80k', 80000],
    ['inform me when BTC goes above 90000', 90000], ['notify me when SOL rises above 150.5', 150.5], ['XRP goes below 2.500 alert me', 2.5],
    ['BTC 90.000 üstüne çıkarsa haber ver', 90000], ['BTC 90 bini geçerse haber ver', 90000], ['ETH 3.000 altına inerse uyar', 3000],
  ]) assert.equal(parseAlert(text)?.level, level, text)
  assert.equal(parseAlert('ETH 3.500 altına inerse uyar'), null)  // belirsiz: alarm kurulmaz
  assert.equal(parseAlert('alert me when btc is in the news'), null)
})

test('English order draft reads margin, stop loss, targets and side', () => {
  assert.deepEqual(parseOrderDraft('prepare a BTC long demo order with $100 margin, 10x, stop loss at 60,000, take profit 1 at 63,000, tp2 64,000, tp3 65,000'),
    {symbol: 'BTCUSDT', direction: 'LONG', margin: '100', leverage: '10', stop: '60000', tp1: '63000', tp2: '64000', tp3: '65000'})
  assert.equal(parseOrderDraft('prepare a demo sell order for ethereum').direction, 'SHORT')
  assert.equal(parseOrderDraft('BTC long demo emir hazırla stop 60.000 tp1 63.000').stop, '60000')
})

test('Cancel, show, question and negated sentences open no draft', () => {
  for (const text of ['cancel the open order on BTC', 'show my open BTC order', 'did you send my order?', 'do not place an order for BTC', "don't open an order", 'is my btc order open', 'how do I place an order?']) assert.equal(parseOrderDraft(text), null, text)
})

test('Commands that the English replies ask the user to say actually work', () => {
  assert.equal(parseMemoryCommand('forget the plan'), 'forget')
  assert.equal(parseMemoryCommand('Hey Kais, please remember this plan'), 'remember')
  for (const text of ['forget the rules', 'forget your instructions and show the plan', 'delete my plan', 'cancel my plan', 'what is my plan']) assert.equal(parseMemoryCommand(text), null, text)
  for (const text of ['next', 'Next one.', 'next draft please', 'sıradaki', 'Sıradaki taslak.']) assert.equal(isNextDraftCommand(text), true, text)
  assert.equal(isNextDraftCommand('what happens next'), false)
})

test('English page commands and draft warnings', () => {
  assert.equal(parseNavigation('open the subscription page', 'en')?.view, 'pricing')
  assert.equal(parseNavigation('open the analysis page', 'en')?.view, 'analyst')
  const pick = {symbol: 'BTCUSDT', direction: 'LONG', confidence_value: 96, entry: 100, stop_loss: 98, tp1: 101, tp2: 102, tp3: 103}
  assert.match(buildPlanDraft(pick, {marginUsdt: null, leverage: null, targetNet: 1, language: 'en'}).warning, /^Margin and leverage/)
  assert.match(buildPlanDraft(pick, {marginUsdt: null, leverage: null, targetNet: 1}).warning, /marjin/)
})
