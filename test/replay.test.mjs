import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const replay = fileURLToPath(new URL('../benchmark/replay.mjs',import.meta.url))

test('the published sample preserves every trial and its original inputs without executing returned code',()=>{
  const observed = JSON.parse(execFileSync(process.execPath,[replay,'--inspect'],{encoding:'utf8'}))
  assert.equal(observed.trials,24)
  assert.equal(observed.enhancedReceipts,8)
  assert.equal(observed.patches,26)
  assert.equal(observed.interrupted,3)
  assert.equal(observed.externalEntries,1)
  assert.equal(observed.executed,false)
})

test('the repository study keeps every original prediction and candidate on its pinned inputs',()=>{
  const observed = JSON.parse(execFileSync(process.execPath,[replay,'--inspect','--atlas'],{encoding:'utf8'}))
  assert.deepEqual(observed,{trials:6,enhancedReceipts:2,patches:22,interrupted:0,externalEntries:0,executed:false})
})

test('the confirmation keeps both repeats and does not replace the original repository study',()=>{
  const observed = JSON.parse(execFileSync(process.execPath,[replay,'--inspect','--confirmation'],{encoding:'utf8'}))
  assert.deepEqual(observed,{trials:6,enhancedReceipts:2,patches:18,interrupted:0,externalEntries:0,executed:false})
})

test('replay refuses to run code outside the restricted evaluator',()=>{
  const result = spawnSync(process.execPath,[replay,'--allow-exec'],{env:{...process.env,PIT_STOP_BENCH_RESTRICTED:'0'},encoding:'utf8'})
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/restricted evaluator required/i)
})
