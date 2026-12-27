import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { openSync,writeSync,closeSync } from 'node:fs'
import { fixture,buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants = {trusted:true,execute:true,write:true,network:true}
const spec = {id:'sum',kind:'bug',finding:{path:'calc.js',line:5,issue:'Wrong sum.'},
  reason:'Return the requested sum.',selfReview:'Checked consumers.',
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  checks:[{argv:['node','test.js'],scope:'callers'}]}
async function project(t,files=buggy) {
  const f = fixture(t,files)
  const location = {home:f.home,project:f.root}
  const {run}=await operate('start',location)
  const act=(action,data={},group)=>operate(action,{...location,run,grants,data,group})
  return {...f,run,act}
}

test('a late writer is visible in the report and its retained original is locatable without printing contents',async t=>{
  const f = await project(t)
  const fd = openSync(join(f.root,'calc.js'),'a')
  try {
    await f.act('submit',spec)
    const result=await f.act('deliver')
    assert.deepEqual(result.summary.delivered,['sum'])
    assert.equal(result.summary.originalsChanged,0)
    writeSync(fd,'// user late change\n')
  } finally { closeSync(fd) }
  const report=await f.act('report')
  assert.equal(report.summary.originalsChanged,1)
  assert.equal(report.originals[0].path,'calc.js')
  assert.equal(report.originals[0].status,'changed')
  const root = join(f.home,'.pit-stop','state',report.project)
  assert.equal(f.read(report.originals[0].archive,root),buggy['calc.js']+'// user late change\n')
  assert.ok(!JSON.stringify(report).includes('user late change'))
})

test('verification conserves only identical passing baseline checks and reruns every distinct combined check',async t=>{
  const f=await project(t,{
    'a.js':'const a = 0\nmodule.exports = a','b.js':'const b = 0\nmodule.exports = b',
    'caller.js':"const assert = require('assert');assert.ok(require('./a') >= 0);assert.ok(require('./b') >= 0)",
  })
  for (const id of ['a','b']) {
    await f.act('submit',{...spec,id,kind:'refactor',finding:{path:id+'.js',line:1,issue:'Unnecessary intermediate binding '+id+'.'},
      edits:[{path:id+'.js',before:'const '+id+' = 0',after:'const '+id+' = (0)'}],
      checks:[{argv:['node','caller.js'],scope:'callers'}]})
  }
  const result=await f.act('deliver')
  assert.deepEqual(result.summary.delivered,['a','b'])
  assert.equal(result.resources.checks,4)
  assert.equal(result.resources.reused,4)
  assert.equal(result.combinations[0].results.length,2)
  assert.equal(result.combinations[0].results[0].checks[0].after.reused,undefined)
  assert.ok(result.combinations[0].results[1].checks[0].after.reused)
})

test('a plain check cannot pass after its failing assertion branch is skipped',async t=>{
  const f=await project(t,{...buggy,'test.js':"if(require('./calc').answer()===2)require('assert').equal(0,1)"})
  await f.act('submit',spec)
  const result=await f.act('deliver')
  assert.deepEqual(result.summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})
