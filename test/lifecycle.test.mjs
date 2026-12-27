import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'
import { projectStore, save, load } from '../engine/storage.mjs'

const grants = {trusted:true,network:true,write:true,execute:true}
const check = path => ({argv:['node',path],scope:'callers'})
const spec = {
  id:'offset',kind:'bug',finding:{path:'calc.js',line:5,issue:'The offset must be two.'},
  reason:'Fix the offset.',selfReview:'Checked both operands.',
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  checks:[check('test.js')],
}

async function setup(t,files=buggy) {
  const f = fixture(t,files)
  const options = {project:f.root,home:f.home,agents:2}
  const {run} = await operate('start',options)
  const act = (action,data={},group,options2={}) => operate(action,{...options,run,data,group,grants,...options2})
  return {...f,act,run,options}
}

test('applying a candidate rechecks the delivered group that originally rejected the combination',async t => {
  const f = await setup(t,{
    'a.js':'const value = 0\nmodule.exports = value\n','b.js':'const value = 0\nmodule.exports = value\n',
    'test-a.js':"require('assert').equal(require('./a'),1)",
    'test-b.js':"require('assert').equal(require('./b'),1)",
    'integration.js':"require('assert').ok(require('./a')+require('./b')<2)",
  })
  for (const id of ['a','b']) await f.act('submit',{
    id,kind:'bug',reason:'Enable one unit.',selfReview:'Reviewed unit ownership.',
    finding:{path:id+'.js',line:1,issue:'The value must be one.'},
    edits:[{path:id+'.js',before:'value = 0',after:'value = 1'}],
    checks:[check('test-'+id+'.js'),...(id==='a'?[check('integration.js')]:[])],
  })
  assert.deepEqual((await f.act('deliver')).summary.delivered,['a'])
  const stale = await f.act('apply',{},'b')
  assert.deepEqual(stale.summary.delivered,['a'])
  assert.ok(stale.summary.blockers[0].reasons.includes('review required'))
  const {ticket} = await f.act('packet',{},'b')
  await f.act('review',{ticket,verdict:'approve',note:'Rechecked B in the updated context.'},'b')
  const final = await f.act('apply',{},'b')
  assert.deepEqual(final.summary.delivered,['a'])
  assert.equal(final.combinations.at(-1).ok,false)
  for(const key of ['a','b']) {
    const details = await f.act('show',{},key)
    assert.equal(details.combinations.at(-1).ok,false)
    assert.ok(details.combinations.at(-1).results.some(row=>row.id==='a' && !row.ok))
  }
  assert.equal(f.read('b.js'),'const value = 0\nmodule.exports = value\n')
})

test('deleting a failed guard from an updated check list cannot manufacture delivery',async t => {
  const f = await setup(t,{...buggy,'guard.js':"require('assert').equal(require('./calc').answer(),2)"})
  await f.act('submit',{...spec,checks:[...spec.checks,check('guard.js')]})
  const failed = await f.act('verify')
  assert.equal(failed.groups[0].evidence.ok,false)
  const again = await f.act('apply',{checks:spec.checks},'offset')
  assert.deepEqual(again.summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
  assert.ok(again.groups[0].checks.some(c=>c.argv[1]==='guard.js'))
  assert.ok(again.summary.checksNeedingAttention > 0)
})

test('private helpers never appear as runtime modules and cannot manufacture a project suite',async t => {
  const f = await setup(t)
  await f.act('submit',{...spec,
    fixtures:[{path:'check_value.js',source:'module.exports = 2'}],
    edits:[{path:'calc.js',before:'value + 1',after:"value + require('./check_value')"}]})
  assert.deepEqual((await f.act('deliver')).summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
  const isolated = await setup(t,{'calc.js':buggy['calc.js']})
  await isolated.act('submit',{...spec,risk:'high',fixtures:[{path:'test-offset.js',source:buggy['test.js']}],
    checks:[check('test-offset.js'),{scope:'suite',argv:['node','--test']}]})
  const result = await isolated.act('verify')
  assert.equal(result.groups[0].evidence.suite,false)
  await assert.rejects(isolated.act('packet',{},'offset'))
})

test('raising risk on existing facts revokes self-review, and a rejected verdict survives fresh commands',async t => {
  const f = await setup(t)
  await f.act('record',{findings:[{...spec.finding,id:spec.id}]})
  await f.act('submit',{...spec,finding:{...spec.finding,risk:'high'},
    checks:[...spec.checks,{scope:'suite',argv:['node','--test']}]})
  const verified = await f.act('verify')
  assert.equal(verified.groups[0].risk,'high')
  assert.equal(verified.groups[0].review,undefined)
  const {ticket} = await f.act('packet',{},'offset')
  await f.act('review',{ticket,verdict:'reject',note:'Boundary case missing.'},'offset',{independent:true})
  const again = await f.act('verify')
  assert.equal(again.attempts[0].result,'rejected')
  assert.equal(again.resources.checks,verified.resources.checks)
  await assert.rejects(f.act('review',{ticket,verdict:'approve',note:'No new evidence.'},'offset',{independent:true}))
  assert.deepEqual((await f.act('deliver')).summary.delivered,[])
})

test('a stopped run can capture an active draft as a candidate but cannot execute it',async t => {
  const f = await setup(t)
  const {workspace} = await f.act('open')
  f.put('calc.js',buggy['calc.js'].replace('+ 1','+ 2'),workspace)
  await f.act('charge',{phase:'fix',event:'reached-limit',usd:20})
  await f.act('capture',{...spec,paths:['calc.js']})
  await assert.rejects(f.act('verify'))
  const done = await f.act('close')
  assert.equal(done.resources.checks,0)
  assert.deepEqual(done.summary.candidates,['offset'])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
  assert.match(await f.act('patch',{},'offset'),/value \+ 2/)
})

test('revoked inputs disappear from an active draft without losing permitted edits',async t => {
  const f = await setup(t,{...buggy,'private/rate.js':'const user = 1\n'})
  const {workspace} = await f.act('open')
  f.put('calc.js',buggy['calc.js'].replace('+ 1','+ 2'),workspace)
  const resumed = await f.act('resume',{},undefined,{forbidden:['private']})
  assert.ok(!existsSync(join(resumed.workspace,'private/rate.js')))
  assert.equal(f.read('calc.js',resumed.workspace),buggy['calc.js'].replace('+ 1','+ 2'))
  await f.act('capture',{...spec,paths:['calc.js']})
  const r = await f.act('deliver')
  assert.deepEqual(r.summary.delivered,['offset'])
  assert.equal(f.read('private/rate.js'),'const user = 1\n')
})

test('resume always checks the verified input even when the workspace returns to startup contents',async t => {
  const f = await setup(t)
  await f.act('submit',spec)
  f.put('ephemeral.txt','extra')
  assert.equal((await f.act('verify')).groups[0].status,'verified')
  rmSync(join(f.root,'ephemeral.txt'))
  const resumed = await f.act('resume')
  assert.equal(resumed.drift,false)
  assert.equal(resumed.groups[0].status,'candidate')
  await assert.rejects(f.act('packet',{},'offset'))
  f.put('calc.js','// new context\n'+buggy['calc.js'])
  await f.act('record',{deep:['calc.js']})
  assert.equal((await f.act('resume')).map.coverage.deep,1)
})

test('an indexed missing file cannot be reintroduced as an addition after an index change',async t => {
  const f = fixture(t,{...buggy,'mine.txt':'user bytes'})
  f.git('add','mine.txt')
  rmSync(join(f.root,'mine.txt'))
  const opts = {project:f.root,home:f.home}
  const {run} = await operate('start',opts)
  f.git('update-index','--force-remove','mine.txt')
  const data = {...spec,edits:[...spec.edits,{path:'mine.txt',before:null,after:'new'}]}
  await assert.rejects(operate('submit',{...opts,run,data}),/excluded|protected/)
  assert.equal(existsSync(join(f.root,'mine.txt')),false)
})

test('audit, other run and new exclusion cannot implicitly recover another publication',async t => {
  const f = await setup(t)
  const store = projectStore(f.root,f.home)
  const audit = await operate('start',{...f.options,intent:'audit'})
  save(store,'transaction',{run:f.run,groups:['offset'],dirs:[],committed:false,
    edits:[{path:'calc.js',stage:'.pit-stop-test'}]})
  for (const info of [{run:audit.run},{forbidden:['calc.js']}]) {
    await assert.rejects(f.act('resume',{},undefined,info))
    assert.equal(load(store,'transaction').run,f.run)
  }
})

test('a delivered prerequisite must still hold before a dependent candidate can apply',async t => {
  const f = await setup(t,{...buggy,'other.js':'const foo = 0\nmodule.exports = foo\n',
    'other.test.js':"require('assert').equal(require('./other'),1)"})
  await f.act('submit',spec)
  await f.act('submit',{...spec,id:'dependent',depends:['offset'],finding:{path:'other.js',line:1,issue:'Wrong default.'},
    edits:[{path:'other.js',before:'foo = 0',after:'foo = 1'}],checks:[]})
  assert.deepEqual((await f.act('deliver')).summary.delivered,['offset'])
  f.put('calc.js',buggy['calc.js'])
  const second = await f.act('apply',{checks:[check('other.test.js')]},'dependent')
  assert.deepEqual(second.summary.delivered,['offset'])
  assert.match(f.read('other.js'),/foo = 0/)
})
