import assert from 'node:assert/strict'
import test from 'node:test'
import {mergePrefs, parsePrefsRemote} from '../studio-prefs-sync.ts'

test('yeni olan taraf kazanır', () => {
  const remote = {prefs: {grid: false}, updatedAt: 100}
  assert.equal(mergePrefs(0, remote), 'adopt')
  assert.equal(mergePrefs(50, remote), 'adopt')
  assert.equal(mergePrefs(150, remote), 'push')
  assert.equal(mergePrefs(100, remote), 'same')
})

test('sunucuda kayıt yokken yalnız değişiklik yapılmışsa yollanır', () => {
  assert.equal(mergePrefs(0, null), 'same')
  assert.equal(mergePrefs(10, null), 'push')
})

test('uzak kayıt doğrulanır', () => {
  assert.deepEqual(parsePrefsRemote({prefs: {grid: true}, updated_at: 5}), {prefs: {grid: true}, updatedAt: 5})
  for (const bad of [null, 'x', {prefs: [], updated_at: 5}, {prefs: {}, updated_at: 'a'}, {prefs: null, updated_at: 1}, {updated_at: 1}]) assert.equal(parsePrefsRemote(bad), null)
})
