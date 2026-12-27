import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants = {trusted:true,network:true,execute:true,write:true}
const testCaller = {argv:['node','test.js'],scope:'callers'}
const proposal = {
  id:'sum',finding:{path:'calc.js',line:5,issue:'The result is one too small.'},
  reason:'Return the required offset.',kind:'bug',risk:'low',selfReview:'Checked result and call sites.',
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],checks:[testCaller],
}

async function begin(t, files = buggy, config = {}) {
  const f = fixture(t,files)
  const location = {project:f.root,home:f.home}
  const start = await operate('start',{...location,intent:'pit-stop',...config})
  const run = start.run
  function act(command, data = {}, opts = {}) {
    return operate(command,{...location,run,data,...opts})
  }
  return {...f,run,act,start,location}
}

test('a dirty index, unstaged user content, an untracked file and a fresh concurrent edit all survive delivery',async t => {
  const f = fixture(t,buggy)
  f.git('add','calc.js')
  const index = readFileSync(join(f.root,'.git/index'))
  f.put('calc.js','// user before\n' + buggy['calc.js'])
  const opts = {project:f.root,home:f.home}
  const start = await operate('start',opts)
  const run = start.run
  assert.equal(start.mode,'repair')
  const draft = await operate('open',{...opts,run})
  f.put('calc.js',f.read('calc.js',draft.workspace).replace('+ 1','+ 2'),draft.workspace)
  assert.match(f.read('calc.js'),/\+ 1/)
  const data = {...proposal,edits:undefined,paths:['calc.js'],finding:{...proposal.finding,line:6}}
  await operate('capture',{...opts,run,data})
  f.put('calc.js','// edited during run\n' + buggy['calc.js'])
  const resumed = await operate('resume',{...opts,run})
  assert.equal(resumed.drift,true)
  const report = await operate('deliver',{...opts,run,grants})
  assert.deepEqual(report.summary.delivered,['sum'],JSON.stringify(report.summary))
  assert.equal(f.read('calc.js'),'// edited during run\n' + buggy['calc.js'].replace('+ 1','+ 2'))
  assert.deepEqual(readFileSync(join(f.root,'.git/index')),index)
  assert.equal(f.read('test.js'),buggy['test.js'])
  assert.equal(report.combinations.at(-1).ok,true)
  assert.ok(!existsSync(draft.workspace))
  assert.deepEqual(readdirSync(f.root).sort(),['.git','calc.js','test.js'])
  assert.deepEqual((await operate('deliver',{...opts,run,grants})).summary.delivered,['sum'])
})

test('audit can run isolated checks with authority and leaves no new entry or edit', async t => {
  const f = await begin(t,buggy,{intent:'用 pit-stop 体检项目'})
  assert.equal(f.start.mode,'audit')
  assert.equal(f.start.map.parallelism,0)
  const files = readdirSync(f.root).sort()
  await assert.rejects(f.act('submit',proposal))
  await assert.rejects(f.act('open'))
  await assert.rejects(f.act('deliver',{},{grants}))
  const response = await f.act('check',{checks:[testCaller]},{grants})
  assert.equal(response.checks[0].result.status,'failed')
  const end = await f.act('close')
  assert.equal(end.summary.findings,0)
  assert.deepEqual(readdirSync(f.root).sort(),files)
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})

test('untrusted checks, missing coverage, conflict and revoked scope keep separate attributable candidates', async t => {
  const f = await begin(t)
  await f.act('submit',{...proposal,checks:[]})
  const report = await f.act('deliver',{},{grants})
  assert.deepEqual(report.summary.candidates,['sum'])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
  assert.match(await f.act('patch',{}, {group:'sum'}),/value \+ 2/)
  const untrusted = await f.act('recheck',{checks:[testCaller]},{group:'sum',grants:{write:true}})
  assert.equal(untrusted.groups[0].evidence.checks[0].after.status,'blocked')
  const result = await f.act('apply',{}, {group:'sum',grants})
  assert.deepEqual(result.summary.delivered,['sum'])
  const x = await begin(t)
  await x.act('submit',proposal)
  x.put('calc.js',buggy['calc.js'].replace('+ 1','* 9'))
  const conflict = await x.act('deliver',{},{grants})
  assert.deepEqual(conflict.summary.candidates,['sum'])
  assert.match(x.read('calc.js'),/\* 9/)
  const y = await begin(t)
  await y.act('submit',proposal)
  await y.act('resume',{}, {forbidden:['calc.js']})
  assert.deepEqual((await y.act('deliver',{},{grants})).summary.delivered,[])
  assert.equal(y.read('calc.js'),buggy['calc.js'])
  await y.act('drop',{}, {group:'sum'})
  await assert.rejects(y.act('patch',{}, {group:'sum'}))
})

test('speculation, duplicate findings, repeat fixes and forged grants cannot trigger writes', async t => {
  const f = await begin(t)
  const item = {...proposal.finding,id:'maybe',issue:'An unconfirmed alternative interpretation.',confidence:'speculative'}
  await f.act('record',{findings:[item,item],deep:['calc.js']})
  await assert.rejects(f.act('submit',{...proposal,id:'maybe',finding:undefined}))
  await f.act('submit',proposal)
  await assert.rejects(f.act('submit',proposal))
  const r = await f.act('deliver',{grants,write:true,execute:true})
  assert.deepEqual(r.summary.delivered,[])
  assert.equal(r.summary.findings,1)
  assert.equal(r.summary.coverage.deep,1)
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})

test('a fused run stays stopped across a new command and still exposes its candidate', async t => {
  const f = await begin(t)
  await f.act('submit',proposal)
  await f.act('charge',{event:'first',phase:'fix',usd:19})
  await f.act('charge',{event:'review',phase:'review',usd:1})
  assert.equal((await f.act('resume')).summary.cost.stopped,'fix')
  await assert.rejects(f.act('verify',{},{grants}))
  assert.deepEqual((await f.act('close')).summary.candidates,['sum'])
  await assert.rejects(f.act('apply',{}, {group:'sum',grants}))
  assert.match(await f.act('patch',{}, {group:'sum'}),/value \+ 2/)
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})
