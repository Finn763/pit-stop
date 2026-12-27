import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, buggy } from './support.mjs'
import { extendChecks } from '../engine/acceptance.mjs'
import { operate } from '../engine/main.mjs'

test('invalid suite labels do not create irreversible obligations or consume a repair attempt',async t=>{
  const f=fixture(t,buggy)
  const location={home:f.home,project:f.root}
  const {run}=await operate('start',location)
  const act=(action,data)=>operate(action,{...location,run,data,grants:{trusted:true,network:true,execute:true,write:true}})
  const proposal={
    id:'offset',finding:{path:'calc.js',line:5,issue:'Unexpected offset.'},kind:'bug',
    reason:'Use the correct offset.',selfReview:'Checked callers.',
    edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  }
  const submit=scope=>act('submit',{...proposal,checks:[{argv:['node','test.js'],scope}]})
  await assert.rejects(submit('suite'),/suite.*callers.*related/)
  const stalled=await act('status')
  assert.equal(stalled.groups.length,0)
  assert.equal(stalled.attempts.length,0)
  await submit('callers')
  const result=await act('deliver')
  assert.deepEqual(result.summary.delivered,['offset'])
  assert.equal(result.groups[0].evidence.suite,false)
  assert.equal(result.attempts.length,1)
})

test('only complete discovery commands can be registered as a suite',()=>{
  for (const argv of [['node','--test'],['python','-m','unittest'],['python3','-m','unittest','discover'],['go','test','./...']]) {
    assert.equal(extendChecks([],[{scope:'suite',argv}])[0].scope,'suite')
  }
  for (const argv of [['node','check.mjs'],['node','--test','one.js'],['python3','-m','unittest','one'],
    ['go','test','./pkg/...'],['node --test']]) {
    assert.throws(()=>extendChecks([],[{scope:'suite',argv}]),/suite/)
  }
})
