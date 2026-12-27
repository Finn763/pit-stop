import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'
import { normalizeChecks,examine } from '../engine/acceptance.mjs'
import { projectStore } from '../engine/storage.mjs'
import { snapshot,entry } from '../engine/workspace.mjs'

const grants = {execute:true,trusted:true,network:true,write:true}

test('unchanged regression is retained across retries and stale deep coverage is invalidated on resume',async t => {
  const f = fixture(t,buggy)
  const options = {project:f.root,home:f.home}
  const {run} = await operate('start',options)
  const call = (action,data,more) => operate(action,{...options,run,grants,data,...more})
  await call('record',{deep:['calc.js','test.js']})
  await call('submit',{
    id:'wrong',finding:{path:'calc.js',line:5,issue:'The result is incorrect.'},
    kind:'bug',reason:'Change the offset.',selfReview:'Compared offsets.',
    edits:[{path:'calc.js',before:'value + 1',after:'value + 3'}],
    checks:[{argv:['node','test.js'],scope:'callers'}],
  })
  const a = await call('verify')
  const b = await call('verify')
  assert.equal(a.groups[0].evidence.ok,false)
  assert.equal(a.attempts[0].result,'failed')
  assert.equal(b.resources.checks,a.resources.checks)
  assert.deepEqual(a.groups[0].evidence,b.groups[0].evidence)
  f.put('test.js',buggy['test.js'].replace(', 3)',', 4)'))
  const resumed = await call('resume')
  assert.equal(resumed.map.coverage.deep,1)
  const fresh = await call('verify')
  assert.ok(fresh.resources.checks > a.resources.checks)
  assert.equal(fresh.groups[0].evidence.ok,true)
})

test('replacing the measurement implementation is ineligible for a performance claim',async t => {
  const f = fixture(t,{'metric.js':'console.log(2)','test.js':"require('assert').ok(true)"})
  const store = projectStore(f.root,f.home)
  const source = snapshot(store).files
  const after = new Map(source).set('metric.js',entry(Buffer.from('console.log(1)')))
  const group = {kind:'performance',checks:normalizeChecks([
    {argv:['node','test.js'],scope:'callers'},
    {argv:['node','metric.js'],type:'measure',unit:'ms',better:'lower'},
  ])}
  const result = await examine(store,source,after,group,grants,{remaining:20})
  assert.equal(result.ok,false)
})

test('suite discovery cannot turn an empty test file or a commented assertion into verified behavior',async t => {
  const f = fixture(t,{'test.js':'// assert(true)\n','app.js':'// text\n'})
  const store = projectStore(f.root,f.home)
  const source = snapshot(store).files
  const after = new Map(source).set('app.js',entry(Buffer.from('// new text\n')))
  for (const check of [{argv:['node','--test'],scope:'suite'},{argv:['node','test.js'],scope:'callers'}]) {
    const result = await examine(store,source,after,{kind:'refactor',checks:normalizeChecks([check])},grants,{remaining:20})
    assert.equal(result.ok,false)
  }
})
