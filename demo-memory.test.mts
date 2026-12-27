import test from 'node:test'
import assert from 'node:assert/strict'
import {recallDemo, rememberDemo} from './demo-memory.ts'

test('son durum yalnız aynı üyeye ve bir dakika içinde döner', () => {
  rememberDemo('status', 'u1', {ok: 1}, 1000)
  assert.deepEqual(recallDemo('status', 'u1', 2000), {ok: 1})
  assert.equal(recallDemo('status', 'u2', 2000), null)
  assert.equal(recallDemo('status', null, 2000), null)
  assert.equal(recallDemo('status', 'u1', 62_000), null)
  rememberDemo('status', 'u1', null)
  assert.equal(recallDemo('status', 'u1', 2000), null)
})
