import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildContextRead, contextLevel, durationLabel, kaisContextQuestion, slotOf, SLOT_MS, stabilizeContext} from '../master-trade-context.ts'

const rows = (m15, h1, h4, available = true) => [['15m', m15], ['1h', h1], ['4h', h4]].map(([timeframe, direction]) => ({timeframe, trend: '', momentum: '', direction, available}))

test('15 dakikalık düşüş büyük trend yukarıyken SHORT değil geri çekilme olarak okunur', () => {
  const read = buildContextRead(rows('SHORT', 'LONG', 'LONG'))
  assert.equal(read.state, 'PULLBACK')
  assert.equal(read.bigTrend, 'LONG')
  assert.match(read.title, /geri çekilme/i)
  assert.match(read.text, /tek başına SHORT/)
})

test('15 dakikalık yükseliş büyük trend aşağıyken tepki olarak okunur', () => {
  const read = buildContextRead(rows('LONG', 'SHORT', 'SHORT'))
  assert.equal(read.state, 'PULLBACK')
  assert.match(read.text, /tek başına LONG/)
})

test('üç zaman dilimi aynı yöndeyse trend yönünde ve uyum 3/3', () => {
  for (const side of ['LONG', 'SHORT']) {
    const read = buildContextRead(rows(side, side, side))
    assert.equal(read.state, 'WITH_TREND')
    assert.equal(read.agree, 3)
  }
})

test('1s ile 4s ayrışıyorsa karışık; kısa vade tek başına karar vermez', () => {
  assert.equal(buildContextRead(rows('SHORT', 'LONG', 'SHORT')).state, 'MIXED')
  assert.equal(buildContextRead(rows('LONG', 'NEUTRAL', 'LONG')).state, 'MIXED')
})

test('kısa vade nötrse bekleme; uyum nötr oyları saymaz', () => {
  const read = buildContextRead(rows('NEUTRAL', 'LONG', 'LONG'))
  assert.equal(read.state, 'WAITING')
  assert.equal(read.agree, 2)
})

test('eksik veri uydurulmaz', () => {
  assert.equal(buildContextRead(rows('LONG', 'LONG', 'LONG', false)).state, 'UNAVAILABLE')
  assert.equal(buildContextRead([]).state, 'UNAVAILABLE')
  assert.equal(buildContextRead([]).agree, null)
})

test('İngilizce metin de var', () => {
  assert.match(buildContextRead(rows('SHORT', 'LONG', 'LONG'), 'en').title, /Pullback/)
})

const T0 = 1_800_000 * 900 * 1000 // bir 15 dakikalık diliminin başı
test('yeni durum tek dilimde değişmez; ikinci farklı dilimde de sürerse geçer', () => {
  const up = buildContextRead(rows('LONG', 'LONG', 'LONG'))
  const pull = buildContextRead(rows('SHORT', 'LONG', 'LONG'))
  let state = stabilizeContext(null, up, T0)
  assert.equal(state.shown.state, 'WITH_TREND')
  state = stabilizeContext(state, pull, T0 + 60_000)
  assert.equal(state.shown.state, 'WITH_TREND') // titreme: hâlâ eski durum
  assert.equal(state.pending, true)
  state = stabilizeContext(state, pull, T0 + 120_000) // aynı dilim
  assert.equal(state.shown.state, 'WITH_TREND')
  state = stabilizeContext(state, pull, T0 + SLOT_MS + 1000) // sonraki dilim, hâlâ aynı
  assert.equal(state.shown.state, 'PULLBACK')
  assert.equal(state.pending, false)
})

test('kısa süreli sapma geri dönerse bekleyen durum silinir', () => {
  const up = buildContextRead(rows('LONG', 'LONG', 'LONG'))
  const pull = buildContextRead(rows('SHORT', 'LONG', 'LONG'))
  let state = stabilizeContext(null, up, T0)
  state = stabilizeContext(state, pull, T0 + 60_000)
  state = stabilizeContext(state, up, T0 + 120_000)
  assert.equal(state.pending, false)
  state = stabilizeContext(state, pull, T0 + SLOT_MS + 1000)
  assert.equal(state.shown.state, 'WITH_TREND') // sayaç baştan başladı
})

test('veri yokken hemen yansır, veri gelince hemen düzelir', () => {
  const up = buildContextRead(rows('LONG', 'LONG', 'LONG'))
  let state = stabilizeContext(null, up, T0)
  state = stabilizeContext(state, buildContextRead([]), T0 + 1000)
  assert.equal(state.shown.state, 'UNAVAILABLE')
  state = stabilizeContext(state, up, T0 + 2000)
  assert.equal(state.shown.state, 'WITH_TREND')
})

test('ne zamandır aynı: 1 dakikadan azsa boş, sonra dk ve sa', () => {
  assert.equal(durationLabel(T0, T0 + 30_000), '')
  assert.equal(durationLabel(T0, T0 + 5 * 60_000), "5 dk'dır aynı")
  assert.equal(durationLabel(T0, T0 + 105 * 60_000), "1 sa 45 dk'dır aynı")
  assert.equal(durationLabel(T0, T0 + 5 * 60_000, 'en'), 'Unchanged for 5 min')
})

test('seviye: yükselişte destek, düşüşte direnç; karışık ve eksik veride yok', () => {
  const up = buildContextRead(rows('SHORT', 'LONG', 'LONG'))
  const down = buildContextRead(rows('LONG', 'SHORT', 'SHORT'))
  assert.deepEqual(contextLevel(up, 100, 120), {value: 100, label: 'Yakın destek'})
  assert.deepEqual(contextLevel(down, 100, 120), {value: 120, label: 'Yakın direnç'})
  assert.equal(contextLevel(buildContextRead(rows('SHORT', 'LONG', 'SHORT')), 100, 120), null)
  assert.equal(contextLevel(up, undefined, 120), null)
  assert.equal(contextLevel(up, NaN, 120), null)
  assert.equal(contextLevel(buildContextRead([]), 100, 120), null)
})

test("Kais'e sorulacak soru kısa, sembolü ve durumu içerir, tavsiye istemez", () => {
  const text = kaisContextQuestion('BTCUSDT', buildContextRead(rows('SHORT', 'LONG', 'LONG')))
  assert.ok(text.length <= 400)
  assert.match(text, /BTCUSDT/)
  assert.match(text, /geri çekilme/i)
  assert.doesNotMatch(text, /al\b|sat\b/i)
})

test('zaman dilimi numarası 15 dakikada bir değişir', () => {
  assert.equal(slotOf(T0 + SLOT_MS - 1), slotOf(T0))
  assert.equal(slotOf(T0 + SLOT_MS), slotOf(T0) + 1)
})

test('frames her zaman üç zaman dilimini taşır', () => {
  assert.deepEqual(buildContextRead(rows('SHORT', 'LONG', 'LONG')).frames, {m15: 'SHORT', h1: 'LONG', h4: 'LONG'})
})
