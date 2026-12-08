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

import {expectations, icsFor, progress24h, remaining} from '../market-calendar.ts'
test('geri sayım parçaları', () => {
  const at = new Date(2026, 11, 9, 21, 0, 0).toISOString()
  const left = remaining(at, new Date(2026, 11, 8, 18, 29, 55).getTime())
  assert.deepEqual([left.days, left.hours, left.minutes, left.seconds, left.past], [1, 2, 30, 5, false])
  assert.equal(remaining(at, new Date(2026, 11, 10).getTime()).past, true)
  assert.equal(remaining('bozuk', Date.now()).past, true)
})
test('yaklaşma çubuğu 24 saatte dolar', () => {
  assert.equal(progress24h(1440), 0); assert.equal(progress24h(720), 0.5); assert.equal(progress24h(0), 1); assert.equal(progress24h(-5), 1); assert.equal(progress24h(5000), 0)
})
test('ne olabilir notları üç madde ve tavsiye değil', () => {
  for (const kind of ['fomc', 'cpi', 'jobs']) for (const lang of ['tr', 'en']) {
    const lines = expectations(kind, lang); assert.equal(lines.length, 3)
    assert.ok(!/(?<!\p{L})(buy|sell|al|sat)(?!\p{L})|tavsiye/iu.test(lines.join(' ')))
  }
})
test('takvim dosyası (.ics) geçerli ve uyarılı', () => {
  const ics = icsFor({kind: 'fomc', name: 'FOMC', at: '2026-12-09T19:00:00+00:00', minutes: 100}, 'tr')
  assert.match(ics, /^BEGIN:VCALENDAR/); assert.match(ics, /DTSTART:20261209T190000Z/); assert.match(ics, /DTEND:20261209T193000Z/)
  assert.match(ics, /TRIGGER:-PT30M/); assert.match(ics, /END:VCALENDAR$/); assert.ok(ics.includes('\r\n'))
})
