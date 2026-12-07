import test from 'node:test'
import assert from 'node:assert/strict'
import {countdown, dayLabel, kindName, kindWhy, urgency} from '../market-calendar.ts'

test('kalan süre sade yazılır', () => {
  assert.equal(countdown(200, 'tr'), '3 sa 20 dk sonra')
  assert.equal(countdown(2880, 'tr'), '2 gün sonra')
  assert.equal(countdown(5, 'en'), 'in 5 min')
  assert.equal(countdown(-10, 'tr'), 'az önce açıklandı')
  assert.equal(countdown(Number.NaN, 'tr'), null)
})
test('yaklaşma seviyesi', () => {
  assert.equal(urgency(60), 'now'); assert.equal(urgency(600), 'soon'); assert.equal(urgency(5000), 'later')
})
test('gün etiketi bugün ve yarın', () => {
  const now = new Date(2026, 11, 7, 12, 0)
  assert.equal(dayLabel(new Date(2026, 11, 7, 21, 0).toISOString(), 'tr', now), 'Bugün')
  assert.equal(dayLabel(new Date(2026, 11, 8, 9, 0).toISOString(), 'en', now), 'Tomorrow')
  assert.notEqual(dayLabel(new Date(2026, 11, 10, 9, 0).toISOString(), 'tr', now), 'Yarın')
})
test('olay adları ve açıklamalar yatırım tavsiyesi içermez', () => {
  for (const kind of ['fomc', 'cpi', 'jobs']) {
    const text = `${kindName(kind, 'tr')} ${kindWhy(kind, 'tr')}`.toLowerCase()
    assert.ok(text.length > 20); assert.ok(!/\bal\b|\bsat\b|tavsiye/.test(text))
  }
})
