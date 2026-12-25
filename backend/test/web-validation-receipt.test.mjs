import test from 'node:test'
import assert from 'node:assert/strict'
import {createValidationStore} from '../src/reading-listening67/web-validation-store.js'

const state = {round: 1}
const receipt = Object.freeze({status: 'received', call_id: 'r'})
const empty = Object.freeze({...receipt, response: null})
const zero = {...receipt, response: {score: 0}}
const calling = {status: 'calling', call_id: 'c'}
const unknown = {status: 'unknown', call_id: 'u'}

for (const [name, pending, row, expected] of [
  ['no round', undefined, undefined, {state, unfinished: undefined, received: undefined}],
  ['calling wins', calling, empty, {state, unfinished: calling}],
  ['unknown wins', unknown, receipt, {state, unfinished: unknown}],
  ['zero score', undefined, zero, {state, unfinished: undefined, received: zero}],
  ['null', undefined, empty, {state, unfinished: empty}],
  ['missing', undefined, receipt, {state, unfinished: receipt}],
  ['wrong lease']
]) test(name, async () => {
  let reads = 0, owned = false
  const tx = {async query(sql, args) {
    assert.ok(owned)
    assert.deepEqual(args, ['job'])
    assert.match(sql, /^SELECT [^;]+$/)
    const record = [{state}, pending, row][reads++]
    return {rows: record ? [record] : []}
  }}
  const db = {transaction: fn => fn(tx)}
  const store = createValidationStore({db, async assertOwner(t, job) {
    assert.equal(t, tx)
    if (job.leaseToken !== 'ok') throw Error('wrong lease')
    owned = true
  }})
  const result = store.load({jobId: 'job', leaseToken: expected ? 'ok' : 'bad'})
  if (expected) assert.deepEqual(await result, expected)
  else await assert.rejects(result, /wrong lease/)
  assert.equal(reads, expected ? 3 : 0)
})
