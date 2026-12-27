import assert from 'node:assert/strict'
import {test} from 'node:test'
import {CloseQueue} from './close-queue.ts'

const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms))

test('tek işlem kapatmaları aynı anda gider; tamamını kapat hepsini bekler, sonraki onu bekler', async () => {
  const queue = new CloseQueue(), log: string[] = []
  const job = (name: string, ms: number) => async () => { log.push(`+${name}`); await wait(ms); log.push(`-${name}`) }
  await Promise.all([queue.add('BTC', true, job('a', 20)), queue.add('BTC', true, job('b', 10)), queue.add('BTC', false, job('hepsi', 5)), queue.add('BTC', true, job('c', 1)), queue.add('ETH', false, job('eth', 1))])
  assert.deepEqual(log.filter(item => !item.includes('eth')), ['+a', '+b', '-b', '-a', '+hepsi', '-hepsi', '+c', '-c'])
  assert.ok(log.indexOf('-eth') < log.indexOf('-b'))
})

test('hata veren kapatma sırayı kilitlemez', async () => {
  const queue = new CloseQueue()
  await queue.add('BTC', false, async () => { throw new Error('x') })
  let ran = false
  await queue.add('BTC', false, async () => { ran = true })
  assert.equal(ran, true)
})
